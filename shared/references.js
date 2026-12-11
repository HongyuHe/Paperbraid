export function referenceMatches(text, targets) {
  const result = [];
  const byLabel = new Map(targets.map((t) => [`${t.type}:${t.number}`, t.id]));
  const add = (match, type, numbers) => {
    const ids = [
      ...new Set(
        numbers
          .map(
            (number) =>
              byLabel.get(`${type}:${number}`) ||
              (type !== "citation"
                ? byLabel.get(`${type}:${number.replace(/[a-z]$/i, "")}`)
                : null),
          )
          .filter(Boolean),
      ),
    ];
    if (ids.length)
      result.push({
        start: match.index,
        end: match.index + match[0].length,
        targetIds: ids,
      });
  };
  for (const match of text.matchAll(
    /\[\s*\d+[a-z]?(?:\s*[,;–—-]\s*\d+[a-z]?)*\s*\]/gi,
  )) {
    const numbers = [];
    for (const part of match[0].slice(1, -1).split(/[,;]/)) {
      const range = part.trim().match(/^(\d+)\s*[–—-]\s*(\d+)$/);
      if (range && Number(range[2]) - Number(range[1]) <= 100)
        for (let n = Number(range[1]); n <= Number(range[2]); n++)
          numbers.push(String(n));
      else numbers.push(part.trim());
    }
    add(match, "citation", numbers);
  }
  for (const match of text.matchAll(
    /\b(Fig(?:ure)?s?\.?|Eq(?:uation)?s?\.?|Tables?)\s*\(?([A-Z]?\d+(?:\.\d+)*[a-z]?)(?:\))?(?:(?:\s*(?:,|and|&)\s*)(?:\(?[A-Z]?\d+(?:\.\d+)*[a-z]?\)?))*/gi,
  )) {
    const type = /^fig/i.test(match[1])
      ? "figure"
      : /^eq/i.test(match[1])
        ? "equation"
        : "table";
    const numbers =
      match[0].slice(match[1].length).match(/[A-Z]?\d+(?:\.\d+)*[a-z]?/gi) ||
      [];
    add(match, type, numbers);
  }
  for (const match of text.matchAll(/\((\d+(?:\.\d+)*[a-z]?)\)/gi)) {
    if (
      !result.some((r) => match.index >= r.start && match.index < r.end) &&
      /\b(?:in|by|from|using|see|into|of)\s*$/i.test(
        text.slice(Math.max(0, match.index - 30), match.index),
      )
    )
      add(match, "equation", [match[1]]);
  }
  return result;
}
