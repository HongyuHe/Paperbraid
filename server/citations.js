import { z } from "zod";
import { AppError } from "./schema.js";
import { isDeepStrictEqual } from "node:util";
import { readCitation } from "./pdf.js";
import { searchCitation } from "./citation-search.js";
import { LocalZotero } from "./zotero-local.js";
import { bibliographySchema, mergeBibliography, missingFields, usableTitle } from "./bibliography.js";
export { bibliographySchema } from "./bibliography.js";

export function zoteroBibliography(data) {
  return bibliographySchema.parse({
    title: data.title || "",
    authors: (data.creators || []).filter((c) => !c.creatorType || c.creatorType === "author")
      .map((c) => ({ given: c.firstName || "", family: c.lastName || "", literal: c.name || "" })),
    year: data.date?.match(/\b(?:19|20)\d{2}\b/)?.[0] || "",
    ...(data.date ? { publicationDate: data.date } : {}),
    type: ({ journalArticle: "article", conferencePaper: "inproceedings", book: "book", thesis: "phdthesis" })[data.itemType] || "misc",
    journal: data.publicationTitle || "", booktitle: data.proceedingsTitle || data.conferenceName || "",
    volume: data.volume || "", number: data.issue || "", pages: data.pages || "",
    publisher: data.publisher || "", doi: data.DOI || "", url: data.url || "",
  });
}

export function bibEscape(value) {
  return String(value).replace(/[\\{}%&#_$~^]/g, (char) => ({
    "\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", "%": "\\%", "&": "\\&",
    "#": "\\#", "_": "\\_", "$": "\\$", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}",
  })[char]).replace(/\s+/g, " ").trim();
}

export function bibtexEntry(data, id) {
  const b = bibliographySchema.parse(data);
  const name = b.authors[0]?.family || b.authors[0]?.literal || "paper";
  const slug = (value) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]/g, "");
  const key = `${slug(name) || "paper"}${b.year}${slug(b.title.split(/\s+/)[0])}${id.replace(/-/g, "")}`;
  const fields = {
    title: `{${bibEscape(b.title)}}`,
    author: b.authors.map((a) => a.literal
      ? `{${bibEscape(a.literal)}}`
      : [bibEscape(a.family), bibEscape(a.given)].filter(Boolean).join(", ")).filter(Boolean).join(" and "),
    year: b.year, journal: bibEscape(b.journal), booktitle: bibEscape(b.booktitle),
    volume: bibEscape(b.volume), number: bibEscape(b.number),
    pages: bibEscape(b.pages.replace(/[–—]|(?<!-)-(?!-)/g, "--")),
    publisher: bibEscape(b.publisher), isbn: bibEscape(b.isbn || ""), numpages: b.numpages && !b.pages ? bibEscape(b.numpages) : "",
    doi: bibVerbatim(b.doi), url: bibVerbatim(b.url),
    eprint: bibVerbatim(b.eprint), archivePrefix: b.eprint ? "arXiv" : "",
  };
  return `@${b.type}{${key},\n${Object.entries(fields).filter(([, value]) => value)
    .map(([field, value]) => `  ${field} = {${value}}`).join(",\n")}\n}`;
}

export function bibVerbatim(value) {
  return String(value).replace(/[\\{}\u0000-\u0020\u007f]/g, (character) => encodeURIComponent(character));
}

export class Citations {
  constructor(store, groups, { local = new LocalZotero(), fetchMetadata = fetch } = {}) {
    this.store = store;
    this.groups = groups;
    this.local = local;
    this.fetchMetadata = fetchMetadata;
  }
  async metadata(doc, entry, inventory, warnings, online, unavailable) {
    const { id, sha256, bibliography, zotero } = doc.document;
    let data = { ...bibliography };
    if (zotero && missingFields(data).length) {
      const record = inventory?.records.find((r) => r.key === zotero.attachmentKey && r.library === zotero.library);
      if (record?.bibliography) data = mergeBibliography(data, record.bibliography);
      else if (zotero.parentKey) {
        try {
          const response = await this.fetchMetadata(`http://localhost:23119/api/${zotero.library}/items/${encodeURIComponent(zotero.parentKey)}`, { signal: AbortSignal.timeout(2000) });
          if (response.ok) data = mergeBibliography(data, zoteroBibliography((await response.json()).data));
        } catch {}
      }
    }
    let doiHint;
    let verified = false;
    if (missingFields(data).length && sha256) {
      try {
        const { fields, text } = await readCitation(entry.pdfPath, sha256);
        verified = true;
        data = mergeBibliography(data, fields);
        doiHint = text.match(/\b10\.\d{4,9}\/[\w.()/;:-]+/i)?.[0]?.replace(/[.,;]+$/, "");
      } catch {
        if (!data.doi) warnings.push(`${doc.document.title}: the PDF is unavailable or changed. Using saved metadata.`);
      }
    }
    if (online && missingFields(data).length && (verified || data.doi)) {
      data = await searchCitation(data, { fetchMetadata: this.fetchMetadata, doiHint, warnings, unavailable });
    }
    if (sha256 && Object.keys(data).length && !isDeepStrictEqual(data, bibliography)) {
      try {
        await this.store.mutate(id, (current) => {
          if (current.document.id !== id || current.document.sha256 !== sha256 ||
              !isDeepStrictEqual(current.document.bibliography, bibliography))
            throw new Error("Citation changed during export.");
          current.document.bibliography = data;
        });
      } catch {
        warnings.push(`${doc.document.title}: could not save the updated citation. The export is still available.`);
      }
    }
    if (!data.title || (data.titleSource === "fallback" && usableTitle(doc.document.title))) {
      data.title = doc.document.originalTitle || doc.document.title;
      data.titleSource = "fallback";
    }
    return bibliographySchema.parse(data);
  }
  async export(input) {
    const scope = z.object({
      online: z.boolean().default(true),
      paperIds: z.array(z.string().uuid()).max(500).default([]),
      groupIds: z.array(z.string().uuid()).max(100).default([]),
    }).strict().parse(input);
    const ids = new Set(scope.paperIds);
    for (const id of scope.groupIds) for (const paper of (await this.groups.get(id)).paperIds) ids.add(paper);
    if (!ids.size || ids.size > 500) throw new AppError("Select between 1 and 500 papers.");
    const warnings = [];
    const docs = await Promise.all([...ids].map(async (id) => {
      const entry = await this.store.entry(id);
      let doc;
      try {
        doc = await this.store.read(id);
        if (doc.document.id !== id) throw new Error("Sidecar belongs to another paper.");
      }
      catch {
        warnings.push(`${entry.title}: its sidecar is unavailable; using the library record for this citation.`);
        doc = { document: { id, title: entry.title, zotero: entry.zotero } };
      }
      return { entry, doc };
    }));
    const inventory = docs.some(({ doc }) => doc.document.zotero && missingFields(doc.document.bibliography || {}).length)
      ? await this.local.inventory().catch(() => null) : null;
    const entries = [];
    const searches = [];
    const unavailable = new Set();
    const list = new Intl.ListFormat("en");
    for (const { doc, entry } of docs) {
      const meta = await this.metadata(doc, entry, inventory, warnings, scope.online, unavailable);
      const missing = missingFields(meta);
      if (missing.length) {
        const index = warnings.push(`${meta.title}: missing ${list.format(missing)}.`) - 1;
        if (usableTitle(meta.title)) searches.push({ index, title: meta.title });
      }
      entries.push(bibtexEntry(meta, doc.document.id));
    }
    return { bibtex: entries.join("\n\n") + "\n", count: entries.length, warnings, searches };
  }
}
