# Troubleshooting

If the reader will not open, start with the server message from `./braid serve`. If a paper opens but a particular action fails, check the message in the annotation thread, import dialog, or sync preview that handled the action.

| Symptom | What to check |
| --- | --- |
| Node refuses to start, or npm reports an unsupported engine | Run `node --version` in the shell where you run `npm ci`. Use Node 22.13 or later there, reinstall from the lockfile, then run `npm run build`. The launcher also checks common nvm and macOS Homebrew locations. |
| “Build the editor first” or an old interface after an update | From the source checkout, run `npm ci` and `npm run build`. Run `./braid stop` and `./braid` to load server changes, then reload the browser tab. |
| Port 4317 is occupied or the browser does not open | Run `./braid open --port 4320 --no-browser` and use the printed URL. If the library already has a server, it reuses that server. For startup failures inspect `server.log` in the Paperbraid home, or run `./braid serve --port 4320` in the foreground. |
| The PDF is missing or has a different fingerprint | The saved annotations refer to the original file, and a revised edition may put different text on the same page. Reopen the matching PDF alongside its `.paperbraid.json` file. Give a revised edition a different filename so it can have its own annotations. |
| Saving a note fails on an external or read-only volume | The application needs write access to the PDF’s folder. Upload a copy to the library, or copy both the PDF and its sidecar to a writable folder. |
| Selecting a formula or searching a scanned page produces no text | Use **Region** for an image anchor. Correct missing headings in the outline editor. Text search requires a text layer. |
| Zotero shows the PDF but the imported annotation count is zero | Check the source/status message, that the attachment is downloaded, and that the correct attachment key was selected. If SQLite is locked, close Zotero and re-import locally, or enable its local API and re-import with **Local files first**. Re-import preserves existing Paperbraid edits. |
| The Chrome action cannot pair or save | Start the reader, compare the popup’s server address with the reader’s URL, and copy the pairing key from that library. Approve requested access to the PDF host. If a publisher returns a login page, open the article or PDF in Chrome with your usual access and retry. Reload the extension after updating it. |
| A question is waiting for a reply | Expand the agent controls to see which program should answer. **Current agent via skill** waits for your existing agent chat to collect the question from the same library. If you selected **Codex CLI** or **Claude Code CLI**, read the error in the thread, check the provider’s sign-in and executable path, then use **Retry**. |
| Sync asks for a new preview | A local edit, a new remote commit, or an expired preview can change what you are about to approve. Finish or cancel pending questions, then preview the current files again. If Git reports an authentication error, `git ls-remote https://github.com/OWNER/REPO.git` checks whether your credentials can read the repository. |
| Two computers edited the same annotation file | Export or back up both versions before selecting a side. Conflict resolution chooses a whole sidecar, including its conversations. See [storage and synchronization](storage-and-sync.md). |

For a reproducible report, include the Paperbraid version (`braid --version`), Node version, browser, and the smallest steps that demonstrate the problem. The [sample paper](../fixtures/sample-paper.pdf) can be shared publicly. For a paper-specific issue, use a document and excerpts you have permission to share.
