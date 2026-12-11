function fencedBefore(value, position) {
  let fence = null;
  let math = false;
  for (const line of value.slice(0, position).split("\n")) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
    } else if (!fence && /^\s*\$\$\s*$/.test(line)) math = !math;
  }
  return Boolean(fence || math);
}

export function continueMarkdown(value, start, end = start) {
  if (fencedBefore(value, start)) return null;
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const before = value.slice(lineStart, start);
  const match = before.match(/^(\s*(?:>\s*)?)(?:(\d+)([.)])|([-+*]))\s+(\[[ xX]\]\s+)?(.*)$/);
  if (!match) {
    const quote = before.match(/^(\s*>\s?)(.*)$/);
    if (!quote) return null;
    return quote[2].trim() ? { start, end, text: `\n${quote[1]}` } : { start: lineStart, end, text: "" };
  }
  const [, indent, number, delimiter, bullet, task, body] = match;
  const tail = value.slice(end, value.indexOf("\n", end) < 0 ? value.length : value.indexOf("\n", end));
  if (!body.trim() && !tail.trim()) return { start: lineStart, end, text: "" };
  return { start, end, text: `\n${indent}${number ? `${Number(number) + 1}${delimiter}` : bullet} ${task ? "[ ] " : ""}` };
}

export function formatMarkdown(value, start, end, action) {
  const selected = value.slice(start, end);
  const wrap = (left, right = left, placeholder = "text") => ({ start, end, text: left + (selected || placeholder) + right, selectStart: left.length, selectEnd: left.length + (selected || placeholder).length });
  if (action === "bold") return wrap("**");
  if (action === "italic") return wrap("*");
  if (action === "code") return wrap("`", "`", "code");
  if (action === "link") return wrap("[", "](https://)", "link text");
  if (action === "math") return wrap("$", "$", "x^2");
  if (action === "blockmath") {
    const left = `${start && value[start - 1] !== "\n" ? "\n" : ""}$$\n`;
    return wrap(left, `\n$$${end < value.length && value[end] !== "\n" ? "\n" : ""}`, "E = mc^2");
  }
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = value.indexOf("\n", end) < 0 ? value.length : value.indexOf("\n", end);
  const lines = value.slice(lineStart, lineEnd).split("\n");
  const text = lines.map((line, i) => line.replace(/^(\s*)(?:(?:\d+[.)]|[-+*])\s+)?/, (_, indent) => `${indent}${action === "ordered" ? `${i + 1}.` : "-"} `)).join("\n");
  return { start: lineStart, end: lineEnd, text, selectStart: text.length, selectEnd: text.length };
}
