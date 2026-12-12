import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

test("install-skill upgrades the old name and preserves existing instructions", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "braid installer "));
  t.after(() => rm(home, { recursive: true, force: true }));
  const codex = path.join(home, "custom-codex");
  const claude = path.join(home, ".claude");
  const env = {
    ...process.env, HOME: home, USERPROFILE: home,
    CODEX_HOME: codex, PAPERBRAID_HOME: path.join(home, "library"),
  };
  const install = (...args) => exec(process.execPath, ["bin/braid.js", "install-skill", ...args], { env });
  const old = path.join(codex, "skills", "paperbraid");
  const custom = "---\nname: paperbraid\n---\n<paper>.pdf.paperbraid.json\nCustom instructions\n";
  await mkdir(old, { recursive: true });
  await writeFile(path.join(old, "SKILL.md"), custom);
  const { stdout } = await install();
  const destinations = [codex, claude].map((root) => path.join(root, "skills", "braid"));
  assert.deepEqual(JSON.parse(stdout).installed, destinations);
  await assert.rejects(readdir(old), { code: "ENOENT" });
  for (const directory of destinations) {
    const skill = await readFile(path.join(directory, "SKILL.md"), "utf8");
    assert.match(skill, /^name: braid$/m);
    assert.doesNotMatch(skill, /\{\{PAPERBRAID\}\}/);
  }
  await install("--target", "codex");
  const backups = (await readdir(destinations[0])).filter((file) => file.endsWith(".bak"));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(path.join(destinations[0], backups[0]), "utf8"), custom);
  const unrelated = path.join(destinations[1], "SKILL.md");
  await writeFile(unrelated, "---\nname: braid\n---\nAnother project\n");
  await assert.rejects(install(), /different skill/);
  assert.match(await readFile(unrelated, "utf8"), /Another project/);
});
