import { normalizeText } from "../shared/geometry.js";
import { titleKey, usableTitle } from "./bibliography.js";

function clean(value) {
  return typeof value === "string" && value.length <= 3000 ? normalizeText(value) : "";
}

function author(value) {
  const name = clean(value).replace(/[†‡*⁎]+$/u, "").trim();
  if (!name || name.length > 140 || /[@/\\\d=:]|^(?:anonymous|unknown|user|admin|author|none)\b/i.test(name)) return null;
  if (name.includes(",")) {
    const [family, given] = name.split(",").map((s) => s.trim());
    return family && given ? { family, given } : null;
  }
  if (/\b(?:university|institute|department|school|college|laboratories|research|abstract|introduction|keywords|proceedings|conference|sample|copyright)\b/i.test(name)) return null;
  const words = name.split(" ");
  if (words.length < 2 || words.length > 7 || !/^[\p{Lu}\p{Lt}\p{Lo}]/u.test(words.at(-1))) return null;
  let family = words.pop();
  while (words.length > 1 && /^(?:van|von|de|der|den|da|del|di|la|le)$/i.test(words.at(-1))) {
    family = words.pop() + " " + family;
  }
  return { given: words.join(" "), family };
}

function names(value) {
  const parts = (Array.isArray(value) ? value : [value]).flatMap((s) =>
    clean(s).split(/\s*;\s*|,?\s+(?:and|&)\s+/i).flatMap((part) =>
      /^[^,]*\s[^,]*,/.test(part) || part.split(",").length > 2 ? part.split(/,\s*/) : [part]));
  return parts.map(author).filter(Boolean).slice(0, 500);
}

