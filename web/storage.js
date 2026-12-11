export const UI_TEXT_SIZE = { min: 100, max: 175, default: 125 };

export function migrateStorage(storage) {
  if (storage.getItem("paperbraid-migrated-from-paperpie") === "true") return;
  for (const key of Object.keys(storage)) {
    if (key.startsWith("paperpie-")) {
      storage.setItem(`paperbraid-${key.slice("paperpie-".length)}`, storage.getItem(key));
    }
  }
  storage.setItem("paperbraid-migrated-from-paperpie", "true");
}

export function migrateBrowserStorage() {
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      migrateStorage(window[name]);
    } catch {}
  }
}
