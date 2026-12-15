import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectAnimeExtensions, resolveRepoContext } from "./lib/repo-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out-dir" && argv[i + 1]) {
      opts.outDir = argv[++i];
    } else if (arg === "--branch" && argv[i + 1]) {
      opts.branch = argv[++i];
    } else if (arg === "--base-url" && argv[i + 1]) {
      opts.baseUrl = argv[++i];
    } else if (arg === "--owner" && argv[i + 1]) {
      opts.owner = argv[++i];
    } else if (arg === "--repo" && argv[i + 1]) {
      opts.repo = argv[++i];
    } else if (arg === "--copy-assets") {
      opts.copyAssets = true;
    }
  }
  return opts;
}

export function buildRepository(rootDir = ROOT_DIR, cliOptions = {}) {
  const context = resolveRepoContext(rootDir, cliOptions);
  const outDir = path.resolve(rootDir, cliOptions.outDir || ".");
  const isSeparateOutDir = outDir !== rootDir;

  const records = collectAnimeExtensions(rootDir, context);
  const sourcesPayload = records.map((r) => r.entry);

  fs.mkdirSync(outDir, { recursive: true });

  const prettyJson = JSON.stringify(sourcesPayload, null, 2) + "\n";
  const minJson = JSON.stringify(sourcesPayload);
  const repoMetadata =
    JSON.stringify(
      {
        meta: {
          name: context.name,
          website: context.website,
        },
      },
      null,
      2,
    ) + "\n";

  // Write Mangayomi & Tachiyomi/Aniyomi-compatible index files.
  // Keep repo.json free of `index_v2` so native JS sources are not redirected
  // to Mihon's APK NetworkExtensionStore parser in Ayomi/Mangayomi.
  fs.writeFileSync(path.join(outDir, "anime_index.json"), prettyJson, "utf8");
  fs.writeFileSync(path.join(outDir, "index.json"), prettyJson, "utf8");
  fs.writeFileSync(path.join(outDir, "index.min.json"), minJson, "utf8");
  fs.writeFileSync(path.join(outDir, "repo.json"), repoMetadata, "utf8");

  if (isSeparateOutDir || cliOptions.copyAssets) {
    const jsSrc = path.join(rootDir, "javascript");
    if (fs.existsSync(jsSrc)) {
      fs.cpSync(jsSrc, path.join(outDir, "javascript"), { recursive: true });
    }
    const dartSrc = path.join(rootDir, "dart");
    if (fs.existsSync(dartSrc)) {
      fs.cpSync(dartSrc, path.join(outDir, "dart"), { recursive: true });
    }
    const webIndex = path.join(rootDir, "web", "index.html");
    if (fs.existsSync(webIndex)) {
      fs.copyFileSync(webIndex, path.join(outDir, "index.html"));
    }
    fs.writeFileSync(
      path.join(outDir, "repo.config.json"),
      JSON.stringify(
        {
          name: context.name,
          shortName: context.shortName,
          description: context.description,
          owner: context.owner,
          repo: context.repo,
          defaultBranch: context.branch,
          website: context.website,
          sourceRepoUrl: context.sourceRepoUrl,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
  }

  return {
    context,
    outDir,
    count: sourcesPayload.length,
    sources: sourcesPayload,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  const result = buildRepository(ROOT_DIR, options);
  console.log(
    `Built ${result.count} anime extension(s) into ${path.relative(ROOT_DIR, result.outDir) || "."} (baseUrl: ${result.context.baseUrl})`,
  );
}
