export const highlightColors = {
  yellow: "#eabe52",
  green: "#71af85",
  blue: "#74a8d2",
  red: "#e53935",
  purple: "#aa93c8",
};

export const colorValues = { ...highlightColors, pink: highlightColors.red };

const importedColors = {
  "#ffd400": "yellow",
  "#5fb236": "green",
  "#2ea8e5": "blue",
  "#ff6666": "red",
  "#a28ae5": "purple",
  "#e56eee": "magenta",
  "#f19837": "orange",
  "#aaaaaa": "gray",
};

export function annotationColor(value = "yellow") {
  const color = value.toLowerCase();
  const key = color === "pink"
    ? "red"
    : importedColors[color] ||
      Object.keys(highlightColors).find(
        (name) => name === color || highlightColors[name] === color,
      ) || color;
  return {
    key,
    label: key.startsWith("#") ? `Custom ${key.toUpperCase()}` : key[0].toUpperCase() + key.slice(1),
  };
}
