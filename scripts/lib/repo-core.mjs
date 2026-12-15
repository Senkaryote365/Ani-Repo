import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";

export const ITEM_TYPE = Object.freeze({
  manga: 0,
  anime: 1,
  novel: 2,
});

export const SOURCE_CODE_LANGUAGE = Object.freeze({
  dart: 0,
  javascript: 1,
  mihon: 2,
  lnreader: 3,
  aidoku: 4,
});

export const REQUIRED_JS_METHODS = [
  "getPopular",
  "getLatestUpdates",
  "search",
  "getDetail",
  "getVideoList",
];

export const OPTIONAL_JS_METHODS = [
  "getHeaders",
  "getFilterList",
  "getSourcePreferences",
  "getPageList",
  "getHtmlContent",
  "cleanHtmlContent",
];

/**
 * Load repo.config.json and resolve effective GitHub owner, repo, branch, and baseUrl.
 */
export function resolveRepoContext(rootDir, options = {}) {
  const configPath = path.join(rootDir, "repo.config.json");
  if (!fs.existsSync(configPath)) {
    throw new Error(`Missing repo.config.json at ${configPath}`);
  }
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));

  let owner = config.owner;
  let repo = config.repo;
  if (process.env.GITHUB_REPOSITORY && process.env.GITHUB_REPOSITORY.includes("/")) {
    const [envOwner, envRepo] = process.env.GITHUB_REPOSITORY.split("/", 2);
    if (envOwner && envRepo) {
      owner = envOwner;
      repo = envRepo;
    }
  }
  if (options.owner) owner = options.owner;
  if (options.repo) repo = options.repo;

  const branch =
    options.branch ||
    process.env.REPO_BRANCH ||
    config.defaultBranch ||
    "main";

  const rawBaseUrl =
    options.baseUrl ||
    process.env.REPO_BASE_URL ||
    `https://raw.githubusercontent.com/${owner}/${repo}/${branch}`;

  const baseUrl = rawBaseUrl.replace(/\/+$/, "");
  const sourceRepoUrl = `https://github.com/${owner}/${repo}`;
  const pagesUrl = `https://${owner}.github.io/${repo}`;
  const website =
    options.website ||
    (owner === config.owner && repo === config.repo && config.website
      ? config.website
      : pagesUrl);

  return {
    ...config,
    owner,
    repo,
    branch,
    baseUrl,
    website,
    sourceRepoUrl,
    pagesUrl,
  };
}

/**
 * Recursively collect files with a matching extension under a base directory.
 */
export function walkFiles(dir, extension) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, extension));
    } else if (entry.isFile() && entry.name.endsWith(extension)) {
      results.push(full);
    }
  }
  results.sort();
  return results;
}

/**
 * Deterministic positive 31-bit integer ID from itemType + lang + name.
 * Remains stable across builds unless explicit integer `id` is set in mangayomiSources.
 */
export function computeDeterministicId(itemType, lang, name) {
  const digest = crypto
    .createHash("sha256")
    .update(`${itemType}:${lang}:${name}`)
    .digest();
  const masked = digest.readUInt32BE(0) & 0x7fffffff;
  return masked === 0 ? 1 : masked;
}

/**
 * Build a sandboxed QuickJS-compatible global environment matching ayomi-anime's
 * lib/eval/javascript/service.dart runtime so extension files can be loaded and tested.
 */
