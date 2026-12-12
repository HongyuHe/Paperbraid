import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { LibrarySync } from "../server/sync.js";
import {
  GitHubRepository,
  PREFIX,
  blobHash,
  parseRepository,
} from "../server/github.js";
import { Store } from "../server/store.js";
import { Groups } from "../server/groups.js";
import { setup, regionAnnotation, textAnnotation } from "./helpers.js";

class MemoryRemote {
  constructor() {
    this.files = new Map();
    this.head = null;
    this.calls = 0;
  }
  async snapshot() {
    return {
      head: this.head,
      tree: this.head,
      branch: "main",
      private: true,
      files: Object.fromEntries(
        [...this.files].map(([name, bytes]) => [
          name,
          { sha: blobHash(bytes), size: bytes.length },
        ]),
      ),
    };
  }
  async blob(sha) {
    const found = [...this.files.values()].find((b) => blobHash(b) === sha);
    if (!found) throw Error("missing blob");
    return found;
  }
  async publish(snapshot, changes) {
    assert.equal(this.head, snapshot.head);
    this.calls++;
    for (const [name, data] of changes) this.files.set(name, data);
    this.files.set(
      `${PREFIX}format.json`,
      Buffer.from(JSON.stringify({ format: "paperbraid", version: 1 })),
    );
    this.head = String(this.calls).padStart(40, "0");
    return this.head;
  }
}
async function make(t) {
  const f = await setup(t);
  const remote = new MemoryRemote();
  const sync = new LibrarySync(f.store, f.groups, { transport: remote });
  await sync.configure({ repository: "https://github.com/test/papers.git" });
  return { ...f, remote, sync };
}
async function otherDevice(f) {
  const store = await new Store({
    home: path.join(f.directory, "other-device"),
  }).init();
  const groups = await new Groups(store).init();
  const sync = new LibrarySync(store, groups, { transport: f.remote });
  await sync.configure({ repository: "test/papers" });
  return { store, groups, sync };
}
async function perform(sync, options = {}) {
  const plan = await sync.preview();
  return sync.apply({ planId: plan.id, confirmUpload: true, ...options });
}

test("preview is read-only and upload requires explicit confirmation", async (t) => {
  const f = await make(t);
  await f.store.annotate(f.paperId, textAnnotation);
  const plan = await f.sync.preview();
  assert.equal(plan.summary.upload, 2);
  assert.equal(f.remote.calls, 0);
  await assert.rejects(
    f.sync.apply({ planId: plan.id, commitMessage: "Save seminar notes" }),
    /Confirm the reviewed uploads/,
  );
  await assert.rejects(
    f.sync.apply({ planId: plan.id, confirmUpload: true, commitMessage: "Bad\0message" }),
    /null characters/,
  );
  assert.equal(f.remote.calls, 0);
  await f.sync.apply({ planId: plan.id, confirmUpload: true });
  assert.equal(f.remote.calls, 1);
  assert.equal((await f.sync.preview()).summary.unchanged, 2);
});

test("two devices synchronize PDFs, images, notes, archived chat history, and folder memberships", async (t) => {
  const f = await make(t);
  const a = await f.store.annotate(f.paperId, {
    ...regionAnnotation,
    submit: true,
  });
  const request = (await f.store.pending(f.paperId))[0];
  await f.store.reply(f.paperId, request.id, "Archived answer with a figure.");
  await f.store.updateAnnotation(f.paperId, a.id, {
    note: "Revised note",
    restart: true,
  });
  await f.groups.save(null, { name: "First group", paperIds: [f.paperId] });
  await f.groups.save(null, { name: "Second group", paperIds: [f.paperId] });
  await perform(f.sync);
  const b = await otherDevice(f);
  const plan = await b.sync.preview();
  assert.equal(plan.summary.download, 3);
  const membership = plan.rows.find((row) => row.path === PREFIX + "groups.json");
  assert.equal(membership.title, "Folders");
  assert.equal(membership.kind, "Folder membership");
  await b.sync.apply({ planId: plan.id });
  const doc = await b.store.read(f.paperId);
  assert.equal(
    doc.annotations[0].threads[0].messages[1].text,
    "Archived answer with a figure.",
  );
  assert.equal(doc.annotations[0].threads.length, 2);
  assert.equal((await b.groups.list()).length, 2);
  assert.ok(doc.annotations[0].anchor.image.data.length > 1000);
  const copy = await b.store.entry(f.paperId);
  assert.ok(copy.pdfPath.startsWith(b.store.home));
  assert.equal(
    createHash("sha256")
      .update(await readFile(copy.pdfPath))
      .digest("hex"),
    doc.document.sha256,
  );
  await b.store.annotate(f.paperId, {
    ...textAnnotation,
    note: "Added on the other device.",
  });
  await perform(b.sync);
  const received = await perform(f.sync);
  assert.equal(received.downloaded, 1);
  assert.equal((await f.store.read(f.paperId)).annotations.length, 2);
});

