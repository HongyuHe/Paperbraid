import { LocalZotero } from "./zotero-local.js";
import { fileURLToPath } from "node:url";
import { AppError } from "./schema.js";
import { zoteroBibliography } from "./citations.js";
import { importZoteroAnnotations } from "./zotero-annotations.js";

export class ZoteroAPI {
  constructor({
    base = process.env.PAPERBRAID_ZOTERO_URL ||
      process.env.PAPERPIE_ZOTERO_URL ||
      "http://127.0.0.1:23119",
  } = {}) {
    this.base = base;
  }
  library(library = "users/0") {
    if (!/^(users\/0|groups\/\d+)$/.test(library))
      throw new AppError("Invalid Zotero library.");
    return library;
  }
  key(key) {
    if (!/^[A-Z0-9]{8}$/.test(key))
      throw new AppError("Invalid Zotero item key.");
    return key;
  }
  async get(route) {
    let response;
    try {
      response = await fetch(`${this.base}/api/${route}`, {
        headers: { "Zotero-API-Version": "3" },
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new AppError(
        "Zotero is not reachable. Open Zotero Desktop and enable Settings → Advanced → Allow other applications on this computer to communicate with Zotero.",
        503,
      );
    }
    if (response.status === 403)
      throw new AppError(
        "Enable Zotero’s local API in Settings → Advanced → Allow other applications on this computer to communicate with Zotero.",
        503,
      );
    if (!response.ok)
      throw new AppError(
        `Zotero could not read the requested item (${response.status}). If the PDF is stored online, download it in Zotero first.`,
        response.status === 404 ? 404 : 502,
      );
    return response;
  }
  async libraries() {
    const groups = await (await this.get("users/0/groups")).json();
    return [
      { id: "users/0", name: "My library" },
      ...groups.map((g) => ({
        id: `groups/${g.id || g.data?.id}`,
        name: g.data?.name || g.name || "Group library",
      })),
    ];
  }
  async search(query = "", library = "users/0", start = 0) {
    const params = new URLSearchParams({
      q: query,
      qmode: "titleCreatorYear",
      format: "json",
      limit: "100",
      start: String(Math.max(0, Number(start) || 0)),
      sort: "title",
      itemType: "-note || attachment",
    });
    const response = await this.get(
      `${this.library(library)}/items/top?${params}`,
    );
    const items = await response.json();
    return {
      items: items.map((item) => ({
        key: item.key,
        title: item.data.title || item.data.filename || "Untitled",
        type: item.data.itemType,
        year: item.data.date || "",
        authors: (item.data.creators || [])
          .map((c) => c.lastName || c.name)
          .filter(Boolean)
          .join(", "),
        contentType: item.data.contentType,
      })),
      total: Number(response.headers.get("Total-Results")) || items.length,
      start: Number(start) || 0,
    };
  }
  async attachments(itemKey, library = "users/0") {
    const base = `${this.library(library)}/items/${this.key(itemKey)}`;
    const item = await (await this.get(base)).json();
    const children =
      item.data.itemType === "attachment"
        ? [item]
        : await (await this.get(`${base}/children?format=json`)).json();
    return children
      .filter(
        (c) =>
          c.data.contentType === "application/pdf" ||
          /\.pdf$/i.test(c.data.filename || ""),
      )
      .map((c) => ({
        key: c.key,
        title: c.data.title || c.data.filename || "PDF attachment",
        filename: c.data.filename,
        parentTitle: item.data.title,
        parentKey: item.key,
      }));
  }
  async annotations(attachmentKey, library = "users/0") {
    const base = `${this.library(library)}/items/${this.key(attachmentKey)}/children`;
    const items = [];
    for (let start = 0; ; start += 100) {
      const response = await this.get(
        `${base}?format=json&itemType=annotation&limit=100&start=${start}`,
      );
      const page = await response.json();
      items.push(
        ...page.filter((item) => item.data?.itemType === "annotation"),
      );
      const total = response.headers.get("Total-Results");
      if (
        !page.length ||
        (total !== null
          ? start + page.length >= Number(total)
          : page.length < 100)
      )
        break;
    }
    return items;
  }
  async import(store, attachmentKey, library = "users/0", { review } = {}) {
    const base = `${this.library(library)}/items/${this.key(attachmentKey)}`;
    const item = await (await this.get(base)).json();
    if (
      item.data.itemType !== "attachment" ||
      (item.data.contentType !== "application/pdf" &&
        !/\.pdf$/i.test(item.data.filename || ""))
    )
      throw new AppError("Choose a PDF attachment.");
    let metadata = item.data;
    if (item.data.parentItem)
      metadata = (
        await (
          await this.get(
            `${this.library(library)}/items/${this.key(item.data.parentItem)}`,
          )
        ).json()
      ).data;
    const response = await this.get(`${base}/file/view/url`);
    const raw = await response.text();
    let url;
    try {
      const value = raw.startsWith('"') ? JSON.parse(raw) : raw;
      url = new URL(value.trim());
    } catch {
      throw new AppError(
        "Zotero did not return a local attachment path. Download the PDF in Zotero first.",
        409,
      );
    }
    if (url.protocol !== "file:")
      throw new AppError(
        "Download the PDF in Zotero before importing it. A local file is required for a sidecar next to the paper.",
        409,
      );
    const items = await this.annotations(attachmentKey, library);
    const doc = await store.openPaper(fileURLToPath(url), {
      title: metadata.title,
      bibliography: zoteroBibliography(metadata),
      zotero: {
        library,
        attachmentKey,
        parentKey: item.data.parentItem || attachmentKey,
      },
    }, review);
    return importZoteroAnnotations(store, doc, items, {
      library,
      attachmentKey,
      source: "api",
    });
  }
}

export class Zotero {
  constructor(options = {}) {
    this.options = options;
    this.api = new ZoteroAPI(options);
    this.local = new LocalZotero(options);
    this.source = options.source || (options.base ? "api" : "auto");
  }
  async backend(source = this.source) {
    if (!["auto", "local", "api"].includes(source))
      throw new AppError("Choose local files or the Zotero API.");
    if (source === "api") return this.api;
    try {
      await this.local.inventory();
      return this.local;
    } catch (error) {
      if (source === "local") throw error;
      return this.api;
    }
  }
  async status(source) {
    const backend = await this.backend(source);
    if (backend === this.local) return this.local.status();
    await this.api.libraries();
    return { source: "api", note: "Using the Zotero local API." };
  }
  async libraries(source) {
    return (await this.backend(source)).libraries();
  }
  async search(query, library, start, source) {
    return (await this.backend(source)).search(query, library, start);
  }
  async attachments(key, library, source) {
    this.api.key(key);
    this.api.library(library);
    return (await this.backend(source)).attachments(key, library);
  }
  async import(store, key, library, source, review) {
    this.api.key(key);
    this.api.library(library);
    const backend = await this.backend(source);
    return backend.import(store, key, library, {
      annotationFallback: (source || this.source) === "local" ? null : this.api,
      review,
    });
  }
}
