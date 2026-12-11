import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "pdfjs-dist/web/pdf_viewer.css";
import "katex/dist/katex.min.css";
import "./styles.css";
import "./themes.css";
import { applyTheme, readTheme } from "./theme.js";
import { migrateBrowserStorage } from "./storage.js";

migrateBrowserStorage();
applyTheme(readTheme());
createRoot(document.getElementById("root")).render(<App />);
