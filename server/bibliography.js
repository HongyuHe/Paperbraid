import { z } from "zod";

const text = z.string().trim().max(3000).default("");
export const bibliographySchema = z.object({
  title: text,
  titleSource: z.enum(["metadata", "fallback", "user", "pdf"]).optional(),
  typeSource: z.enum(["metadata", "fallback", "pdf"]).optional(),
  authors: z.array(z.object({ given: text, family: text, literal: text })).max(500).default([]),
  year: z.string().regex(/^(?:\d{4})?$/).default(""),
  publicationDate: z.string().trim().max(3000).optional(),
  type: z.enum(["article", "inproceedings", "book", "phdthesis", "misc"]).default("misc"),
  journal: text, booktitle: text, volume: text, number: text, pages: text,
  publisher: text, isbn: text.optional(), numpages: text.optional(), doi: text, url: text, eprint: text,
});

export function usableTitle(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 1000 &&
    !/^(?:untitled(?: (?:paper|document))?|document|unknown|pdf|none|anonymous|abstract|introduction|accepted manuscript)$/i.test(value.trim()) &&
    !/(?:\.(?:pdf|tex|docx?)(?:[?#].*)?$|^https?:|^file:|^\/|^[A-Z]:\\|^Microsoft Word - )/i.test(value);
}

export const titleKey = (title) => String(title || "").normalize("NFKD")
  .toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function hasAuthors(b) {
  return b.authors?.some((a) => a.family || a.given || a.literal);
}

export function missingFields(b) {
  const unknownType = !b.type || b.typeSource === "fallback" ||
    (b.type === "misc" && !b.eprint && b.typeSource !== "metadata");
  return [
    !hasAuthors(b) && "authors",
    !b.year && "year",
    (!usableTitle(b.title) || b.titleSource === "fallback") && "verified title",
    unknownType && "publication type",
    unknownType && !b.booktitle && !b.journal && "venue",
    b.type === "article" && !b.journal && "journal",
    b.type === "inproceedings" && !b.booktitle && "conference proceedings",
  ].filter(Boolean);
}

// Fill gaps without letting a filename, a PDF guess or a later import replace a curated field.
export function mergeBibliography(saved = {}, incoming = {}) {
  const result = { ...saved };
  const source = incoming.titleSource || "metadata";
  const replaceTitle = saved.titleSource !== "user" && source !== "fallback" &&
    (saved.titleSource === "fallback" || !usableTitle(saved.title) ||
      (saved.titleSource === "pdf" && source !== "pdf"));
  if (incoming.title && (!saved.title || replaceTitle)) {
    result.title = incoming.title;
    result.titleSource = source;
  }
  for (const [field, value] of Object.entries(incoming)) {
    if (["title", "titleSource", "type", "typeSource"].includes(field)) continue;
    if (field === "authors") {
      if (hasAuthors(incoming) && !hasAuthors(saved)) result.authors = value;
    } else if (value && !saved[field]) result[field] = value;
  }
  if (!saved.type || saved.typeSource === "fallback" ||
      (saved.type === "misc" && saved.typeSource !== "metadata" && !saved.eprint)) {
    if (incoming.type && (incoming.type !== "misc" || incoming.typeSource === "metadata")) {
      result.type = incoming.type;
      result.typeSource = incoming.typeSource || "metadata";
    } else if (result.booktitle || result.journal) {
      result.type = result.booktitle ? "inproceedings" : "article";
      result.typeSource = "metadata";
    }
  }
  return result;
}

