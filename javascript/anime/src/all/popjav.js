const mangayomiSources = [
  {
    name: "PopJAV",
    lang: "all",
    baseUrl: "https://popjav.in",
    apiUrl: "",
    iconUrl: "javascript/icon/popjav.png",
    typeSource: "single",
    itemType: 1,
    sourceCodeLanguage: 1,
    isManga: false,
    version: "0.0.4",
    appMinVerReq: "0.5.0",
    isNsfw: true,
    hasCloudflare: true,
    dateFormat: "",
    dateFormatLocale: "",
    notes: "JAV streaming source (Censored, Uncensored, Amateur, FC2PPV) prioritizing fastest CDNs (EmbedOrigin, VsEmbed, VidHide) and skipping slow fallback embeds when fast mirrors succeed."
  }
];

const _AES_SBOX = new Uint8Array(256);
const _AES_INV_SBOX = new Uint8Array(256);
(() => {
  let p = 1;
  let q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0)) & 0xff;
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    const x = q ^ ((q << 1) | (q >>> 7)) ^ ((q << 2) | (q >>> 6)) ^ ((q << 3) | (q >>> 5)) ^ ((q << 4) | (q >>> 4));
    _AES_SBOX[p] = (x ^ 0x63) & 0xff;
  } while (p !== 1);
  _AES_SBOX[0] = 0x63;
  for (let i = 0; i < 256; i++) {
    _AES_INV_SBOX[_AES_SBOX[i]] = i;
  }
})();

class DefaultExtension extends MProvider {
  constructor() {
    super();
    this.client = new Client({ timeout: 12, connectTimeout: 6 });
    this.embedClient = new Client({ timeout: 6, connectTimeout: 4 });
    this.preferences = new SharedPreferences();
  }

  get supportsLatest() {
    return true;
  }

  getBaseUrl() {
    const custom = this.preferences.getString("override_base_url", "");
    const fallback = (this.source && this.source.baseUrl) || mangayomiSources[0].baseUrl || "https://popjav.in";
    return (custom && custom.trim().length > 0 ? custom.trim() : fallback).replace(/\/+$/, "");
  }

  getHeaders(url) {
    const baseUrl = this.getBaseUrl();
    return {
      Referer: `${baseUrl}/`,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
    };
  }

