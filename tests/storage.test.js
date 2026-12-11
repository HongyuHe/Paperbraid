import test from "node:test";
import assert from "node:assert/strict";
import { migrateStorage } from "../web/storage.js";

function storage(values) {
  return Object.defineProperties({ ...values }, {
    getItem: { value(key) { return this[key] ?? null; } },
    setItem: { value(key, value) { this[key] = String(value); } },
  });
}

test("renaming preserves Paperpie preferences, open tabs, and unsent drafts over stale Paperbraid values", () => {
  const workspace = JSON.stringify({ tabs: [{ id: "paper", title: "Research" }], views: { paper: { position: { page: 4 }, zoom: "fit" } } });
  const draft = JSON.stringify({ reply: "An unsent follow-up", editing: true, note: "Edited note" });
  const local = storage({
    "paperpie-theme": "dark",
    "paperpie-ui-text-size": "150",
    "paperpie-workspace": workspace,
    "paperbraid-theme": "light",
    "unrelated-key": "untouched",
  });
  const session = storage({ "paperpie-thread-draft:annotation:thread": draft });
  migrateStorage(local);
  migrateStorage(session);
  assert.equal(local.getItem("paperbraid-theme"), "dark");
  assert.equal(local.getItem("paperbraid-ui-text-size"), "150");
  assert.equal(local.getItem("paperbraid-workspace"), workspace);
  assert.equal(local.getItem("paperpie-workspace"), workspace);
  assert.equal(local.getItem("unrelated-key"), "untouched");
  assert.equal(session.getItem("paperbraid-thread-draft:annotation:thread"), draft);
  local.setItem("paperbraid-theme", "light");
  session.setItem("paperbraid-thread-draft:annotation:thread", "{}");
  migrateStorage(local);
  migrateStorage(session);
  assert.equal(local.getItem("paperbraid-theme"), "light");
  assert.equal(session.getItem("paperbraid-thread-draft:annotation:thread"), "{}");
});
