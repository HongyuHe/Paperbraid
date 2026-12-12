export function paperMatchesQuery(paper, query, folders = []) {
  const words = query.normalize("NFKC").toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const text = [
    paper.title,
    paper.pdfPath?.split(/[\\/]/).at(-1),
    ...folders.filter((folder) => folder.paperIds.includes(paper.id)).map((folder) => folder.name),
  ].filter(Boolean).join(" ").normalize("NFKC").toLocaleLowerCase();
  return words.every((word) => text.includes(word));
}
