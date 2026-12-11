# Library and imports

## Organize papers and export BibTeX

Opening a PDF by file path annotates the original file in place; dragging a PDF into the library saves a copy in Paperbraid's data folder instead. Each paper opens in its own tab. In the library, you can search by title or click the pencil icon to give a paper a shorter display name.

Groups organize papers without duplicating files. Add NetNomos to both **NSDI 2026** and **Neuro-symbolic networking** via its **Groups** menu, and opening it from either group pulls up the same threads. Removing a paper from a group—or deleting the group—leaves the paper and its discussions untouched. Hit **Use in Codex** to bring the whole group into a chat. [Context bundles](agent-setup.md#bring-papers-into-a-chat)

To build a bibliography, select papers (or whole groups—duplicates are automatically deduplicated) in card or list view and click **Export BibTeX**. Review any flagged fields before copying or downloading a `.bib` file.

Citations pull from saved publisher or Zotero metadata. If fields are missing, Paperbraid can check your local Zotero library or look up a DOI via Crossref. Double-check fallback titles, authors, and dates before citing them in a paper.

## Import from Zotero Desktop

1. Click **Import from Zotero** and keep the source on **Local files first**.
2. Pick your personal or group library, search for the paper, and select its downloaded PDF attachment.
3. Check the imported annotation count, then open the paper to see your highlights, comments, underlines, region/ink annotations, colors, and multi-page locations.

Paperbraid checks `~/Zotero` and custom macOS Zotero profile paths automatically. If yours lives elsewhere, set `PAPERBRAID_ZOTERO_DIR` to the folder containing `storage/` (and `PAPERBRAID_ZOTERO_LINKED_DIR` if you use relative linked attachments). Python 3 with its built-in SQLite module handles read-only metadata and annotation reads.

Paperbraid opens Zotero's original PDF and writes its own notes to a JSON sidecar next to it—so make sure cloud-only attachments are downloaded in Zotero first. Re-importing updates untouched Zotero annotations without clobbering your Paperbraid edits or chats. If you edited the same annotation in both apps, click **Updated in Zotero** to compare.

If Zotero's SQLite database is locked, Paperbraid can still find PDFs by filename and fall back to Zotero's local API for annotations. For full metadata and group browsing while Zotero is running, turn on **Settings → Advanced → Allow other applications on this computer to communicate with Zotero** in Zotero and pick **Zotero API** in Paperbraid. **Local files only** stays strictly on disk and tells you if annotation records couldn't be read. [Zotero commands](cli.md#zotero)

## Install the Chrome importer

1. Start Paperbraid, open **Settings → Chrome importer**, and click **Copy pairing key**.
2. Go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select this repo's `extension/` folder (or the unzipped release folder containing `manifest.json`). Leave that folder where it is.
3. Open **Paperbraid Importer** from Chrome's toolbar (pin it for quick access), go to **Connection settings**, enter your local reader URL and pairing key, and click **Pair extension**.
4. On an arXiv abstract, ACM page, author page, or direct PDF, click **Save to Paperbraid**. If multiple PDFs are found on the page, pick the one you want in the popup. **Save to** files it into a group and remembers your choice next time.

Chrome will ask for permission if a download comes from a different host. For paywalled articles, sign in on the publisher's site first, then retry. The importer handles PDFs up to 100 MiB, deduplicates identical files so you keep your existing threads, and never triggers an agent on save.

Since it's an unpacked extension, hit **Reload** on its card in `chrome://extensions` after pulling updates. Your pairing key stays local to your Paperbraid library and Chrome storage. [Connection troubleshooting](troubleshooting.md)
