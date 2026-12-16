import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildRepository } from "../scripts/build-repo.mjs";
import {
  ITEM_TYPE,
  SOURCE_CODE_LANGUAGE,
  computeDeterministicId,
  loadJsExtension,
} from "../scripts/lib/repo-core.mjs";
import { validateRepository } from "../scripts/validate-extensions.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

test("deterministic IDs are positive 31-bit integers and repeatable", () => {
  const id1 = computeDeterministicId(ITEM_TYPE.anime, "en", "Sample Source");
  const id2 = computeDeterministicId(ITEM_TYPE.anime, "en", "Sample Source");
  const idOther = computeDeterministicId(ITEM_TYPE.anime, "ja", "Sample Source");

  assert.equal(id1, id2);
  assert.notEqual(id1, idOther);
  assert.ok(Number.isInteger(id1) && id1 > 0 && id1 <= 0x7fffffff);
});

test("repository validation succeeds for all checked-in extensions", () => {
  const result = validateRepository(ROOT_DIR);
  assert.equal(result.ok, true, result.errors.join("\n"));
  assert.ok(result.count >= 1);
});

test("buildRepository emits compatible anime_index.json, index.json, index.min.json, and repo.json", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ayomi-ext-build-"));
  try {
    const built = buildRepository(ROOT_DIR, {
      outDir: tmpDir,
      owner: "TestOwner",
      repo: "test-ayomi-repo",
      branch: "repo",
    });

    assert.ok(built.count >= 1);
    for (const file of [
      "anime_index.json",
      "index.json",
      "index.min.json",
      "repo.json",
      "index.html",
    ]) {
      assert.equal(fs.existsSync(path.join(tmpDir, file)), true, `missing ${file}`);
    }

    const animeIndex = JSON.parse(
      fs.readFileSync(path.join(tmpDir, "anime_index.json"), "utf8"),
    );
    const minIndex = JSON.parse(
      fs.readFileSync(path.join(tmpDir, "index.min.json"), "utf8"),
    );
    assert.deepEqual(animeIndex, minIndex);

    const first = animeIndex[0];
    assert.equal(first.itemType, ITEM_TYPE.anime);
    assert.equal(first.sourceCodeLanguage, SOURCE_CODE_LANGUAGE.javascript);
    assert.equal(first.isManga, false);
    assert.ok(
      first.sourceCodeUrl.startsWith(
        "https://raw.githubusercontent.com/TestOwner/test-ayomi-repo/repo/",
      ),
    );
    assert.ok(
      first.iconUrl.startsWith(
        "https://raw.githubusercontent.com/TestOwner/test-ayomi-repo/repo/",
      ),
    );

    const repoJson = JSON.parse(
      fs.readFileSync(path.join(tmpDir, "repo.json"), "utf8"),
    );
    assert.ok(repoJson.meta?.name);
    assert.equal(repoJson.index_v2, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("template_anime.js executes scraping lifecycle cleanly in sandbox", async () => {
  const extPath = path.join(ROOT_DIR, "javascript", "anime", "src", "en", "template_anime.js");
  const code = fs.readFileSync(extPath, "utf8");

  const makeMockEl = ({ text = "", href = "", src = "", label = "" } = {}) => ({
    text,
    getHref: href,
    getSrc: src,
    attr: (name) => (name === "src" ? src : name === "href" ? href : name === "label" ? label : ""),
    selectFirst: (sel) => {
      if (sel.includes("a")) return makeMockEl({ text, href });
      if (sel.includes("img")) return makeMockEl({ src });
      return makeMockEl({ text, href, src });
    },
    select: () => [],
  });

  class MockDocument {
    constructor(html) {
      this.html = html;
    }
    select(selector) {
      if (selector === ".anime-card") {
        return [makeMockEl({ text: "Demo Show", href: "/anime/demo", src: "/cover.jpg" })];
      }
      if (selector === ".genres a") {
        return [makeMockEl({ text: "Action" }), makeMockEl({ text: "Sci-Fi" })];
      }
      if (selector === ".episode-list a") {
        return [makeMockEl({ text: "Episode 1", href: "/watch/demo-1" })];
      }
      if (selector === "video source, source") {
        return [makeMockEl({ src: "https://cdn.example.com/demo-1080p.mp4", label: "1080p" })];
      }
      return [];
    }
    selectFirst(selector) {
      if (selector === "h1") return makeMockEl({ text: "Demo Show" });
      if (selector === ".poster img") return makeMockEl({ src: "https://example.com/cover.jpg" });
      if (selector === ".description") return makeMockEl({ text: "Demo description" });
      if (selector === ".status") return makeMockEl({ text: "Ongoing" });
      if (selector === ".pagination .next") return makeMockEl({ href: "/popular?page=2" });
      return makeMockEl();
    }
  }

  const requestedUrls = [];
  const { extension } = loadJsExtension(code, "template_anime.js", {
    Document: MockDocument,
    http: async (_method, url) => {
      requestedUrls.push(url);
      return { statusCode: 200, body: "<html></html>", headers: {} };
    },
  });

  assert.equal(extension.supportsLatest, true);

  const popular = await extension.getPopular(1);
  assert.equal(popular.hasNextPage, true);
  assert.equal(popular.list.length, 1);
  assert.equal(popular.list[0].name, "Demo Show");
  assert.equal(popular.list[0].link, "https://example.com/anime/demo");

  const detail = await extension.getDetail("/anime/demo");
  assert.equal(detail.name, "Demo Show");
  assert.equal(detail.status, 0);
  assert.deepEqual(detail.genre, ["Action", "Sci-Fi"]);
  assert.equal(detail.episodes.length, 1);
  assert.equal(detail.episodes[0].url, "https://example.com/watch/demo-1");

  const videos = await extension.getVideoList("/watch/demo-1");
  assert.equal(videos.length, 1);
  assert.equal(videos[0].url, "https://cdn.example.com/demo-1080p.mp4");
  assert.equal(videos[0].originalUrl, "https://cdn.example.com/demo-1080p.mp4");
  assert.equal(videos[0].quality, "1080p");

  assert.ok(requestedUrls.length >= 3);
});

test("popjav.js parses listings, detail metadata, and packed embed servers cleanly", async () => {
  const popjavPath = path.join(ROOT_DIR, "javascript", "anime", "src", "all", "popjav.js");
  const code = fs.readFileSync(popjavPath, "utf8");

  const decodeAttr = (s = "") => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"');
  const parseAttr = (tag, attr) => {
    const m = tag.match(new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
    return decodeAttr((m && (m[1] ?? m[2])) || "");
  };
  const makeEl = (html = "") => {
    const open = (html.match(/^<[^>]+>/) || [""])[0];
    return {
      text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
      className: parseAttr(open, "class"),
      getHref: parseAttr(open, "href"),
      getSrc: parseAttr(open, "src") || parseAttr(open, "data-src"),
      attr: (name) => parseAttr(open, name),
      selectFirst(sel) {
        return this.select(sel)[0] || makeEl("");
      },
      select(sel) {
        if (sel === ".post-list-image img, img") {
          const m = html.match(/<img\b[^>]*>/i);
          return m ? [makeEl(m[0])] : [];
        }
        if (sel === "span") {
          const spans = [...html.matchAll(/<span\b[^>]*>[\s\S]*?<\/span>/gi)];
          return spans.length ? [makeEl(spans[spans.length - 1][0])] : [];
        }
        return [];
      },
    };
  };

  class MockPopJavDoc {
    constructor(html) {
      this.html = String(html || "");
    }
    selectFirst(sel) {
      return this.select(sel)[0] || makeEl("");
    }
    select(sel) {
      if (sel === ".post-list a") {
        const box = this.html.match(/<div class="post-list">([\s\S]*?)<\/div>\s*<div class="wp-pagenavi"/i);
        if (!box) return [];
        return [...box[1].matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)].map((m) => makeEl(m[0]));
      }
      if (sel === "a.nextpostslink, a[rel=next]") {
        const m = this.html.match(/<a\b[^>]*rel=["']next["'][^>]*>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#post-data h1" || sel === "h1") {
        const m = this.html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#player #iframe img, #iframe img") {
        const m = this.html.match(/<div id="iframe">([\s\S]*?)<\/div>/i);
        const img = m && m[1].match(/<img\b[^>]*>/i);
        return img ? [makeEl(img[0])] : [];
      }
      if (sel === ".fav-toggle") {
        const m = this.html.match(/<a[^>]*class="fav-toggle"[^>]*>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#post-content") {
        const m = this.html.match(/<div id="post-content">[\s\S]*?<\/div>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#post-duration") {
        const m = this.html.match(/<div id="post-duration">[\s\S]*?<\/div>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#post-tag a") {
        const box = this.html.match(/<div id="post-tag">([\s\S]*?)<\/div>/i);
        return box ? [...box[1].matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)].map((m) => makeEl(m[0])) : [];
      }
      if (sel === "#server > div[id]") {
        const box = this.html.match(/<div id="server">([\s\S]*?)<\/div>\s*<div id="download"/i);
        return box ? [...box[1].matchAll(/<div id="[^"]+"[^>]*>[\s\S]*?<\/div>/gi)].map((m) => makeEl(m[0])) : [];
      }
      if (sel === "#e1 span") {
        const box = this.html.match(/<div id="e1"[^>]*>([\s\S]*?)<\/div>/i);
        return box ? [...box[1].matchAll(/<span\b[^>]*>[\s\S]*?<\/span>/gi)].map((m) => makeEl(m[0])) : [];
      }
      return [];
    }
  }

  const listHtml = `
    <div class="post-list">
      <a href="https://popjav.in/censored/pp-demo-001/"><div class="post-list-image"><img src="https://img.example.com/demo1.jpg" alt="DEMO-001" /><div class="post-list-duration">120min.</div></div><span>DEMO-001 Sample Title</span></a>
    </div>
    <div class="wp-pagenavi"><a class="nextpostslink" rel="next" href="https://popjav.in/search/%20/page/2/">›</a></div>
  `;

  // Simple Dean Edwards payload defining e1s1 with LuluStream embed
  const packedPostScript = `eval(function(p,a,c,k,e,d){while(c--){if(k[c]){p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c])}}return p}('0 1=\\'<2 3="4://5.6/e/7"></2>\\';',8,8,'var|e1s1|iframe|src|https|lplaygo|com|abc123'.split('|'),0,{}))`;
  const detailHtml = `
    <div id="post-data">
      <div id="player"><div id="iframe"><img src="https://img.example.com/demo1.jpg" /></div></div>
      <div id="episode"><div class="tab"><span class="e1s1">1</span></div></div>
      <div id="server"><div id="e1" class="tab"><span class="e1s1">LU</span></div></div>
      <div id="download"></div>
      <script>${packedPostScript}</script>
      <h1>DEMO-001 Sample Title</h1>
      <div id="post-content">Sample synopsis</div>
      <div id="post-duration">120min.</div>
      <div id="post-tag"><a href="https://popjav.in/censored/">CENSORED</a><a href="https://popjav.in/models/demo-model/">Demo Model</a></div>
    </div>
  `;
  const luluEmbedHtml = `<script>eval(function(p,a,c,k,e,d){while(c--){if(k[c]){p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c])}}return p}('0:[{1:"2://3.4/5.6"}];',7,7,'sources|file|https|cdn.example|org|master|m3u8'.split('|'),0,{}))</script>`;
  const masterM3u8 = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720\nhttps://cdn.example.org/720p/index.m3u8\n`;

  const requested = [];
  const { sources, extension } = loadJsExtension(code, "popjav.js", {
    Document: MockPopJavDoc,
    http: async (_method, url) => {
      requested.push(url);
      if (url.includes("/censored/pp-demo-001/")) return { statusCode: 200, body: detailHtml, headers: {}, request: { url } };
      if (url.includes("lplaygo.com")) return { statusCode: 200, body: luluEmbedHtml, headers: {}, request: { url: "https://luplaylu.com/e/abc123" } };
      if (url.includes("master.m3u8")) return { statusCode: 200, body: masterM3u8, headers: {}, request: { url } };
      return { statusCode: 200, body: listHtml, headers: {}, request: { url } };
    },
  });

  assert.equal(sources[0].isNsfw, true);
  assert.equal(sources[0].itemType, ITEM_TYPE.anime);
  assert.equal(sources[0].lang, "all");

  const searchRes = await extension.search("demo", 1, []);
  assert.equal(searchRes.list.length, 1);
  assert.equal(searchRes.hasNextPage, true);
  assert.ok(requested.some((u) => u.includes("/search/demo/")));

  const detail = await extension.getDetail("https://popjav.in/censored/pp-demo-001/");
  assert.equal(detail.name, "DEMO-001 Sample Title");
  assert.equal(detail.author, "Demo Model");
  assert.deepEqual([...detail.genre], ["CENSORED"]);
  assert.equal(detail.episodes.length, 1);

  const videos = await extension.getVideoList(detail.episodes[0].url);
  assert.equal(videos.length, 1);
  assert.equal(videos[0].url, "https://cdn.example.org/720p/index.m3u8");
  assert.equal(videos[0].quality, "LU (LuluStream) - 720p");
});

test("popjav.js resolves VsEmbed (VS) AES tracking and EmbedOrigin (SO) servers in parallel", async () => {
  const popjavPath = path.join(ROOT_DIR, "javascript", "anime", "src", "all", "popjav.js");
  const code = fs.readFileSync(popjavPath, "utf8");

  class MinimalDoc {
    constructor(html) { this.html = String(html || ""); }
    selectFirst(sel) {
      if (sel === "#iframe iframe") return { attr: () => "" };
      return { text: "", getHref: "", getSrc: "", attr: () => "" };
    }
    select(sel) {
      if (sel === "#e1 span") {
        return [
          { className: "e1s1", text: "SO", attr: () => "e1s1" },
          { className: "e1s2", text: "VS", attr: () => "e1s2" },
        ];
      }
      return [];
    }
  }

  const packedPost = `eval(function(p,a,c,k,e,d){while(c--){if(k[c]){p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c])}}return p}('0 1=\\'<2 3="4://5.6/e/7"></2>\\';0 8=\\'<2 3="4://9.a/7"></2>\\';',11,11,'var|e1s1|iframe|src|https|embedorigin|cc|abc123|e1s2|vsembed|com'.split('|'),0,{}))`;
  const postHtml = `<script>${packedPost}</script>`;

  const soInitialHtml = `<script id="so-play" type="application/json">${JSON.stringify({ data: { file_code: "abc123", ad: "tok123", hls: "", mp4: "" } })}</script>`;
  const soStep2Html = `<script id="so-play" type="application/json">${JSON.stringify({ data: { file_code: "abc123", hls: "https://cdn.so.example/master.m3u8", mp4: "" } })}</script>`;

  // Pre-seed extension instance to compute a matching encrypted x-tracking payload using its own AES helper
  const seed = loadJsExtension(code, "popjav.js", { Document: MinimalDoc }).extension;
  const expectedTrackingJson = JSON.stringify({
    stream: {
      hls: "https://cdn.vs.example/play/master.txt",
      tiktok: "https://vsembed.com/e/tok/master.txt",
    },
  });
  const encryptedHeader = seed._aesCbcEncryptHex(
    expectedTrackingJson,
    seed._vsKeyHex(),
    seed._vsIvHex("vsembed.com"),
  );

  const { extension } = loadJsExtension(code, "popjav.js", {
    Document: MinimalDoc,
    http: async (_method, url) => {
      if (url.includes("embedorigin.cc/e/abc123?ref=")) {
        return { statusCode: 200, body: soStep2Html, headers: {}, request: { url } };
      }
      if (url.includes("embedorigin.cc/e/abc123")) {
        return { statusCode: 200, body: soInitialHtml, headers: {}, request: { url } };
      }
      if (url.includes("vsembed.com/api/stream/tracking")) {
        return { statusCode: 204, body: "", headers: { "X-Tracking": encryptedHeader }, request: { url } };
      }
      return { statusCode: 200, body: postHtml, headers: {}, request: { url } };
    },
  });

  const videos = await extension.getVideoList("https://popjav.in/censored/pp-demo/#ep=e1");
  assert.equal(videos.length, 3);
  assert.equal(videos[0].quality, "SO (EmbedOrigin) - HLS");
  assert.equal(videos[0].url, "https://cdn.so.example/master.m3u8");
  assert.equal(videos[0].headers.Origin, undefined);
  assert.equal(videos[0].headers.Referer, undefined);
  assert.equal(videos[1].quality, "VS (VsEmbed) - HLS");
  assert.equal(videos[1].url, "https://cdn.vs.example/play/master.txt");
  assert.equal(videos[2].quality, "VS (VsEmbed) - Mirror");
});

test("popjav.js prefers VidHide hls2/hls3 over TikTok hls4 and skips StreamTape when fast mirrors succeed", async () => {
  const popjavPath = path.join(ROOT_DIR, "javascript", "anime", "src", "all", "popjav.js");
  const code = fs.readFileSync(popjavPath, "utf8");

  class VidHideDoc {
    constructor(html) { this.html = String(html || ""); }
    selectFirst() { return { text: "", getHref: "", getSrc: "", attr: () => "" }; }
    select(sel) {
      if (sel === "#e1 span") {
        return [
          { className: "e1s1", text: "EV", attr: () => "e1s1" },
          { className: "e1s2", text: "ST", attr: () => "e1s2" },
        ];
      }
      return [];
    }
  }

  const packedPost = `eval(function(p,a,c,k,e,d){while(c--){if(k[c]){p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c])}}return p}('0 1=\\'<2 3="4://5.6/v/7"></2>\\';0 8=\\'<2 3="4://9.a/e/7"></2>\\';',11,11,'var|e1s1|iframe|src|https|minochinos|com|vid123|e1s2|streamtape|com'.split('|'),0,{}))`;
  const postHtml = `<script>${packedPost}</script>`;

  const vidHideHtml = `<script>var links = ${JSON.stringify({
    hls4: "/stream/tt-tok/master.m3u8",
    hls3: "https://cdn.smartcheckout.shop/vid123/master.txt",
    hls2: "https://cdn.acek-cdn.com/hls2/vid123/master.m3u8",
  })};</script>`;
  const hls2Master = [
    "#EXTM3U",
    '#EXT-X-STREAM-INF:BANDWIDTH=489437,RESOLUTION=852x480',
    "index-480.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=1090668,RESOLUTION=1280x720',
    "index-720.m3u8",
    '#EXT-X-STREAM-INF:BANDWIDTH=2769826,RESOLUTION=1920x1080',
    "index-1080.m3u8",
  ].join("\n");

  const requested = [];
  const proxiedUrls = [];
  const { extension } = loadJsExtension(code, "popjav.js", {
    Document: VidHideDoc,
    createHlsProxyUrl: async (targetUrl) => {
      proxiedUrls.push(targetUrl);
      return `http://127.0.0.1:9999/tok/playlist.m3u8?u=${encodeURIComponent(targetUrl)}`;
    },
    http: async (_method, url) => {
      requested.push(url);
      if (url.includes("minochinos.com/v/vid123")) {
        return { statusCode: 200, body: vidHideHtml, headers: {}, request: { url: "https://callistanise.com/v/vid123" } };
      }
      if (url.includes("cdn.acek-cdn.com/hls2/vid123/master.m3u8")) {
        return { statusCode: 200, body: hls2Master, headers: {}, request: { url } };
      }
      return { statusCode: 200, body: postHtml, headers: {}, request: { url } };
    },
  });

  const videos = await extension.getVideoList("https://popjav.in/fc2/pp-demo/#ep=e1");
  assert.ok(!requested.some((u) => u.includes("streamtape.com")), "StreamTape should be skipped when Wave 1 succeeds");
  assert.ok(proxiedUrls.includes("https://cdn.smartcheckout.shop/vid123/master.txt"));
  assert.deepEqual(
    [...videos.map((v) => v.quality)],
    [
      "EV (VidHide) - Auto",
      "EV (VidHide) - 1080p",
      "EV (VidHide) - 720p",
      "EV (VidHide) - 480p",
      "EV (VidHide) - Alt",
      "EV (VidHide) - Mirror",
    ],
  );
  assert.equal(videos[0].url, "https://cdn.acek-cdn.com/hls2/vid123/master.m3u8");
  assert.equal(videos[1].url, "https://cdn.acek-cdn.com/hls2/vid123/index-1080.m3u8");
  assert.match(videos[4].url, /^http:\/\/127\.0\.0\.1:9999\//);
  assert.equal(videos[5].originalUrl, "https://callistanise.com/stream/tt-tok/master.m3u8");
});

test("popjav.js skips failing HTTP 502 VidHide hls2 mirror and promotes working hls3 Alt", async () => {
  const popjavPath = path.join(ROOT_DIR, "javascript", "anime", "src", "all", "popjav.js");
  const code = fs.readFileSync(popjavPath, "utf8");

  class VidHide502Doc {
    selectFirst() { return { text: "", getHref: "", getSrc: "", attr: () => "" }; }
    select(sel) {
      if (sel === "#e1 span") return [{ className: "e1s1", text: "EV", attr: () => "e1s1" }];
      return [];
    }
  }

  const packedPost = `eval(function(p,a,c,k,e,d){while(c--){if(k[c]){p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c])}}return p}('0 1=\\'<2 3="4://5.6/v/7"></2>\\';',8,8,'var|e1s1|iframe|src|https|minochinos|com|vid502'.split('|'),0,{}))`;
  const postHtml = `<script>${packedPost}</script>`;
  const vidHideHtml = `<script>var links = ${JSON.stringify({
    hls4: "/stream/tt-502/master.m3u8",
    hls3: "https://cdn.smartcheckout.shop/vid502/master.txt",
    hls2: "https://cdn.acek-cdn.com/hls2/vid502/master.m3u8",
  })};</script>`;

  const { extension } = loadJsExtension(code, "popjav.js", {
    Document: VidHide502Doc,
    createHlsProxyUrl: async (targetUrl) => `http://127.0.0.1:9999/tok/playlist.m3u8?u=${encodeURIComponent(targetUrl)}`,
    http: async (_method, url) => {
      if (url.includes("minochinos.com/v/vid502")) {
        return { statusCode: 200, body: vidHideHtml, headers: {}, request: { url: "https://callistanise.com/v/vid502" } };
      }
      if (url.includes("cdn.acek-cdn.com/hls2/vid502/master.m3u8")) {
        return { statusCode: 502, body: "502 Bad Gateway", headers: {}, request: { url } };
      }
      if (url.includes("cdn.smartcheckout.shop/vid502/master.txt")) {
        return { statusCode: 200, body: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nindex.txt\n", headers: {}, request: { url } };
      }
      return { statusCode: 200, body: postHtml, headers: {}, request: { url } };
    },
  });

  const videos = await extension.getVideoList("https://popjav.in/fc2/pp-502/#ep=e1");
  assert.deepEqual(
    [...videos.map((v) => v.quality)],
    ["EV (VidHide) Alt - Auto", "EV (VidHide) - Mirror"],
  );
  assert.ok(!videos.some((v) => v.originalUrl.includes("acek-cdn.com")), "Dead 502 hls2 URL should not be emitted");
  assert.equal(videos[0].originalUrl, "https://cdn.smartcheckout.shop/vid502/master.txt");
});

test("popjav.js optionally translates Japanese listings and detail metadata to English with caching and fallback", async () => {
  const popjavPath = path.join(ROOT_DIR, "javascript", "anime", "src", "all", "popjav.js");
  const code = fs.readFileSync(popjavPath, "utf8");

  const decodeAttr = (s = "") => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"');
  const parseAttr = (tag, attr) => {
    const m = tag.match(new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
    return decodeAttr((m && (m[1] ?? m[2])) || "");
  };
  const makeEl = (html = "") => {
    const open = (html.match(/^<[^>]+>/) || [""])[0];
    return {
      text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
      className: parseAttr(open, "class"),
      getHref: parseAttr(open, "href"),
      getSrc: parseAttr(open, "src") || parseAttr(open, "data-src"),
      attr: (name) => parseAttr(open, name),
      selectFirst(sel) {
        return this.select(sel)[0] || makeEl("");
      },
      select(sel) {
        if (sel === ".post-list-image img, img") {
          const m = html.match(/<img\b[^>]*>/i);
          return m ? [makeEl(m[0])] : [];
        }
        if (sel === "span") {
          const spans = [...html.matchAll(/<span\b[^>]*>[\s\S]*?<\/span>/gi)];
          return spans.length ? [makeEl(spans[spans.length - 1][0])] : [];
        }
        return [];
      },
    };
  };

  class TranslatePopJavDoc {
    constructor(html) {
      this.html = String(html || "");
    }
    selectFirst(sel) {
      return this.select(sel)[0] || makeEl("");
    }
    select(sel) {
      if (sel === ".post-list a") {
        const box = this.html.match(/<div class="post-list">([\s\S]*?)<\/div>\s*<div class="wp-pagenavi"/i);
        return box ? [...box[1].matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)].map((m) => makeEl(m[0])) : [];
      }
      if (sel === "a.nextpostslink, a[rel=next]") {
        const m = this.html.match(/<a\b[^>]*rel=["']next["'][^>]*>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#post-data h1" || sel === "h1") {
        const m = this.html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#player #iframe img, #iframe img") {
        const m = this.html.match(/<div id="iframe">([\s\S]*?)<\/div>/i);
        const img = m && m[1].match(/<img\b[^>]*>/i);
        return img ? [makeEl(img[0])] : [];
      }
      if (sel === "#post-content") {
        const m = this.html.match(/<div id="post-content">[\s\S]*?<\/div>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#post-duration") {
        const m = this.html.match(/<div id="post-duration">[\s\S]*?<\/div>/i);
        return m ? [makeEl(m[0])] : [];
      }
      if (sel === "#post-tag a") {
        const box = this.html.match(/<div id="post-tag">([\s\S]*?)<\/div>/i);
        return box ? [...box[1].matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/gi)].map((m) => makeEl(m[0])) : [];
      }
      if (sel === "#server > div[id]") {
        const box = this.html.match(/<div id="server">([\s\S]*?)<\/div>\s*<div id="download"/i);
        return box ? [...box[1].matchAll(/<div id="[^"]+"[^>]*>[\s\S]*?<\/div>/gi)].map((m) => makeEl(m[0])) : [];
      }
      return [];
    }
  }

  const listHtml = `
    <div class="post-list">
      <a href="https://popjav.in/censored/ssis-123/"><div class="post-list-image"><img src="https://img.example.com/1.jpg" /></div><span>SSIS-123 美しい夜の物語</span></a>
      <a href="https://popjav.in/fc2/fc2-999/"><div class="post-list-image"><img src="https://img.example.com/2.jpg" /></div><span>FC2-PPV-999999 素人限定配信</span></a>
      <a href="https://popjav.in/censored/demo-001/"><div class="post-list-image"><img src="https://img.example.com/3.jpg" /></div><span>DEMO-001 English Only Title</span></a>
    </div>
    <div class="wp-pagenavi"></div>
  `;

  const detailHtml = `
    <div id="post-data">
      <div id="player"><div id="iframe"><img src="https://img.example.com/1.jpg" /></div></div>
      <div id="server"><div id="e1" class="tab"></div></div>
      <div id="download"></div>
      <h1>SSIS-123 美しい夜の物語</h1>
      <div id="post-content">日本語のあらすじ説明文です。</div>
      <div id="post-duration">120分</div>
      <div id="post-tag"><a href="https://popjav.in/models/actress/">三上悠亜</a><a href="https://popjav.in/tag/drama/">ドラマ</a><a href="https://popjav.in/censored/">HD</a></div>
    </div>
  `;

  const dictionary = {
    "美しい夜の物語": "Story of a Beautiful Night",
    "素人限定配信": "Amateur Exclusive Stream",
    "日本語のあらすじ説明文です。": "This is a Japanese synopsis.",
    "120分": "120 min",
    "三上悠亜": "Yua Mikami",
    "ドラマ": "Drama",
  };

  // 1. Option exists and defaults to false; disabled state sends no translation requests
  const offTranslateCalls = [];
  const offExt = loadJsExtension(code, "popjav.js", {
    Document: TranslatePopJavDoc,
    http: async (_method, url) => {
      if (url.includes("translate.googleapis.com")) {
        offTranslateCalls.push(url);
        return { statusCode: 500, body: "" };
      }
      return { statusCode: 200, body: url.includes("/ssis-123/") ? detailHtml : listHtml };
    },
  }).extension;

  const prefs = [...offExt.getSourcePreferences()];
  const translatePref = prefs.find((p) => p.key === "translate_to_english");
  assert.ok(translatePref, "translate_to_english preference should be exposed");
  assert.equal(translatePref.switchPreferenceCompat.value, false);

  const offPopular = await offExt.getPopular(1);
  assert.equal(offPopular.list[0].name, "SSIS-123 美しい夜の物語");
  assert.equal(offTranslateCalls.length, 0);

  // 2. Enabled translation translates Japanese fields cleanly, preserves codes, skips English, and caches hits
  const translateCalls = [];
  const enabledExt = loadJsExtension(code, "popjav.js", {
    Document: TranslatePopJavDoc,
    preferences: { translate_to_english: true },
    http: async (_method, url) => {
      if (url.includes("translate.googleapis.com")) {
        const qMatch = url.match(/[?&]q=([^&]+)/);
        const decoded = decodeURIComponent((qMatch && qMatch[1]) || "");
        translateCalls.push(decoded);
        const parts = decoded.split("\n");
        const segments = parts.map((part, idx) => [
          (dictionary[part] || part) + (idx < parts.length - 1 ? "\n" : ""),
          part,
        ]);
        return { statusCode: 200, body: JSON.stringify([segments]) };
      }
      return { statusCode: 200, body: url.includes("/ssis-123/") ? detailHtml : listHtml };
    },
  }).extension;

  const popRes = await enabledExt.getPopular(1);
  assert.equal(popRes.list[0].name, "SSIS-123 Story of a Beautiful Night");
  assert.equal(popRes.list[1].name, "FC2-PPV-999999 Amateur Exclusive Stream");
  assert.equal(popRes.list[2].name, "DEMO-001 English Only Title");
  assert.equal(translateCalls.length, 1, "Listing should batch unique Japanese titles into one request");

  // Repeated getLatestUpdates with the same titles must hit the cache with zero new requests
  const latestRes = await enabledExt.getLatestUpdates(1);
  assert.equal(latestRes.list[0].name, "SSIS-123 Story of a Beautiful Night");
  assert.equal(translateCalls.length, 1);

  const detailRes = await enabledExt.getDetail("https://popjav.in/censored/ssis-123/");
  assert.equal(detailRes.name, "SSIS-123 Story of a Beautiful Night");
  assert.equal(detailRes.description, "This is a Japanese synopsis.\n\nDuration: 120 min");
  assert.equal(detailRes.author, "Yua Mikami");
  assert.deepEqual([...detailRes.genre], ["Drama", "HD"]);
  assert.equal(detailRes.episodes.length, 1);

  // 3. Batch newline mismatch falls back to per-item translation; network failures fall back to originals
  let mismatchCount = 0;
  const fallbackExt = loadJsExtension(code, "popjav.js", {
    Document: TranslatePopJavDoc,
    preferences: { translate_to_english: true },
    http: async (_method, url) => {
      if (url.includes("translate.googleapis.com")) {
        const qMatch = url.match(/[?&]q=([^&]+)/);
        const decoded = decodeURIComponent((qMatch && qMatch[1]) || "");
        if (decoded.includes("\n")) {
          mismatchCount++;
          // Simulate merged/single-line batch output mismatching input count
          return { statusCode: 200, body: JSON.stringify([[["Corrupted merged line"]]]) };
        }
        return {
          statusCode: 200,
          body: JSON.stringify([[[dictionary[decoded] || decoded, decoded]]]),
        };
      }
      return { statusCode: 200, body: listHtml };
    },
  }).extension;

  const fallbackRes = await fallbackExt.search("test", 1, []);
  assert.equal(mismatchCount, 1);
  assert.equal(fallbackRes.list[0].name, "SSIS-123 Story of a Beautiful Night");
  assert.equal(fallbackRes.list[1].name, "FC2-PPV-999999 Amateur Exclusive Stream");

  const offlineExt = loadJsExtension(code, "popjav.js", {
    Document: TranslatePopJavDoc,
    preferences: { translate_to_english: "true" },
    http: async (_method, url) => {
      if (url.includes("translate.googleapis.com")) {
        throw new Error("Offline");
      }
      return { statusCode: 200, body: listHtml };
    },
  }).extension;

  const offlineRes = await offlineExt.getPopular(1);
  assert.equal(offlineRes.list[0].name, "SSIS-123 美しい夜の物語");
  assert.equal(offlineRes.list[1].name, "FC2-PPV-999999 素人限定配信");
});
