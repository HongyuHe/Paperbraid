import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  Folder,
  FolderPlus,
  Cloud,
  Library,
  LayoutGrid,
  List,
  LoaderCircle,
  Maximize2,
  Minus,
  MousePointer2,
  PanelLeft,
  Pencil,
  Plus,
  ScanLine,
  Search,
  Settings,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api, download, send } from "./api.js";
import SyncDialog from "./SyncDialog.jsx";
import PaperCollection from "./PaperCollection.jsx";
import CitationsDialog from "./CitationsDialog.jsx";
import ActionMenu from "./ActionMenu.jsx";
import { paperMatchesQuery } from "../shared/library-search.js";
import { DEFAULT_PAPER_SORT, PAPER_SORT_OPTIONS, sortPapers } from "../shared/library-sort.js";
import { readPaperLocation } from "../shared/paper-links.js";
import {
  annotationParts,
  MAX_ANNOTATION_PARTS,
} from "../shared/annotations.js";
import { applyTheme, readTheme } from "./theme.js";
import { UI_TEXT_SIZE } from "./storage.js";
import Reader, { searchPaper } from "./Reader.jsx";
import AnnotationSidebar from "./AnnotationSidebar.jsx";
import Annotations, { Draft, ProviderSelect } from "./Annotations.jsx";
import {
  ContextDialog,
  DeletePaperDialog,
  DuplicatePaperDialog,
  FolderDialog,
  MembershipDialog,
  OpenDialog,
  OutlineDialog,
  SettingsDialog,
  RenamePaperDialog,
  ZoteroDialog,
} from "./Dialogs.jsx";

function savedWorkspace() {
  try {
    const value = JSON.parse(localStorage.getItem("paperbraid-workspace"));
    return {
      tabs: Array.isArray(value?.tabs)
        ? value.tabs.filter(
            (t) => typeof t.id === "string" && typeof t.title === "string",
          )
        : [],
      activeId: value?.activeId || null,
      views: value?.views && typeof value.views === "object" ? value.views : {},
    };
  } catch {
    return { tabs: [], activeId: null, views: {} };
  }
}