export function createExtensionSandbox(sourceStub = {}, runtimeOverrides = {}) {
  const httpImpl =
    runtimeOverrides.http ||
    (async () => ({
      statusCode: 200,
      body: "",
      headers: {},
      request: { url: "" },
    }));

  const domDocFactory =
    runtimeOverrides.Document ||
    class Document {
      constructor(html = "") {
        this.html = String(html);
      }
      select() {
        return [];
      }
      selectFirst() {
        return new Element();
      }
      xpath() {
        return [];
      }
      xpathFirst() {
        return "";
      }
      attr() {
        return "";
      }
      hasAttr() {
        return false;
      }
      get text() {
        return "";
      }
      get outerHtml() {
        return this.html;
      }
      get body() {
        return new Element();
      }
      get head() {
        return new Element();
      }
      get documentElement() {
        return new Element();
      }
      get children() {
        return [];
      }
      getElementById() {
        return new Element();
      }
      getElementsByTagName() {
        return [];
      }
      getElementsByClassName() {
        return [];
      }
    };

  class Element {
    select() {
      return [];
    }
    selectFirst() {
      return new Element();
    }
    xpath() {
      return [];
    }
    xpathFirst() {
      return "";
    }
    attr() {
      return "";
    }
    hasAttr() {
      return false;
    }
    get text() {
      return "";
    }
    get innerHtml() {
      return "";
    }
    get outerHtml() {
      return "";
    }
    get className() {
      return "";
    }
    get localName() {
      return "";
    }
    get getSrc() {
      return "";
    }
    get getImg() {
      return "";
    }
    get getHref() {
      return "";
    }
    get getDataSrc() {
      return "";
    }
    get children() {
      return [];
    }
    get nextElementSibling() {
      return new Element();
    }
    get previousElementSibling() {
      return new Element();
    }
    getElementsByTagName() {
      return [];
    }
    getElementsByClassName() {
      return [];
    }
  }

  class Client {
    constructor(reqcopyWith) {
      this.reqcopyWith = reqcopyWith;
    }
    async head(url, headers) {
      return httpImpl("HEAD", url, headers);
    }
    async get(url, headers) {
      return httpImpl("GET", url, headers);
    }
    async post(url, headers, body) {
      return httpImpl("POST", url, headers, body);
    }
    async put(url, headers, body) {
      return httpImpl("PUT", url, headers, body);
    }
    async delete(url, headers, body) {
      return httpImpl("DELETE", url, headers, body);
    }
    async patch(url, headers, body) {
      return httpImpl("PATCH", url, headers, body);
    }
  }

  class SharedPreferences {
    constructor() {
      this._store = new Map(Object.entries(runtimeOverrides.preferences || {}));
    }
    get(key) {
      return this._store.get(key);
    }
    getString(key, defaultValue = "") {
      return this._store.has(key) ? String(this._store.get(key)) : defaultValue;
    }
    setString(key, value) {
      this._store.set(key, String(value));
    }
  }

  class MProvider {
    get source() {
      return sourceStub;
    }
    get supportsLatest() {
      throw new Error("supportsLatest not implemented");
    }
    getHeaders() {
      throw new Error("getHeaders not implemented");
    }
    async getPopular() {
      throw new Error("getPopular not implemented");
    }
    async getLatestUpdates() {
      throw new Error("getLatestUpdates not implemented");
    }
    async search() {
      throw new Error("search not implemented");
    }
    async getDetail() {
      throw new Error("getDetail not implemented");
    }
    async getPageList() {
      throw new Error("getPageList not implemented");
    }
    async getVideoList() {
      throw new Error("getVideoList not implemented");
    }
    async getHtmlContent() {
      throw new Error("getHtmlContent not implemented");
    }
    async cleanHtmlContent() {
      throw new Error("cleanHtmlContent not implemented");
    }
    getFilterList() {
      throw new Error("getFilterList not implemented");
    }
    getSourcePreferences() {
      throw new Error("getSourcePreferences not implemented");
    }
  }

  const sandbox = {
    console: {
      log: () => {},
      warn: () => {},
      error: () => {},
    },
    MProvider,
    Client,
    Document: domDocFactory,
    Element,
    SharedPreferences,
    cryptoHandler: () => "",
    encryptAESCryptoJS: () => "",
    decryptAESCryptoJS: () => "",
    decryptAESGCM: () => "",
    deobfuscateJsPassword: () => "",
    unpackJsAndCombine: () => "",
    unpackJs: () => "",
    parseDates: (values = []) =>
      Array.isArray(values) ? values.map(() => String(Date.now())) : [],
    evaluateJavascriptViaWebview: async () => "",
    createHlsProxyUrl: async (url) => url,
    parseEpub: async () => ({ title: "", author: "", chapters: [] }),
    parseEpubChapter: async () => "",
    sibnetExtractor: async () => [],
    myTvExtractor: async () => [],
    okruExtractor: async () => [],
    voeExtractor: async () => [],
    vidBomExtractor: async () => [],
    streamlareExtractor: async () => [],
    sendVidExtractor: async () => [],
    yourUploadExtractor: async () => [],
    gogoCdnExtractor: async () => [],
    doodExtractor: async () => [],
    streamTapeExtractor: async () => [],
    mp4UploadExtractor: async () => [],
    streamWishExtractor: async () => [],
    filemoonExtractor: async () => [],
    quarkVideosExtractor: async () => [],
    ucVideosExtractor: async () => [],
    quarkFilesExtractor: async () => [],
    ucFilesExtractor: async () => [],
    JSON,
    Math,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Map,
    Set,
    Error,
    TypeError,
    RangeError,
    encodeURIComponent,
    decodeURIComponent,
    encodeURI,
    decodeURI,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    setTimeout,
    clearTimeout,
  };

  const context = vm.createContext(sandbox);

  // Register Mangayomi's String prototype extensions inside the VM context.
  vm.runInContext(
    `
    String.prototype.substringAfter = function(pattern) {
      const startIndex = this.indexOf(pattern);
      if (startIndex === -1) return this.substring(0);
      return this.substring(startIndex + pattern.length);
    };
    String.prototype.substringAfterLast = function(pattern) {
      return this.split(pattern).pop();
    };
    String.prototype.substringBefore = function(pattern) {
      const endIndex = this.indexOf(pattern);
      if (endIndex === -1) return this.substring(0);
      return this.substring(0, endIndex);
    };
    String.prototype.substringBeforeLast = function(pattern) {
      const endIndex = this.lastIndexOf(pattern);
      if (endIndex === -1) return this.substring(0);
      return this.substring(0, endIndex);
    };
    String.prototype.substringBetween = function(left, right) {
      const index = this.indexOf(left);
      if (index === -1) return "";
      const leftIndex = index + left.length;
      const rightIndex = this.indexOf(right, leftIndex);
      if (rightIndex === -1) return "";
      return this.substring(leftIndex, rightIndex);
    };
    `,
    context,
  );

  return context;
}

