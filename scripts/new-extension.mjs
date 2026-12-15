import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { fileURLToPath } from "node:url";
import { buildRepository } from "./build-repo.mjs";
import {
  ITEM_TYPE,
  SOURCE_CODE_LANGUAGE,
  computeDeterministicId,
  createBadgePng,
} from "./lib/repo-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--name" && argv[i + 1]) opts.name = argv[++i];
    else if (arg === "--lang" && argv[i + 1]) opts.lang = argv[++i];
    else if (arg === "--url" && argv[i + 1]) opts.url = argv[++i];
    else if (arg === "--slug" && argv[i + 1]) opts.slug = argv[++i];
    else if (arg === "--nsfw") opts.nsfw = true;
    else if (arg === "--no-build") opts.noBuild = true;
  }
  return opts;
}

function toSlug(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function renderExtensionTemplate({ id, name, lang, baseUrl, isNsfw, slug }) {
  return `const mangayomiSources = [
  {
    id: ${id},
    name: ${JSON.stringify(name)},
    lang: ${JSON.stringify(lang)},
    baseUrl: ${JSON.stringify(baseUrl)},
    apiUrl: "",
    iconUrl: "javascript/icon/${slug}.png",
    typeSource: "single",
    itemType: ${ITEM_TYPE.anime},
    sourceCodeLanguage: ${SOURCE_CODE_LANGUAGE.javascript},
    isManga: false,
    version: "0.0.1",
    appMinVerReq: "0.5.0",
    isNsfw: ${Boolean(isNsfw)},
    hasCloudflare: false,
    dateFormat: "",
    dateFormatLocale: "",
    notes: ""
  }
];

class DefaultExtension extends MProvider {
  constructor() {
    super();
    this.client = new Client();
  }

  get supportsLatest() {
    return true;
  }

  getHeaders(url) {
    return {
      Referer: this.source.baseUrl || url || "",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
    };
  }

  async getPopular(page) {
    const res = await this.client.get(\`\${this.source.baseUrl}/popular?page=\${page}\`, this.getHeaders(this.source.baseUrl));
    const doc = new Document(res.body);
    const list = [];

    for (const card of doc.select(".anime-card")) {
      const titleEl = card.selectFirst(".title, a");
      const name = titleEl.text.trim();
      const link = card.selectFirst("a").getHref;
      const imageUrl = card.selectFirst("img").getSrc;
      if (name && link) {
        list.push({ name, link, imageUrl });
      }
    }

    const hasNextPage = doc.selectFirst(".pagination .next").getHref.length > 0;
    return { list, hasNextPage };
  }

  async getLatestUpdates(page) {
    const res = await this.client.get(\`\${this.source.baseUrl}/latest?page=\${page}\`, this.getHeaders(this.source.baseUrl));
    const doc = new Document(res.body);
    const list = [];

    for (const card of doc.select(".anime-card")) {
      const name = card.selectFirst(".title, a").text.trim();
      const link = card.selectFirst("a").getHref;
      const imageUrl = card.selectFirst("img").getSrc;
      if (name && link) {
        list.push({ name, link, imageUrl });
      }
    }

    const hasNextPage = doc.selectFirst(".pagination .next").getHref.length > 0;
    return { list, hasNextPage };
  }

  async search(query, page, filters) {
    const url = \`\${this.source.baseUrl}/search?q=\${encodeURIComponent(query)}&page=\${page}\`;
    const res = await this.client.get(url, this.getHeaders(url));
    const doc = new Document(res.body);
    const list = [];

    for (const card of doc.select(".anime-card")) {
      const name = card.selectFirst(".title, a").text.trim();
      const link = card.selectFirst("a").getHref;
      const imageUrl = card.selectFirst("img").getSrc;
      if (name && link) {
        list.push({ name, link, imageUrl });
      }
    }

    const hasNextPage = doc.selectFirst(".pagination .next").getHref.length > 0;
    return { list, hasNextPage };
  }

  async getDetail(url) {
    const fullUrl = url.startsWith("http") ? url : \`\${this.source.baseUrl}\${url}\`;
    const res = await this.client.get(fullUrl, this.getHeaders(fullUrl));
    const doc = new Document(res.body);

    const name = doc.selectFirst("h1").text.trim();
    const imageUrl = doc.selectFirst(".poster img").getSrc;
    const description = doc.selectFirst(".description").text.trim();
    const genre = doc.select(".genres a").map((el) => el.text.trim()).filter(Boolean);

    const episodes = [];
    for (const epEl of doc.select(".episode-list a")) {
      const epName = epEl.text.trim();
      const epUrl = epEl.getHref;
      if (epName && epUrl) {
        episodes.push({
          name: epName,
          url: epUrl,
          dateUpload: String(Date.now()),
          isFiller: false
        });
      }
    }

    return {
      name,
      link: fullUrl,
      imageUrl,
      description,
      status: 0, // 0: ongoing, 1: completed, 2: hiatus, 3: canceled, 5: unknown
      genre,
      episodes
    };
  }

  async getVideoList(url) {
    const fullUrl = url.startsWith("http") ? url : \`\${this.source.baseUrl}\${url}\`;
    const res = await this.client.get(fullUrl, this.getHeaders(fullUrl));
    const doc = new Document(res.body);

    const videos = [];
    for (const srcEl of doc.select("video source, source")) {
      const streamUrl = srcEl.attr("src");
      if (streamUrl) {
        videos.push({
          url: streamUrl,
          originalUrl: streamUrl,
          quality: srcEl.attr("label") || "Default",
          headers: this.getHeaders(fullUrl)
        });
      }
    }
    return videos;
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let rl;
  try {
    if (!opts.name || !opts.url) {
      rl = readline.createInterface({ input, output });
      if (!opts.name) opts.name = (await rl.question("Extension Name (e.g. AnimeSite): ")).trim();
      if (!opts.lang) opts.lang = (await rl.question("Language code [en]: ")).trim() || "en";
      if (!opts.url) opts.url = (await rl.question("Base URL (https://...): ")).trim();
      if (opts.nsfw === undefined) {
        const ans = (await rl.question("NSFW? (y/N): ")).trim().toLowerCase();
        opts.nsfw = ans === "y" || ans === "yes";
      }
    }
  } finally {
    if (rl) rl.close();
  }

  const name = opts.name;
  const lang = opts.lang || "en";
  const baseUrl = (opts.url || "").replace(/\/+$/, "");
  const slug = opts.slug || toSlug(name);

  if (!name || !baseUrl || !slug) {
    console.error("Usage: npm run new -- --name \"My Anime\" --lang en --url https://example.com");
    process.exit(1);
  }

  const extRel = path.join("javascript", "anime", "src", lang, `${slug}.js`);
  const extAbs = path.join(ROOT_DIR, extRel);
  const iconRel = path.join("javascript", "icon", `${slug}.png`);
  const iconAbs = path.join(ROOT_DIR, iconRel);

  if (fs.existsSync(extAbs)) {
    console.error(`Extension already exists at ${extRel}`);
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(extAbs), { recursive: true });
  fs.mkdirSync(path.dirname(iconAbs), { recursive: true });

  const id = computeDeterministicId(ITEM_TYPE.anime, lang, name);
  const template = renderExtensionTemplate({
    id,
    name,
    lang,
    baseUrl,
    isNsfw: Boolean(opts.nsfw),
    slug,
  });

  fs.writeFileSync(extAbs, template, "utf8");
  if (!fs.existsSync(iconAbs)) {
    fs.writeFileSync(iconAbs, createBadgePng(128));
  }

  console.log(`Created extension: ${extRel}`);
  console.log(`Created icon:      ${iconRel}`);

  if (!opts.noBuild) {
    const built = buildRepository(ROOT_DIR);
    console.log(`Rebuilt repo indexes (${built.count} source(s)).`);
  }
}

main();
