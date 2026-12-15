# Ayomi Anime Extensions

Native JavaScript anime extension repository compatible with **Ayomi** and **Mangayomi**.

## Repository URLs

Add any of the following URLs inside **Settings -> Browse -> Anime Repositories** (or during app onboarding):

- **Main branch (`anime_index.json`):**
  ```text
  https://raw.githubusercontent.com/Creative-ship365/ayomi-extensions/main/anime_index.json
  ```
- **Minified Tachiyomi-style index (`repo` branch):**
  ```text
  https://raw.githubusercontent.com/Creative-ship365/ayomi-extensions/repo/index.min.json
  ```
- **GitHub Pages storefront (once Pages is enabled):**
  ```text
  https://Creative-ship365.github.io/ayomi-extensions
  ```

> One-click deep links (works on devices with Ayomi or Mangayomi installed):
> - [Add to Ayomi](ayomi://add-repo?repo_name=Ayomi+Anime+Extensions&repo_url=https%3A%2F%2Fgithub.com%2FCreative-ship365%2Fayomi-extensions&anime_url=https%3A%2F%2Fraw.githubusercontent.com%2FCreative-ship365%2Fayomi-extensions%2Fmain%2Fanime_index.json)
> - [Add to Mangayomi](mangayomi://add-repo?repo_name=Ayomi+Anime+Extensions&repo_url=https%3A%2F%2Fgithub.com%2FCreative-ship365%2Fayomi-extensions&anime_url=https%3A%2F%2Fraw.githubusercontent.com%2FCreative-ship365%2Fayomi-extensions%2Fmain%2Fanime_index.json)

---

## Repository Structure

```text
ayomi-extensions/
├── .github/workflows/build-repo.yml   # Validates extensions, rebuilds indexes, publishes `repo` branch & Pages
├── javascript/
│   ├── anime/src/<lang>/<slug>.js     # Anime extensions (`mangayomiSources` + `DefaultExtension extends MProvider`)
│   └── icon/<slug>.png                # Extension icons (128x128 PNG)
├── scripts/
│   ├── build-repo.mjs                 # Generates anime_index.json, index.json, index.min.json, repo.json
│   ├── validate-extensions.mjs        # Sandboxed JS VM validator & schema checker
│   └── new-extension.mjs              # Scaffolds a new anime extension + icon
├── test/repo.test.mjs                 # Automated unit & sandbox tests (`npm test`)
├── web/index.html                     # GitHub Pages searchable catalog + deep-link buttons
├── anime_index.json                   # Auto-generated anime source catalog
├── index.json                         # Auto-generated standard index
├── index.min.json                     # Auto-generated minified index
├── repo.json                          # Repository display metadata
└── repo.config.json                   # Repository owner, name, branch, and website settings
```

---

## Creating a New Anime Extension

Requires **Node.js 20+** (no `npm install` or external packages needed).

1. **Scaffold a new source & icon:**
   ```bash
   npm run new -- --name "My Anime Source" --lang en --url https://example.com
   ```
   *(Or run `npm run new` for interactive prompts.)*

2. **Implement the scraping methods** in `javascript/anime/src/<lang>/<slug>.js`:
   - `supportsLatest` (`boolean`)
   - `getHeaders(url)` -> `{ Referer, "User-Agent", ... }`
   - `getPopular(page)` -> `{ list: [{ name, link, imageUrl }], hasNextPage }`
   - `getLatestUpdates(page)` -> `{ list: [{ name, link, imageUrl }], hasNextPage }`
   - `search(query, page, filters)` -> `{ list: [{ name, link, imageUrl }], hasNextPage }`
   - `getDetail(url)` -> `{ name, link, imageUrl, description, status, genre, episodes }`
   - `getVideoList(url)` -> `[{ url, originalUrl, quality, headers, subtitles }]`

3. **Validate, test, and rebuild the index:**
   ```bash
   npm run validate
   npm test
   npm run build
   ```

---

## Uploading to GitHub

1. Update `repo.config.json` if you use a different GitHub username or repository name, then run `npm run build`.
2. Create a new public repository on GitHub (e.g. `ayomi-extensions`, empty without README/license).
3. Connect and push `main`:
   ```bash
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
4. **GitHub Actions** automatically:
   - Validates all extensions and runs tests
   - Syncs `anime_index.json`, `index.json`, `index.min.json`, and `repo.json` on `main`
   - Publishes a clean `repo` branch (`https://raw.githubusercontent.com/<your-username>/<your-repo>/repo/index.min.json`)
5. *(Optional)* Enable **Settings -> Pages -> Source: GitHub Actions** in your GitHub repository to publish the interactive catalog at `https://<your-username>.github.io/<your-repo>/`.
