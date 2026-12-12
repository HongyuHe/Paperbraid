import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { setup, textAnnotation } from "./helpers.js";
import { LocalZotero } from "../server/zotero-local.js";
import { Zotero } from "../server/zotero.js";
import { Store } from "../server/store.js";
const exec = promisify(execFile);

test("legacy Paperchat sidecars migrate without losing annotations or the original file", async (t) => {
  const f = await setup(t);
  const a = await f.store.annotate(f.paperId, textAnnotation);
  const old = `${f.file}.paperchat.json`;
  await rename(`${f.file}.paperbraid.json`, old);
  const registry = await f.store.library();
  registry[0].sidecarPath = old;
  await writeFile(f.store.registryFile, JSON.stringify(registry));
  const store = await new Store({ home: f.store.home }).init();
  assert.equal((await store.read(f.paperId)).annotations[0].id, a.id);
  assert.equal(
    (await store.entry(f.paperId)).sidecarPath,
    `${registry[0].pdfPath}.paperbraid.json`,
  );
  assert.equal(JSON.parse(await readFile(old)).annotations[0].id, a.id);
});

test("direct storage search and import work without an API or readable database", async (t) => {
  const f = await setup(t);
  const directory = path.join(f.directory, "Zotero");
  const folder = path.join(directory, "storage", "LOCAL001");
  await mkdir(folder, { recursive: true });
  await copyFile(f.file, path.join(folder, "OpenFlow paper.pdf"));
  await writeFile(path.join(directory, "zotero.sqlite"), "unreadable database");
  const zotero = new Zotero({
    directory,
    userHome: f.directory,
    source: "local",
  });
  assert.equal((await zotero.status()).source, "local");
  assert.equal((await zotero.status()).metadataAvailable, false);
  const results = await zotero.search("openflow");
  assert.equal(results.total, 1);
  assert.equal(results.items[0].key, "LOCAL001");
  const attachments = await zotero.attachments("LOCAL001");
  assert.equal(attachments.length, 1);
  const imported = await zotero.import(f.store, "LOCAL001");
  assert.equal(imported.document.zotero.source, "local");
  assert.equal(imported.zoteroImport.source, "unavailable");
  assert.match(imported.zoteroImport.warnings[0], /without Zotero annotations/);
  assert.match(
    imported.pdfPath,
    /Zotero\/storage\/LOCAL001\/OpenFlow paper.pdf$/,
  );
  assert.equal(
    await readFile(path.join(directory, "zotero.sqlite"), "utf8"),
    "unreadable database",
  );
});