/**
 * Evaluate a JS extension file in a QuickJS-equivalent sandbox and extract
 * `mangayomiSources` plus the instantiated `DefaultExtension`.
 */
export function loadJsExtension(code, filePath, runtimeOverrides = {}) {
  const sourceRef = { ...(runtimeOverrides.source || {}) };
  const context = createExtensionSandbox(sourceRef, runtimeOverrides);
  const instrumented = `${code}
;globalThis.__capturedSources = typeof mangayomiSources !== "undefined" ? mangayomiSources : null;
if (Array.isArray(globalThis.__capturedSources) && globalThis.__capturedSources[0]) {
  globalThis.__applySourceMeta(globalThis.__capturedSources[0]);
}
globalThis.__capturedExtension = typeof DefaultExtension !== "undefined" ? new DefaultExtension() : null;
`;
  context.__applySourceMeta = (meta) => {
    for (const [k, v] of Object.entries(meta)) {
      if (sourceRef[k] === undefined) {
        sourceRef[k] = v;
      }
    }
  };
  vm.runInContext(instrumented, context, { filename: filePath });
  return {
    sources: context.__capturedSources,
    extension: context.__capturedExtension,
    context,
  };
}

/**
 * Resolve an icon path to a public URL and local relative path (if local).
 */
export function resolveIconLocation(rootDir, baseUrl, sourceMeta, slug) {
  const rawIcon = (sourceMeta.iconUrl || sourceMeta.icon || "").trim();
  if (/^https?:\/\//i.test(rawIcon)) {
    return { iconUrl: rawIcon, localIconRel: null, exists: true };
  }

  if (rawIcon.length > 0) {
    const cleanRel = rawIcon.replace(/^\.?\//, "").replace(/\\/g, "/");
    const abs = path.join(rootDir, cleanRel);
    return {
      iconUrl: `${baseUrl}/${cleanRel}`,
      localIconRel: cleanRel,
      exists: fs.existsSync(abs),
    };
  }

  const candidates = [
    `javascript/icon/${slug}.png`,
    `javascript/icon/${slug}.webp`,
    `javascript/icon/${slug}.jpg`,
    `javascript/icon/${slug}.jpeg`,
    `icon/${slug}.png`,
    `icon/${slug}.webp`,
  ];
  for (const rel of candidates) {
    if (fs.existsSync(path.join(rootDir, rel))) {
      return {
        iconUrl: `${baseUrl}/${rel}`,
        localIconRel: rel,
        exists: true,
      };
    }
  }

  const fallbackRel = `javascript/icon/${slug}.png`;
  return {
    iconUrl: `${baseUrl}/${fallbackRel}`,
    localIconRel: fallbackRel,
    exists: false,
  };
}

/**
 * Collect and normalize all anime extensions in the repository into Ayomi/Mangayomi Source records.
 */
export function collectAnimeExtensions(rootDir, context) {
  const jsRoot = path.join(rootDir, "javascript", "anime", "src");
  const jsFiles = walkFiles(jsRoot, ".js");
  const records = [];

  for (const absPath of jsFiles) {
    const relPosix = path.relative(rootDir, absPath).replace(/\\/g, "/");
    const slug = path.basename(absPath, ".js");
    const inferredLang = path.basename(path.dirname(absPath)) || "en";
    const code = fs.readFileSync(absPath, "utf8");
    const { sources, extension } = loadJsExtension(code, relPosix);

    if (!Array.isArray(sources) || sources.length === 0) {
      throw new Error(`${relPosix}: missing non-empty "const mangayomiSources = [...]" array`);
    }

    for (const rawMeta of sources) {
      if (!rawMeta || typeof rawMeta !== "object") {
        throw new Error(`${relPosix}: invalid entry inside mangayomiSources`);
      }

      const name = String(rawMeta.name || "").trim();
      const lang = String(rawMeta.lang || inferredLang).trim();
      const baseSiteUrl = String(rawMeta.baseUrl || "").trim();
      const version = String(rawMeta.version || "0.0.1").trim();

      const itemType =
        typeof rawMeta.itemType === "number"
          ? rawMeta.itemType
          : rawMeta.isManga === true
            ? ITEM_TYPE.manga
            : ITEM_TYPE.anime;

      const sourceCodeLanguage =
        typeof rawMeta.sourceCodeLanguage === "number"
          ? rawMeta.sourceCodeLanguage
          : SOURCE_CODE_LANGUAGE.javascript;

      const id =
        Number.isInteger(rawMeta.id) && rawMeta.id > 0
          ? rawMeta.id
          : computeDeterministicId(itemType, lang, name || slug);

      const iconInfo = resolveIconLocation(rootDir, context.baseUrl, rawMeta, slug);
      const sourceCodeUrl = rawMeta.sourceCodeUrl
        ? String(rawMeta.sourceCodeUrl)
        : `${context.baseUrl}/${relPosix}`;

      const entry = {
        id,
        name,
        lang,
        baseUrl: baseSiteUrl,
        apiUrl: String(rawMeta.apiUrl ?? ""),
        iconUrl: iconInfo.iconUrl,
        sourceCodeUrl,
        sourceCodeLanguage,
        itemType,
        isManga: false,
        typeSource: String(rawMeta.typeSource || "single"),
        version,
        versionLast: version,
        appMinVerReq: String(rawMeta.appMinVerReq ?? context.appMinVerReq ?? ""),
        isActive: rawMeta.isActive ?? true,
        isAdded: false,
        isFullData: rawMeta.isFullData ?? false,
        hasCloudflare: rawMeta.hasCloudflare ?? false,
        isNsfw: Boolean(rawMeta.isNsfw ?? false),
        isObsolete: false,
        isLocal: false,
        supportLatest: rawMeta.supportLatest ?? true,
        dateFormat: String(rawMeta.dateFormat ?? ""),
        dateFormatLocale: String(rawMeta.dateFormatLocale ?? ""),
        headers:
          typeof rawMeta.headers === "string"
            ? rawMeta.headers
            : rawMeta.headers
              ? JSON.stringify(rawMeta.headers)
              : "",
        additionalParams: String(rawMeta.additionalParams ?? ""),
        notes: String(rawMeta.notes ?? ""),
      };

      records.push({
        entry,
        meta: {
          relPath: relPosix,
          slug,
          inferredLang,
          iconInfo,
          extension,
          rawMeta,
        },
      });
    }
  }

  records.sort((a, b) => {
    const langCmp = a.entry.lang.localeCompare(b.entry.lang);
    if (langCmp !== 0) return langCmp;
    return a.entry.name.localeCompare(b.entry.name);
  });

  return records;
}

/**
 * Pure-Node RGBA PNG generator (no native image deps) for starter/scaffold icons.
 */
export function createBadgePng(size = 128, bgRgb = [24, 24, 32], accentRgb = [239, 68, 68]) {
  const width = size;
  const height = size;
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  const cx = width / 2;
  const cy = height / 2;
  const radius = width * 0.42;

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      let r = bgRgb[0];
      let g = bgRgb[1];
      let b = bgRgb[2];
      let a = 255;

      // Rounded icon corners
      const cornerR = width * 0.2;
      const ix = Math.max(cornerR - x, 0, x - (width - 1 - cornerR));
      const iy = Math.max(cornerR - y, 0, y - (height - 1 - cornerR));
      if (Math.hypot(ix, iy) > cornerR) {
        a = 0;
      } else if (dist <= radius && dist >= radius * 0.72) {
        r = accentRgb[0];
        g = accentRgb[1];
        b = accentRgb[2];
      } else if (
        // Play triangle inside circle
        dx >= -radius * 0.25 &&
        dx <= radius * 0.35 &&
        Math.abs(dy) <= (radius * 0.35 - dx) * 0.65
      ) {
        r = 255;
        g = 255;
        b = 255;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = crc32(Buffer.concat([typeBuf, data]));
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc >>> 0, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
