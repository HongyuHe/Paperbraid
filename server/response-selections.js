import { createHash } from "node:crypto";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";
import rehypeKatex from "rehype-katex";
import { displayMarkdown, projectResponse, RESPONSE_COORDINATES, isSelectableResponse } from "../shared/response-selections.js";
import { AppError } from "./schema.js";

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath)
  .use(remarkRehype, { allowDangerousHtml: true }).use(rehypeKatex);
export const responseHash = (text) => createHash("sha256").update(text).digest("hex");
function formula(node) {
  if (node.tagName === "annotation" && node.properties?.encoding === "application/x-tex")
    return (node.children || []).map((child) => child.value || "").join("");
  for (const child of node.children || []) { const found = formula(child); if (found !== null) return found; }
  return null;
}
export function responseText(markdown) {
  const tree = processor.runSync(processor.parse(displayMarkdown(markdown)));
  return projectResponse(tree, {
    tag: (node) => node.tagName,
    classes: (node) => node.properties?.className || [],
    text: (node) => ["text", "raw"].includes(node.type) ? node.value : null,
    children: (node) => node.children || [],
    math: formula,
    alt: (node) => node.properties?.alt,
  }).text;
}

export function snapshotResponseSelections(annotation, selections) {
  const seen = new Set();
  const rendered = new Map();
  return selections.map((selection) => {
    const thread = annotation.threads.find((item) => item.id === selection.threadId);
    const message = thread?.messages.find((item) => item.id === selection.messageId);
    if (!isSelectableResponse(message))
      throw new AppError("A selected response is unavailable. Remove that quote or select a completed response again.", 409);
    if (responseHash(message.text) !== selection.sourceHash)
      throw new AppError("A selected response changed. Select the passage again before submitting.", 409);
    if (!rendered.has(message.id)) rendered.set(message.id, responseText(message.text));
    const text = rendered.get(message.id);
    if (selection.end > text.length || text.slice(selection.start, selection.end) !== selection.text)
      throw new AppError("A response selection no longer matches its source. Select the passage again.", 409);
    const key = `${message.id}:${selection.start}:${selection.end}`;
    if (seen.has(key) || seen.has(selection.id)) throw new AppError("The same response selection was included more than once.");
    seen.add(key);
    seen.add(selection.id);
    return {
      ...selection,
      coordinateSpace: RESPONSE_COORDINATES,
      provider: ["codex", "claude"].includes(message.provider) ? message.provider : "manual",
      contextBefore: text.slice(Math.max(0, selection.start - 800), selection.start),
      contextAfter: text.slice(selection.end, selection.end + 800),
    };
  });
}
