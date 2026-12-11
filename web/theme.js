export function readTheme() {
  try {
    const theme = localStorage.getItem("paperbraid-theme");
    return ["light", "dark", "system"].includes(theme) ? theme : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(theme) {
  const dark =
    theme === "dark" ||
    (theme === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}
