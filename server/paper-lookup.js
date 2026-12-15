import { readFile } from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { normalizeText } from "../shared/geometry.js";
import { paperLocationHref } from "../shared/paper-links.js";

// The parent chooses the snapshot. Neither tool accepts a path or a paper ID.
const { paperId, pages } = JSON.parse(await readFile(process.argv[2], "utf8"));
const server = new McpServer({ name: "paperbraid", version: "1.0.0" });
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const pageNumber = z.number().int().min(1).max(pages.length);
const maxHits = 8;
const maxChars = 8000;

function result(text, isError = false) {
  return { content: [{ type: "text", text }], isError };
}

function link(page) {
  return `[PDF page ${page}](${paperLocationHref(paperId, { page })})`;
}

server.registerTool("search_paper", {
  description: "Find a literal word or phrase in this PDF, ignoring case and whitespace differences. Returns one excerpt per matching page. Use read_page to check the full context.",
  annotations,
  inputSchema: z.strictObject({
    query: z.string().trim().min(1).max(200),
    startPage: pageNumber.optional().describe("First PDF page to search, inclusive. Defaults to 1."),
  }),
}, ({ query, startPage = 1 }) => {
  const phrase = normalizeText(query).toLowerCase();
  if (!phrase) return result("Enter a nonempty search phrase.", true);
  const hits = [];
  for (let page = startPage; page <= pages.length; page++) {
    const text = normalizeText(pages[page - 1]);
    const index = text.toLowerCase().indexOf(phrase);
    if (index < 0) continue;
    if (hits.length === maxHits) {
      hits.push(`More matching pages available. Continue with startPage=${page}.`);
      break;
    }
    const excerpt = text.slice(Math.max(0, index - 140), index + phrase.length + 180);
    hits.push(`${link(page)}\n${excerpt}`);
  }
  return result(hits.join("\n\n") || "No matches in the extracted text. Try a shorter phrase or read a page by number.");
});

server.registerTool("read_page", {
  description: "Read extracted text from a 1-based PDF page of this paper. Includes a Paperbraid citation link and a continuation offset for long pages.",
  annotations,
  inputSchema: z.strictObject({
    page: pageNumber,
    offset: z.number().int().nonnegative().optional().describe("Continuation offset from a previous result."),
  }),
}, ({ page, offset = 0 }) => {
  const text = pages[page - 1];
  if (!text.trim()) return result(`${link(page)} has no extracted text. Ask the reader for a region image if needed.`);
  if (offset >= text.length) return result("Offset past the end of the page.", true);
  const end = offset + maxChars;
  const more = end < text.length ? `\n\nContinue with page=${page}, offset=${end}.` : "";
  return result(`${link(page)}\n${text.slice(offset, end)}${more}`);
});

await server.connect(new StdioServerTransport());
