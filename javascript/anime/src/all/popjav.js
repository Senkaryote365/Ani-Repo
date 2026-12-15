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
    version: "0.0.1",
    appMinVerReq: "0.5.0",
    isNsfw: true,
    hasCloudflare: true,
    dateFormat: "",
    dateFormatLocale: "",
    notes: "JAV streaming source (Censored, Uncensored, Amateur, FC2PPV) via LuluStream, VidHide/Minochinos, StreamTape, and compatible mirrors."
  }
];

class DefaultExtension extends MProvider {
  constructor() {
    super();
    this.client = new Client();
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

  async _parseHlsVariants(masterUrl, headers, prefix) {
    const out = [];
    try {
      const res = await this.client.get(masterUrl, headers);
      const body = res && res.body ? res.body : "";
      if (body.includes("#EXT-X-STREAM-INF:")) {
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
          const qualityLabel = resMatch ? `${prefix} - ${resMatch[1]}p` : `${prefix} - HLS`;
          let finalUrl = streamLine;
          if (!/^https?:\/\//i.test(finalUrl)) {
            if (finalUrl.startsWith("/")) {
              finalUrl = `${this._originOf(masterUrl)}${finalUrl}`;
            } else {
              finalUrl = `${base}${finalUrl}`;
            }
          }
          out.push({
            url: finalUrl,
            originalUrl: finalUrl,
            quality: qualityLabel,
            headers
          });
        }
      }
    } catch (_) {
      // Fall back to master playlist URL below
    }
    if (out.length === 0) {
      out.push({
        url: masterUrl,
        originalUrl: masterUrl,
        quality: `${prefix} - Auto`,
        headers
      });
    }
    return out;
  }

  async _resolveEmbed(embedUrl, label, pageUrl) {
    const lower = embedUrl.toLowerCase();
    const embedOrigin = this._originOf(embedUrl);
    const embedHeaders = {
      "User-Agent": this.getHeaders(pageUrl)["User-Agent"],
      Referer: `${this.getBaseUrl()}/`
    };
    const streamHeaders = {
      "User-Agent": embedHeaders["User-Agent"],
      Origin: embedOrigin,
      Referer: `${embedOrigin}/`
    };

    try {
      if (lower.includes("streamtape")) {
        const stVideos = await streamTapeExtractor(embedUrl, `${label} - StreamTape`);
        if (Array.isArray(stVideos) && stVideos.length > 0) return stVideos;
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

      const res = await this.client.get(embedUrl, embedHeaders);
      const html = res && res.body ? res.body : "";
      const finalOrigin = this._originOf((res.request && res.request.url) || embedUrl) || embedOrigin;
      const finalHeaders = {
        "User-Agent": embedHeaders["User-Agent"],
        Origin: finalOrigin,
        Referer: `${finalOrigin}/`
      };

      const searchTargets = [html, ...this._extractPackedScripts(html)];
      for (const content of searchTargets) {
        if (!content) continue;

        // VidHide / Minochinos / iplayerhls style: var links={"hls4":"...","hls3":"...","hls2":"..."}
        const linksMatch = content.match(/links\s*=\s*(\{[^}]+\})/);
        if (linksMatch) {
          try {
            const linksObj = JSON.parse(linksMatch[1]);
            const candidate = linksObj.hls4 || linksObj.hls2 || linksObj.hls3 || linksObj.hls1;
            if (candidate) {
              const masterUrl = this._absUrl(candidate, finalOrigin);
              return await this._parseHlsVariants(masterUrl, finalHeaders, `${label} (${this._hostTag(embedUrl)})`);
            }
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
    if (host.includes("minochinos") || host.includes("vidhide") || host.includes("iplayerhls")) return "VidHide";
    if (host.includes("streamtape")) return "StreamTape";
    return host.split(".")[0];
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

    const videos = [];
    const seenUrls = new Set();
    for (const embed of embeds) {
      const resolved = await this._resolveEmbed(embed.url, embed.label, pageUrl);
      for (const v of resolved) {
        if (v && v.url && !seenUrls.has(v.url)) {
          seenUrls.add(v.url);
          videos.push({
            url: v.url,
            originalUrl: v.originalUrl || v.url,
            quality: v.quality || embed.label,
            headers: v.headers || this.getHeaders(pageUrl)
          });
        }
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
