import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { GitHubRepository, PREFIX, blobHash } from "../server/github.js";
import { LibrarySync } from "../server/sync.js";
import { Store } from "../server/store.js";
import { Groups } from "../server/groups.js";
import { setup, textAnnotation } from "./helpers.js";

const exec = promisify(execFile);
async function configureTestIdentity(transport) {
  await transport.init();
  await transport.git(["config", "--local", "user.name", "Hongyu Hè"]);
  await transport.git(["config", "--local", "user.email", "tests@example.org"]);
}

test("real Git pushes preserve unrelated files, use the sole author and reject stale previews", async (t) => {
  const f = await setup(t);
  const remote = path.join(f.directory, "remote.git");
  const work = path.join(f.directory, "work");
  await exec("git", ["init", "--bare", "--initial-branch=main", remote]);
  await exec("git", ["clone", remote, work]);
  await writeFile(path.join(work, "README.md"), "Keep this file.\n");
  const identity = ["-c", "user.name=Hongyu Hè", "-c", "user.email=tests@example.org", "-c", "commit.gpgSign=false"];
  await exec("git", ["add", "README.md"], { cwd: work });
  await exec("git", [...identity, "commit", "-m", "Seed fixture"], { cwd: work });
  await exec("git", ["push", "origin", "main"], { cwd: work });
  const transport = new GitHubRepository({ repository: "test/papers" }, { home: f.store.home, remote });
  await configureTestIdentity(transport);
  const snapshot = await transport.snapshot();
  const bytes = Buffer.from("[]\n");
  const head = await transport.publish(snapshot, new Map([[`${PREFIX}groups.json`, bytes]]));
  const after = await transport.snapshot();
  assert.equal(after.head, head);
  assert.equal(after.files[`${PREFIX}groups.json`].sha, blobHash(bytes));
  assert.deepEqual(await transport.blob(after.files[`${PREFIX}groups.json`].sha), bytes);
  const git = (...args) => exec("git", ["--git-dir", remote, ...args]);
  assert.equal((await git("show", `${head}:README.md`)).stdout, "Keep this file.\n");
  assert.equal((await git("show", "-s", "--format=%an|%cn|%ae|%ce|%B", head)).stdout, "Hongyu Hè|Hongyu Hè|tests@example.org|tests@example.org|Sync Paperbraid papers and discussions\n\n");
  await assert.rejects(transport.publish(snapshot, new Map()), /branch changed/);
  await assert.rejects(transport.blob("bad-id"), /identifier/);
  const badBranch = new GitHubRepository({ repository: "test/papers", branch: "missing" }, { home: f.store.home, remote });
  await assert.rejects(badBranch.snapshot(), /does not exist/);
  await transport.git(["config", "--local", "user.name", ""]);
  await assert.rejects(transport.publish(after, new Map()), /Git identity/);
  assert.equal((await transport.snapshot()).head, head);
});

test("real Git empty-repository round trip preserves PDFs, citations, annotations, replies and groups", async (t) => {
  const f = await setup(t);
  const remote = path.join(f.directory, "remote.git");
  await exec("git", ["init", "--bare", "--initial-branch=main", remote]);
  await f.store.annotate(f.paperId, { ...textAnnotation, submit: true });
  const [request] = await f.store.pending(f.paperId);
  await f.store.reply(f.paperId, request.id, "A preserved discussion.");
  await f.store.mutate(f.paperId, (doc) => { doc.document.bibliography = { title: "Cited paper", authors: [{ family: "Author" }], year: "2026" }; });
  const group = await f.groups.save(null, { name: "Seminar papers", paperIds: [f.paperId] });
  const config = { repository: "test/papers", authorEmail: "tests@example.org" };
  const transport = new GitHubRepository(config, { home: f.store.home, remote });
  await configureTestIdentity(transport);
  const sync = new LibrarySync(f.store, f.groups, { transport });
  await sync.configure(config);
  const plan = await sync.preview();
  assert.equal(plan.head, null);
  assert.equal(plan.summary.upload, 3);
  assert.equal((await exec("git", ["--git-dir", remote, "ls-tree", "HEAD"], {}).catch(() => ({ stdout: "empty" }))).stdout, "empty");
  await sync.apply({ planId: plan.id, confirmUpload: true });
  assert.equal((await sync.preview()).summary.unchanged, 3);
  const store = await new Store({ home: path.join(f.directory, "fresh-home") }).init();
  const groups = await new Groups(store).init();
  const second = new LibrarySync(store, groups, { transport: new GitHubRepository(config, { home: store.home, remote }) });
  await second.configure(config);
  const download = await second.preview();
  assert.equal(download.summary.download, 3);
  await second.apply({ planId: download.id });
  const entry = await store.entry(f.paperId);
  assert.deepEqual(await readFile(entry.pdfPath), await readFile(f.file));
  assert.deepEqual(await store.read(f.paperId), await f.store.read(f.paperId));
  assert.deepEqual(await groups.get(group.id), group);
  assert.equal((await second.preview()).summary.unchanged, 3);
});

test("changing the default branch at the same commit invalidates an approved sync preview", async (t) => {
  const f = await setup(t);
  const remote = path.join(f.directory, "remote.git");
  await exec("git", ["init", "--bare", "--initial-branch=main", remote]);
  const config = { repository: "test/papers", authorEmail: "tests@example.org" };
  const transport = new GitHubRepository(config, { home: f.store.home, remote });
  await configureTestIdentity(transport);
  const initial = await transport.snapshot();
  const head = await transport.publish(initial, new Map());
  const sync = new LibrarySync(f.store, f.groups, { transport });
  await sync.configure(config);
  const plan = await sync.preview();
  assert.equal(plan.branch, "main");
  await exec("git", ["--git-dir", remote, "update-ref", "refs/heads/other", head]);
  await exec("git", ["--git-dir", remote, "symbolic-ref", "HEAD", "refs/heads/other"]);
  const changed = await transport.snapshot();
  assert.equal(changed.head, head);
  assert.equal(changed.branch, "other");
  await assert.rejects(sync.apply({ planId: plan.id, confirmUpload: true }), /branch changed/);
  for (const branch of ["main", "other"])
    assert.equal((await exec("git", ["--git-dir", remote, "rev-parse", `refs/heads/${branch}`])).stdout.trim(), head);
});