function titleLines(page) {
  const top = page.lines.filter((l) => l.rect.y < 0.26 && l.text.length > 2);
  const size = Math.max(...top.map((l) => l.font));
  if (size < 13) return [];
  return top.filter((l) => l.font >= size * 0.96)
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

function byline(page, heading, title) {
  if (!heading.length || titleKey(title) !== titleKey(heading.map((l) => l.text).join(" "))) return [];
  const bottom = heading.at(-1).rect.y + heading.at(-1).rect.height;
  const lines = page.lines.filter((l) => l.rect.y > bottom - 0.002 && l.rect.y < bottom + 0.15)
    .sort((a, b) => Math.abs(a.rect.y - b.rect.y) < 0.003 ? a.rect.x - b.rect.x : a.rect.y - b.rect.y);
  const start = lines[0];
  if (!start || start.rect.y - bottom > 0.08 || !names(start.text).length) return [];
  const people = [];
  for (const l of lines) {
    if (/^(?:abstract|introduction|1\s|keywords)\b/i.test(l.text) || l.text.length > 180) break;
    if (Math.abs(l.font - start.font) > 0.4) continue;
    if (!l.text.split(/\s+/).every((w) => /^(?:\p{Lu}|and$|&$|de$|del$|van$|von$|der$)/u.test(w))) continue;
    people.push(...names(l.text));
  }
  return people.length > 1 || lines.some((l) => /@|university|institute/i.test(l.text)) ? people.slice(0, 500) : [];
}

function venueName(text) {
  return text.split(/(?:,\s*|\.\s+)(?:(?:\d{1,2}(?:\s*[-–]\s*\d{1,2})?\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b|ACM, New York\b|\d{4}\b)/i)[0]
    .replace(/[.,\s]+$/, "");
}

function acmReference(page) {
  const reference = page.text.match(/\bACM Reference (?:Format|formatting)\s*:\s*/i);
  if (!reference) return {};
  const block = normalizeText(page.text.slice(reference.index + reference[0].length, reference.index + 2500))
    .split(/Permission to make|©|ACM ISBN|https?:\/\/doi\.org/i)[0];
  const entry = block.match(/^(.+?)\.\s+((?:19|20)\d{2})\.\s+(.+)$/);
  if (!entry) return {};
  const [, people, year, work] = entry;
  const citation = { authors: names(people), year };
  const conference = work.match(/^(.+?[.!?])\s+In\s+(.+)$/);
  if (conference) {
    const venue = venueName(conference[2]);
    if (venue.length <= 400) {
      citation.title = conference[1].replace(/\.$/, "");
      citation.booktitle = venue;
      citation.publisher = "Association for Computing Machinery";
    }
  } else {
    const article = work.match(/^(.+?[.!?])\s+(.+?)\s+(\d+),\s*(\d+)(?:,\s*Article\s+\w+)?\s*\([^)]*\d{4}\)/i);
    if (article) {
      citation.title = article[1].replace(/\.$/, "");
      citation.journal = article[2];
      citation.volume = article[3];
      citation.number = article[4];
    }
  }
  return citation;
}

function journalFooter(pages) {
  const footer = (p) => p.lines.filter((l) => l.rect.y > 0.88);
  const first = footer(pages[0]);
  const info = first.map((l) => l.text).join(" ").match(/\bVol(?:ume)?\.?\s+(\d+),?\s+(?:No|Number|Issue)\.?\s*(\d+),?\s+(?:[a-z]+\.?\s+)?((?:19|20)\d{2})\b/i);
  const journal = first.find((l) => /\b(?:journal|transactions|review|letters|magazine)\b/i.test(l.text));
  if (!info || !journal) return {};
  const pageNo = (p) => footer(p).find((l) => /^\d+$/.test(l.text))?.text;
  const start = pageNo(pages[0]), end = pageNo(pages.at(-1));
  return {
    journal: journal.text, volume: info[1], number: info[2], year: info[3],
    pages: start && end && pages.length > 1 && Number(end) - Number(start) === pages.at(-1).number - 1 ? start + "--" + end : "",
  };
}

export function embeddedTitle({ info, metadata }) {
  return [metadata?.get("dc:title"), info?.Title].map(clean).find(usableTitle);
}

export function printedTitle(page, acm = acmReference(page), heading = titleLines(page)) {
  return [acm.title, heading.map((l) => l.text).join("\n")].map(clean).find(usableTitle);
}

export function pdfBibliography({ info, metadata }, pages) {
  const field = (name) => clean(metadata?.get(name));
  const page = pages[0];
  const acm = acmReference(page);
  const footer = journalFooter(pages);
  const heading = titleLines(page);
  const title = embeddedTitle({ info, metadata }) || printedTitle(page, acm, heading);
  const authors = [names(metadata?.get("dc:creator")), acm.authors, names(info?.Author)]
    .find((list) => list?.length) || byline(page, heading, title);
  const venue = field("prism:publicationname");
  const conference = acm.booktitle || /\b(?:conference|proceedings|workshop|symposium|congress)\b/i.test(venue);
  const booktitle = conference ? venueName(venue || acm.booktitle) : "";
  const journal = booktitle ? "" : venue || acm.journal || footer.journal;
  const publicationDate = field("prism:publicationdate") || field("prism:coverdate");
  const year = acm.year || (publicationDate || venue).match(/\b(?:19|20)\d{2}\b/)?.[0] || footer.year;
  const embeddedDOI = field("prism:doi") || field("dc:identifier") || clean(info?.Custom?.get?.("doi"));
  const printedDOI = acm.year && page.text.match(/(?:doi\.org\/|doi:\s*)(10\.1145\/\s*\d+\.\s*\d+)/i)?.[1];
  const doi = embeddedDOI.match(/\b10\.\d{4,9}\/[^\s<>]+/i)?.[0] || printedDOI?.replace(/\s+/g, "");
  const start = field("prism:startingpage"), end = field("prism:endingpage");
  const data = {
    title, authors, year, publicationDate, journal, booktitle, doi,
    publisher: field("dc:publisher") || acm.publisher,
    isbn: field("prism:isbn") || (acm.year && page.text.match(/ACM ISBN\s+([\d-]{10,17})/i)?.[1]),
    volume: journal && (field("prism:volume") || acm.volume || footer.volume),
    number: journal && (field("prism:number") || acm.number || footer.number),
    pages: start && end ? start + "--" + end : footer.pages,
    numpages: field("prism:pagecount").match(/^\d+$/)?.[0],
  };
  if (title) data.titleSource = "pdf";
  if (booktitle || journal) {
    data.type = booktitle ? "inproceedings" : "article";
    data.typeSource = "pdf";
  }
  return Object.fromEntries(Object.entries(data).filter(([, v]) => Array.isArray(v) ? v.length : clean(v)));
}
