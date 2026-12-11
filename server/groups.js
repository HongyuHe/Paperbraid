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
    if (!group) throw new AppError("Group not found.", 404);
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
          throw new AppError("Open every paper before adding it to a group.");
        parsed.paperIds = [...new Set(parsed.paperIds)];
      }
      let group = id && groups.find((g) => g.id === id);
      if (id && !group) throw new AppError("Group not found.", 404);
      if (!group) {
        if (!parsed.name) throw new AppError("Give the group a name.");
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
    return this.mutate(async (groups) => {
      await this.store.entry(paperId);
      const group = groups.find((g) => g.id === id);
      if (!group) throw new AppError("Group not found.", 404);
      group.paperIds = [
        ...new Set(
          add
            ? [...group.paperIds, paperId]
            : group.paperIds.filter((p) => p !== paperId),
        ),
      ];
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
      if (index < 0) throw new AppError("Group not found.", 404);
      groups.splice(index, 1);
    });
  }
}
