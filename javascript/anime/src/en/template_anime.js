const mangayomiSources = [
  {
    id: 100100101,
    name: "Template Anime",
    lang: "en",
    baseUrl: "https://example.com",
    apiUrl: "",
    iconUrl: "javascript/icon/template_anime.png",
    typeSource: "single",
    itemType: 1,
    sourceCodeLanguage: 1,
    isManga: false,
    version: "0.0.1",
    appMinVerReq: "0.5.0",
    isNsfw: false,
    hasCloudflare: false,
    dateFormat: "",
    dateFormatLocale: "",
    notes: "Starter anime extension template. Duplicate with `npm run new` and replace selectors/URLs for your target source."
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
    const fallback = (this.source && this.source.baseUrl) || mangayomiSources[0].baseUrl || "";
    return (custom && custom.trim().length > 0 ? custom.trim() : fallback).replace(/\/+$/, "");
  }

  getHeaders(url) {
    const baseUrl = this.getBaseUrl();
    return {
      Referer: `${baseUrl}/`,
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
    };
  }

  _parseGrid(html, baseUrl) {
    const doc = new Document(html);
    const list = [];

    for (const card of doc.select(".anime-card")) {
      const titleEl = card.selectFirst(".title, a");
      const name = titleEl.text.trim();
      const rawLink = card.selectFirst("a").getHref || card.selectFirst("a").attr("href");
      const rawImg = card.selectFirst("img").getSrc || card.selectFirst("img").attr("src");
      if (!name || !rawLink) continue;

      const link = rawLink.startsWith("http") ? rawLink : `${baseUrl}${rawLink.startsWith("/") ? "" : "/"}${rawLink}`;
      const imageUrl = rawImg && !rawImg.startsWith("http")
        ? `${baseUrl}${rawImg.startsWith("/") ? "" : "/"}${rawImg}`
        : rawImg;

      list.push({ name, link, imageUrl });
    }

    const nextHref = doc.selectFirst(".pagination .next").getHref;
    return {
      list,
      hasNextPage: Boolean(nextHref && nextHref.length > 0)
    };
  }

  async getPopular(page) {
    const baseUrl = this.getBaseUrl();
    const url = `${baseUrl}/popular?page=${page}`;
    const res = await this.client.get(url, this.getHeaders(url));
    return this._parseGrid(res.body, baseUrl);
  }

  async getLatestUpdates(page) {
    const baseUrl = this.getBaseUrl();
    const url = `${baseUrl}/latest?page=${page}`;
    const res = await this.client.get(url, this.getHeaders(url));
    return this._parseGrid(res.body, baseUrl);
  }

  async search(query, page, filters) {
    const baseUrl = this.getBaseUrl();
    let order = "popular";
    if (Array.isArray(filters)) {
      for (const filter of filters) {
        if (filter && filter.type_name === "SelectFilter" && Array.isArray(filter.values)) {
          const picked = filter.values[filter.state || 0];
          if (picked && picked.value) {
            order = picked.value;
          }
        }
      }
    }
    const url = `${baseUrl}/search?q=${encodeURIComponent(query || "")}&sort=${encodeURIComponent(order)}&page=${page}`;
    const res = await this.client.get(url, this.getHeaders(url));
    return this._parseGrid(res.body, baseUrl);
  }

  async getDetail(url) {
    const baseUrl = this.getBaseUrl();
    const fullUrl = url.startsWith("http") ? url : `${baseUrl}${url.startsWith("/") ? "" : "/"}${url}`;
    const res = await this.client.get(fullUrl, this.getHeaders(fullUrl));
    const doc = new Document(res.body);

    const name = doc.selectFirst("h1").text.trim();
    const imageUrl = doc.selectFirst(".poster img").getSrc;
    const description = doc.selectFirst(".description").text.trim();
    const genre = doc.select(".genres a").map((el) => el.text.trim()).filter(Boolean);

    const statusText = doc.selectFirst(".status").text.trim().toLowerCase();
    const status = statusText.includes("ongoing")
      ? 0
      : statusText.includes("completed")
        ? 1
        : 5;

    const episodes = [];
    for (const epEl of doc.select(".episode-list a")) {
      const epName = epEl.text.trim();
      const rawEpUrl = epEl.getHref || epEl.attr("href");
      if (!epName || !rawEpUrl) continue;
      const epUrl = rawEpUrl.startsWith("http")
        ? rawEpUrl
        : `${baseUrl}${rawEpUrl.startsWith("/") ? "" : "/"}${rawEpUrl}`;
      episodes.push({
        name: epName,
        url: epUrl,
        dateUpload: String(Date.now()),
        isFiller: false
      });
    }

    return {
      name,
      link: fullUrl,
      imageUrl,
      description,
      status,
      genre,
      episodes
    };
  }

  async getVideoList(url) {
    const baseUrl = this.getBaseUrl();
    const fullUrl = url.startsWith("http") ? url : `${baseUrl}${url.startsWith("/") ? "" : "/"}${url}`;
    const res = await this.client.get(fullUrl, this.getHeaders(fullUrl));
    const doc = new Document(res.body);

    const videos = [];
    const headers = this.getHeaders(fullUrl);

    for (const srcEl of doc.select("video source, source")) {
      const streamUrl = srcEl.attr("src");
      if (!streamUrl) continue;
      videos.push({
        url: streamUrl,
        originalUrl: streamUrl,
        quality: srcEl.attr("label") || "Default",
        headers
      });
    }

    // Built-in Mangayomi/Ayomi host extractors available for iframe embeds:
    // voeExtractor(embedUrl, ""), streamWishExtractor(embedUrl, ""),
    // filemoonExtractor(embedUrl, "", ""), doodExtractor(embedUrl, ""),
    // streamTapeExtractor(embedUrl, ""), mp4UploadExtractor(embedUrl, headers, "", ""),
    // okruExtractor(embedUrl), sibnetExtractor(embedUrl, "")
    return videos;
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort by",
        state: 0,
        values: [
          { type_name: "SelectOption", name: "Popular", value: "popular" },
          { type_name: "SelectOption", name: "Latest", value: "latest" },
          { type_name: "SelectOption", name: "Title A-Z", value: "title" }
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
          summary: "Optional custom mirror domain for this source",
          value: "",
          dialogTitle: "Base URL",
          dialogMessage: "Leave empty to use default baseUrl",
          text: ""
        }
      }
    ];
  }
}
