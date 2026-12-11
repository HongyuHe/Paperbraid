import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Store } from "../server/store.js";
import { Groups } from "../server/groups.js";
import { createFixture } from "../scripts/create-fixture.js";

export async function setup(t, { rotate = false } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "paperbraid-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = await createFixture(path.join(directory, "paper.pdf"), {
    rotate,
  });
  const store = await new Store({ home: path.join(directory, "home") }).init();
  const groups = await new Groups(store).init();
  const doc = await store.openPaper(file);
  return { directory, file, store, groups, doc, paperId: doc.document.id };
}
export const textAnnotation = {
  kind: "text",
  note: "What does the safety guarantee cover?",
  anchor: {
    page: 1,
    rects: [{ x: 0.0768, y: 0.4189, width: 0.38, height: 0.085 }],
    quote: { exact: "A packet follows a sequence of forwarding decisions." },
  },
};
export const regionAnnotation = {
  kind: "region",
  note: "Why is the lower node forbidden?",
  anchor: {
    page: 2,
    rects: [{ x: 0.077, y: 0.198, width: 0.846, height: 0.253 }],
    quote: { exact: "" },
  },
};
export async function waitUntil(fn, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("Timed out waiting for the expected state.");
}
