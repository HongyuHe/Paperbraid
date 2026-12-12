import { safeWebUrl } from "./detect.js";

const $ = (id) => document.getElementById(id);
let source;
let current;
let attempt = 0;

function status(text) {
  $("status").textContent = text;
}

function render(result) {
  current = result;
  for (const id of ["paper-title", "duplicate", "choices", "allow", "retry", "saved"]) $(id).hidden = true;
  if (result.state === "done") {
    const message = result.restored ? "Restored the missing PDF." : result.reused ? "Already in your library." : "Saved to your library.";
    status(result.skipped ? message + " Some unavailable papers could not be checked for duplicates." : message);
    $("paper-title").textContent = result.title;
    $("paper-title").hidden = false;
    $("folder").replaceChildren(new Option("All papers", ""), ...result.groups.map((group) => new Option(group.name, group.id)));
    $("folder").value = result.groupId;
    $("open-paper").href = result.url;
    $("saved").hidden = false;
  } else if (result.state === "duplicate") {
    const { title, reason, available, readable } = result.duplicate;
    const exact = reason === "file";
    status(exact ? "Already in your library" : "Possible duplicate");
    $("paper-title").textContent = title;
    $("paper-title").hidden = false;
    let detail = reason === "doi" ? "The DOI matches this paper." : "The title matches this paper.";
    let action = "Import anyway";
    if (exact && readable) {
      detail = available ? "The PDF is identical. Updating fills in missing citation details." : "Restore the missing PDF and keep your notes and chats.";
      action = available ? "Update existing" : "Restore PDF";
    }
    if (!readable) detail = "The saved copy is unavailable. You can import a separate copy.";
    if (result.groupName) detail += " Saving will add the paper to “" + result.groupName + "”.";
    $("duplicate-detail").textContent = detail;
    $("confirm-import").textContent = action;
    $("open-existing").hidden = !available;
    $("open-existing").href = result.url;
    $("duplicate").hidden = false;
  } else if (result.state === "permission") {
    const host = new URL(result.origin).host;
    status("Chrome needs access to " + host + " to read the PDF.");
    $("allow").textContent = "Allow access and save";
    $("allow").hidden = false;
  } else if (result.state === "choose") {
    status("This page links to several PDFs.");
    $("candidate").replaceChildren(...result.candidates.map((url) => {
      const link = new URL(url);
      return new Option(result.candidateNames?.[url] || link.host + link.pathname + link.search, url);
    }));
    $("choices").hidden = false;
  } else {
    status(result.message);
    if (result.pairing) $("settings").open = true;
    else $("retry").hidden = result.state !== "error" || !source;
  }
}

async function send(message) {
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    return { state: "error", message: error.message };
  }
}

async function save(pdfUrl, confirmation) {
  if (!source) return render({ state: "none", message: "Click Paperbraid while viewing a paper or PDF." });
  const sequence = ++attempt;
  render({ state: "running", message: "Saving paper…" });
  const result = await send({ type: "save", ...source, pdfUrl, confirmation });
  if (sequence === attempt) render(result);
}

$("save-choice").addEventListener("click", () => save($("candidate").value));
$("cancel-import").addEventListener("click", () => {
  send({ type: "cancel", confirmation: current.duplicate.confirmation });
  render({ state: "cancelled", message: "Import canceled." });
});
$("confirm-import").addEventListener("click", () => save(current.pdfUrl, current.duplicate.confirmation));
$("retry").addEventListener("click", () => save());
$("allow").addEventListener("click", async () => {
  const { origin, pdfUrl } = current;
  try {
    const allowed = await chrome.permissions.request({ origins: [origin + "/*"] });
    if (allowed) await save(pdfUrl);
    else status("Site access was declined. Allow access to save this PDF.");
  } catch (error) {
    status(error.message);
  }
});

$("folder").addEventListener("change", async () => {
  const folder = $("folder");
  const { paperId, server, groupId: previous } = current;
  const groupId = folder.value;
  folder.disabled = true;
  const result = await send({ type: "group", paperId, server, groupId });
  folder.disabled = false;
  if (result.state === "error") {
    folder.value = previous;
    return status(result.message);
  }
  current.groupId = groupId;
  status(groupId ? "Added to " + folder.selectedOptions[0].text + "." : "Saved in All papers.");
});

$("pair-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  if (button) button.disabled = true;
  const result = await send({ type: "pair", server: $("server").value, token: $("token").value });
  if (button) button.disabled = false;
  if (result.state === "error") return status(result.message);
  $("settings").open = false;
  if (source) await save();
  else render({ state: "none", message: "Connected to Paperbraid. Click the toolbar button on a paper." });
});

async function start() {
  const [[tab], settings] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    chrome.storage.local.get(["server", "token"]),
  ]);
  if (settings.server) $("server").value = settings.server;
  if (settings.token) $("token").value = settings.token;
  const sourceUrl = safeWebUrl(tab?.url);
  if (sourceUrl && Number.isInteger(tab.id)) source = { tabId: tab.id, sourceUrl };
  if (!settings.token) return render({ state: "setup", pairing: true, message: "Pair Paperbraid to save from Chrome." });
  await save();
}

start().catch((error) => render({ state: "error", message: error.message }));