  _absUrl(rawUrl, baseUrl) {
    const val = (rawUrl || "").trim();
    if (!val) return "";
    if (/^https?:\/\//i.test(val)) return val;
    if (val.startsWith("//")) return `https:${val}`;
    return `${baseUrl}${val.startsWith("/") ? "" : "/"}${val}`;
  }

  _originOf(url) {
    const m = String(url || "").match(/^(https?:\/\/[^/]+)/i);
    return m ? m[1] : "";
  }

  _hostOf(url) {
    const m = String(url || "").match(/^https?:\/\/([^/:]+)/i);
    return m ? m[1].toLowerCase() : "";
  }

  _headerCI(headers, targetKey) {
    if (!headers || typeof headers !== "object") return "";
    const lower = targetKey.toLowerCase();
    for (const k of Object.keys(headers)) {
      if (k.toLowerCase() === lower) {
        return String(headers[k] || "");
      }
    }
    return "";
  }

  _utf8Bytes(str) {
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      const cp = str.codePointAt(i);
      if (cp > 0xffff) i++;
      if (cp < 0x80) bytes.push(cp);
      else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
    return new Uint8Array(bytes);
  }

  _utf8String(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length;) {
      const b0 = bytes[i++];
      if (b0 < 0x80) out += String.fromCharCode(b0);
      else if (b0 < 0xe0) out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
      else if (b0 < 0xf0) out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
      else {
        const cp = ((b0 & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
        out += String.fromCodePoint(cp);
      }
    }
    return out;
  }

  _xtime(x) {
    return ((x << 1) ^ (x & 0x80 ? 0x1b : 0)) & 0xff;
  }

  _gmul(a, b) {
    let res = 0;
    while (b) {
      if (b & 1) res ^= a;
      a = this._xtime(a);
      b >>= 1;
    }
    return res;
  }

  _aesExpandKey(keyBytes) {
    const rk = new Uint8Array(176);
    rk.set(keyBytes);
    let rcon = 1;
    for (let i = 16; i < 176; i += 4) {
      let t0 = rk[i - 4], t1 = rk[i - 3], t2 = rk[i - 2], t3 = rk[i - 1];
      if (i % 16 === 0) {
        const tmp = t0;
        t0 = _AES_SBOX[t1] ^ rcon;
        t1 = _AES_SBOX[t2];
        t2 = _AES_SBOX[t3];
        t3 = _AES_SBOX[tmp];
        rcon = this._xtime(rcon);
      }
      rk[i] = rk[i - 16] ^ t0;
      rk[i + 1] = rk[i - 15] ^ t1;
      rk[i + 2] = rk[i - 14] ^ t2;
      rk[i + 3] = rk[i - 13] ^ t3;
    }
    return rk;
  }

  _aesEncBlock(block, rk) {
    const s = Uint8Array.from(block);
    for (let i = 0; i < 16; i++) s[i] ^= rk[i];
    for (let r = 1; r <= 10; r++) {
      for (let i = 0; i < 16; i++) s[i] = _AES_SBOX[s[i]];
      let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
      t = s[2]; s[2] = s[10]; s[10] = t;
      t = s[6]; s[6] = s[14]; s[14] = t;
      t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
      if (r < 10) {
        for (let c = 0; c < 16; c += 4) {
          const a0 = s[c], a1 = s[c + 1], a2 = s[c + 2], a3 = s[c + 3];
          s[c] = this._xtime(a0) ^ (this._xtime(a1) ^ a1) ^ a2 ^ a3;
          s[c + 1] = a0 ^ this._xtime(a1) ^ (this._xtime(a2) ^ a2) ^ a3;
          s[c + 2] = a0 ^ a1 ^ this._xtime(a2) ^ (this._xtime(a3) ^ a3);
          s[c + 3] = (this._xtime(a0) ^ a0) ^ a1 ^ a2 ^ this._xtime(a3);
        }
      }
      for (let i = 0; i < 16; i++) s[i] ^= rk[r * 16 + i];
    }
    return s;
  }

  _aesDecBlock(block, rk) {
    const s = Uint8Array.from(block);
    for (let i = 0; i < 16; i++) s[i] ^= rk[10 * 16 + i];
    for (let r = 9; r >= 0; r--) {
      let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
      t = s[2]; s[2] = s[10]; s[10] = t;
      t = s[6]; s[6] = s[14]; s[14] = t;
      t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
      for (let i = 0; i < 16; i++) s[i] = _AES_INV_SBOX[s[i]];
      for (let i = 0; i < 16; i++) s[i] ^= rk[r * 16 + i];
      if (r > 0) {
        for (let c = 0; c < 16; c += 4) {
          const a0 = s[c], a1 = s[c + 1], a2 = s[c + 2], a3 = s[c + 3];
          s[c] = this._gmul(a0, 14) ^ this._gmul(a1, 11) ^ this._gmul(a2, 13) ^ this._gmul(a3, 9);
          s[c + 1] = this._gmul(a0, 9) ^ this._gmul(a1, 14) ^ this._gmul(a2, 11) ^ this._gmul(a3, 13);
          s[c + 2] = this._gmul(a0, 13) ^ this._gmul(a1, 9) ^ this._gmul(a2, 14) ^ this._gmul(a3, 11);
          s[c + 3] = this._gmul(a0, 11) ^ this._gmul(a1, 13) ^ this._gmul(a2, 9) ^ this._gmul(a3, 14);
        }
      }
    }
    return s;
  }

  _hexToBytes(hex) {
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < hex.length; i += 2) {
      out[i / 2] = parseInt(hex.slice(i, i + 2), 16);
    }
    return out;
  }

  _bytesToHex(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
      out += bytes[i].toString(16).padStart(2, "0");
    }
    return out;
  }

  _vsKeyHex() {
    const cps = [0x1d54a, 0x1d53c, 0x1d56e, 0x1d681, 0x1d53c, 0x1d683, 0x1d4da, 0x1d4d4, 0x1d4e8, 0x1d7d9, 0x1d7da, 0x1d7db];
    let hex = cps.map((c) => c.toString(16)).join("");
    hex += Math.floor(Date.now() / 864e5).toString(16);
    return hex.slice(0, 32).padEnd(32, "0");
  }

  _vsIvHex(host) {
    const cps = [0x1f510, 0x1f5dd, 0x1f511, 0x1f6aa, 0x1f6e1, 0x26a1];
    let hex = cps.map((c) => c.toString(16)).join("");
    if (host) hex += this._bytesToHex(this._utf8Bytes(host));
    return hex.length > 32 ? hex.slice(0, 32) : hex.padEnd(32, "0");
  }

  _aesCbcEncryptHex(plain, keyHex, ivHex) {
    const rk = this._aesExpandKey(this._hexToBytes(keyHex));
    const data = this._utf8Bytes(plain);
    const pad = 16 - (data.length % 16);
    const padded = new Uint8Array(data.length + pad);
    padded.set(data);
    padded.fill(pad, data.length);
    const out = new Uint8Array(padded.length);
    let prev = this._hexToBytes(ivHex);
    for (let i = 0; i < padded.length; i += 16) {
      const blk = new Uint8Array(16);
      for (let j = 0; j < 16; j++) blk[j] = padded[i + j] ^ prev[j];
      prev = this._aesEncBlock(blk, rk);
      out.set(prev, i);
    }
    return this._bytesToHex(out);
  }

  _aesCbcDecryptHex(cipherHex, keyHex, ivHex) {
    const rk = this._aesExpandKey(this._hexToBytes(keyHex));
    const data = this._hexToBytes(cipherHex);
    if (data.length === 0 || data.length % 16 !== 0) return "";
    const out = new Uint8Array(data.length);
    let prev = this._hexToBytes(ivHex);
    for (let i = 0; i < data.length; i += 16) {
      const chunk = data.subarray(i, i + 16);
      const dec = this._aesDecBlock(chunk, rk);
      for (let j = 0; j < 16; j++) out[i + j] = dec[j] ^ prev[j];
      prev = chunk;
    }
    const pad = out[out.length - 1];
    if (pad < 1 || pad > 16) return "";
    return this._utf8String(out.subarray(0, out.length - pad));
  }

