# Storage, backup, and synchronization

## Where the data lives

Moving a paper and its discussions to another computer only takes two files: the PDF (`article.pdf`) and its companion JSON **sidecar** (`article.pdf.paperbraid.json`), which stores your highlights, coordinates, and chats. Paperbraid records folder memberships separately in the library data directory. Adding a paper to another folder leaves the PDF and sidecar in place.

| Location | Contents |
| --- | --- |
| `article.pdf` + `article.pdf.paperbraid.json` | The PDF and its sidecar (annotations, cropped regions, outline edits, and thread history). |
| `article.pdf.paperbraid.json.bak` | Previous sidecar revision kept automatically on write. |
| `~/.paperbraid/library.json` and `groups.json` | Paper registry, local paths, and folder memberships. Paperbraid keeps the filename `groups.json` for compatibility with existing libraries and sync repositories. |
| `~/.paperbraid/papers/` | PDFs copied via browser upload, Chrome import, or sync download. PDFs opened by path or from local Zotero stay where they are. |
| `~/.paperbraid/contexts/` and `requests/` | Context bundles, request prompts, and extracted region crops for agents. CLI questions also use a temporary, page-numbered text file in `requests/` that Paperbraid removes when the run ends. |
| Browser storage | Per-browser UI settings, open tabs, reading positions, read status, and drafts. |

Set `PAPERBRAID_HOME` to use a separate library folder (just make sure the server, CLI, and agents all use the same value). Sidecars always live next to each PDF regardless of library location, so copy a PDF to a temp folder if you want to experiment without touching your real notes.

Before loading saved annotations, Paperbraid checks the PDF's SHA-256 hash so a revised edition won't misplace highlights on shifted text. Each selection stores its 1-based page number, page size/rotation, both PDF and page-fraction coordinates (so highlights survive zoom changes), and surrounding text. Writes lock the file and swap the sidecar atomically so concurrent edits don't collide.

## Back up, move, and delete

- **Single paper:** Copy the PDF and its `.paperbraid.json` sidecar together, keep their filenames matched, and open the PDF from its new spot.
- **Whole library:** Stop Paperbraid and copy the library directory **plus** any external PDF/sidecar pairs. Because the registry stores local paths, reopen moved PDFs if paths change (or pull everything fresh from a synced GitHub repo on a new machine).
- **Portable export:** Run `braid export PAPER_ID --format markdown --out notes.md` (keep `notes.assets/` with it if you have region crops). JSON exports include the full sidecar. Note that context bundles can include extracted paper text and absolute local paths.
- **Deleting:** By default, deleting in the library removes the paper from the registry and all folders and cancels pending questions. Reopening the PDF restores your annotations. Checking **Also permanently delete the files from this device** deletes the PDF itself, its sidecars, and local Paperbraid backups (careful: for a paper opened from Zotero, that can delete Zotero's own file). Separate exports, manual backups, and remote Git history aren't affected.

## Sync a library with GitHub

Use a **dedicated data repository**. Sync compares **every paper and folder in your active library**, even when you start it from one folder. It includes full PDFs, annotations, chats, and folder memberships. Double-check the repo's visibility on GitHub, since plain Git doesn't tell Paperbraid whether a repo is public.

1. Make sure Git is installed with your name and email configured. Paperbraid uses whatever Git credentials are available to its process—for private repos, set up a non-interactive HTTPS credential helper or an SSH URL rewrite.
2. Open **Sync** in the library or reader, enter `OWNER/REPO` (or its HTTPS URL), and optionally set a branch (blank uses the default, or `main` for an empty repo).
3. Run a preview and check the uploads, downloads, and conflicts. For conflicts, pick either the local or remote version for that path. Finish or cancel any pending agent requests before applying.
4. For uploads, enter an optional **Commit message** below the preview. Leave it blank to use `Sync Paperbraid papers and discussions`. Check the upload approval box and click **Publish & sync**. For a download-only plan, click **Download changes**.

From the terminal:

~~~sh
braid sync configure OWNER/REPO
braid sync status
braid sync preview
~~~

Then apply the returned plan ID with `braid sync apply PLAN_ID` (downloads only) or `braid sync apply PLAN_ID --confirm-upload` after reviewing uploads. For conflicts, pass `--resolutions choices.json`, mapping each conflicting path from the preview to `"local"` or `"remote"`.

Synced repo layout:

~~~text
.paperbraid/
  format.json
  groups.json
  papers/<paper-id>/paper.pdf
  papers/<paper-id>/annotations.json
~~~

On another machine, point to the same repo, preview, and apply—Paperbraid verifies each PDF against its sidecar before adding it, and backs up any overwritten local version under `sync-backups/`.

Previews expire after 30 minutes and are tied to the current local state and remote branch; if anything changes in between, just generate a new preview. Approved uploads commit with your Git identity and leave unrelated files in the repo alone.

Sync fills in missing PDFs and sidecars from whichever side has them. Deleting a paper locally leaves the GitHub copy intact. Changes to annotations and folder memberships sync in both directions. Each sync supports up to 90 MiB per file, 500 MiB total, and 2,000 files using standard Git blobs.

## Older libraries

If `~/.paperbraid` doesn't exist yet, Paperbraid automatically picks up legacy Paperpie or Paperchat library directories. Opening an older PDF migrates its `.paperpie.json` or `.paperchat.json` sidecar while keeping the original intact (and backing up any Paperbraid sidecar if a newer legacy file replaces it). Use `braid` for the current CLI.
