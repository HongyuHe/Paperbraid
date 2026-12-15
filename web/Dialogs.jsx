import React, { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  FolderPlus,
  LoaderCircle,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api, send } from "./api.js";
import { UI_TEXT_SIZE } from "./storage.js";

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function Modal({ title, children, onClose, wide = false }) {
  const element = useRef(null);
  useEffect(() => {
    const old = document.activeElement;
    element.current?.querySelector("input, textarea, select, button")?.focus();
    function key(event) {
      if (event.key === "Escape") onClose();
      if (event.key === "Tab") {
        const nodes = [
          ...element.current.querySelectorAll(
            "button, input, textarea, select, a[href]",
          ),
        ].filter((e) => !e.disabled && e.offsetParent !== null);
        const first = nodes[0];
        const last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      old?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className={`modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={element}
      >
        <header>
          <h2>{title}</h2>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function SettingsDialog({
  uiTextSize,
  onTextSize,
  theme,
  onTheme,
  onClose,
}) {
  const [connectorMessage, setConnectorMessage] = useState("");
  const [pairingKey, setPairingKey] = useState("");
  return (
    <Modal title="Settings" onClose={onClose}>
      <p className="dialog-intro">
        Make Paperbraid comfortable to read. Changes are saved automatically in
        this browser.
      </p>
      <label className="field-label" htmlFor="ui-theme">
        Theme
      </label>
      <select
        id="ui-theme"
        className="full-input"
        value={theme}
        onChange={(e) => onTheme(e.target.value)}
      >
        <option value="light">Light</option>
        <option value="dark">Dark · High contrast</option>
        <option value="system">Use system setting</option>
      </select>
      <p className="small-hint settings-theme-hint">
        Dark theme uses bright text, distinct controls, and visible focus
        outlines.
      </p>
      <div className="settings-size-control">
        <label className="field-label" htmlFor="ui-text-size">
          UI text size
        </label>
        <span className="field-label" aria-hidden="true">
          {uiTextSize}%
        </span>
        <input
          type="range"
          id="ui-text-size"
          min={UI_TEXT_SIZE.min}
          max={UI_TEXT_SIZE.max}
          step="0.5"
          value={uiTextSize}
          aria-valuetext={`${uiTextSize}%`}
          onChange={(e) => onTextSize(e.currentTarget.valueAsNumber)}
        />
      </div>
      <p className="small-hint">
        Adjusts menus, tabs, annotations, and conversations. Use the PDF zoom
        controls to resize the paper.
      </p>
      <div className="settings-text-preview">
        <strong>A clearer reading space</strong>
        <p>Your notes, questions, and conversations use this text size.</p>
      </div>
      <div className="connector-settings">
        <h3>Chrome importer</h3>
        <p className="small-hint">Load the project's <code>extension</code> folder at <code>chrome://extensions</code> with Developer mode enabled. Paste this key into the Paperbraid extension to pair it.</p>
        <button className="button secondary" onClick={async () => {
          try {
            const { token } = await api("/connector/token");
            setPairingKey(token);
            try { await navigator.clipboard.writeText(token); setConnectorMessage("Pairing key copied."); }
            catch { setConnectorMessage("Copy the key below."); }
          } catch (error) { setConnectorMessage(error.message); }
        }}><Copy size={15} />Copy pairing key</button>
        {pairingKey && <input className="full-input" aria-label="Chrome pairing key" readOnly value={pairingKey} onFocus={(event) => event.target.select()} />}
        {connectorMessage && <p className="small-hint" role="status">{connectorMessage}</p>}
      </div>
      <div className="settings-actions">
        <button
          className="button secondary"
          onClick={() => onTextSize(UI_TEXT_SIZE.default)}
        >
          Reset to default
        </button>
        <button className="button primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}

export function RenamePaperDialog({ paper, onClose, onSave }) {
  const [title, setTitle] = useState(paper.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef(null);
  useEffect(() => input.current?.select(), []);
  return (
    <Modal title="Rename paper" onClose={onClose}>
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
          await onSave(paper.id, title.trim());
        } catch (error) {
          setError(error.message);
          setBusy(false);
        }
      }}>
        <label className="field-label" htmlFor="paper-title">Paper name</label>
        <input id="paper-title" ref={input} className="full-input" value={title} maxLength={500} onChange={(event) => setTitle(event.target.value)} />
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="draft-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="button primary" disabled={busy || !title.trim()}>{busy ? "Saving…" : "Save name"}</button>
        </div>
      </form>
    </Modal>
  );
}

export function DeletePaperDialog({ paper, onClose, onDelete }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [permanent, setPermanent] = useState(false);
  const inFlight = useRef(false);
  async function remove() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await onDelete(paper, permanent);
    } catch (error) {
      inFlight.current = false;
      setError(error.message);
      setBusy(false);
    }
  }
  return (
    <Modal title="Delete paper?" onClose={() => { if (!inFlight.current) onClose(); }}>
      <p className="dialog-intro">
        Remove <strong>{paper.title}</strong> from your library and all its
        folders?
      </p>
      <label className="delete-files-choice">
        <input type="checkbox" checked={permanent} disabled={busy} onChange={(event) => setPermanent(event.target.checked)} />
        Also permanently delete the files from this device
      </label>
      {permanent ? <div className="delete-files-detail" role="note">
        <p>This permanently deletes the PDF, its Paperbraid annotations, chat history, and local Paperbraid backups. This cannot be undone.</p>
        <code>{paper.pdfPath}</code>
      </div> : <p className="dialog-intro">You can reopen the PDF to restore its annotations and chats.</p>}
      <p className="small-hint">Any pending AI requests will be cancelled.</p>
      {error && (
        <p className="danger" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button className="button secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          className="button secondary danger"
          disabled={busy}
          onClick={remove}
        >
          {busy ? (
            <LoaderCircle className="spin" size={15} />
          ) : (
            <Trash2 size={15} />
          )}
          {busy ? "Removing…" : permanent ? "Delete permanently" : "Remove from library"}
        </button>
      </div>
    </Modal>
  );
}

export function OpenDialog({ onClose, onOpen, onUpload, loading }) {
  const [path, setPath] = useState("");
  return (
    <Modal title="Open a paper" onClose={onClose}>
      <p className="dialog-intro">
        Keep the PDF in its original folder. Paperbraid saves a sidecar beside it.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onOpen(path);
        }}
      >
        <label className="field-label" htmlFor="pdf-path">
          Local PDF path
        </label>
        <input
          id="pdf-path"
          className="full-input"
          placeholder="/Users/you/Papers/paper.pdf"
          value={path}
          onChange={(e) => setPath(e.target.value)}
        />
        <button
          className="button primary full-width"
          disabled={!path.trim() || loading}
        >
          {loading ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <BookOpen size={15} />
          )}{" "}
          Open paper
        </button>
      </form>
      <div className="divider-label">or upload a copy</div>
      <label className="upload-zone">
        <FileText size={24} />
        <span>Choose a PDF file</span>
        <small>Uploads are copied into the local Paperbraid library.</small>
        <input
          aria-label="Upload PDF"
          type="file"
          accept="application/pdf,.pdf"
          onChange={(e) => e.target.files[0] && onUpload(e.target.files[0])}
          disabled={loading}
        />
      </label>
    </Modal>
  );
}

export function DuplicatePaperDialog({ duplicate, zotero, loading, onClose, onOpen, onConfirm }) {
  const { reason, title, available, sameLocation } = duplicate;
  const exact = reason === "file";
  const message = {
    file: "This PDF is already in your library.",
    title: "A paper with the same title is already in your library.",
    doi: "A paper with the same DOI is already in your library.",
  }[reason];
  return (
    <Modal title={exact ? "Duplicate PDF" : "Possible duplicate"} onClose={onClose}>
      <p className="dialog-intro">{message}</p>
      <p className="duplicate-paper-title">{title}</p>
      {!available && <p className="dialog-intro">The saved copy is unavailable.</p>}
      {zotero && sameLocation && (
        <p className="dialog-intro">Re-import to refresh Zotero annotations and keep your Paperbraid edits and discussions.</p>
      )}
      <div className="dialog-actions duplicate-actions">
        <button className="text-button" disabled={loading} onClick={onClose}>Cancel</button>
        {(zotero || !sameLocation || !available) && (
          <button className="button secondary" disabled={loading} onClick={onConfirm}>
            {zotero && sameLocation ? "Update from Zotero" : "Import anyway"}
          </button>
        )}
        {available && (
          <button className="button primary" disabled={loading} onClick={onOpen}>Open existing</button>
        )}
      </div>
    </Modal>
  );
}

export function MembershipDialog({
  paperIds,
  paperTitle,
  folders,
  onClose,
  onMembership,
  onNewFolder,
}) {
  const [pending, setPending] = useState({});
  const [error, setError] = useState("");
  const busy = Object.keys(pending).length > 0;
  const single = paperIds.length === 1;
  const selected = new Set(paperIds);

  async function toggle(folderId, add) {
    setError("");
    setPending((current) => ({ ...current, [folderId]: add }));
    try {
      await onMembership(folderId, paperIds, add);
    } catch (error) {
      setError(error.message);
    } finally {
      setPending((current) => {
        const next = { ...current };
        delete next[folderId];
        return next;
      });
    }
  }

  return (
    <Modal title={single ? "Organize this paper" : `Organize ${paperIds.length} papers`} onClose={onClose}>
      {single && <p className="dialog-intro membership-title">{paperTitle}</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      <div className="membership-list">
        {folders.map((folder) => {
          const count = folder.paperIds.filter((id) => selected.has(id)).length;
          const saving = Object.hasOwn(pending, folder.id);
          const mixed = !saving && count > 0 && count < paperIds.length;
          return (
            <label key={folder.id}>
              <input
                type="checkbox"
                ref={(node) => { if (node) node.indeterminate = mixed; }}
                aria-label={folder.name}
                disabled={saving}
                checked={saving ? pending[folder.id] : count === paperIds.length}
                onChange={(event) => toggle(folder.id, event.target.checked)}
              />
              <span>{folder.name}</span>
              <small>
                {single
                  ? `${folder.paperIds.length} ${folder.paperIds.length === 1 ? "paper" : "papers"}`
                  : `${count} of ${paperIds.length} selected`}
              </small>
            </label>
          );
        })}
      </div>
      <div className="dialog-actions">
        <button className="text-button" disabled={busy} onClick={onNewFolder}>
          <FolderPlus size={16} /> New folder
        </button>
        <button className="button primary" disabled={busy} onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}

export function FolderDialog({
  folder,
  action,
  busy,
  initialPaperIds,
  papers,
  onClose,
  onSave,
  onDelete,
}) {
  const [name, setName] = useState(folder?.name || "");
  const [description, setDescription] = useState(folder?.description || "");
  const [chosen, setChosen] = useState(folder?.paperIds || initialPaperIds || []);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const renaming = action === "rename";
  const nameInput = useRef(null);
  useEffect(() => {
    if (renaming) nameInput.current?.select();
  }, [renaming]);
  if (action === "delete" || confirmDelete) {
    const cancel = action === "delete" ? onClose : () => setConfirmDelete(false);
    return (
      <Modal key="delete" title="Delete folder?" onClose={cancel}>
        <p className="dialog-intro folder-delete-message">
          Delete <strong>{folder.name}</strong>? Its papers, annotations, and chats will stay in your library.
        </p>
        <div className="dialog-actions">
          <button className="button secondary" disabled={busy} onClick={cancel}>Cancel</button>
          <button className="button secondary danger" disabled={busy} onClick={() => onDelete(folder.id)}>
            <Trash2 size={15} /> Delete folder
          </button>
        </div>
      </Modal>
    );
  }
  const title = renaming ? "Rename folder" : folder ? "Edit folder" : "Create a folder";
  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || !name.trim()) return;
          onSave(folder?.id, renaming ? { name: name.trim() } : { name, description, paperIds: chosen });
        }}
      >
        <label className="field-label" htmlFor="folder-name">
          Folder name
        </label>
        <input
          id="folder-name"
          ref={nameInput}
          maxLength={120}
          className="full-input"
          placeholder="e.g. Network verification"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {!renaming && (
          <>
            <label className="field-label" htmlFor="folder-description">
              Description <span className="muted">optional</span>
            </label>
            <input
              id="folder-description"
              className="full-input"
              placeholder="What connects these papers?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </>
        )}
        {!renaming && papers.length > 0 && (
          <>
            <div className="field-label">Papers</div>
            <div className="membership-list compact">
              {papers.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(p.id)}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked
                          ? [...chosen, p.id]
                          : chosen.filter((id) => id !== p.id),
                      )
                    }
                  />
                  <span>{p.title}</span>
                </label>
              ))}
            </div>
          </>
        )}
        <div className="dialog-actions">
          {renaming && (
            <button type="button" className="button secondary" disabled={busy} onClick={onClose}>
              Cancel
            </button>
          )}
          {folder && !renaming && (
            <button
              type="button"
              className="text-button danger"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={14} /> Delete folder
            </button>
          )}
          <button className="button primary" disabled={busy || !name.trim()}>
            {renaming ? "Save name" : folder ? "Save folder" : "Create folder"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function OutlineDialog({ paper, onClose, onSave }) {
  const [entries, setEntries] = useState(paper.outline.map((e) => ({ ...e })));
  return (
    <Modal title="Edit paper outline" onClose={onClose} wide>
      <p className="dialog-intro">
        Sections are detected from the PDF’s text and bookmarks. Correct any
        heading or add a missing section. Positions use page numbers and a
        height from the top of the page.
      </p>
      <div className="outline-editor-head">
        <span>Section title</span>
        <span>Page</span>
        <span>Level</span>
        <span>Top %</span>
        <span />
      </div>
      <div className="outline-editor">
        {entries.map((entry, i) => (
          <div className="outline-editor-row" key={i}>
            <input
              aria-label={`Section ${i + 1} title`}
              value={entry.title}
              onChange={(e) =>
                setEntries(
                  entries.map((v, n) =>
                    n === i ? { ...v, title: e.target.value } : v,
                  ),
                )
              }
            />
            <input
              aria-label={`Section ${i + 1} page`}
              type="number"
              min="1"
              max={paper.document.pageCount}
              value={entry.page}
              onChange={(e) =>
                setEntries(
                  entries.map((v, n) =>
                    n === i
                      ? { ...v, page: Number(e.target.value), order: undefined }
                      : v,
                  ),
                )
              }
            />
            <input
              aria-label={`Section ${i + 1} level`}
              type="number"
              min="1"
              max="6"
              value={entry.level}
              onChange={(e) =>
                setEntries(
                  entries.map((v, n) =>
                    n === i ? { ...v, level: Number(e.target.value) } : v,
                  ),
                )
              }
            />
            <input
              aria-label={`Section ${i + 1} top percent`}
              type="number"
              min="0"
              max="100"
              value={Math.round(entry.y * 100)}
              onChange={(e) =>
                setEntries(
                  entries.map((v, n) =>
                    n === i
                      ? {
                          ...v,
                          y: Number(e.target.value) / 100,
                          order: undefined,
                        }
                      : v,
                  ),
                )
              }
            />
            <button
              className="icon-button danger"
              title="Remove heading"
              onClick={() => setEntries(entries.filter((_, n) => n !== i))}
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
      <button
        className="text-button"
        onClick={() =>
          setEntries([
            ...entries,
            { title: "", page: 1, level: 1, y: 0, source: "manual" },
          ])
        }
      >
        <Plus size={15} /> Add a heading
      </button>
      <div className="dialog-actions">
        <button className="button secondary" onClick={() => onSave(null)}>
          Use detected outline
        </button>
        <button
          className="button primary"
          disabled={entries.some(
            (e) =>
              !e.title.trim() ||
              e.page < 1 ||
              e.page > paper.document.pageCount,
          )}
          onClick={() => onSave(entries)}
        >
          Save outline
        </button>
      </div>
    </Modal>
  );
}

export function ContextDialog({ paper, folder, folders, onClose, onError }) {
  const [scope, setScope] = useState(
    folder ? `folder:${folder.id}` : `paper:${paper?.document.id}`,
  );
  const [bundle, setBundle] = useState(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState("");
  async function prepare() {
    setLoading(true);
    try {
      const [kind, id] = scope.split(":");
      setBundle(
        await send(
          "/context",
          kind === "folder" ? { groupId: id } : { paperIds: [id] },
        ),
      );
    } catch (e) {
      onError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      onError(
        "Clipboard access was blocked. Select and copy the displayed text.",
      );
    }
  }
  return (
    <Modal title="Add context to Codex" onClose={onClose}>
      <p className="dialog-intro">
        Bring a paper or a folder into a Codex session, with its annotations and
        complete conversation history.
      </p>
      <label className="field-label" htmlFor="context-scope">
        Include
      </label>
      <select
        className="full-input"
        id="context-scope"
        value={scope}
        onChange={(e) => {
          setScope(e.target.value);
          setBundle(null);
        }}
      >
        {paper && (
          <option value={`paper:${paper.document.id}`}>
            This paper · {paper.document.title}
          </option>
        )}
        {folders.map((g) => (
          <option key={g.id} value={`folder:${g.id}`}>
            Folder · {g.name} ({g.paperIds.length} {g.paperIds.length === 1 ? "paper" : "papers"})
          </option>
        ))}
      </select>
      <div className="context-includes">
        <Check size={14} /> Paper text and page references
        <br />
        <Check size={14} /> Highlights, notes, and all thread revisions
        <br />
        <Check size={14} /> Figure and equation images
      </div>
      {!bundle ? (
        <button
          className="button primary full-width"
          disabled={loading || !scope || scope.endsWith("undefined")}
          onClick={prepare}
        >
          {loading ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <Plus size={15} />
          )}{" "}
          Prepare context
        </button>
      ) : (
        <div className="bundle-result">
          <div className="success-line">
            <Check size={16} /> Context ready · {bundle.paperIds.length}{" "}
            {bundle.paperIds.length === 1 ? "paper" : "papers"}
          </div>
          <label className="field-label">
            Paste into an existing Codex session
          </label>
          <pre className="copy-block">{bundle.prompt}</pre>
          <button
            className="button primary full-width"
            onClick={() => copy(bundle.prompt, "prompt")}
          >
            <Copy size={14} />
            {copied === "prompt" ? "Copied" : "Copy context prompt"}
          </button>
          <label className="field-label">
            Or start a session from your terminal
          </label>
          <pre className="copy-block">
            braid codex --context {shellQuote(bundle.directory)}
          </pre>
          <button
            className="text-button"
            onClick={() =>
              copy(
                `braid codex --context ${shellQuote(bundle.directory)}`,
                "command",
              )
            }
          >
            <Copy size={13} />{" "}
            {copied === "command" ? "Copied" : "Copy command"}
          </button>
          <p className="small-hint">
            The bundle is saved locally. Preparing context does not start an AI
            agent.
          </p>
        </div>
      )}
    </Modal>
  );
}

export function ZoteroDialog({ onClose, onImport }) {
  const [libraries, setLibraries] = useState([
    { id: "users/0", name: "My library" },
  ]);
  const [source, setSource] = useState("auto");
  const [sourceInfo, setSourceInfo] = useState(null);
  const [library, setLibrary] = useState("users/0");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [start, setStart] = useState(0);
  const [attachments, setAttachments] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setItems([]);
    setAttachments(null);
    setLibrary("users/0");
    setTotal(0);
    setError("");
    setSourceInfo(null);
    Promise.all([
      api(`/zotero/status?source=${source}`),
      api(`/zotero/libraries?source=${source}`),
    ])
      .then(([status, libraries]) => {
        if (!cancelled) {
          setSourceInfo(status);
          setLibraries(libraries);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [source]);
  async function search(offset = 0) {
    setLoading(true);
    setError("");
    setAttachments(null);
    try {
      const result = await api(
        `/zotero/search?q=${encodeURIComponent(query)}&library=${encodeURIComponent(library)}&start=${offset}&source=${source}`,
      );
      setItems(result.items);
      setTotal(result.total);
      setStart(offset);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function choose(item) {
    setLoading(true);
    setError("");
    try {
      const result = await api(
        `/zotero/items/${item.key}/attachments?library=${encodeURIComponent(library)}&source=${source}`,
      );
      if (!result.length)
        setError(
          "This item has no PDF attachment. Add or download a PDF in Zotero first.",
        );
      else setAttachments(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function importPaper(key) {
    setLoading(true);
    try {
      await onImport({ key, library, source });
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <Modal title="Import from Zotero" onClose={onClose} wide>
      <p className="dialog-intro">
        Import PDFs with their Zotero highlights, comments, and region
        annotations. Paperbraid saves a sidecar beside the original PDF. Re-import
        to bring in new annotations while keeping your Paperbraid edits and
        discussions.
      </p>
      <div className="zotero-source">
        <label htmlFor="zotero-source">Read from</label>
        <select
          id="zotero-source"
          value={source}
          disabled={loading}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="auto">Local files first</option>
          <option value="local">Local files only</option>
          <option value="api">Zotero API</option>
        </select>
      </div>
      {sourceInfo && (
        <div className="zotero-source-info">
          <strong>
            {sourceInfo.source === "local"
              ? `${sourceInfo.count} local PDF${sourceInfo.count === 1 ? "" : "s"} · ${sourceInfo.directory}`
              : "Zotero local API"}
          </strong>
          <p>{sourceInfo.note}</p>
        </div>
      )}
      <form
        className="zotero-search"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <select
          aria-label="Zotero library"
          value={library}
          onChange={(e) => {
            setLibrary(e.target.value);
            setItems([]);
            setAttachments(null);
          }}
        >
          {libraries.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <input
          aria-label="Search Zotero"
          placeholder={
            sourceInfo?.metadataAvailable === false
              ? "Search PDF filenames…"
              : "Search title, author, or year…"
          }
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="button primary" disabled={loading}>
          {loading ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <Search size={15} />
          )}{" "}
          Search
        </button>
      </form>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {attachments ? (
        <>
          <button className="text-button" onClick={() => setAttachments(null)}>
            ← Back to results
          </button>
          <div className="zotero-results">
            {attachments.map((a) => (
              <button
                key={a.key}
                disabled={loading}
                onClick={() => importPaper(a.key)}
              >
                <FileText size={18} />
                <span>
                  <strong>{a.title}</strong>
                  <small>{a.filename}</small>
                </span>
                <span>Open PDF</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="zotero-results">
            {items.map((item) => (
              <button
                key={item.key}
                disabled={loading}
                onClick={() => choose(item)}
              >
                <FileText size={18} />
                <span>
                  <strong>{item.title}</strong>
                  <small>
                    {item.authors} {item.year}
                  </small>
                </span>
                <span>Choose PDF</span>
              </button>
            ))}
          </div>
          {total > 0 && (
            <div className="pagination">
              <button
                className="button secondary"
                disabled={start === 0 || loading}
                onClick={() => search(Math.max(0, start - 100))}
              >
                Previous
              </button>
              <span>
                {start + 1}–{start + items.length} of {total}
              </span>
              <button
                className="button secondary"
                disabled={start + items.length >= total || loading}
                onClick={() => search(start + 100)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
