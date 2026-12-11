# Library and imports

## Organize papers and export BibTeX

How you open a paper determines which PDF you annotate. Entering its file path opens the original, while dropping the PDF into the library creates a copy in Paperbraid’s data directory. Each paper opens in its own tab. Back in the library, search for its title or use the pencil beside the title to give it a shorter display name.

A group collects papers without making extra copies. For example, add NetNomos to both **NSDI 2026** and **Neuro-symbolic networking** using the paper’s **Groups** control. Opening it from either group takes you to the same annotations. Removing a membership or deleting a group keeps the paper and its discussions. **Use in Codex** brings the entire group into a chat. [Context bundles](agent-setup.md#bring-papers-into-a-chat)

To build a BibTeX bibliography, select papers in card or list view and choose **Export BibTeX**. You can include both groups and individual papers because Paperbraid counts each paper only once. Generate the entries and check any fields marked for review before copying the text or downloading a `.bib` file.

Citation information comes from saved publisher or Zotero metadata. For incomplete records, generation can consult the local Zotero library or request a DOI record from Crossref. Check fallback titles, authors, and dates before using the entry for publication.

## Import from Zotero Desktop

1. Choose **Import from Zotero** and leave the source on **Local files first**.
2. Choose the personal or group library, search for a paper, and select its locally available PDF attachment.
3. Review the reported annotation counts. Open the paper to see imported highlights, comments, underlines, region or ink annotations, and colors. Multi-page highlights retain their page locations.

Paperbraid looks for `~/Zotero` and custom data directories in macOS Zotero profile preferences. Set `PAPERBRAID_ZOTERO_DIR` to a data directory containing `storage/` if needed. Python 3 with its standard SQLite module enables read-only metadata and annotation queries. Set `PAPERBRAID_ZOTERO_LINKED_DIR` if linked attachments use a separate base directory.

Paperbraid opens Zotero’s existing PDF and saves its notes beside the PDF in a separate JSON file called a sidecar. Because the attachment must be available on your computer, download cloud-only attachments in Zotero first. Re-importing refreshes unchanged local copies of Zotero annotations and preserves your Paperbraid edits and conversations. If you edited an annotation in both programs, open **Updated in Zotero** to inspect Zotero’s version.

If the database is locked, a filesystem search can still find stored PDFs by filename. **Local files first** can then use the local API for annotation records. For full metadata and group browsing while Zotero is open, enable **Settings → Advanced → Allow other applications on this computer to communicate with Zotero** in Zotero and select **Zotero API** in Paperbraid. **Local files only** keeps all reads on the filesystem and reports when annotation records are unavailable. [Zotero commands](cli.md#zotero)

## Install the Chrome importer

1. Start the reader. In **Settings → Chrome importer**, choose **Copy pairing key**.
2. Visit `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose the project’s `extension/` folder. If using a release ZIP, extract it first and choose the folder containing `manifest.json`. Keep that folder at its installed location.
3. Open the **Paperbraid Importer** toolbar action. In **Connection settings**, enter the local reader address and pairing key, then choose **Pair extension**. Pin the extension for one-click access.
4. On an arXiv abstract, ACM paper page, author’s PDF link page, or direct PDF, click **Save to Paperbraid**. Chrome saves the detected paper from the active tab. When several files are plausible, select one in the popup. **Save to** sets a group and remembers it for subsequent saves.

Chrome requests permission when it needs access to a different download host. For articles behind a login, sign in on the publisher’s site with the account that has access, then retry. The importer accepts PDF bytes up to 100 MiB. It checks for identical PDF content and reuses the existing paper and discussion. Saving a paper does not ask an agent a question.

The importer is an unpacked Chrome extension. After updating the source, use **Reload** on its extension card. The pairing key is private to your local Paperbraid library and Chrome extension storage. [Connection troubleshooting](troubleshooting.md)
