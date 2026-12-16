import { bibliographySchema, mergeBibliography, missingFields, titleKey, usableTitle } from "./bibliography.js";

function doiKey(value) {
  return (value || "").trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "").toLowerCase();
}

function crossref(work) {
  const title = [work.title?.[0], work.subtitle?.[0]].filter(Boolean).join(": ").replace(/<[^>]+>/g, "");
  const date = work.published || work.issued || work["published-print"] || work["published-online"];
  const type = ({ "proceedings-article": "inproceedings", "journal-article": "article", book: "book" })[work.type];
  const venue = work["container-title"]?.[0];
  return bibliographySchema.parse({
    title, type,
    authors: (work.author || []).map((a) => ({ given: a.given || "", family: a.family || "", literal: a.name || "" })),
    year: String(date?.["date-parts"]?.[0]?.[0] || ""),
    journal: type === "article" ? venue : "",
    booktitle: type === "inproceedings" ? venue || work.event?.name : "",
    volume: work.volume || "", number: work.issue || "", pages: work.page || "",
    publisher: work.publisher || "", doi: work.DOI || "", url: work.URL || "",
  });
}

function person(name) {
  const parts = name.trim().split(/\s+/);
  return { family: parts.pop(), given: parts.join(" ") };
}

function openAlex(work) {
  const venue = work.primary_location?.source;
  if (!["journal", "conference"].includes(venue?.type)) return null;
  const journal = venue.type === "journal";
  const { volume, issue, first_page, last_page } = work.biblio || {};
  return bibliographySchema.parse({
    title: work.title, year: String(work.publication_year || ""),
    type: journal ? "article" : "inproceedings",
    [journal ? "journal" : "booktitle"]: venue.display_name,
    authors: (work.authorships || []).map(({ author }) => person(author.display_name)),
    volume: String(volume || ""), number: String(issue || ""),
    pages: [first_page, last_page].filter(Boolean).join("--"),
    doi: doiKey(work.doi),
  });
}

async function dblpMatches(title, get) {
  // DBLP includes terminal punctuation in most paper titles.
  const titles = [title, title.endsWith(".") ? title.slice(0, -1) : title + "."];
  const query = `PREFIX dblp: <https://dblp.org/rdf/schema#>
    SELECT ?id ?title ?type ?venue ?year ?pages ?url ?doi ?publisher ?name ?order ?count WHERE {
      VALUES ?title { ${titles.map((s) => JSON.stringify(s)).join(" ")} }
      VALUES ?type { dblp:Inproceedings dblp:Article }
      ?id dblp:title ?title; a ?type; dblp:publishedIn ?venue; dblp:yearOfPublication ?year;
          dblp:numberOfCreators ?count; dblp:hasSignature ?signature.
      ?signature dblp:signatureDblpName ?name; dblp:signatureOrdinal ?order.
      OPTIONAL { ?id dblp:pagination ?pages }
      OPTIONAL { ?id dblp:primaryDocumentPage ?url }
      OPTIONAL { ?id dblp:doi ?doi }
      OPTIONAL { ?id dblp:publishedAsPartOf/dblp:publishedBy ?publisher }
    } LIMIT 501`;
  const response = await get("https://sparql.dblp.org/sparql?query=" + encodeURIComponent(query),
    "application/sparql-results+json");
  const records = new Map();
  const rows = response?.results?.bindings;
  if (!Array.isArray(rows) || rows.length > 500) return [];
  for (const row of rows) {
    const key = row.id.value;
    const conference = row.type.value.endsWith("#Inproceedings");
    if (!records.has(key)) records.set(key, {
      title: row.title.value.replace(/\.$/, ""), year: row.year.value,
      type: conference ? "inproceedings" : "article",
      [conference ? "booktitle" : "journal"]: row.venue.value,
      pages: row.pages?.value, url: row.url?.value || key,
      doi: doiKey(row.doi?.value), publisher: row.publisher?.value,
      count: Number(row.count.value), names: new Map(),
    });
    records.get(key).names.set(Number(row.order.value), row.name.value.replace(/ \d{4}$/, ""));
  }
  return [...records.values()].filter((r) => r.count === r.names.size).map((r) => ({
    ...r, authors: [...r.names].sort(([a], [b]) => a - b).map(([, name]) => person(name)),
  }));
}

