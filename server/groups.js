import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import lockfile from "proper-lockfile";
import { z } from "zod";
import { atomicWrite } from "./store.js";
import { AppError } from "./schema.js";

const inputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
  paperIds: z.array(z.string()).max(5000).optional(),
});
export class Groups {
  constructor(store) {
    this.store = store;
    this.file = path.join(store.home, "groups.json");
  }
  async init() {
    await writeFile(this.file, "[]\n", { flag: "wx", mode: 0o600 }).catch(
      (e) => {
        if (e.code !== "EEXIST") throw e;
      },
    );
    return this;
  }
  async list() {
    return JSON.parse(await readFile(this.file, "utf8"));
  }
  async get(id) {
    const group = (await this.list()).find((g) => g.id === id);
    if (!group) throw new AppError("Folder not found.", 404);
    return group;
  }
  async mutate(fn) {
    const release = await lockfile.lock(this.file, {
      retries: { retries: 30, minTimeout: 20, maxTimeout: 100 },
    });
    try {
      const groups = await this.list();
      const result = await fn(groups);
      await atomicWrite(this.file, groups);
      this.store.emit("library");
      return result;
    } finally {
      await release();
    }
  }
  async save(id, input) {
    const parsed = inputSchema.parse(input);
    return this.mutate(async (groups) => {
      if (parsed.paperIds) {
        const ids = new Set((await this.store.library()).map((p) => p.id));
        if (parsed.paperIds.some((id) => !ids.has(id)))
          throw new AppError("Open every paper before adding it to a folder.");
        parsed.paperIds = [...new Set(parsed.paperIds)];
      }
      let group = id && groups.find((g) => g.id === id);
      if (id && !group) throw new AppError("Folder not found.", 404);
      if (!group) {
        if (!parsed.name) throw new AppError("Give the folder a name.");
        group = {
          id: randomUUID(),
          name: parsed.name,
          description: "",
          paperIds: [],
          createdAt: new Date().toISOString(),
        };
        groups.push(group);
      }
      Object.assign(group, parsed, { updatedAt: new Date().toISOString() });
      return group;
    });
  }
  async membership(id, paperId, add) {
    return this.setMembership(id, [paperId], add);
  }
  async setMembership(id, paperIds, add) {
    return this.mutate(async (groups) => {
      const group = groups.find((g) => g.id === id);
      if (!group) throw new AppError("Folder not found.", 404);
      const library = new Set((await this.store.library()).map((paper) => paper.id));
      if (paperIds.some((paperId) => !library.has(paperId)))
        throw new AppError("Paper not found. Open the PDF first.", 404);
      const members = new Set(group.paperIds);
      for (const paperId of paperIds) {
        if (add) members.add(paperId);
        else members.delete(paperId);
      }
      group.paperIds = [...members];
      group.updatedAt = new Date().toISOString();
      return group;
    });
  }
  async removePaper(paperId) {
    return this.mutate((groups) => {
      for (const group of groups) {
        if (!group.paperIds.includes(paperId)) continue;
        group.paperIds = group.paperIds.filter((id) => id !== paperId);
        group.updatedAt = new Date().toISOString();
      }
    });
  }
  async remove(id) {
    return this.mutate((groups) => {
      const index = groups.findIndex((g) => g.id === id);
      if (index < 0) throw new AppError("Folder not found.", 404);
      groups.splice(index, 1);
    });
  }
}
