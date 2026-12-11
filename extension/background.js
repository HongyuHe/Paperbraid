import { collectPage, detectPaper, safeWebUrl, serverUrl } from "./detect.js";
import { fetchPdf } from "./transfer.js";

chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

const jobs = new Map();
const defaults = { server: "http://127.0.0.1:4317", token: "", groupId: "" };

async function connector(settings, route, options = {}) {
  if (!settings.token) throw Object.assign(new Error("Pair Paperbraid to save from Chrome."), { pairing: true });
  const response = await fetch(serverUrl(settings.server) + "/api/connector/" + route, {
    ...options,
    headers: { Authorization: "Bearer " + settings.token },
    redirect: "error",
    signal: AbortSignal.timeout(options.body ? 120000 : 8000),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw Object.assign(new Error(result.error || "Paperbraid could not complete the request."), { pairing: response.status === 401 });
  }
  return response.status === 204 ? null : response.json();
}

async function paperInTab(tabId, sourceUrl) {
  const tab = await chrome.tabs.get(tabId);
  if (!sourceUrl || safeWebUrl(tab.url) !== sourceUrl) throw new Error("The page changed. Click Paperbraid on the paper again.");
  let page = { title: tab.title };
  try {
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, func: collectPage });
    if (frame?.result) page = frame.result;
  } catch {
    // Chrome's PDF viewer can expose the tab URL without allowing scripts in the document.
  }
  if (page.url && safeWebUrl(page.url) !== sourceUrl) throw new Error("The page changed. Click Paperbraid on the paper again.");
  return detectPaper(sourceUrl, page);
}

async function saveTab(message) {
  const settings = await chrome.storage.local.get(defaults);
  const [{ groups }, paper] = await Promise.all([
    connector(settings, "groups"),
    paperInTab(message.tabId, message.sourceUrl),
  ]);
  if (message.pdfUrl && !paper.candidates.includes(message.pdfUrl)) throw new Error("The PDF link changed. Click Paperbraid again.");
  const pdfUrl = message.pdfUrl || paper.pdfUrl;
  if (!pdfUrl) {
    if (paper.candidates.length) return { state: "choose", candidates: paper.candidates };
    return { state: "none", message: "No PDF found on this page. Open the paper or its PDF and click Paperbraid." };
  }

  const origin = new URL(pdfUrl).origin;
  const granted = await chrome.permissions.contains({ origins: [origin + "/*"] });
  const permission = { state: "permission", origin, pdfUrl };
  if (!granted && origin !== new URL(paper.sourceUrl).origin) return permission;
  let pdf;
  try {
    pdf = await fetchPdf(pdfUrl);
  } catch (error) {
    if (error instanceof TypeError && !granted) return permission;
    throw error;
  }

  const groupId = groups.some((group) => group.id === settings.groupId) ? settings.groupId : "";
  const bibliography = { ...paper.bibliography };
  if (!paper.pdfUrl && bibliography.titleSource === "fallback") {
    bibliography.title = new URL(pdfUrl).pathname.split("/").pop() || bibliography.title;
  }
  const form = new FormData();
  form.append("pdf", pdf, "paper.pdf");
  form.append("metadata", JSON.stringify({ bibliography, sourceUrl: paper.sourceUrl, pdfUrl, ...(groupId && { groupId }) }));
  const result = await connector(settings, "import", { method: "POST", body: form });
  return { ...result, state: "done", server: settings.server, url: new URL(result.url, settings.server).href, groups, groupId };
}

function startSave(message) {
  const sourceUrl = safeWebUrl(message.sourceUrl);
  if (!sourceUrl || !Number.isInteger(message.tabId)) return { state: "none", message: "Click Paperbraid while viewing a paper or PDF." };
  const key = JSON.stringify([message.tabId, sourceUrl]);
  if (!jobs.has(key)) {
    const job = saveTab({ ...message, sourceUrl }).finally(() => jobs.delete(key));
    jobs.set(key, job);
  }
  return jobs.get(key);
}

async function handle(message) {
  if (message.type === "save") return startSave(message);
  if (message.type === "pair") {
    const server = serverUrl(message.server);
    const token = message.token.trim();
    await connector({ server, token }, "groups");
    await chrome.storage.local.set({ server, token });
    return { state: "paired" };
  }
  if (message.type === "group") {
    const settings = await chrome.storage.local.get(defaults);
    if (settings.server !== message.server) throw new Error("The connected library changed. Reopen Paperbraid on this paper.");
    if (message.groupId) {
      const paper = encodeURIComponent(message.paperId);
      const group = encodeURIComponent(message.groupId);
      await connector(settings, "papers/" + paper + "/groups/" + group, { method: "POST" });
    }
    await chrome.storage.local.set({ groupId: message.groupId });
    return { state: "group" };
  }
  throw new Error("Unknown importer action.");
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) return;
  handle(message).then(respond, (error) => respond({ state: "error", message: error.message, pairing: Boolean(error.pairing) }));
  return true;
});
