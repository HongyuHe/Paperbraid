export const DEFAULT_PAPER_SORT = "addedAt:desc";

export const PAPER_SORT_OPTIONS = {
  "addedAt:desc": "Date added (newest)",
  "addedAt:asc": "Date added (oldest)",
  "title:asc": "Title (A to Z)",
  "title:desc": "Title (Z to A)",
  "publicationDate:desc": "Publication date (newest)",
  "publicationDate:asc": "Publication date (oldest)",
  "pageCount:desc": "Page count (most)",
  "pageCount:asc": "Page count (fewest)",
};

const titles = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortPapers(papers, sort) {
  const [field, order] = sort.split(":");
  const direction = order === "desc" ? -1 : 1;
  return [...papers].sort((left, right) => {
    const a = left[field];
    const b = right[field];
    if (Boolean(a) !== Boolean(b)) return a ? -1 : 1;
    const byTitle = titles.compare(left.title, right.title);
    if (field === "title") return direction * byTitle;
    if (a === b || (!a && !b)) return byTitle;
    return direction * (a < b ? -1 : 1);
  });
}
