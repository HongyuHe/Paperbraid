import React, { useState } from "react";
import { Copy, Download } from "lucide-react";
import { Modal } from "./Dialogs.jsx";
import { send } from "./api.js";

export default function CitationsDialog({ papers, folders, initialPapers = [], initialFolders = [], onClose }) {
  const [paperIds, setPaperIds] = useState(initialPapers);
  const [folderIds, setFolderIds] = useState(initialFolders);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [online, setOnline] = useState(() => {
    try { return localStorage.getItem("paperbraid-citation-lookup") !== "false"; }
    catch { return true; }
  });
  const ids = new Set([...paperIds, ...folders.filter((g) => folderIds.includes(g.id)).flatMap((g) => g.paperIds)]);
  function toggle(id, selected, setter) {
    setter(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);
    setResult(null);
    setCopied(false);
  }
  async function generate() {
    setBusy(true);
    setError("");
    setCopied(false);
    try { setResult(await send("/citations", { paperIds, groupIds: folderIds, online })); }
    catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <Modal title="Export BibTeX" onClose={onClose} wide>
    <div className="citation-scope" aria-label="Citation selection">
      {folders.length > 0 && <fieldset disabled={busy}><legend>Folders</legend>{folders.map((g) => <label className="citation-folder-row" key={g.id}>
        <input type="checkbox" checked={folderIds.includes(g.id)} onChange={() => toggle(g.id, folderIds, setFolderIds)} />
        <span>{g.name}</span> <small>({g.paperIds.length})</small>
      </label>)}</fieldset>}
      <fieldset disabled={busy}><legend>Individual papers</legend>{papers.map((p) => <label key={p.id}>
        <input type="checkbox" checked={paperIds.includes(p.id)} onChange={() => toggle(p.id, paperIds, setPaperIds)} />{p.title}
      </label>)}</fieldset>
    </div>
    <label className="citation-lookup">
      <input type="checkbox" checked={online} disabled={busy} onChange={(event) => {
        setOnline(event.target.checked);
        try { localStorage.setItem("paperbraid-citation-lookup", String(event.target.checked)); } catch {}
      }} />
      <span>Look up missing details online<small>Send only the title or DOI to Crossref, DBLP, and OpenAlex.</small></span>
    </label>
    <div className="draft-actions"><span>{ids.size} {ids.size === 1 ? "paper" : "papers"}</span><button className="button primary" disabled={busy || !ids.size} onClick={generate}>{busy ? "Preparing citations…" : "Generate BibTeX"}</button></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {result && <>
      {result.warnings.length > 0 && <div className="citation-warnings" role="status"><strong>Review citations</strong><ul>{result.warnings.map((warning, index) => {
        const search = result.searches?.find((item) => item.index === index);
        return <li key={index}>{warning} {search && <a target="_blank" rel="noreferrer"
          href={`https://scholar.google.com/scholar?q=${encodeURIComponent('"' + search.title + '"')}`}>Search Google Scholar</a>}</li>;
      })}</ul></div>}
      <textarea className="full-input bibtex-output" aria-label="BibTeX citations" rows={Math.min(16, result.bibtex.split("\n").length + 2)} value={result.bibtex} readOnly spellCheck={false} />
      <div className="draft-actions">
        <button className="button secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(result.bibtex); setCopied(true); }
          catch { setError("Clipboard access failed. Select and copy the BibTeX above."); }
        }}><Copy size={16} />{copied ? "Copied" : "Copy BibTeX"}</button>
        <button className="button primary" onClick={() => {
          const url = URL.createObjectURL(new Blob([result.bibtex], { type: "application/x-bibtex;charset=utf-8" }));
          const link = document.createElement("a");
          link.href = url;
          link.download = "paperbraid-citations.bib";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }}><Download size={16} />Download .bib</button>
      </div>
    </>}
  </Modal>;
}