test("a readable local Zotero database supplies metadata, groups, linked files, and excludes deleted items", async (t) => {
  const f = await setup(t);
  const directory = path.join(f.directory, "Zotero");
  await mkdir(path.join(directory, "storage", "ATTACH01"), { recursive: true });
  await copyFile(
    f.file,
    path.join(directory, "storage", "ATTACH01", "stored.pdf"),
  );
  const linked = path.join(f.directory, "linked.pdf");
  await copyFile(f.file, linked);
  const script = `import sqlite3,sys\nc=sqlite3.connect(sys.argv[1])\nc.executescript("""CREATE TABLE libraries(libraryID INTEGER,type TEXT); CREATE TABLE groups(libraryID INTEGER,groupID INTEGER,name TEXT); CREATE TABLE items(itemID INTEGER,key TEXT,libraryID INTEGER); CREATE TABLE itemAttachments(itemID INTEGER,parentItemID INTEGER,path TEXT,contentType TEXT); CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER); CREATE TABLE itemDataValues(valueID INTEGER,value TEXT); CREATE TABLE fields(fieldID INTEGER,fieldName TEXT); CREATE TABLE creators(creatorID INTEGER,lastName TEXT); CREATE TABLE itemCreators(itemID INTEGER,creatorID INTEGER,orderIndex INTEGER); CREATE TABLE deletedItems(itemID INTEGER); INSERT INTO libraries VALUES(1,'user'),(2,'group'); INSERT INTO groups VALUES(2,99,'Research'); INSERT INTO items VALUES(1,'PARENT01',1),(2,'ATTACH01',1),(3,'LINKED01',2),(4,'DELETED1',1); INSERT INTO itemAttachments VALUES(2,1,'storage:stored.pdf','application/pdf'),(4,1,'storage:stored.pdf','application/pdf'); INSERT INTO fields VALUES(1,'title'),(2,'date'); INSERT INTO itemDataValues VALUES(1,'Reliable networks'),(2,'2026'); INSERT INTO itemData VALUES(1,1,1),(1,2,2); INSERT INTO creators VALUES(1,'Researcher'); INSERT INTO itemCreators VALUES(1,1,0); INSERT INTO deletedItems VALUES(4);""")\nc.execute('INSERT INTO itemAttachments VALUES(3,NULL,?,?)',(sys.argv[2],'application/pdf'))\nc.commit()\nc.close()`;
  await exec("python3", [
    "-c",
    script,
    path.join(directory, "zotero.sqlite"),
    linked,
  ]);
  await exec("python3", [
    "-c",
    `import sqlite3,sys,json
c=sqlite3.connect(sys.argv[1])
c.executescript("CREATE TABLE itemAnnotations(itemID INTEGER,parentItemID INTEGER,type INTEGER,authorName TEXT,text TEXT,comment TEXT,color TEXT,pageLabel TEXT,sortIndex TEXT,position TEXT); INSERT INTO items VALUES(5,'LOCALANN',2),(6,'DELETANN',2); INSERT INTO deletedItems VALUES(6);")
for item_id in [5,6]:
 c.execute('INSERT INTO itemAnnotations VALUES(?,?,?,?,?,?,?,?,?,?)',(item_id,3,5,'','A packet follows a sequence of forwarding decisions.','A local database note','#5fb236','1','00000|000100|00050',json.dumps({'pageIndex':0,'rects':[[47,400,280,445]]})))
c.commit()
c.close()`,
    path.join(directory, "zotero.sqlite"),
  ]);
  const local = new LocalZotero({ directory, userHome: f.directory });
  assert.equal((await local.status()).metadataAvailable, true);
  assert.equal(
    (await local.search("Researcher 2026")).items[0].title,
    "Reliable networks",
  );
  assert.equal((await local.attachments("PARENT01")).length, 1);
  assert.equal((await local.libraries())[1].id, "groups/99");
  assert.equal((await local.search("", "groups/99")).total, 1);
  const dated = await local.import(f.store, "ATTACH01");
  assert.equal(dated.document.bibliography.publicationDate, "2026");
  const imported = await local.import(f.store, "LINKED01", "groups/99");
  assert.match(imported.pdfPath, /linked.pdf$/);
  assert.equal(imported.annotations.length, 1);
  assert.equal(imported.annotations[0].zotero.type, "underline");
  assert.equal(imported.annotations[0].note, "A local database note");
  assert.equal(imported.annotations[0].zotero.library, "groups/99");
  assert.equal(imported.zoteroImport.source, "local");
});

test("Paperpie migration replaces an older Paperbraid sidecar and preserves archived discussions", async (t) => {
  const f = await setup(t);
  const a = await f.store.annotate(f.paperId, {
    ...textAnnotation,
    submit: true,
  });
  const request = (await f.store.pending(f.paperId))[0];
  await f.store.reply(
    f.paperId,
    request.id,
    "Keep this answer through the rename.",
  );
  const oldChat = `${f.file}.paperchat.json`;
  await copyFile(`${f.file}.paperbraid.json`, oldChat);
  await f.store.updateAnnotation(f.paperId, a.id, {
    note: "Revised question",
    restart: true,
  });
  const latest = await f.store.read(f.paperId);
  const oldPie = `${f.file}.paperpie.json`;
  await rename(`${f.file}.paperbraid.json`, oldPie);
  await copyFile(oldChat, `${f.file}.paperbraid.json`);
  const registry = await f.store.library();
  registry[0].sidecarPath = oldPie;
  await writeFile(f.store.registryFile, JSON.stringify(registry));
  const migrated = await new Store({ home: f.store.home }).init();
  assert.deepEqual(await migrated.read(f.paperId), latest);
  assert.equal(
    (await migrated.read(f.paperId)).annotations[0].threads.length,
    2,
  );
  assert.equal(
    JSON.parse(await readFile(oldPie)).annotations[0].note,
    "Revised question",
  );
  assert.equal(
    JSON.parse(await readFile(oldChat)).annotations[0].threads.length,
    1,
  );
  const reopened = await migrated.openPaper(f.file);
  assert.equal(reopened.document.id, f.paperId);
  assert.deepEqual(reopened.annotations, latest.annotations);
  const backup = `${f.file}.paperbraid.json.before-paperbraid.bak`;
  assert.deepEqual(JSON.parse(await readFile(backup)), JSON.parse(await readFile(oldChat)));
  await migrated.updateAnnotation(f.paperId, a.id, { note: "Edited after migration", restart: true });
  const next = await new Store({ home: f.store.home }).init();
  assert.equal((await next.read(f.paperId)).annotations[0].note, "Edited after migration");
  assert.equal(JSON.parse(await readFile(oldPie)).annotations[0].note, "Revised question");
  assert.deepEqual(JSON.parse(await readFile(backup)), JSON.parse(await readFile(oldChat)));
});
