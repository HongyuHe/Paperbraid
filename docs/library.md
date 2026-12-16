# Library and imports

## Organize papers and export BibTeX

Opening a PDF by file path annotates the original file in place; dragging a PDF into the library saves a copy in Paperbraid's data folder instead. Each paper opens in its own tab. In the library, you can search by title or click the pencil icon to give a paper a shorter display name.

When you open a local PDF, drop a file, or import from Zotero or Chrome, Paperbraid checks for an identical PDF, a matching DOI, or a matching title. A warning shows the saved paper before the import makes changes. Choose **Open existing** to read it with your notes, **Cancel** to stop, or **Import anyway** to keep a separate version. For identical PDFs, Chrome offers **Update existing** to fill in missing citation details and add the paper to your selected folder. For the same Zotero attachment, **Update from Zotero** refreshes the annotations.

Use **Sort by** to order cards or rows by title, date added, publication date, or page count. Paperbraid remembers the sort order across the library and its folders. Publication dates come from saved citation metadata, so a paper may have a full date, just a year, or no date. Papers without a date stay below dated papers.

Click <kbd>+</kbd> next to **Folders** to create a folder. Click <kbd>…</kbd> beside a folder in the sidebar to rename it, manage its papers, or delete it. If the folder contains papers, you can also choose <kbd>Use in Codex</kbd> or <kbd>Export BibTeX</kbd>. Deleting a folder keeps its papers, annotations, and chats in **All papers**.

Click the folder icon on a card or list row, or click **Folders** in the reader. For several papers, check their boxes and click **Manage folders**. Check or uncheck a folder to update membership immediately. A dash means the folder contains some of the selected papers. Choose **New folder** to start a folder with those papers already selected.

For example, you can add NetNomos to both **NSDI 2026** and **Neuro-symbolic networking**. Both folders point to the same PDF, notes, and threads. Removing NetNomos from one folder keeps it in the other. Open a folder and click **Use in Codex** to bring all its papers into a chat. [Context bundles](agent-setup.md#bring-papers-into-a-chat)

To build a bibliography, click **Export BibTeX** and select folders, individual papers, or both. Each paper appears once, even if several folders include it. Review any flagged fields before copying or downloading a `.bib` file.

When you save a PDF, Paperbraid looks for the title, authors, year, and venue in its embedded metadata and on its first page. It can read the **ACM Reference Format** block and some journal footers. It combines these details with the publisher or Zotero record. Your library nickname stays separate from the citation title.

For papers already in your library, click **Generate BibTeX**. Paperbraid checks the original PDF for missing fields and saves recovered details in its sidecar. The next export can reuse them offline. Your annotations and conversations stay intact.

**Look up missing details online** is on by default. For an incomplete citation, Paperbraid can send a DOI or title to Crossref, DBLP, and OpenAlex. These services receive no PDF, notes, or chat history. Clear the checkbox for local lookup only. If several records match or a field is still missing, review the warning and use **Search Google Scholar** to check the title yourself.

## Import from Zotero Desktop

1. Click **Import from Zotero** and keep the source on **Local files first**.
2. Pick your personal Zotero library or a Zotero group library, search for the paper, and select its downloaded PDF attachment.
3. Check the imported annotation count, then open the paper to see your highlights, comments, underlines, region/ink annotations, colors, and multi-page locations.

Paperbraid checks `~/Zotero` and custom macOS Zotero profile paths automatically. If yours lives elsewhere, set `PAPERBRAID_ZOTERO_DIR` to the folder containing `storage/` (and `PAPERBRAID_ZOTERO_LINKED_DIR` if you use relative linked attachments). Python 3 with its built-in SQLite module handles read-only metadata and annotation reads.

Paperbraid opens Zotero's original PDF and writes its own notes to a JSON sidecar next to it—so make sure cloud-only attachments are downloaded in Zotero first. Re-importing updates untouched Zotero annotations without clobbering your Paperbraid edits or chats. If you edited the same annotation in both apps, click **Updated in Zotero** to compare.

If Zotero's SQLite database is locked, Paperbraid can still find PDFs by filename and fall back to Zotero's local API for annotations. For full metadata and access to Zotero group libraries while Zotero is running, turn on **Settings → Advanced → Allow other applications on this computer to communicate with Zotero** in Zotero and pick **Zotero API** in Paperbraid. **Local files only** stays strictly on disk and tells you if annotation records couldn't be read. [Zotero commands](cli.md#zotero)

## Install the Chrome importer

1. Start Paperbraid, open **Settings → Chrome importer**, and click **Copy pairing key**.
2. Go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the `extension/` folder inside the app or source checkout. If you downloaded [the Chrome ZIP](https://github.com/HongyuHe/Paperbraid/releases/latest) separately, extract it and select the folder containing `manifest.json`. Leave that folder where it is.
3. Open **Paperbraid Importer** from Chrome's toolbar (pin it for quick access), go to **Connection settings**, enter your local reader URL and pairing key, and click **Pair extension**.
4. On an arXiv abstract, ACM page, author page, or direct PDF, click **Save to Paperbraid**. If multiple PDFs are found on the page, pick the one you want in the popup. Choose a folder under **Save to**. Chrome remembers it for the next paper.

Chrome will ask for permission if a download comes from a different host. For paywalled articles, sign in on the publisher's site first, then retry. The importer handles PDFs up to 100 MiB, deduplicates identical files so you keep your existing threads, and never triggers an agent on save.

On Figshare and KiltHub, Paperbraid reads the public record to find the selected PDF and its citation metadata. If the record has several PDFs and none is selected, choose a file by name in the importer.

Since it's an unpacked extension, hit **Reload** on its card in `chrome://extensions` after pulling updates. Your pairing key stays local to your Paperbraid library and Chrome storage. [Connection troubleshooting](troubleshooting.md)