function sameWork(data, candidate, byDoi = false) {
  if (!candidate?.title || titleKey(data.title) !== titleKey(candidate.title)) return false;
  if (data.doi && candidate.doi && doiKey(data.doi) !== doiKey(candidate.doi)) return false;
  if (data.year && candidate.year && data.year !== candidate.year) return false;
  if (data.type && data.type !== "misc" && data.type !== candidate.type) return false;
  const first = data.authors?.[0], other = candidate.authors[0];
  if (first && other) {
    if (titleKey(first.family || first.literal) !== titleKey(other.family || other.literal)) return false;
    return !first.given || !other.given || titleKey(first.given)[0] === titleKey(other.given)[0];
  }
  return byDoi || titleKey(data.title).length >= 16;
}

function uniqueMatch(data, records, convert) {
  if (!Array.isArray(records)) return null;
  let match;
  for (const work of records) {
    let candidate;
    try { candidate = convert(work); } catch { continue; }
    if (!sameWork(data, candidate)) continue;
    if (match && (!candidate.doi || doiKey(candidate.doi) !== doiKey(match.doi))) return null;
    match = candidate;
  }
  return match;
}

export async function searchCitation(data, { fetchMetadata, doiHint, warnings, unavailable }) {
  async function get(url, accept = "application/json") {
    const host = new URL(url).hostname;
    if (unavailable.has(host)) return null;
    try {
      const response = await fetchMetadata(url, {
        headers: { Accept: accept, "User-Agent": "Paperbraid (https://github.com/HongyuHe/Paperbraid)" },
        signal: AbortSignal.timeout(5000),
      });
      if (response.status === 429 || response.status >= 500) unavailable.add(host);
      return response.ok ? await response.json() : null;
    } catch {
      unavailable.add(host);
      return null;
    }
  }

  const savedDoi = data.doi || data.url?.match(/doi\.org\/(10\.[^?#]+)/i)?.[1];
  const doi = doiKey(savedDoi || doiHint);
  if (/^10\.\d+\/\S+$/i.test(doi)) {
    const work = (await get("https://api.crossref.org/works/" + encodeURIComponent(doi)))?.message;
    if (work) {
      let record;
      try { record = crossref(work); } catch {}
      if (record && (!record.doi || doiKey(record.doi) === doi)) {
        if (!savedDoi && !sameWork(data, record, true)) {
          warnings.push(data.title + ": the PDF's DOI resolved to a different title or conflicting metadata. Ignored that record.");
        } else {
          data = mergeBibliography(data, { ...record, doi });
          if (!missingFields(data).length) return data;
        }
      }
    }
  }
  if (!usableTitle(data.title) || data.titleSource === "fallback" || data.title.length > 500) return data;
  const title = encodeURIComponent(data.title);
  const works = await get("https://api.crossref.org/works?query.bibliographic=" + title +
    "&rows=8&select=DOI,title,subtitle,author,container-title,published,type,page,volume,issue,publisher,URL");
  const match = uniqueMatch(data, works?.message?.items, crossref);
  if (match) data = mergeBibliography(data, match);
  if (!missingFields(data).length) return data;
  const records = await dblpMatches(data.title, get).catch(() => []);
  const dblp = uniqueMatch(data, records, (row) => bibliographySchema.parse(row));
  if (dblp) data = mergeBibliography(data, dblp);
  if (!missingFields(data).length) return data;
  const fallback = await get("https://api.openalex.org/works?filter=title.search:" + title +
    "&per_page=8&select=title,authorships,publication_year,doi,primary_location,biblio");
  const publication = uniqueMatch(data, fallback?.results, openAlex);
  return publication ? mergeBibliography(data, publication) : data;
}