export default function App() {
  const [theme, setTheme] = useState(readTheme);
  useLayoutEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem("paperbraid-theme", theme);
    } catch {}
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => applyTheme(theme);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [theme]);
  const [paperViews, setPaperViews] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("paperbraid-paper-views"));
      return stored && typeof stored === "object" && !Array.isArray(stored)
        ? stored
        : {};
    } catch {
      return {};
    }
  });
  const [paperSort, setPaperSort] = useState(() => {
    try {
      const stored = localStorage.getItem("paperbraid-paper-sort");
      if (Object.hasOwn(PAPER_SORT_OPTIONS, stored)) return stored;
    } catch {}
    return DEFAULT_PAPER_SORT;
  });
  useEffect(() => {
    try {
      localStorage.setItem("paperbraid-paper-sort", paperSort);
    } catch {}
  }, [paperSort]);
  const [uiTextSize, setUiTextSize] = useState(() => {
    try {
      const value = Number(localStorage.getItem("paperbraid-ui-text-size"));
      if (value >= UI_TEXT_SIZE.min && value <= UI_TEXT_SIZE.max) return value;
    } catch {}
    return UI_TEXT_SIZE.default;
  });
  useEffect(() => {
    try {
      localStorage.setItem("paperbraid-ui-text-size", String(uiTextSize));
    } catch {}
  }, [uiTextSize]);
  const saved = useRef(null);
  if (!saved.current) saved.current = savedWorkspace();
  const [openTabs, setOpenTabs] = useState(saved.current.tabs);
  const views = useRef(new Map(Object.entries(saved.current.views)));
  const tabState = useRef({ tabs: openTabs, activeId: null });
  const persistenceTimer = useRef(null);
  const [library, setLibrary] = useState({ papers: [], folders: [] });
  const [paper, setPaper] = useState(null);
  const [openingId, setOpeningId] = useState(null);
  const switchingAfterClose = !!paper && !openTabs.some((t) => t.id === paper.document.id);
  const activeTabId = switchingAfterClose ? openingId : paper?.document.id ?? null;
  const [index, setIndex] = useState(null);
  const [folderId, setFolderId] = useState(null);
  const [paperQuery, setPaperQuery] = useState("");
  const [outlineCollapsed, setOutlineCollapsed] = useState(() => {
    try {
      return localStorage.getItem("paperbraid-outline-collapsed") === "true";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("paperbraid-outline-collapsed", String(outlineCollapsed));
    } catch {}
  }, [outlineCollapsed]);
  useEffect(() => setPaperQuery(""), [folderId]);
  const [tab, setTab] = useState("outline");
  const [sidebar, setSidebar] = useState(true);
  const [resizingAnnotations, setResizingAnnotations] = useState(false);
  const [modal, setModal] = useState(null);
  const [selectedPaperIds, setSelectedPaperIds] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState(null);
  const selectionEpoch = useRef(0);
  const [mode, setMode] = useState("text");
  const [zoom, setZoom] = useState("fit");
  const actualScale = useRef(1);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [jump, setJump] = useState(null);
  const [query, setQuery] = useState("");
  const [hitIndex, setHitIndex] = useState(0);
  const [provider, setProvider] = useState(
    localStorage.getItem("paperbraid-provider") ||
      localStorage.getItem("paperpie-provider") ||
      localStorage.getItem("paperchat-provider") ||
      "manual",
  );
  const [model, setModel] = useState("");
  const [connected, setConnected] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const activePaper = useRef(null);
  const openSequence = useRef(0);
  const librarySequence = useRef(0);
  const searchRef = useRef(null);
  const annotationScrollRef = useRef(null);
  const folder = library.folders.find((g) => g.id === folderId);
  const activeAnnotation = paper?.annotations.find((a) => a.id === selected);
  const selectedSection = activeAnnotation &&
    annotationParts(activeAnnotation).find((part) => part.anchor.page === page)
      ?.context.section?.title;
  const topOutlineLevel = paper?.outline.length
    ? Math.min(...paper.outline.map((entry) => entry.level))
    : 1;
  const visibleOutline = (paper?.outline || []).filter(
    (entry) => !outlineCollapsed || entry.level === topOutlineLevel,
  );
  let outlineSelection = selectedSection;
  if (outlineCollapsed && selectedSection) {
    const position = paper.outline.findIndex((entry) => entry.title === selectedSection);
    outlineSelection = paper.outline.slice(0, position + 1)
      .findLast((entry) => entry.level === topOutlineLevel)?.title;
  }
  const paperView =
    paperViews[folderId || "$library"] === "list" ? "list" : "cards";
  function changePaperView(view) {
    setPaperViews((previous) => {
      const next = { ...previous, [folderId || "$library"]: view };
      try {
        localStorage.setItem("paperbraid-paper-views", JSON.stringify(next));
      } catch {}
      return next;
    });
  }
  function persistWorkspace() {
    const positions = Object.fromEntries(
      [...views.current].map(([id, view]) => [
        id,
        { position: view.position, zoom: view.zoom },
      ]),
    );
    try {
      localStorage.setItem(
        "paperbraid-workspace",
        JSON.stringify({ ...tabState.current, views: positions }),
      );
    } catch {}
  }
  useLayoutEffect(() => {
    if (activeTabId) history.replaceState(null, "", `?paper=${activeTabId}`);
  }, [activeTabId]);
  useEffect(() => {
    tabState.current = { tabs: openTabs, activeId: activeTabId };
    persistWorkspace();
  }, [openTabs, activeTabId]);
  useEffect(() => {
    if (!paper) return;
    const id = paper.document.id;
    const previous = views.current.get(id) || {};
    views.current.set(id, {
      ...previous,
      index: index || previous.index,
      sha256: paper.document.sha256,
      selected,
      draft,
      page,
      zoom,
      query,
      hitIndex,
      mode,
      tab,
    });
    persistWorkspace();
  }, [
    paper?.document.id,
    index,
    selected,
    draft,
    page,
    zoom,
    query,
    hitIndex,
    mode,
    tab,
  ]);
  useEffect(() => {
    const save = () => persistWorkspace();
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      clearTimeout(persistenceTimer.current);
    };
  }, []);
  function rememberPosition(id, position) {
    views.current.set(id, { ...views.current.get(id), position });
    clearTimeout(persistenceTimer.current);
    persistenceTimer.current = setTimeout(persistWorkspace, 150);
  }
  const refreshLibrary = useCallback(async () => {
    const sequence = ++librarySequence.current;
    const { papers, groups: folders } = await api("/library");
    if (sequence !== librarySequence.current) return;
    setLibrary({ papers, folders });
    const ids = new Set(papers.map((entry) => entry.id));
    setSelectedPaperIds((selected) => selected.filter((id) => ids.has(id)));
    setOpenTabs((tabs) => tabs.map((tab) => {
      const entry = papers.find((paper) => paper.id === tab.id);
      return entry && entry.title !== tab.title ? { ...tab, title: entry.title } : tab;
    }));
  }, []);
  const refreshPaper = useCallback(async (id) => {
    const doc = await api(`/papers/${id}`);
    if (activePaper.current === id)
      setPaper((current) =>
        current?.document.id === id && current.revision > doc.revision
          ? current
          : doc,
      );
  }, []);
  const fail = useCallback((message) => setError(message), []);
  useEffect(() => {
    refreshLibrary().catch((e) => fail(e.message));
    const source = new EventSource("/api/events");
    source.addEventListener("ready", () => {
      setConnected(true);
      refreshLibrary().catch(() => {});
      if (activePaper.current)
        refreshPaper(activePaper.current).catch((e) => fail(e.message));
    });
    source.addEventListener("paper", (event) => {
      const { id } = JSON.parse(event.data);
      if (activePaper.current === id)
        refreshPaper(id).catch((e) => fail(e.message));
    });
    source.addEventListener("paper-removed", (event) => {
      const removed = JSON.parse(event.data);
      forgetPaper(removed.id, removed);
      refreshLibrary().catch((e) => fail(e.message));
    });
    source.addEventListener("library", () =>
      refreshLibrary().catch((e) => fail(e.message)),
    );
    source.onerror = () => setConnected(false);
    const params = new URLSearchParams(location.search);
    const initialFolder = params.get("folder") || params.get("group");
    const initial = params.get("paper") || (!initialFolder && saved.current.activeId);
    if (initial) openPaper(initial, readPaperLocation(params));
    else if (initialFolder) home(initialFolder);
    return () => source.close();
  }, []);
  useEffect(() => {
    setPageInput(String(page));
  }, [page]);
  useEffect(() => {
    localStorage.setItem("paperbraid-provider", provider);
  }, [provider]);
  function deselect() {
    selectionEpoch.current++;
    setSelected(null);
    setDraft(null);
    setMode("text");
    window.getSelection()?.removeAllRanges();
  }
  useEffect(() => {
    function key(event) {
      if (event.defaultPrevented || event.isComposing) return;
      const input = /INPUT|TEXTAREA|SELECT/.test(
        document.activeElement?.tagName,
      );
      if (event.key === "Escape" && !modal && paper) {
        if (document.querySelector(".reference-preview")) return;
        event.preventDefault();
        if (exportOpen) {
          setExportOpen(false);
          return;
        }
        deselect();
        document.activeElement?.blur?.();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key === "f" &&
        paper &&
        !modal
      ) {
        event.preventDefault();
        setSidebar(true);
        setTab("search");
        setTimeout(() => searchRef.current?.focus(), 20);
      }
      if (!input && !modal && paper) {
        if (event.key === "r") setMode("region");
        if (event.key === "v") setMode("text");
      }
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [paper, modal, exportOpen]);
  const hits = useMemo(() => searchPaper(index, query), [index, query]);
  function go(pageNumber, y = 0, x = 0.5, flashLabel) {
    if (!paper) return;
    const n = Math.max(
      1,
      Math.min(paper.document.pageCount, Number(pageNumber) || 1),
    );
    setPage(n);
    setJump({ page: n, y, x, flashLabel, stamp: performance.now() });
  }
  function goHit(n) {
    if (!hits.length) return;
    const i = (n + hits.length) % hits.length;
    setHitIndex(i);
    go(hits[i].page, hits[i].rects[0]?.y || 0);
  }
  async function adopt(doc, sequence = ++openSequence.current, destination = null) {
    if (sequence !== openSequence.current) return;
    setNotice(
      doc.zoteroImport
        ? `Zotero: ${doc.zoteroImport.added} annotation${doc.zoteroImport.added === 1 ? "" : "s"} imported, ${doc.zoteroImport.updated} updated, ${doc.zoteroImport.unchanged} already present. ${doc.zoteroImport.warnings.join(" ")}`
        : "",
    );
    const view = views.current.get(doc.document.id) || {};
    const position = destination
      ? { ...destination, page: Math.min(destination.page, doc.document.pageCount) }
      : view.position || { page: view.page || 1, y: 0, x: 0.5 };
    const cachedIndex = view.sha256 === doc.document.sha256 ? view.index : null;
    activePaper.current = doc.document.id;
    setOpenTabs((tabs) =>
      tabs.some((t) => t.id === doc.document.id)
        ? tabs.map((t) =>
            t.id === doc.document.id
              ? { id: t.id, title: doc.document.title }
              : t,
          )
        : [...tabs, { id: doc.document.id, title: doc.document.title }],
    );
    setPaper(doc);
    setIndex(cachedIndex || null);
    setSelected(view.selected || null);
    setDraft(view.draft || null);
    setPage(position.page);
    setZoom(view.zoom || "fit");
    setQuery(view.query || "");
    setHitIndex(view.hitIndex || 0);
    setMode(view.mode || "text");
    setModal(null);
    setTab(view.tab || "outline");
    setJump({ ...position, stamp: performance.now() });
    const result =
      cachedIndex || (await api(`/papers/${doc.document.id}/index`));
    if (sequence === openSequence.current) {
      setIndex(result);
    }
    await refreshLibrary();
  }
  async function openPaper(id, destination = null) {
    if (activePaper.current === id) {
      if (destination) go(destination.page, destination.y, destination.x, destination.flashLabel);
      return;
    }
    const sequence = ++openSequence.current;
    setOpeningId(id);
    setLoading(true);
    setError("");
    try {
      await adopt(await api(`/papers/${id}`), sequence, destination);
    } catch (e) {
      if (sequence !== openSequence.current) return;
      if (activePaper.current && activePaper.current !== tabState.current.activeId) home();
      fail(e.message);
    } finally {
      if (sequence === openSequence.current) {
        setOpeningId(null);
        setLoading(false);
      }
    }
  }
  function closeTab(id) {
    const at = openTabs.findIndex((t) => t.id === id);
    const remaining = openTabs.filter((t) => t.id !== id);
    setOpenTabs(remaining);
    if (activeTabId === id) {
      const next = remaining[Math.min(at, remaining.length - 1)];
      if (next) openPaper(next.id);
      else home();
    } else if (openingId === id) {
      openSequence.current++;
      setOpeningId(null);
      setLoading(false);
    }
  }
  function forgetPaper(id, details) {
    if (details?.permanent) {
      const annotations = new Set(details.annotationIds);
      try {
        for (const key of Object.keys(sessionStorage)) {
          const [prefix, owner] = key.split(":");
          if (/^(paperbraid|paperpie|paperchat)-thread-draft$/.test(prefix) && (owner === id || annotations.has(owner)))
            sessionStorage.removeItem(key);
        }
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith(`paperbraid-read-reply:${id}:`)) localStorage.removeItem(key);
        }
      } catch {}
    }
    setOpenTabs((tabs) => tabs.filter((tab) => tab.id !== id));
    views.current.delete(id);
    if (tabState.current.activeId === id) home();
  }
  async function deletePaper(entry, permanent) {
    const removed = await api(`/papers/${entry.id}`, {
      method: "DELETE",
      ...(permanent && { body: JSON.stringify({ permanent: true, expectedPdfPath: entry.pdfPath }) }),
    });
    forgetPaper(entry.id, removed);
    setModal(null);
    setNotice(
      permanent ? "PDF, annotations, and chats permanently deleted from this device." : "Paper removed from the library. Its files stay on disk.",
    );
    await refreshLibrary().catch((error) => fail(error.message));
  }
  async function importPaper(route, input, confirmation) {
    if (loading) return;
    const sequence = ++openSequence.current;
    setLoading(true);
    setError("");
    const isUpload = route === "/upload";
    try {
      const doc = await api(route, {
        method: "POST",
        headers: {
          ...(isUpload && {
            "Content-Type": "application/pdf",
            "X-Filename": encodeURIComponent(input.name),
          }),
          ...(confirmation && { "X-Paperbraid-Confirmation": confirmation }),
        },
        body: isUpload ? input : JSON.stringify(input),
      });
      await adopt(doc, sequence);
    } catch (error) {
      if (sequence !== openSequence.current) return;
      if (error.duplicate) {
        setModal({ type: "duplicate", duplicate: error.duplicate, route, input });
      } else if (route === "/zotero/import" && !confirmation) {
        throw error;
      } else {
        fail(error.message);
      }
    } finally {
      if (sequence === openSequence.current) setLoading(false);
    }
  }
  function upload(file) {
    return importPaper("/upload", file);
  }
  function home(id = null) {
    activePaper.current = null;
    openSequence.current++;
    setOpeningId(null);
    setPaper(null);
    setIndex(null);
    setFolderId(id);
    setDraft(null);
    setSelected(null);
    setTab("library");
    setLoading(false);
    history.replaceState(
      null,
      "",
      id ? `?folder=${encodeURIComponent(id)}` : "/",
    );
  }
  async function mutate(action) {
    setBusy(true);
    try {
      await action();
      if (activePaper.current) await refreshPaper(activePaper.current);
      return true;
    } catch (e) {
      fail(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function saveDraft(submit) {
    if (!draft || busy || !connected) return;
    const paperId = paper.document.id;
    const submittedDraft = draft;
    const submittedEpoch = selectionEpoch.current;
    const success = await mutate(async () => {
      const result = await send(
        draft.annotationId
          ? `/papers/${paperId}/annotations/${draft.annotationId}/parts`
          : `/papers/${paperId}/annotations`,
        {
          parts: annotationParts(draft)
            .slice(draft.lockedCount || 0)
            .map(({ kind, anchor }) => ({ kind, anchor })),
          ...(draft.annotationId
            ? { expectedVersion: draft.expectedVersion }
            : {}),
          note: draft.note || "",
          color: draft.color || "yellow",
          submit,
          provider,
          ...(model ? { model } : {}),
        },
      );
      const view = views.current.get(paperId) || {};
      views.current.set(paperId, {
        ...view,
        selected: selectionEpoch.current === submittedEpoch ? result.id : null,
        ...(view.draft === submittedDraft ? { draft: null, mode: "text" } : {}),
      });
      if (
        activePaper.current === paperId &&
        selectionEpoch.current === submittedEpoch
      )
        setSelected(result.id);
    });
    if (success && activePaper.current === paperId) {
      setDraft((current) => (current === submittedDraft ? null : current));
      setMode("text");
    }
  }
  function collectSelection(value) {
    const added = (value.parts || [value]).map((part) => ({
      ...part,
      id: crypto.randomUUID(),
    }));
    if (
      (draft ? annotationParts(draft).length : 0) + added.length >
      MAX_ANNOTATION_PARTS
    ) {
      fail(
        `An annotation can contain up to ${MAX_ANNOTATION_PARTS} selections.`,
      );
      return false;
    }
    setDraft((current) =>
      current
        ? { ...current, parts: [...annotationParts(current), ...added] }
        : { parts: added, note: "", color: "yellow" },
    );
    setSelected(null);
  }
  function addSelection(annotation) {
    const parts = annotationParts(annotation);
    setDraft({
      parts,
      annotationId: annotation.id,
      expectedVersion: annotation.version,
      lockedCount: parts.length,
      note: annotation.note,
      color: annotation.color,
    });
    setSelected(null);
  }
  const combineAnnotations = (annotationIds) =>
    mutate(async () => {
      const paperId = paper.document.id;
      const result = await send(`/papers/${paperId}/annotations/combine`, {
        annotationIds,
      });
      if (activePaper.current === paperId) {
        setSelected(result.id);
        setDraft(null);
      }
    });
  const update = (id, body) =>
    mutate(() =>
      send(`/papers/${paper.document.id}/annotations/${id}`, body, "PATCH"),
    );
  const ask = (id, text, options = {}) =>
    mutate(() =>
      send(`/papers/${paper.document.id}/annotations/${id}/ask`, {
        text,
        provider,
        ...options,
        ...(model ? { model } : {}),
      }),
    );
  const request = (id, action) =>
    mutate(() =>
      action === "delete"
        ? api(`/papers/${paper.document.id}/requests/${id}`, {
            method: "DELETE",
          })
        : send(`/papers/${paper.document.id}/requests/${id}/${action}`, {}),
    );
  const remove = (id) =>
    mutate(async () => {
      await api(`/papers/${paper.document.id}/annotations/${id}`, {
        method: "DELETE",
      });
      views.current.set(paper.document.id, {
        ...views.current.get(paper.document.id),
        selected: null,
      });
      if (activePaper.current === paper.document.id) setSelected(null);
    });
  async function saveFolder(id, body) {
    if (
      await mutate(() =>
        send(id ? `/groups/${id}` : "/groups", body, id ? "PATCH" : "POST"),
      )
    ) {
      await refreshLibrary();
      setModal(null);
    }
  }
  function manageFolders(paperIds) {
    setModal({ type: "membership", paperIds });
  }
  async function membership(id, paperIds, add) {
    const updated = await send(`/groups/${id}/papers`, { paperIds, add }, "PATCH");
    setLibrary((current) => ({
      ...current,
      folders: current.folders.map((folder) => folder.id === id ? updated : folder),
    }));
  }
  async function deleteFolder(id) {
    if (await mutate(() => api(`/groups/${id}`, { method: "DELETE" }))) {
      if (folderId === id) {
        if (activePaper.current) setFolderId(null);
        else home();
      }
      setModal(null);
      await refreshLibrary();
    }
  }
  async function renamePaper(paperId, title) {
    const renamed = await send(`/papers/${paperId}`, { title }, "PATCH");
    await refreshLibrary();
    setOpenTabs((tabs) => tabs.map((tab) => tab.id === paperId ? { ...tab, title: renamed.title } : tab));
    if (activePaper.current === paperId) await refreshPaper(paperId);
    setModal(null);
  }
  const collectionPapers = useMemo(
    () => folder ? library.papers.filter((p) => folder.paperIds.includes(p.id)) : library.papers,
    [folder, library.papers],
  );
  const visiblePapers = useMemo(
    () => sortPapers(
      collectionPapers.filter((paper) => paperMatchesQuery(paper, paperQuery, library.folders)),
      paperSort,
    ),
    [collectionPapers, paperQuery, library.folders, paperSort],
  );
  const paperCount = collectionPapers.length;
  function selectVisiblePapers(checked) {
    const visibleIds = new Set(visiblePapers.map((entry) => entry.id));
    setSelectedPaperIds((selected) => checked
      ? [...new Set([...selected, ...visibleIds])]
      : selected.filter((id) => !visibleIds.has(id)),
    );
  }
  const isRunning = paper?.requests.some((r) =>
    ["queued", "running"].includes(r.status),
  );
  const paperFolderCount = paper
    ? library.folders.filter((folder) =>
        folder.paperIds.includes(paper.document.id),
      ).length
    : 0;
  return (
    <div
      className={`app ${paper ? "reading" : "library-view"} ${sidebar ? "" : "sidebar-hidden"}`}
      style={{ "--ui-text-scale": uiTextSize / 100 }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length) {
          event.preventDefault();
          const file = [...event.dataTransfer.files].find((f) =>
            /\.pdf$/i.test(f.name),
          );
          if (file) upload(file);
        }
      }}
    >
      <header className="app-header">
        <button
          className="brand"
          onClick={() => home()}
          aria-label="Paperbraid library"
        >
          <img
            className="brand-icon"
            src="/paperbraid.png"
            width="48"
            height="48"
            alt=""
          />
          <span>
            Paperbraid<span className="brand-dot">.</span>
          </span>
        </button>
        <div className="header-actions">
          <button
            className="button secondary small"
            aria-label="Settings"
            title="Settings"
            onClick={() => setModal({ type: "settings" })}
          >
            <Settings size={15} /> Settings
          </button>
          <button
            className="button secondary small"
            onClick={() => setModal({ type: "sync" })}
          >
            <Cloud size={15} /> Sync
          </button>
          <button
            className="button secondary small"
            onClick={() => setModal({ type: "open" })}
          >
            <Plus size={14} /> Open paper
          </button>
        </div>
      </header>
      <div className="paper-tabs" role="tablist" aria-label="Open papers">
        <button
          role="tab"
          aria-selected={!paper}
          className={`library-tab ${!paper ? "active" : ""}`}
          onClick={() => home()}
        >
          {paper ? (
            <img className="reader-library-icon" src="/paperbraid.png" alt="" />
          ) : (
            <Library size={15} />
          )}
          Library
        </button>
        <div className="paper-tabs-scroll">
          {openTabs.map((t) => (
            <div
              key={t.id}
              className={`paper-tab ${activeTabId === t.id ? "active" : ""}`}
            >
              <button
                role="tab"
                aria-selected={activeTabId === t.id}
                title={t.title}
                onClick={() => openPaper(t.id)}
              >
                <span>{t.title}</span>
              </button>
              <button
                className="close-paper-tab"
                aria-label={`Close ${t.title}`}
                title="Close tab"
                onClick={() => closeTab(t.id)}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
        {paper && (
          <ActionMenu
            className="reader-menu"
            label="Reader menu"
            menuLabel="Reader actions"
            items={[
              [Plus, "Open paper", () => setModal({ type: "open" })],
              [Settings, "Settings", () => setModal({ type: "settings" })],
              [Cloud, "Sync", () => setModal({ type: "sync" })],
            ]}
          />
        )}
        <button
          className="new-paper-tab"
          aria-label="Open paper in a new tab"
          title="Open paper in a new tab"
          onClick={() => setModal({ type: "open" })}
        >
          <Plus size={16} />
        </button>
      </div>
      {!connected && (
        <div className="connection-banner" role="status">
          Connection lost. Your saved annotations are on disk. Reconnecting…
        </div>
      )}
      <div className="app-body" inert={switchingAfterClose} aria-busy={switchingAfterClose}>
        {sidebar && (
          <aside className="left-sidebar">
            {paper && (
              <div className="sidebar-tabs">
                <button
                  className={tab === "outline" ? "active" : ""}
                  onClick={() => setTab("outline")}
                >
                  <List size={14} /> Outline
                </button>
                <button
                  className={tab === "search" ? "active" : ""}
                  onClick={() => {
                    setTab("search");
                    setTimeout(() => searchRef.current?.focus(), 20);
                  }}
                >
                  <Search size={14} /> Search
                </button>
                <button
                  className={tab === "library" ? "active" : ""}
                  aria-label="Library sidebar"
                  title="Library"
                  onClick={() => setTab("library")}
                >
                  <Library size={14} />
                </button>
              </div>
            )}
            {paper && tab === "outline" ? (
              <div className="outline-pane">
                <div className="sidebar-section-label">
                  <span>Paper sections</span>
                  <div className="outline-actions">
                  {paper.outline.some((entry) => entry.level > topOutlineLevel) && (
                    <button
                      className="icon-button"
                      aria-label={outlineCollapsed ? "Expand all sections" : "Collapse to top level"}
                      title={outlineCollapsed ? "Expand all sections" : "Collapse to top level"}
                      aria-expanded={!outlineCollapsed}
                      onClick={() => setOutlineCollapsed(!outlineCollapsed)}
                    >
                      {outlineCollapsed ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
                    </button>
                  )}
                  <button
                    className="icon-button"
                    title="Edit paper outline"
                    onClick={() => setModal({ type: "outline" })}
                  >
                    <Pencil size={13} />
                  </button>
                  </div>
                </div>
                {paper.outline.length ? (
                  <nav aria-label="Paper outline">
                    {visibleOutline.map((entry, i) => (
                      <button
                        key={`${i}-${entry.title}`}
                        style={{ paddingLeft: 16 + (entry.level - 1) * 12 }}
                        className={
                          (
                            outlineSelection
                              ? outlineSelection === entry.title
                              : visibleOutline.find((e) => e.page === page) ===
                                entry
                          )
                            ? "current"
                            : ""
                        }
                        onClick={() => go(entry.page, entry.y)}
                      >
                        <span>{entry.title}</span>
                        <small>{entry.page}</small>
                      </button>
                    ))}
                  </nav>
                ) : (
                  <div className="sidebar-empty">
                    <p>No sections detected. Add an outline for this paper.</p>
                    <button
                      className="text-button"
                      onClick={() => setModal({ type: "outline" })}
                    >
                      <Plus size={13} /> Add sections
                    </button>
                  </div>
                )}
              </div>
            ) : paper && tab === "search" ? (
              <div className="search-pane">
                <div className="search-field">
                  <Search size={14} />
                  <input
                    ref={searchRef}
                    aria-label="Search within paper"
                    placeholder="Find in paper…"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setHitIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter")
                        goHit(hitIndex + (e.shiftKey ? -1 : 1));
                    }}
                  />
                  {query && (
                    <button
                      className="icon-button"
                      title="Clear search"
                      onClick={() => setQuery("")}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                <div className="search-count">
                  {query
                    ? `${hits.length} results${hits.length ? ` · ${hitIndex + 1} selected` : ""}`
                    : "Search all pages"}
                  <span>
                    <button
                      className="icon-button"
                      title="Previous result"
                      onClick={() => goHit(hitIndex - 1)}
                      disabled={!hits.length}
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <button
                      className="icon-button"
                      title="Next result"
                      onClick={() => goHit(hitIndex + 1)}
                      disabled={!hits.length}
                    >
                      <ChevronRight size={14} />
                    </button>
                  </span>
                </div>
                <div className="search-results">
                  {hits.map((hit, i) => (
                    <button
                      key={hit.id}
                      className={i === hitIndex ? "active" : ""}
                      onClick={() => goHit(i)}
                    >
                      <small>Page {hit.page}</small>
                      <p>…{hit.snippet}…</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="library-sidebar">
                <button
                  className={`library-nav ${!folderId ? "active" : ""}`}
                  onClick={() => home()}
                >
                  <Library size={16} />
                  <span>All papers</span>
                  <small>{library.papers.length}</small>
                </button>
                <div className="sidebar-section-label">
                  <span>Folders</span>
                  <button
                    className="icon-button"
                    title="Create folder"
                    onClick={() => setModal({ type: "folder" })}
                  >
                    <Plus size={15} />
                  </button>
                </div>
                {library.folders.map((g) => (
                  <div className={`folder-row ${g.id === folderId ? "active" : ""}`} key={g.id}>
                    <button
                      className="library-nav"
                      aria-current={g.id === folderId ? "page" : undefined}
                      title={g.name}
                      onClick={() => home(g.id)}
                    >
                      <Folder size={15} />
                      <span>{g.name}</span>
                      <small>{g.paperIds.length}</small>
                    </button>
                    <ActionMenu
                      className="folder-menu"
                      label={`Folder actions for ${g.name}`}
                      items={[
                        [Pencil, "Rename folder", () => setModal({ type: "folder", folder: g, action: "rename" })],
                        [FolderPlus, "Manage papers", () => setModal({ type: "folder", folder: g })],
                        ...(g.paperIds.length ? [
                          [Sparkles, "Use in Codex", () => setModal({ type: "context", folder: g })],
                          [Download, "Export BibTeX", () => setModal({ type: "citations", folderIds: [g.id] })],
                        ] : []),
                        [Trash2, "Delete folder", () => setModal({ type: "folder", folder: g, action: "delete" })],
                      ]}
                    />
                  </div>
                ))}
                {!library.folders.length && (
                  <p className="sidebar-description">No folders</p>
                )}
                <div className="sidebar-section-label">
                  <span>Recently opened</span>
                </div>
                <div className="recent-papers">
                  {library.papers.slice(0, 12).map((p) => (
                    <button
                      key={p.id}
                      className={paper?.document.id === p.id ? "active" : ""}
                      title={p.title}
                      onClick={() => openPaper(p.id)}
                    >
                      <span>{p.title}</span>
                    </button>
                  ))}
                </div>
                <button
                  className="zotero-sidebar"
                  onClick={() => setModal({ type: "zotero" })}
                >
                  <span className="zotero-z">Z</span> Import from Zotero{" "}
                  <ArrowUpRight size={13} />
                </button>
              </div>
            )}
            {paper && (
              <button
                className="text-button paper-folders-button"
                title="Manage folders for this paper"
                aria-haspopup="dialog"
                onClick={() => manageFolders([paper.document.id])}
              >
                <FolderPlus size={14} aria-hidden="true" /> Folders
                {paperFolderCount > 0 && (
                  <span className="count-badge">{paperFolderCount}</span>
                )}
              </button>
            )}
          </aside>
        )}
        <main className="main-content">
          {paper ? (
            <>
              <div className="reader-toolbar">
                <div className="toolbar-group">
                  <button
                    className="icon-button"
                    title="Toggle sidebar"
                    onClick={() => setSidebar(!sidebar)}
                  >
                    <PanelLeft size={17} />
                  </button>
                  <div className="toolbar-divider" />
                  <button
                    className="icon-button"
                    title="Previous page"
                    disabled={page <= 1}
                    onClick={() => go(page - 1)}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <form
                    className="page-control"
                    onSubmit={(e) => {
                      e.preventDefault();
                      go(pageInput);
                    }}
                  >
                    <input
                      aria-label="Page number"
                      value={pageInput}
                      onChange={(e) => setPageInput(e.target.value)}
                    />
                    <span>/ {paper.document.pageCount}</span>
                  </form>
                  <button
                    className="icon-button"
                    title="Next page"
                    disabled={page >= paper.document.pageCount}
                    onClick={() => go(page + 1)}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
                <div className="segmented tools">
                  <button
                    className={mode === "text" ? "active" : ""}
                    title="Select text (V)"
                    onClick={() => setMode("text")}
                  >
                    <MousePointer2 size={14} /> Text
                  </button>
                  <button
                    className={mode === "region" ? "active" : ""}
                    title="Draw a region (R)"
                    onClick={() => setMode("region")}
                  >
                    <ScanLine size={14} /> Region
                  </button>
                </div>
                <div className="toolbar-group zoom-controls">
                  <button
                    className="icon-button"
                    title="Zoom out"
                    onClick={() =>
                      setZoom((z) =>
                        Math.max(
                          0.1,
                          (z === "fit" ? actualScale.current : z) - 0.1,
                        ),
                      )
                    }
                  >
                    <Minus size={15} />
                  </button>
                  <button
                    className="zoom-label"
                    title="Fit to width"
                    onClick={() => setZoom("fit")}
                  >
                    {zoom === "fit"
                      ? "Fit width"
                      : `${Math.round(zoom * 100)}%`}
                  </button>
                  <button
                    className="icon-button"
                    title="Zoom in"
                    onClick={() =>
                      setZoom((z) =>
                        Math.min(
                          10,
                          (z === "fit" ? actualScale.current : z) + 0.1,
                        ),
                      )
                    }
                  >
                    <Plus size={15} />
                  </button>
                </div>
              </div>
              {mode === "region" && (
                <div className="mode-banner">
                  <ScanLine size={14} /> Drag a box around a figure, equation,
                  or scanned passage.
                  <button onClick={() => setMode("text")}>Done</button>
                </div>
              )}
              {index ? (
                <Reader
                  key={paper.document.id}
                  paper={paper}
                  index={index}
                  annotations={paper.annotations}
                  selected={selected}
                  draft={draft}
                  onSaveDraft={
                    draft &&
                    annotationParts(draft).length > (draft.lockedCount || 0)
                      ? () => saveDraft(false)
                      : undefined
                  }
                  onColorChange={(color) => {
                    if (draft)
                      setDraft((current) =>
                        current ? { ...current, color } : current,
                      );
                    else if (selected) update(selected, { color });
                  }}
                  busy={busy || !connected}
                  onSelect={(id) => {
                    setSelected(id);
                    setDraft(null);
                  }}
                  onDeselect={deselect}
                  onDraft={collectSelection}
                  mode={mode}
                  zoom={zoom}
                  resizingAnnotations={resizingAnnotations}
                  uiTextSize={uiTextSize}
                  jump={jump}
                  searchHits={hits}
                  activeHit={hits[hitIndex]?.id}
                  onPage={setPage}
                  onPosition={(position) =>
                    rememberPosition(paper.document.id, position)
                  }
                  onNavigate={go}
                  onScale={(scale) => {
                    actualScale.current = scale;
                  }}
                  onError={fail}
                />
              ) : (
                <div className="loading-paper">
                  <LoaderCircle className="spin" size={24} />
                  <p>Opening your paper…</p>
                </div>
              )}
            </>
          ) : (
            <div className="library-main">
              <div className="library-heading">
                <div>
                  <div className="library-title">
                    <h1>{folder ? folder.name : "Library"}</h1>
                    <span className="library-paper-count" role="status">
                      {paperQuery.trim() ? `${visiblePapers.length} of ` : ""}
                      {paperCount} {paperCount === 1 ? "paper" : "papers"}
                    </span>
                  </div>
                  {folder?.description && <p>{folder.description}</p>}
                </div>
                {folder && (
                  <div className="folder-heading-actions">
                    <button
                      className="button secondary"
                      onClick={() => setModal({ type: "folder", folder })}
                    >
                      <Pencil size={14} /> Edit folder
                    </button>
                    <button
                      className="button primary"
                      disabled={!collectionPapers.length}
                      onClick={() => setModal({ type: "context" })}
                    >
                      <Plus size={14} /> Use in Codex
                    </button>
                  </div>
                )}
              </div>
              {!library.papers.length && (
                <div className="welcome-card">
                  <div className="paper-illustration">
                    <div className="illustration-sheet">
                      <span />
                      <i />
                      <i />
                      <i />
                      <b />
                      <i />
                      <i />
                      <em>?</em>
                    </div>
                  </div>
                  <h2>No papers yet</h2>
                  <div className="welcome-actions">
                    <button
                      className="button primary"
                      onClick={() => setModal({ type: "open" })}
                    >
                      <Plus size={16} /> Open a PDF
                    </button>
                    <button
                      className="button secondary"
                      onClick={() => setModal({ type: "zotero" })}
                    >
                      <span className="zotero-z">Z</span> Import from Zotero
                    </button>
                  </div>
                  <small>Drop a PDF anywhere to open it</small>
                </div>
              )}
              {library.papers.length > 0 && (
                <>
                  <div className="library-list-heading">
                    <div className="library-search">
                      <Search size={16} aria-hidden="true" />
                      <input
                        type="search"
                        aria-label={folder ? `Search papers in ${folder.name}` : "Search all papers"}
                        placeholder={folder ? "Search this folder" : "Search all papers"}
                        value={paperQuery}
                        onChange={(event) => setPaperQuery(event.target.value)}
                      />
                    </div>
                    <div className="library-view-actions">
                      <div className="library-sort">
                        <label htmlFor="paper-sort">Sort by</label>
                        <select id="paper-sort" value={paperSort} onChange={(event) => setPaperSort(event.target.value)}>
                          {Object.entries(PAPER_SORT_OPTIONS).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                      </div>
                      <div
                        className="paper-view-toggle"
                        role="group"
                        aria-label="Paper view"
                      >
                        <button
                          aria-label="Card view"
                          aria-pressed={paperView === "cards"}
                          onClick={() => changePaperView("cards")}
                        >
                          <LayoutGrid size={15} />
                          Cards
                        </button>
                        <button
                          aria-label="List view"
                          aria-pressed={paperView === "list"}
                          onClick={() => changePaperView("list")}
                        >
                          <List size={15} />
                          List
                        </button>
                      </div>
                      {folder && (
                        <button
                          className="text-button"
                          onClick={() => setModal({ type: "folder", folder })}
                        >
                          <Plus size={14} /> Add papers
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="library-citation-actions">
                    <label>
                      <input
                        type="checkbox"
                        aria-label="Select all visible papers"
                        checked={visiblePapers.length > 0 && visiblePapers.every((p) => selectedPaperIds.includes(p.id))}
                        onChange={(event) => selectVisiblePapers(event.target.checked)}
                      />
                      Select visible
                    </label>
                    <span>{selectedPaperIds.length} selected</span>
                    {selectedPaperIds.length > 0 && (
                      <button className="text-button" onClick={() => setSelectedPaperIds([])}>Clear</button>
                    )}
                    <div className="library-bulk-actions">
                      {selectedPaperIds.length > 0 && (
                        <button
                          className="button secondary"
                          aria-haspopup="dialog"
                          onClick={() => manageFolders(selectedPaperIds)}
                        >
                          <FolderPlus size={15} /> Manage folders
                        </button>
                      )}
                      <button
                        className="button secondary"
                        onClick={() => setModal({
                          type: "citations",
                          paperIds: selectedPaperIds,
                          folderIds: !selectedPaperIds.length && folder ? [folder.id] : [],
                        })}
                      >
                        Export BibTeX
                      </button>
                    </div>
                  </div>
                  <PaperCollection
                    papers={visiblePapers}
                    folders={library.folders}
                    view={paperView}
                    sort={paperSort}
                    onOpen={openPaper}
                    onRename={(paper) => setModal({ type: "rename-paper", paper })}
                    selected={selectedPaperIds}
                    onSelect={(id) => setSelectedPaperIds((ids) => ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id])}
                    onManageFolders={manageFolders}
                    onCite={(paper) => setModal({ type: "citations", paperIds: [paper.id] })}
                    onDelete={(paper) =>
                      setModal({ type: "delete-paper", paper })
                    }
                  />
                  {paperQuery.trim() && !visiblePapers.length && (
                    <div className="empty-folder">
                      <h3>No matching papers</h3>
                      <button className="text-button" onClick={() => setPaperQuery("")}>Clear search</button>
                    </div>
                  )}
                  {folder && !collectionPapers.length && !paperQuery.trim() && (
                    <div className="empty-folder">
                      <FolderPlus size={28} />
                      <h3>No papers in this folder</h3>
                      <button
                        className="button secondary"
                        onClick={() => setModal({ type: "folder", folder })}
                      >
                        Add papers
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </main>
        {paper && (
          <AnnotationSidebar leftOpen={sidebar} onResizing={setResizingAnnotations}>
            <div className="annotations-header">
              <div>
                <h2>
                  <button
                    className="text-button"
                    onClick={() => {
                      if (selected || draft) deselect();
                      annotationScrollRef.current?.scrollTo(0, 0);
                    }}
                  >
                    <ChevronLeft size={15} aria-hidden="true" /> All annotations
                  </button>
                </h2>
                <span className="count-badge">{paper.annotations.length}</span>
              </div>
              <div className="export-wrap">
                <button
                  className="icon-button"
                  aria-label="Export annotations"
                  title="Export annotations"
                  onClick={() => setExportOpen(!exportOpen)}
                >
                  <Download size={16} />
                </button>
                {exportOpen && (
                  <div className="dropdown">
                    <button
                      onClick={() => {
                        download(
                          `/api/papers/${paper.document.id}/export?format=markdown`,
                        );
                        setExportOpen(false);
                      }}
                    >
                      Export Markdown
                    </button>
                    <button
                      onClick={() => {
                        download(
                          `/api/papers/${paper.document.id}/export?format=json`,
                        );
                        setExportOpen(false);
                      }}
                    >
                      Export JSON
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="paper-actions">
              <button
                className="text-button"
                onClick={() => setModal({ type: "context" })}
              >
                <Plus size={13} /> Use in Codex
              </button>
            </div>
            <div className="annotation-scroll" ref={annotationScrollRef}>
              {draft ? (
                <Draft
                  draft={draft}
                  setDraft={setDraft}
                  onSave={saveDraft}
                  saving={busy || !connected}
                  onCancel={deselect}
                  onJump={go}
                />
              ) : (
                <Annotations
                  paper={paper}
                  selected={selected}
                  setSelected={setSelected}
                  onJump={go}
                  onUpdate={update}
                  onAsk={ask}
                  onRequest={request}
                  onDelete={remove}
                  onAddSelection={addSelection}
                  onCombine={combineAnnotations}
                  busy={busy || !connected}
                  trackReads={!modal}
                  onPaperLink={openPaper}
                />
              )}
            </div>
            <details className="agent-footer">
              <summary className="agent-status">
                <span
                  className={isRunning ? "status-dot working" : "status-dot"}
                  aria-hidden="true"
                />
                <span>{isRunning ? "Question submitted" : "Agent idle"}</span>
                <ChevronDown
                  className="agent-status-chevron"
                  size={14}
                  aria-hidden="true"
                />
              </summary>
              <div className="agent-footer-content">
                {isRunning && <small>Saved to disk</small>}
                <ProviderSelect
                  provider={provider}
                  onChange={setProvider}
                  model={model}
                  onModel={setModel}
                />
                <div className="saved-location" title={paper.sidecarPath}>
                  <Check size={11} /> Saved beside the PDF
                </div>
              </div>
            </details>
          </AnnotationSidebar>
        )}
      </div>
      {loading && paper && index && (
        <div className="floating-loading">
          <LoaderCircle size={15} className="spin" /> Opening paper…
        </div>
      )}
      {notice && !error && (
        <div className="error-toast import-notice" role="status">
          <span>{notice}</span>
          <button
            className="icon-button"
            aria-label="Dismiss import result"
            onClick={() => setNotice("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {error && (
        <div className="error-toast" role="alert">
          <span>{error}</span>
          <button
            className="icon-button"
            aria-label="Dismiss error"
            onClick={() => setError("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {modal?.type === "citations" && <CitationsDialog papers={library.papers} folders={library.folders} initialPapers={modal.paperIds} initialFolders={modal.folderIds} onClose={() => setModal(null)} />}
      {modal?.type === "settings" && (
        <SettingsDialog
          theme={theme}
          onTheme={setTheme}
          uiTextSize={uiTextSize}
          onTextSize={setUiTextSize}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.type === "delete-paper" && (
        <DeletePaperDialog
          paper={modal.paper}
          onClose={() => setModal(null)}
          onDelete={deletePaper}
        />
      )}
      {modal?.type === "rename-paper" && (
        <RenamePaperDialog
          paper={modal.paper}
          onClose={() => setModal(null)}
          onSave={renamePaper}
        />
      )}
      {modal?.type === "sync" && (
        <SyncDialog
          onClose={() => setModal(null)}
          onSynced={() => {
            refreshLibrary();
            if (activePaper.current) refreshPaper(activePaper.current);
          }}
        />
      )}
      {modal?.type === "open" && (
        <OpenDialog
          onClose={() => setModal(null)}
          onOpen={(path) => importPaper("/open", { path })}
          onUpload={upload}
          loading={loading}
        />
      )}
      {modal?.type === "zotero" && (
        <ZoteroDialog
          onClose={() => setModal(null)}
          onImport={(input) => importPaper("/zotero/import", input)}
        />
      )}
      {modal?.type === "duplicate" && (
        <DuplicatePaperDialog
          duplicate={modal.duplicate}
          zotero={modal.route === "/zotero/import"}
          loading={loading}
          onClose={() => setModal(null)}
          onOpen={() => {
            setModal(null);
            openPaper(modal.duplicate.paperId);
          }}
          onConfirm={() => importPaper(modal.route, modal.input, modal.duplicate.confirmation)}
        />
      )}
      {modal?.type === "membership" && (
        <MembershipDialog
          paperIds={modal.paperIds}
          paperTitle={library.papers.find((p) => p.id === modal.paperIds[0])?.title}
          folders={library.folders}
          onClose={() => setModal(null)}
          onMembership={membership}
          onNewFolder={() => setModal({ type: "folder", paperIds: modal.paperIds })}
        />
      )}
      {modal?.type === "folder" && (
        <FolderDialog
          folder={modal.folder}
          action={modal.action}
          busy={busy}
          initialPaperIds={modal.paperIds}
          papers={library.papers}
          onClose={() => setModal(null)}
          onSave={saveFolder}
          onDelete={deleteFolder}
        />
      )}
      {modal?.type === "outline" && paper && (
        <OutlineDialog
          paper={paper}
          onClose={() => setModal(null)}
          onSave={async (outline) => {
            if (
              await mutate(() =>
                send(
                  `/papers/${paper.document.id}/outline`,
                  { outline },
                  "PUT",
                ),
              )
            )
              setModal(null);
          }}
        />
      )}
      {modal?.type === "context" && (
        <ContextDialog
          paper={paper}
          folder={modal.folder || folder}
          folders={library.folders}
          onClose={() => setModal(null)}
          onError={fail}
        />
      )}
    </div>
  );
}
