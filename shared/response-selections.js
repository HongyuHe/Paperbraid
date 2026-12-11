export const MAX_RESPONSE_SELECTIONS = 12;
export const MAX_RESPONSE_QUOTE = 6000;
export const MAX_RESPONSE_COMMENT = 8000;
export const RESPONSE_COORDINATES = "rendered-response-v1";

export function isSelectableResponse(message) {
  return message?.role === "assistant" && typeof message.text === "string" && Boolean(message.text.trim()) && (!message.state || message.state === "complete");
}

export function displayMarkdown(text) {
  return text.split(/(```[\s\S]*?```|`[^`]*`)/g).map((part, index) => index % 2 ? part : part
    .replace(/\\{1,2}\[([\s\S]*?)\\{1,2}\]/g, (_, formula) => `\n$$\n${formula}\n$$\n`)
    .replace(/\\{1,2}\(([\s\S]*?)\\{1,2}\)/g, (_, formula) => `$${formula}$`)).join("");
}

const blocks = new Set(["p", "div", "pre", "blockquote", "li", "ul", "ol", "table", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section"]);
const tableContainers = new Set(["table", "thead", "tbody", "tfoot", "tr"]);

export function projectResponse(root, adapter) {
  let text = "";
  const segments = [];
  const append = (node, value, atomic = false) => {
    if (!value) return;
    segments.push({ node, start: text.length, end: text.length + value.length, atomic });
    text += value;
  };
  const newline = () => { if (text && !text.endsWith("\n")) text += "\n"; };
  function visit(node, parentTag) {
    const tag = adapter.tag(node);
    const classes = adapter.classes(node);
    if (classes.includes("katex-mathml")) return;
    if (classes.includes("katex")) {
      const formula = adapter.math(node);
      if (formula !== null) { append(node, `$${formula}$`, true); return; }
    }
    const value = adapter.text(node);
    if (value !== null) {
      if (tableContainers.has(parentTag) && !value.trim()) return;
      append(node, value);
      return;
    }
    if (tag === "br") { text += "\n"; return; }
    if (tag === "img") { append(node, adapter.alt(node) || "Image", true); return; }
    if (blocks.has(tag)) newline();
    for (const child of adapter.children(node)) visit(child, tag);
    if (blocks.has(tag)) newline();
    if (tag === "td" || tag === "th") text += "\t";
  }
  for (const node of adapter.children(root)) visit(node);
  return { text, segments };
}

export function sameResponseSelection(a, b) {
  return a.messageId === b.messageId && a.threadId === b.threadId && a.sourceHash === b.sourceHash && a.start === b.start && a.end === b.end;
}

export function responseSelectionMarkdown(selections = []) {
  return selections.map((selection, index) => [
    `**Quoted response ${index + 1}** (message ${selection.messageId}, thread ${selection.threadId})`,
    selection.text.split("\n").map((line) => `> ${line}`).join("\n"),
    selection.comment ? `**Comment on this selection:**\n${selection.comment}` : "",
  ].filter(Boolean).join("\n\n")).join("\n\n");
}
