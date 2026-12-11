# Storage, backup, and synchronization

## Where the data lives

To carry a paper and its conversations to another computer, copy two files. For example, a paper named `article.pdf` has a companion file named `article.pdf.paperbraid.json`. Paperbraid calls the companion file a **sidecar**. It contains what you selected, where you selected it, and what you and the agent said about it. Groups can contain several papers, so Paperbraid saves group memberships in the library directory.

| Location | Contents |
| --- | --- |
| `article.pdf` and `article.pdf.paperbraid.json` | The original paper and its sidecar. The sidecar also holds cropped images, outline corrections, and earlier versions of discussions. |
| `article.pdf.paperbraid.json.bak` | Previous sidecar revision retained by the writer. |
| `~/.paperbraid/library.json` and `groups.json` | Local paper registry, paths, and group memberships. |
| `~/.paperbraid/papers/` | Copies saved by a browser upload, Chrome import, or sync download. PDFs opened by path or from local Zotero storage stay in their original folders. |
| `~/.paperbraid/contexts/` and `requests/` | Generated context bundles, request prompts, and extracted region images used by agents. |
| Browser storage | Per-browser preferences, open reader tabs, reading positions, read status, and drafts. |

`PAPERBRAID_HOME` selects a different library directory. Use the same value for the server and any CLI or agent working on that library. Sidecars are still written beside each PDF, even when using a separate library. To experiment independently with the same paper, copy the PDF to a disposable folder first.

Paperbraid checks the PDF’s SHA-256 fingerprint before applying saved annotations because a revised paper can put different text at the same coordinates. For each selection it records the page number starting at 1, the page size and rotation, rectangles in both PDF coordinates and fractions of the page, and the available text around the selection. Those fractions let the browser draw a highlight at different zoom levels. The server locks the file while saving and replaces the previous sidecar in one operation so a second writer cannot interleave edits.

## Back up, move, and delete

- For a paper backup, copy the PDF and its matching sidecar together. To move them, keep their filenames paired and open the PDF from the new location.
- For a library backup, stop Paperbraid and copy the library directory **and** any externally stored PDF/sidecar pairs. The registry contains local paths. After moving to a different layout, reopen the relocated PDFs. A fresh device can also reconstruct a synced library from its data repository.
- For a portable discussion, use `braid export PAPER_ID --format markdown --out notes.md`. Keep the generated `notes.assets/` directory with the Markdown if there are region images. A JSON export preserves the complete sidecar. Context bundles can also contain extracted paper text and absolute local paths.
- In the library’s delete dialog, the default removes the entry and its group memberships and cancels pending questions. Reopen the PDF to restore its saved annotations. Selecting **Also permanently delete the files from this device** deletes the displayed PDF itself, its sidecars, and associated local Paperbraid backups. For a paper opened directly from Zotero, that path can be Zotero’s own attachment. Separate exports, backups you made yourself, and remote Git history survive local deletion.

## Sync a library with GitHub

Choose a **separate data repository** with an audience that can receive your papers and conversations. Sync compares **all papers and groups in the active Paperbraid library** with that repository, even when you open the sync dialog from one group. The preview includes complete PDFs, their annotations and chats, and group memberships. Check visibility on GitHub because ordinary Git does not tell Paperbraid whether the repository is public.

1. Have Git installed and configure your Git name and email. The server uses the Git identity and credentials available to its process. For a private repository, set up an HTTPS credential helper or a Git URL rewrite to SSH that already works without an interactive prompt.
2. Open **Sync** in the library or reader menu. Enter an existing GitHub repository as `OWNER/REPO` or its HTTPS URL. Leave the branch blank for the repository default. An empty repository starts on `main` unless a branch is specified.
3. Generate a preview. Inspect the upload, download, and conflict rows. For a conflict, choose the whole local or remote version for that path. Finish or cancel pending agent requests before applying.
4. For uploads, check the approval box and choose **Publish & sync**. A download-only plan can be applied directly. Previewing can fetch from the remote and write local preview files. Only an approved upload creates and pushes a Git commit.

To configure and preview the same sync from the terminal, run the following commands.

~~~sh
braid sync configure OWNER/REPO
braid sync status
braid sync preview
~~~

Use the returned plan ID. Run `braid sync apply PLAN_ID` for downloads, or `braid sync apply PLAN_ID --confirm-upload` once you have reviewed the files you want to publish. To resolve conflicts from the CLI, pass `--resolutions choices.json`. The JSON object maps each conflicting path printed in the preview to `"local"` or `"remote"`.

Paperbraid stores these files in the data repository.

~~~text
.paperbraid/
  format.json
  groups.json
  papers/<paper-id>/paper.pdf
  papers/<paper-id>/annotations.json
~~~

On another device, configure the same data repository and preview the changes. Applying the downloads checks each PDF against its sidecar, then adds the papers to the new library. If a download replaces a local version, Paperbraid keeps a copy under `sync-backups/`.

A preview describes a specific local library and Git branch. If you edit a note or someone pushes to the branch after previewing, generate a new preview so you can see what would now change. A preview also expires after 30 minutes. Approved uploads use the configured Git identity and preserve unrelated files in the repository.

Sync restores a missing PDF or sidecar from the side that has it. Deleting a local paper therefore does not erase it from GitHub. Deletions *inside* a sidecar and edits to group membership are synchronized. Limits are 90 MiB per file, 500 MiB per synced dataset, and 2,000 files. The transport stores regular Git blobs and does not support Git LFS pointers.

## Older libraries

Startup recognizes the former Paperpie and Paperchat default library directories when the Paperbraid directory is absent. Opening an old PDF migrates its `.paperpie.json` or `.paperchat.json` sidecar. The original is retained. If a newer legacy revision for the same document replaces an existing Paperbraid sidecar, a backup is kept. Use `braid` for the current CLI.
