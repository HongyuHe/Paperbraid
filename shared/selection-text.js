export function readableText(text = "", reference = "") {
  const words = new Set(
    (reference.normalize("NFKC").match(/[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*/gu) || [])
      .map((word) => word.toLocaleLowerCase()),
  );
  return text
      .normalize("NFKC")
      .replace(/([\p{L}\p{M}])\u00ad\s*(?=[\p{L}\p{M}])/gu, "$1")
      .replace(
        /([\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*)[-\u2010]([ \t]*\r?\n[ \t]*|[ \t]+)([\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*)/gu,
        (match, left, gap, right) => {
          const joined = left + right;
          const hyphenated = `${left}-${right}`;
          if (words.has(hyphenated.toLocaleLowerCase())) return hyphenated;
          if (words.has(joined.toLocaleLowerCase())) return joined;
          if (!gap.includes("\n")) return match;
          if (left.length === 1 || left.includes("-") || right.includes("-"))
            return hyphenated;
          return joined;
        },
      )
      .replace(/\u00ad/g, "")
      .replace(/\s+/g, " ")
      .trim();
}

export function selectionText(part) {
  return readableText(
    part.anchor.quote?.exact || part.anchor.snippet || "",
    [part.context?.paragraph, part.context?.pageText].filter(Boolean).join("\n"),
  );
}
