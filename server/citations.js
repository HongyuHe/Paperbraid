import { z } from "zod";
import { AppError } from "./schema.js";
import { loadPaper } from "./pdf.js";
import { LocalZotero } from "./zotero-local.js";

const text = z.string().trim().max(3000).default("");
export const bibliographySchema = z.object({
  title: text,
  titleSource: z.enum(["metadata", "fallback", "user"]).optional(),
  typeSource: z.enum(["metadata", "fallback"]).optional(),
  authors: z.array(z.object({ given: text, family: text, literal: text })).max(500).default([]),
  year: z.string().regex(/^(?:\d{4})?$/).default(""),
  publicationDate: z.string().trim().max(3000).optional(),
  type: z.enum(["article", "inproceedings", "book", "phdthesis", "misc"]).default("misc"),
  journal: text, booktitle: text, volume: text, number: text, pages: text,
  publisher: text, doi: text, url: text, eprint: text,
});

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
    publisher: bibEscape(b.publisher), doi: bibVerbatim(b.doi), url: bibVerbatim(b.url),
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
  async metadata(doc, entry, inventory, warnings = []) {
    const zotero = doc.document.zotero;
    const record = inventory?.records.find((r) => r.key === zotero?.attachmentKey && r.library === zotero?.library);
    let data = doc.document.bibliography || record?.bibliography;
    if (!data && zotero) {
      try {
        const response = await this.fetchMetadata(`http://localhost:23119/api/${zotero.library}/items/${encodeURIComponent(zotero.parentKey)}`, { signal: AbortSignal.timeout(2000) });
        if (response.ok) data = zoteroBibliography((await response.json()).data);
      } catch {}
    }
    if (!data?.authors?.length || !data?.year || data.titleSource === "fallback" || data.typeSource === "fallback" ||
        (data.type === "article" && !data.journal) || (data.type === "inproceedings" && !data.booktitle)) {
      let doi = data?.doi || data?.url?.match(/doi\.org\/(10\.[^?#]+)/)?.[1];
      let inferredTitles;
      if (!doi) {
        try {
          if (!doc.document.sha256) throw new Error("The original PDF fingerprint is unavailable.");
          await this.store.verifySource(doc.document.id);
          const paper = await loadPaper(entry.pdfPath);
          doi = paper.pages[0]?.text.match(/\b10\.\d{4,9}\/[\w.()/;:-]+/i)?.[0]?.replace(/[.,;]+$/, "");
          inferredTitles = [paper.title, doc.document.title, data?.titleSource !== "fallback" && data?.title].filter(Boolean);
        } catch {
          warnings.push(`${doc.document.title}: the PDF is unavailable or changed; only saved citation metadata is used.`);
        }
      }
      if (doi) {
        try {
          const response = await this.fetchMetadata(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, { signal: AbortSignal.timeout(5000) });
          if (response.ok) {
            const { message: m } = await response.json();
            const normalizedTitle = (title) => String(title || "").replace(/<[^>]*>/g, "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
            if (inferredTitles && !inferredTitles.some((title) => normalizedTitle(title) === normalizedTitle(m.title?.[0]))) {
              warnings.push(`${doc.document.title}: the PDF's DOI resolved to a different title; its metadata was not used.`);
              return bibliographySchema.parse({ ...data, title: data?.title || doc.document.title });
            }
            const crossref = bibliographySchema.parse({
              title: m.title?.[0] || "",
              authors: (m.author || []).map((a) => ({ given: a.given || "", family: a.family || "", literal: a.name || "" })),
              year: String(m.published?.["date-parts"]?.[0]?.[0] || ""),
              type: m.type === "journal-article" ? "article" : m.type === "proceedings-article" ? "inproceedings" : "misc",
              journal: m.type === "journal-article" ? m["container-title"]?.[0] || "" : "",
              booktitle: m.type === "proceedings-article" ? m["container-title"]?.[0] || "" : "",
              volume: m.volume || "", number: m.issue || "", pages: m.page || "",
              publisher: m.publisher || "", doi: m.DOI || doi, url: m.URL || "",
            });
            data ||= {};
            if (data.titleSource === "fallback" && crossref.title) {
              data.title = crossref.title;
              data.titleSource = "metadata";
            }
            if (data.typeSource === "fallback" && crossref.type !== "misc") {
              data.type = crossref.type;
              data.typeSource = "metadata";
            }
            for (const [field, value] of Object.entries(crossref)) {
              if (!data[field] || (Array.isArray(data[field]) && !data[field].length)) data[field] = value;
            }
          }
        } catch {}
      }
    }
    return bibliographySchema.parse({ ...data, title: data?.title || doc.document.title });
  }
  async export(input) {
    const scope = z.object({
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
    const inventory = docs.some(({doc}) => doc.document.zotero && !doc.document.bibliography)
      ? await this.local.inventory().catch(() => null) : null;
    const entries = [];
    for (const {doc, entry} of docs) {
      const meta = await this.metadata(doc, entry, inventory, warnings);
      const missing = [!meta.authors.length && "authors", !meta.year && "year", meta.titleSource === "fallback" && "verified title",
        meta.typeSource === "fallback" && "publication type", meta.type === "article" && !meta.journal && "journal",
        meta.type === "inproceedings" && !meta.booktitle && "conference/proceedings"].filter(Boolean);
      if (missing.length) warnings.push(`${meta.title}: missing ${missing.join(" and ")}.`);
      entries.push(bibtexEntry(meta, doc.document.id));
    }
    return { bibtex: entries.join("\n\n") + "\n", count: entries.length, warnings };
  }
}