  _readQuotedJsLiteral(str, startQuoteIdx) {
    const quote = str[startQuoteIdx];
    let out = "";
    let i = startQuoteIdx + 1;
    while (i < str.length) {
      const ch = str[i];
      if (ch === "\\") {
        i++;
        if (i >= str.length) break;
        const esc = str[i];
        if (esc === "n") out += "\n";
        else if (esc === "r") out += "\r";
        else if (esc === "t") out += "\t";
        else out += esc;
        i++;
        continue;
      }
      if (ch === quote) {
        return { value: out, endIdx: i };
      }
      out += ch;
      i++;
    }
    return null;
  }

  _toPackerBase(num, radix) {
    const prefix = num < radix ? "" : this._toPackerBase(Math.floor(num / radix), radix);
    const rem = num % radix;
    return prefix + (rem > 35 ? String.fromCharCode(rem + 29) : rem.toString(36));
  }

  _unpackDeanEdwards(scriptText) {
    if (!scriptText || !scriptText.includes("function(p,a,c,k,e")) return "";
    const marker = scriptText.indexOf("}(");
    if (marker !== -1) {
      const pStart = marker + 2;
      const q = scriptText[pStart];
      if (q === "'" || q === '"') {
        const pLit = this._readQuotedJsLiteral(scriptText, pStart);
        if (pLit) {
          const rest = scriptText.slice(pLit.endIdx + 1);
          const argsMatch = rest.match(/^\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])/);
          if (argsMatch) {
            const radix = parseInt(argsMatch[1], 10);
            const count = parseInt(argsMatch[2], 10);
            const kQuoteIdx = pLit.endIdx + 1 + argsMatch[0].length - 1;
            const kLit = this._readQuotedJsLiteral(scriptText, kQuoteIdx);
            if (kLit) {
              const words = kLit.value.split("|");
              const dict = {};
              for (let i = count - 1; i >= 0; i--) {
                const key = this._toPackerBase(i, radix);
                dict[key] = words[i] || key;
              }
              return pLit.value.replace(/\b\w+\b/g, (token) => (
                Object.prototype.hasOwnProperty.call(dict, token) ? dict[token] : token
              ));
            }
          }
        }
      }
    }
    try {
      return unpackJs(scriptText) || "";
    } catch (_) {
      return "";
    }
  }

  _parsePostList(html, baseUrl) {
    const doc = new Document(html);
    const list = [];
    const seenLinks = new Set();

    for (const card of doc.select(".post-list a")) {
      const rawLink = card.getHref || card.attr("href");
      const link = this._absUrl(rawLink, baseUrl);
      if (!link || seenLinks.has(link)) continue;

      const img = card.selectFirst(".post-list-image img, img");
      const rawImg = img.getSrc || img.attr("data-src") || img.attr("src");
      const imageUrl = this._absUrl(rawImg, baseUrl);
      const spanText = card.selectFirst("span").text.trim();
      const altText = img.attr("alt").trim();
      const name = spanText || altText;

      if (!name || !imageUrl) continue;
      seenLinks.add(link);
      list.push({ name, link, imageUrl });
    }

    const nextHref = doc.selectFirst("a.nextpostslink, a[rel=next]").getHref;
    return {
      list,
      hasNextPage: Boolean(nextHref && nextHref.trim().length > 0)
    };
  }

  async getPopular(page) {
    const baseUrl = this.getBaseUrl();
    if (page > 1) {
      return { list: [], hasNextPage: false };
    }
    const url = `${baseUrl}/popularity/`;
    const res = await this.client.get(url, this.getHeaders(url));
    return this._parsePostList(res.body, baseUrl);
  }

  async getLatestUpdates(page) {
    const baseUrl = this.getBaseUrl();
    const url = page > 1 ? `${baseUrl}/search/%20/page/${page}/` : `${baseUrl}/search/%20/`;
    const res = await this.client.get(url, this.getHeaders(url));
    return this._parsePostList(res.body, baseUrl);
  }

  async search(query, page, filters) {
    const baseUrl = this.getBaseUrl();
    const cleanQuery = (query || "").trim();
    let category = "";

    if (Array.isArray(filters)) {
      for (const filter of filters) {
        if (filter && filter.type_name === "SelectFilter" && Array.isArray(filter.values)) {
          const picked = filter.values[filter.state || 0];
          if (picked && picked.value) {
            category = picked.value;
          }
        }
      }
    }

    let url;
    if (cleanQuery.length > 0) {
      url = page > 1
        ? `${baseUrl}/search/${encodeURIComponent(cleanQuery)}/page/${page}/`
        : `${baseUrl}/search/${encodeURIComponent(cleanQuery)}/`;
    } else if (category === "trend" || category === "popularity") {
      if (page > 1) return { list: [], hasNextPage: false };
      url = `${baseUrl}/${category}/`;
    } else if (category) {
      url = page > 1 ? `${baseUrl}/${category}/page/${page}/` : `${baseUrl}/${category}/`;
    } else {
      url = page > 1 ? `${baseUrl}/search/%20/page/${page}/` : `${baseUrl}/search/%20/`;
    }

    const res = await this.client.get(url, this.getHeaders(url));
    return this._parsePostList(res.body, baseUrl);
  }

  async getDetail(url) {
    const baseUrl = this.getBaseUrl();
    const fullUrl = this._absUrl(url, baseUrl);
    const res = await this.client.get(fullUrl, this.getHeaders(fullUrl));
    const doc = new Document(res.body);

    const name = (
      doc.selectFirst("#post-data h1").text.trim() ||
      doc.selectFirst("h1").text.trim() ||
      doc.selectFirst(".fav-toggle").attr("data-title").trim()
    );

    const rawThumb =
      doc.selectFirst("#player #iframe img, #iframe img").getSrc ||
      doc.selectFirst(".fav-toggle").attr("data-thumbnail");
    const imageUrl = this._absUrl(rawThumb, baseUrl);

    const bodyText = doc.selectFirst("#post-content").text.trim();
    const durationText = doc.selectFirst("#post-duration").text.trim();
    const description = [bodyText, durationText ? `Duration: ${durationText}` : ""]
      .filter(Boolean)
      .join("\n\n");

    const genre = [];
    const authors = [];
    for (const tagEl of doc.select("#post-tag a")) {
      const label = tagEl.text.trim();
      const href = tagEl.getHref || tagEl.attr("href");
      if (!label) continue;
      if (href.includes("/models/")) {
        authors.push(label);
      } else {
        genre.push(label);
      }
    }

    const episodes = [];
    const epDivs = doc.select("#server > div[id]");
    if (epDivs.length > 0) {
      epDivs.forEach((div, idx) => {
        const epId = div.attr("id") || `e${idx + 1}`;
        const epNum = epId.replace(/^e/i, "") || String(idx + 1);
        episodes.push({
          name: `Episode ${epNum}`,
          url: `${fullUrl}#ep=${epId}`,
          dateUpload: String(Date.now()),
          duration: durationText,
          isFiller: false
        });
      });
    } else {
      const epTabs = doc.select("#episode span");
      if (epTabs.length > 0) {
        epTabs.forEach((span, idx) => {
          const epNum = span.text.trim() || String(idx + 1);
          episodes.push({
            name: `Episode ${epNum}`,
            url: `${fullUrl}#ep=e${idx + 1}`,
            dateUpload: String(Date.now()),
            duration: durationText,
            isFiller: false
          });
        });
      } else {
        episodes.push({
          name: "Episode 1",
          url: `${fullUrl}#ep=e1`,
          dateUpload: String(Date.now()),
          duration: durationText,
          isFiller: false
        });
      }
    }

    return {
      name,
      link: fullUrl,
      imageUrl,
      description,
      author: authors.join(", "),
      status: 1,
      genre,
      episodes
    };
  }

  _extractServerLabels(doc, epKey) {
    const labels = {};
    for (const span of doc.select(`#${epKey} span`)) {
      const cls = span.className || span.attr("class") || "";
      const keyMatch = cls.match(new RegExp(`\\b(${epKey}s\\d+)\\b`, "i"));
      if (keyMatch) {
        labels[keyMatch[1].toLowerCase()] = span.text.trim() || keyMatch[1].toUpperCase();
      }
    }
    return labels;
  }

  _extractPackedScripts(html) {
    const results = [];
    const re = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?<\/script>/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const raw = m[0].replace(/<\/script>$/i, "").trim();
      const unpacked = this._unpackDeanEdwards(raw);
      if (unpacked) results.push(unpacked);
    }
    return results;
  }

  async _wrapProxyIfDisguised(streamUrl, headers) {
    if (typeof createHlsProxyUrl === "function") {
      try {
        const proxied = await createHlsProxyUrl(streamUrl, headers || {});
        if (proxied && proxied.length > 0) return proxied;
      } catch (_) {}
    }
    return streamUrl;
  }

  async _parseHlsVariants(masterUrl, headers, prefix, forceMaster = false, skipOnFetchFailure = false) {
    const out = [];
    const parsedVariants = [];
    let fetchOk = false;
    try {
      const res = await this.embedClient.get(masterUrl, headers);
      const status = res && typeof res.statusCode === "number" ? res.statusCode : 200;
      const body = res && res.body ? res.body : "";
      fetchOk = status >= 200 && status < 400 && body.includes("#EXTM3U");
      const hasSeparateAudio = body.includes("#EXT-X-MEDIA:TYPE=AUDIO");
      if (fetchOk && !forceMaster && !hasSeparateAudio && body.includes("#EXT-X-STREAM-INF:")) {
        const lastSlash = masterUrl.lastIndexOf("/");
        const base = lastSlash !== -1 ? masterUrl.slice(0, lastSlash + 1) : `${masterUrl}/`;
        const blocks = body.split("#EXT-X-STREAM-INF:").slice(1);
        for (const block of blocks) {
          const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          if (lines.length < 2) continue;
          const infoLine = lines[0];
          const streamLine = lines.find((l, i) => i > 0 && !l.startsWith("#"));
          if (!streamLine) continue;
          const resMatch = infoLine.match(/RESOLUTION=\d+x(\d+)/i);
          const height = resMatch ? parseInt(resMatch[1], 10) : 0;
          const qualityLabel = height > 0 ? `${prefix} - ${height}p` : `${prefix} - HLS`;
          let rawVariantUrl = streamLine;
          if (!/^https?:\/\//i.test(rawVariantUrl)) {
            if (rawVariantUrl.startsWith("/")) {
              rawVariantUrl = `${this._originOf(masterUrl)}${rawVariantUrl}`;
            } else {
              rawVariantUrl = `${base}${rawVariantUrl}`;
            }
          }
          const finalUrl = !/\.m3u8(\?|$)/i.test(rawVariantUrl)
            ? await this._wrapProxyIfDisguised(rawVariantUrl, headers)
            : rawVariantUrl;
          parsedVariants.push({
            height,
            video: {
              url: finalUrl,
              originalUrl: rawVariantUrl,
              quality: qualityLabel,
              headers
            }
          });
        }
      }
    } catch (_) {
      fetchOk = false;
    }
    if (!fetchOk && skipOnFetchFailure) {
      return [];
    }
    if (parsedVariants.length > 1) {
      const proxiedMaster = !/\.m3u8(\?|$)/i.test(masterUrl)
        ? await this._wrapProxyIfDisguised(masterUrl, headers)
        : masterUrl;
      out.push({
        url: proxiedMaster,
        originalUrl: masterUrl,
        quality: `${prefix} - Auto`,
        headers
      });
      parsedVariants.sort((a, b) => b.height - a.height);
    }
    for (const item of parsedVariants) {
      out.push(item.video);
    }
    if (out.length === 0) {
      const finalUrl = forceMaster || !/\.m3u8(\?|$)/i.test(masterUrl)
        ? await this._wrapProxyIfDisguised(masterUrl, headers)
        : masterUrl;
      out.push({
        url: finalUrl,
        originalUrl: masterUrl,
        quality: `${prefix} - Auto`,
        headers
      });
    }
    return out;
  }

  async _resolveVsEmbed(embedUrl, label, ua) {
    const videos = [];
    try {
      const origin = this._originOf(embedUrl);
      const host = this._hostOf(embedUrl);
      const cleanPath = embedUrl.split("?")[0].replace(/\/+$/, "");
      const code = cleanPath.split("/").pop();
      if (!code || !host) return [];

      const cHex = this._aesCbcEncryptHex(code, this._vsKeyHex(), this._vsIvHex(host));
      const trackUrl = `${origin}/api/stream/tracking?c=${cHex}&ld=1&transport=body`;
      const res = await this.embedClient.get(trackUrl, {
        "User-Agent": ua,
        Referer: embedUrl
      });

      let encrypted = this._headerCI(res && res.headers, "x-tracking");
      if (!encrypted && res && res.body) {
        try {
          const parsedBody = JSON.parse(res.body);
          encrypted = parsedBody.tracking || parsedBody.data || "";
        } catch (_) {}
      }
      if (!encrypted) return [];

      const decrypted = this._aesCbcDecryptHex(encrypted.trim(), this._vsKeyHex(), this._vsIvHex(host));
      if (!decrypted) return [];

      const payload = JSON.parse(decrypted);
      const streamObj = payload && (payload.stream || payload);
      if (!streamObj || typeof streamObj !== "object") return [];

      const streamHeaders = {
        "User-Agent": ua,
        Origin: origin,
        Referer: `${origin}/`
      };

      const candidates = [
        [streamObj.hls, `${label} (VsEmbed) - HLS`],
        [streamObj.tiktok, `${label} (VsEmbed) - Mirror`],
        [streamObj.tiktok_alt, `${label} (VsEmbed) - Alt`]
      ];

      for (const [rawUrl, qLabel] of candidates) {
        if (!rawUrl || typeof rawUrl !== "string") continue;
        const abs = this._absUrl(rawUrl, origin);
        const proxied = await this._wrapProxyIfDisguised(abs, streamHeaders);
        videos.push({
          url: proxied,
          originalUrl: abs,
          quality: qLabel,
          headers: streamHeaders
        });
      }

      if (streamObj.direct && typeof streamObj.direct === "string") {
        const abs = this._absUrl(streamObj.direct, origin);
        videos.push({
          url: abs,
          originalUrl: abs,
          quality: `${label} (VsEmbed) - MP4`,
          headers: streamHeaders
        });
      }
    } catch (_) {}
    return videos;
  }

  async _resolveEmbedOrigin(embedUrl, label, pageUrl, ua) {
    try {
      const origin = this._originOf(embedUrl);
      const res1 = await this.embedClient.get(embedUrl, {
        "User-Agent": ua,
        Referer: `${this.getBaseUrl()}/`
      });
      const html1 = (res1 && res1.body) || "";
      const m1 = html1.match(/<script[^>]*id=["']so-play["'][^>]*>([\s\S]*?)<\/script>/i);
      if (!m1) return [];

      let data = JSON.parse(m1[1]).data;
      if (data && !data.hls && !data.mp4 && data.ad && data.file_code) {
        const qs = `ref=${encodeURIComponent(pageUrl || `${this.getBaseUrl()}/`)}&ad=${encodeURIComponent(data.ad)}`;
        const step2Url = `${origin}/e/${encodeURIComponent(data.file_code)}?${qs}`;
        const res2 = await this.embedClient.get(step2Url, {
          "User-Agent": ua,
          Referer: embedUrl
        });
        const html2 = (res2 && res2.body) || "";
        const m2 = html2.match(/<script[^>]*id=["']so-play["'][^>]*>([\s\S]*?)<\/script>/i);
        if (m2) {
          data = JSON.parse(m2[1]).data || data;
        }
      }
      if (!data) return [];

      // Keep SO segment headers free of Origin/Referer so Googleusercontent does not return 429
      const cdnHeaders = { "User-Agent": ua };
      const out = [];
      if (data.hls) {
        const proxied = await this._wrapProxyIfDisguised(data.hls, cdnHeaders);
        out.push({
          url: proxied,
          originalUrl: data.hls,
          quality: `${label} (EmbedOrigin) - HLS`,
          headers: cdnHeaders
        });
      }
      if (data.mp4) {
        out.push({
          url: data.mp4,
          originalUrl: data.mp4,
          quality: `${label} (EmbedOrigin) - MP4`,
          headers: cdnHeaders
        });
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  async _resolveStreamTape(embedUrl, label, ua) {
    try {
      const parts = embedUrl.split("/");
      const normalized = embedUrl.startsWith("https://streamtape.com/e/")
        ? embedUrl
        : parts[4]
          ? `https://streamtape.com/e/${parts[4]}`
          : embedUrl;
      const res = await this.embedClient.get(normalized, {
        "User-Agent": ua,
        Referer: `${this.getBaseUrl()}/`
      });
      const body = (res && res.body) || "";
      const marker = "document.getElementById('robotlink')";
      const idx = body.indexOf(marker);
      if (idx !== -1) {
        const line = body.slice(idx);
        const rawFirst = line.substringAfter(`${marker}.innerHTML = '`).substringBefore("'");
        const rawSecond = line.substringAfter("+ ('xcd").substringBefore("'");
        if (rawFirst && rawSecond) {
          const videoUrl = `https:${rawFirst}${rawSecond}`;
          return [
            {
              url: videoUrl,
              originalUrl: videoUrl,
              quality: `${label} (StreamTape)`,
              headers: { "User-Agent": ua }
            }
          ];
        }
      }
    } catch (_) {}
    return [];
  }

  async _resolveEmbed(embedUrl, label, pageUrl) {
    const lower = embedUrl.toLowerCase();
    const embedOrigin = this._originOf(embedUrl);
    const ua = this.getHeaders(pageUrl)["User-Agent"];
    const embedHeaders = {
      "User-Agent": ua,
      Referer: `${this.getBaseUrl()}/`
    };

    try {
      if (lower.includes("vsembed")) {
        return await this._resolveVsEmbed(embedUrl, label, ua);
      }

      if (lower.includes("embedorigin") || lower.includes("streamorigin")) {
        return await this._resolveEmbedOrigin(embedUrl, label, pageUrl, ua);
      }

      if (lower.includes("streamtape")) {
        return await this._resolveStreamTape(embedUrl, label, ua);
      }

      if (lower.includes("voe.")) {
        const voeVideos = await voeExtractor(embedUrl, `${label} - Voe`);
        if (Array.isArray(voeVideos) && voeVideos.length > 0) return voeVideos;
      }

      if (lower.includes("filemoon")) {
        const fmVideos = await filemoonExtractor(embedUrl, `${label} - Filemoon`, "");
        if (Array.isArray(fmVideos) && fmVideos.length > 0) return fmVideos;
      }

      if (lower.includes("dood")) {
        const doodVideos = await doodExtractor(embedUrl, `${label} - Dood`);
        if (Array.isArray(doodVideos) && doodVideos.length > 0) return doodVideos;
      }

      if (lower.includes("mp4upload")) {
        const mp4Videos = await mp4UploadExtractor(embedUrl, embedHeaders, `${label} - `, "");
        if (Array.isArray(mp4Videos) && mp4Videos.length > 0) return mp4Videos;
      }

      const res = await this.embedClient.get(embedUrl, embedHeaders);
      const html = res && res.body ? res.body : "";
      const finalOrigin = this._originOf((res.request && res.request.url) || embedUrl) || embedOrigin;
      const finalHeaders = {
        "User-Agent": ua,
        Origin: finalOrigin,
        Referer: `${finalOrigin}/`
      };

      const searchTargets = [html, ...this._extractPackedScripts(html)];
      for (const content of searchTargets) {
        if (!content) continue;

        // VidHide / Minochinos / callistanise style: var links={"hls4":"/stream/...","hls3":"...master.txt","hls2":"...master.m3u8"}
        // Prefer hls2 (direct CDN) and hls3 (disguised HLS) over hls4 (/stream/ -> TikTok CDN, often ISP-blocked).
        const linksMatch = content.match(/links\s*=\s*(\{[^}]+\})/);
        if (linksMatch) {
          try {
            const linksObj = JSON.parse(linksMatch[1]);
            const hostTag = this._hostTag(embedUrl);
            const prefix = `${label} (${hostTag})`;
            const out = [];
            const seenLinkUrls = new Set();
            let parsedPrimary = false;

            const ordered = [
              [linksObj.hls2, "", false],
              [linksObj.hls1, "H1", false],
              [linksObj.hls3, "Alt", true],
              [linksObj.hls4, "Mirror", false]
            ].filter(([rawCandidate]) => typeof rawCandidate === "string" && rawCandidate.trim().length > 0);

            const addDirectOrParsed = async (rawCandidate, tagSuffix, forceMaster, hasBackup) => {
              const abs = this._absUrl(rawCandidate, finalOrigin);
              if (!abs || seenLinkUrls.has(abs)) return;
              seenLinkUrls.add(abs);
              const qPrefix = tagSuffix ? `${prefix} ${tagSuffix}` : prefix;
              if (!parsedPrimary) {
                const parsed = await this._parseHlsVariants(abs, finalHeaders, qPrefix, forceMaster, hasBackup);
                if (parsed.length > 0) {
                  parsedPrimary = true;
                  for (const item of parsed) out.push(item);
                }
              } else {
                const isM3u8 = /\.m3u8(\?|$)/i.test(abs);
                const finalUrl = forceMaster || !isM3u8
                  ? await this._wrapProxyIfDisguised(abs, finalHeaders)
                  : abs;
                out.push({
                  url: finalUrl,
                  originalUrl: abs,
                  quality: tagSuffix ? `${prefix} - ${tagSuffix}` : `${prefix} - Auto`,
                  headers: finalHeaders
                });
              }
            };

            for (let idx = 0; idx < ordered.length; idx++) {
              const [rawCandidate, tagSuffix, forceMaster] = ordered[idx];
              const hasBackup = idx < ordered.length - 1 || out.length > 0;
              await addDirectOrParsed(rawCandidate, tagSuffix, forceMaster, hasBackup);
            }

            if (out.length > 0) return out;
          } catch (_) {}
        }

        // LuluStream / JWPlayer style: sources:[{file:"https://.../master.m3u8?..."}]
        const m3u8Match = content.match(/file\s*:\s*["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/i) ||
          content.match(/(https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*)/i);
        if (m3u8Match) {
          return await this._parseHlsVariants(m3u8Match[1], finalHeaders, `${label} (${this._hostTag(embedUrl)})`);
        }

        const mp4Match = content.match(/file\s*:\s*["'](https?:\/\/[^"']+\.mp4[^"']*)["']/i);
        if (mp4Match) {
          return [
            {
              url: mp4Match[1],
              originalUrl: mp4Match[1],
              quality: `${label} (${this._hostTag(embedUrl)})`,
              headers: finalHeaders
            }
          ];
        }
      }

      if (lower.includes("streamwish") || lower.includes("wishembed")) {
        const swVideos = await streamWishExtractor(embedUrl, `${label} - StreamWish`);
        if (Array.isArray(swVideos) && swVideos.length > 0) return swVideos;
      }
    } catch (_) {
      // Skip failing mirror so working mirrors still load
    }

    return [];
  }

  _hostTag(url) {
    const m = String(url || "").match(/^https?:\/\/(?:www\.)?([^/:]+)/i);
    if (!m) return "Video";
    const host = m[1].toLowerCase();
    if (host.includes("lplaygo") || host.includes("luplaylu") || host.includes("lulu")) return "LuluStream";
    if (host.includes("minochinos") || host.includes("callistanise") || host.includes("vidhide") || host.includes("iplayerhls")) return "VidHide";
    if (host.includes("vsembed")) return "VsEmbed";
    if (host.includes("embedorigin") || host.includes("streamorigin")) return "EmbedOrigin";
    if (host.includes("streamtape")) return "StreamTape";
    return host.split(".")[0];
  }

  _priorityRank(url) {
    const lower = url.toLowerCase();
    if (lower.includes("embedorigin") || lower.includes("streamorigin")) return 0;
    if (lower.includes("vsembed")) return 1;
    if (lower.includes("minochinos") || lower.includes("callistanise") || lower.includes("vidhide")) return 2;
    if (lower.includes("lplaygo") || lower.includes("luplaylu") || lower.includes("lulu")) return 3;
    if (lower.includes("streamtape")) return 5;
    return 4;
  }

  _isPrimaryFastEmbed(url) {
    const lower = String(url || "").toLowerCase();
    return (
      lower.includes("embedorigin") ||
      lower.includes("streamorigin") ||
      lower.includes("vsembed") ||
      lower.includes("minochinos") ||
      lower.includes("callistanise") ||
      lower.includes("vidhide") ||
      lower.includes("lplaygo") ||
      lower.includes("luplaylu") ||
      lower.includes("lulu")
    );
  }

  _streamScore(video) {
    const q = String((video && video.quality) || "").toLowerCase();
    const orig = String((video && (video.originalUrl || video.url)) || "").toLowerCase();
    // Push known TikTok-CDN mirrors and StreamTape to the bottom so Ayomi never picks ISP-blocked/stalled streams first.
    if (q.includes("streamtape") || orig.includes("streamtape")) return 80;
    if (orig.includes("play-tt") || orig.includes("tiktokcdn")) return 60;
    if (q.includes("(vsembed) - mirror") || q.includes("(vsembed) - alt")) return 61;
    if (q.includes("mirror") && q.includes("vidhide")) return 62;
    if (q.includes("(embedorigin)")) return q.includes("hls") ? 0 : 1;
    if (q.includes("(vsembed)")) return q.includes("hls") ? 10 : 11;
    if (q.includes("vidhide")) {
      if (q.includes("- alt") || q.includes("alt -")) return 25;
      if (q.includes("- h1") || q.includes("h1 -")) return 26;
      return 20;
    }
    if (q.includes("(lulustream)")) return 30;
    return 40;
  }

  async getVideoList(url) {
    const baseUrl = this.getBaseUrl();
    const parts = String(url || "").split("#ep=");
    const pageUrl = this._absUrl(parts[0], baseUrl);
    const epKey = (parts[1] || "e1").toLowerCase();

    const res = await this.client.get(pageUrl, this.getHeaders(pageUrl));
    const html = res.body || "";
    const doc = new Document(html);
    const serverLabels = this._extractServerLabels(doc, epKey);

    const embeds = [];
    const seenEmbeds = new Set();
    const unpackedBlocks = this._extractPackedScripts(html);

    for (const script of unpackedBlocks) {
      const varRe = new RegExp(`var\\s+(${epKey}s\\d+)\\s*=\\s*['"]<iframe[^>]+src=["']([^"']+)["']`, "gi");
      let m;
      while ((m = varRe.exec(script)) !== null) {
        const varKey = m[1].toLowerCase();
        const embedUrl = m[2].trim();
        if (!embedUrl || seenEmbeds.has(embedUrl)) continue;
        seenEmbeds.add(embedUrl);
        embeds.push({
          key: varKey,
          label: serverLabels[varKey] || varKey.toUpperCase(),
          url: embedUrl
        });
      }
    }

    // Fallback: direct iframe inside #iframe if present on older posts
    if (embeds.length === 0) {
      const directSrc = doc.selectFirst("#iframe iframe").attr("src").trim();
      if (directSrc) {
        embeds.push({ key: `${epKey}s1`, label: "Default", url: directSrc });
      }
    }

    embeds.sort((a, b) => this._priorityRank(a.url) - this._priorityRank(b.url));

    const primaryEmbeds = embeds.filter((e) => this._isPrimaryFastEmbed(e.url));
    const fallbackEmbeds = embeds.filter((e) => !this._isPrimaryFastEmbed(e.url));

    const resolvedVideos = [];
    if (primaryEmbeds.length > 0) {
      const primaryLists = await Promise.all(
        primaryEmbeds.map((embed) => this._resolveEmbed(embed.url, embed.label, pageUrl).catch(() => []))
      );
      for (const list of primaryLists) {
        for (const v of list) resolvedVideos.push(v);
      }
    }

    // Only wait on slow/dead-prone mirrors (StreamTape, iplayerhls, etc.) if fast primary servers produced nothing.
    if (resolvedVideos.length === 0 && fallbackEmbeds.length > 0) {
      const fallbackLists = await Promise.all(
        fallbackEmbeds.map((embed) => this._resolveEmbed(embed.url, embed.label, pageUrl).catch(() => []))
      );
      for (const list of fallbackLists) {
        for (const v of list) resolvedVideos.push(v);
      }
    }

    resolvedVideos.sort((a, b) => this._streamScore(a) - this._streamScore(b));

    const videos = [];
    const seenUrls = new Set();
    for (const v of resolvedVideos) {
      if (v && v.url && !seenUrls.has(v.url)) {
        seenUrls.add(v.url);
        videos.push({
          url: v.url,
          originalUrl: v.originalUrl || v.url,
          quality: v.quality || "Default",
          headers: v.headers || this.getHeaders(pageUrl)
        });
      }
    }

    return videos;
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Category",
        state: 0,
        values: [
          { type_name: "SelectOption", name: "All (Latest)", value: "" },
          { type_name: "SelectOption", name: "Censored", value: "censored" },
          { type_name: "SelectOption", name: "Uncensored", value: "uncensored" },
          { type_name: "SelectOption", name: "Amateur", value: "amature" },
          { type_name: "SelectOption", name: "FC2PPV", value: "fc2ppv" },
          { type_name: "SelectOption", name: "Trend", value: "trend" },
          { type_name: "SelectOption", name: "Popularity (Top 100)", value: "popularity" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [
      {
        key: "override_base_url",
        editTextPreference: {
          title: "Override Base URL",
          summary: "Optional mirror domain if popjav.in changes",
          value: "",
          dialogTitle: "Base URL",
          dialogMessage: "Leave empty to use https://popjav.in",
          text: ""
        }
      }
    ];
  }
}
