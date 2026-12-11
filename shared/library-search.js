export function paperMatchesQuery(paper, query, groups = []) {
  const words = query.normalize("NFKC").toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const text = [
    paper.title,
    paper.pdfPath?.split(/[\\/]/).at(-1),
    ...groups.filter((group) => group.paperIds.includes(paper.id)).map((group) => group.name),
  ].filter(Boolean).join(" ").normalize("NFKC").toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}
