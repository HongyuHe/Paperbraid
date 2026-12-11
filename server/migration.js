import { constants, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import lockfile from "proper-lockfile";

export function defaultHome() {
  return (
    process.env.PAPERBRAID_HOME ||
    process.env.PAPERPIE_HOME ||
    process.env.PAPERCHAT_HOME ||
    path.join(os.homedir(), ".paperbraid")
  );
}

export async function migrateSidecar(pdfPath) {
  const current = `${pdfPath}.paperbraid.json`;
  const candidates = ["paperpie", "paperchat"]
    .map((suffix) => `${pdfPath}.${suffix}.json`)
    .filter(existsSync);
  if (!candidates.length) return current;
  const release = await lockfile.lock(current, {
    realpath: false,
    retries: { retries: 20, minTimeout: 20, maxTimeout: 100 },
  });
  try {
    for (const legacy of candidates) {
      if (!existsSync(current)) {
        await copyFile(legacy, current, constants.COPYFILE_EXCL);
        continue;
      }
      const saved = JSON.parse(await readFile(current, "utf8"));
      const previous = JSON.parse(await readFile(legacy, "utf8"));
      const sameDocument = saved.document?.id === previous.document?.id &&
        saved.document?.sha256 === previous.document?.sha256;
      const newer = previous.revision > saved.revision ||
        (previous.revision === saved.revision &&
          Date.parse(previous.updatedAt) > Date.parse(saved.updatedAt));
      if (!sameDocument || !newer) continue;
      await copyFile(current, `${current}.before-paperbraid.bak`, constants.COPYFILE_EXCL)
        .catch((error) => {
          if (error.code !== "EEXIST") throw error;
        });
      const temp = `${current}.migrating-${randomUUID()}`;
      await copyFile(legacy, temp, constants.COPYFILE_EXCL);
      await rename(temp, current);
    }
  } finally {
    await release();
  }
  return current;
}

export async function migrateLibrary(home) {
  const legacyHomes = [".paperpie", ".paperchat"].map((name) =>
    path.join(os.homedir(), name),
  );
  if (home === path.join(os.homedir(), ".paperbraid") && !existsSync(home)) {
    const legacy = legacyHomes.find(existsSync);
    if (legacy) {
      try {
        await rename(legacy, home);
      } catch (error) {
        if (!existsSync(home)) throw error;
      }
    }
  }
  await mkdir(home, { recursive: true });
  const registry = path.join(home, "library.json");
  if (!existsSync(registry)) return;
  const release = await lockfile.lock(registry, {
    retries: { retries: 20, minTimeout: 20, maxTimeout: 100 },
  });
  try {
    const original = await readFile(registry, "utf8");
    const entries = JSON.parse(original);
    const root = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
    );
    const legacyRoots = ["paperpie", "paperchat"].map((name) =>
      path.join(path.dirname(root), name),
    );
    const relocated = (value) => {
      if (existsSync(value)) return value;
      for (const oldRoot of legacyRoots) {
        if (value.startsWith(oldRoot + path.sep)) {
          const replacement = root + value.slice(oldRoot.length);
          if (existsSync(replacement)) return replacement;
        }
      }
      for (const legacy of legacyHomes) {
        if (value.startsWith(legacy + path.sep)) {
          const replacement = home + value.slice(legacy.length);
          if (existsSync(replacement)) return replacement;
        }
      }
      return value;
    };
    for (const entry of entries) {
      entry.pdfPath = relocated(entry.pdfPath);
      if (existsSync(entry.pdfPath))
        entry.sidecarPath = await migrateSidecar(entry.pdfPath);
      else entry.sidecarPath = relocated(entry.sidecarPath);
    }
    if (JSON.stringify(JSON.parse(original)) !== JSON.stringify(entries)) {
      await copyFile(registry, `${registry}.before-paperbraid-rename.bak`, constants.COPYFILE_EXCL)
        .catch((error) => {
          if (error.code !== "EEXIST") throw error;
        });
      const temp = `${registry}.migrating-${process.pid}`;
      await writeFile(temp, JSON.stringify(entries, null, 2) + "\n", {
        mode: 0o600,
      });
      await rename(temp, registry);
    }
  } finally {
    await release();
  }
}
