import test from "node:test";
import assert from "node:assert/strict";
import { continueMarkdown, formatMarkdown } from "../shared/markdown-editing.js";
const enter = (text) => continueMarkdown(text, text.length)?.text;

test("Enter continues numbered, nested, bullet, task and quoted lists", () => {
  assert.equal(enter("1. First item"), "\n2. ");
  assert.equal(enter("9) Ninth item"), "\n10) ");
  assert.equal(enter("  3. Nested item"), "\n  4. ");
  assert.equal(enter("- Item"), "\n- ");
  assert.equal(enter("* [x] Done"), "\n* [ ] ");
  assert.equal(enter("> 2. Quoted"), "\n> 3. ");
  assert.equal(enter("> Quote"), "\n> ");
});
test("empty items end lists and Enter stays literal inside code and math blocks", () => {
  assert.deepEqual(continueMarkdown("1. First\n2. ", 12), { start: 9, end: 12, text: "" });
  assert.equal(enter("  - [ ] "), "");
  assert.equal(enter("```js\n1. text"), undefined);
  assert.equal(enter("$$\n1. x"), undefined);
  assert.equal(enter("```\n1. text\n```\n1. Back"), "\n2. ");
  assert.equal(enter("Plain paragraph"), undefined);
});
test("formatting wraps selections and inserts editable inline/block LaTeX", () => {
  assert.equal(formatMarkdown("Hello", 0, 5, "bold").text, "**Hello**");
  assert.equal(formatMarkdown("", 0, 0, "math").text, "$x^2$");
  assert.equal(formatMarkdown("Hello", 5, 5, "blockmath").text, "\n$$\nE = mc^2\n$$");
  assert.equal(formatMarkdown("one\ntwo", 0, 7, "ordered").text, "1. one\n2. two");
  assert.equal(formatMarkdown("- one\n- two", 0, 11, "ordered").text, "1. one\n2. two");
});
