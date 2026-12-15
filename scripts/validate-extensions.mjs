import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ITEM_TYPE,
  REQUIRED_JS_METHODS,
  collectAnimeExtensions,
  resolveRepoContext,
} from "./lib/repo-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/;

export function validateRepository(rootDir = ROOT_DIR) {
  const context = resolveRepoContext(rootDir);
  const records = collectAnimeExtensions(rootDir, context);
  const errors = [];
  const warnings = [];
  const seenIds = new Map();
  const seenKeys = new Map();

  if (records.length === 0) {
    errors.push("No extensions found under javascript/anime/src/");
  }

  for (const { entry, meta } of records) {
    const label = `${meta.relPath} (${entry.name || "unnamed"})`;

    if (!entry.name) {
      errors.push(`${label}: "name" must be a non-empty string`);
    }
    if (!entry.lang || !LANG_RE.test(entry.lang)) {
      errors.push(`${label}: invalid "lang" value "${entry.lang}" (expected e.g. "en", "ja", "all")`);
    }
    if (!entry.baseUrl || !/^https?:\/\//i.test(entry.baseUrl)) {
      errors.push(`${label}: "baseUrl" must start with http:// or https://`);
    }
    if (!SEMVER_RE.test(entry.version)) {
      errors.push(`${label}: "version" must be semantic x.y.z (got "${entry.version}")`);
    }
    if (entry.itemType !== ITEM_TYPE.anime) {
      errors.push(`${label}: "itemType" must be 1 (anime), got ${entry.itemType}`);
    }
    if (!Number.isInteger(entry.id) || entry.id <= 0) {
      errors.push(`${label}: "id" must be a positive integer`);
    }

    if (seenIds.has(entry.id)) {
      errors.push(`${label}: duplicate id ${entry.id} (conflicts with ${seenIds.get(entry.id)})`);
    } else {
      seenIds.set(entry.id, label);
    }

    const uniqueKey = `${entry.lang.toLowerCase()}::${entry.name.toLowerCase()}`;
    if (seenKeys.has(uniqueKey)) {
      errors.push(`${label}: duplicate source (${entry.lang}, ${entry.name}) also in ${seenKeys.get(uniqueKey)}`);
    } else {
      seenKeys.set(uniqueKey, label);
    }

    if (!meta.iconInfo.exists) {
      errors.push(
        `${label}: missing icon file at ${meta.iconInfo.localIconRel || meta.iconInfo.iconUrl}`,
      );
    }

    if (!meta.extension) {
      errors.push(`${label}: must define "class DefaultExtension extends MProvider"`);
      continue;
    }

    // Verify required MProvider methods are overridden on DefaultExtension
    const ownProto = Object.getPrototypeOf(meta.extension);
    for (const methodName of REQUIRED_JS_METHODS) {
      if (typeof ownProto[methodName] !== "function") {
        errors.push(`${label}: DefaultExtension must implement ${methodName}()`);
      }
    }

    // Smoke-test synchronous metadata accessors that Ayomi calls on install/load
    try {
      const headers = meta.extension.getHeaders(entry.baseUrl);
      if (typeof headers !== "object" || headers === null || Array.isArray(headers)) {
        errors.push(`${label}: getHeaders(url) must return a plain key/value object`);
      }
    } catch (err) {
      errors.push(`${label}: getHeaders(url) threw: ${err.message}`);
    }

    try {
      const supportsLatest = meta.extension.supportsLatest;
      if (typeof supportsLatest !== "boolean") {
        warnings.push(`${label}: supportsLatest getter should return a boolean`);
      }
    } catch (err) {
      errors.push(`${label}: supportsLatest getter threw: ${err.message}`);
    }

    try {
      const filters = meta.extension.getFilterList();
      if (!Array.isArray(filters)) {
        errors.push(`${label}: getFilterList() must return an array`);
      }
    } catch (err) {
      errors.push(`${label}: getFilterList() threw: ${err.message}`);
    }

    try {
      const prefs = meta.extension.getSourcePreferences();
      if (!Array.isArray(prefs)) {
        errors.push(`${label}: getSourcePreferences() must return an array`);
      }
    } catch (err) {
      errors.push(`${label}: getSourcePreferences() threw: ${err.message}`);
    }
  }

  return {
    ok: errors.length === 0,
    count: records.length,
    errors,
    warnings,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateRepository(ROOT_DIR);
  for (const warn of result.warnings) {
    console.warn(`WARN: ${warn}`);
  }
  if (!result.ok) {
    for (const err of result.errors) {
      console.error(`ERROR: ${err}`);
    }
    process.exit(1);
  }
  console.log(`Validated ${result.count} anime extension(s) successfully.`);
}