test("concurrent local and remote annotation changes stop for an explicit version choice", async (t) => {
  const f = await make(t);
  await perform(f.sync);
  const b = await otherDevice(f);
  await perform(b.sync);
  await f.store.annotate(f.paperId, {
    ...textAnnotation,
    note: "Local version",
  });
  await b.store.annotate(f.paperId, {
    ...textAnnotation,
    note: "Remote version",
  });
  await perform(b.sync);
  const plan = await f.sync.preview();
  assert.equal(plan.summary.conflict, 1);
  await assert.rejects(
    f.sync.apply({ planId: plan.id, confirmUpload: true }),
    /every conflict/,
  );
  assert.equal(
    (await f.store.read(f.paperId)).annotations[0].note,
    "Local version",
  );
  const file = plan.rows.find((r) => r.action === "conflict").path;
  await f.sync.apply({ planId: plan.id, resolutions: { [file]: "remote" } });
  assert.equal(
    (await f.store.read(f.paperId)).annotations[0].note,
    "Remote version",
  );
  const backups = await (
    await import("node:fs/promises")
  ).readdir(path.join(f.store.home, "sync-backups"));
  assert.equal(backups.length, 1);
  const backup = JSON.parse(
    await readFile(
      path.join(
        f.store.home,
        "sync-backups",
        backups[0],
        f.paperId,
        "annotations.json",
      ),
      "utf8",
    ),
  );
  assert.equal(backup.annotations[0].note, "Local version");
});

test("changes after preview and a moving remote branch invalidate approval", async (t) => {
  const f = await make(t);
  const plan = await f.sync.preview();
  await f.store.annotate(f.paperId, textAnnotation);
  await assert.rejects(
    f.sync.apply({ planId: plan.id, confirmUpload: true }),
    /local library changed/,
  );
  assert.equal(f.remote.calls, 0);
  const next = await f.sync.preview();
  f.remote.head = "f".repeat(40);
  await assert.rejects(
    f.sync.apply({ planId: next.id, confirmUpload: true }),
    /GitHub branch changed/,
  );
  assert.equal(f.remote.calls, 0);
});

test("incomplete, mismatched, or queued remote papers never overwrite the local library", async (t) => {
  const f = await make(t);
  await perform(f.sync);
  const file = `${PREFIX}papers/${f.paperId}/annotations.json`;
  const original = Buffer.from(f.remote.files.get(file));
  const bad = JSON.parse(original);
  bad.document.sha256 = "0".repeat(64);
  f.remote.files.set(file, Buffer.from(JSON.stringify(bad)));
  await assert.rejects(f.sync.preview(), /fingerprint mismatch/);
  assert.equal(
    (await f.store.read(f.paperId)).document.sha256,
    f.doc.document.sha256,
  );
  f.remote.files.set(file, original);
  f.remote.files.delete(`${PREFIX}papers/${f.paperId}/paper.pdf`);
  await assert.rejects(f.sync.preview(), /Incomplete paper/);
});

test("pending local questions block sync and never trigger an agent during preview", async (t) => {
  const f = await make(t);
  await f.store.annotate(f.paperId, { ...textAnnotation, submit: true });
  const plan = await f.sync.preview();
  assert.equal(plan.blocked.length, 1);
  await assert.rejects(
    f.sync.apply({ planId: plan.id, confirmUpload: true }),
    /pending answer/,
  );
  assert.equal(f.remote.calls, 0);
});

test("repository config rejects credentials and unsupported URL/path input", () => {
  assert.equal(
    parseRepository("https://github.com/example/paper-library.git"),
    "example/paper-library",
  );
  for (const value of [
    "https://token@github.com/a/b",
    "https://other.example/a/b",
    "../../other",
    "a/b/c",
  ])
    assert.throws(() => parseRepository(value));
});
