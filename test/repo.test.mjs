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
