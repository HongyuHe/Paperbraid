import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setup } from "./helpers.js";

const exec = promisify(execFile);

test("folder commands and existing shortcuts use the same library and context", async (t) => {
  const { store, groups, paperId } = await setup(t);
  const cli = async (...args) => {
    const { stdout } = await exec(process.execPath, ["bin/braid.js", ...args], {
      env: { ...process.env, PAPERBRAID_HOME: store.home },
    });
    return JSON.parse(stdout);
  };
  const original = await groups.save(null, { name: "Seminar", paperIds: [paperId] });
  assert.deepEqual((await cli("list")).folders, [original]);
  assert.deepEqual(await cli("folder", "list"), [original]);
  const folder = await cli("folder", "create", "Reading queue");
  await cli("folder", "add", folder.id, paperId);
  assert.deepEqual((await cli("group", "list")).find((f) => f.id === folder.id).paperIds, [paperId]);
  for (const option of ["--folder", "--group"]) {
    const bundle = await cli("context", option, folder.id);
    assert.equal(bundle.name, folder.name);
    assert.deepEqual(bundle.paperIds, [paperId]);
  }
  await cli("folder", "remove", folder.id, paperId);
  assert.deepEqual((await groups.get(folder.id)).paperIds, []);
  assert.deepEqual(await groups.get(original.id), original);
});
