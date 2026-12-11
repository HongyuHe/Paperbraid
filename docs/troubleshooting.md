# Troubleshooting

If the reader won't open, check the output from `./braid serve`. If the app loads but a specific action fails, look at the error inside that annotation thread, import dialog, or sync preview.

| Problem | What to check |
| --- | --- |
| Node won't start or npm complains about the engine version | Check `node --version` in the same shell where you run `npm ci`. Switch to Node 22.13+, run `npm ci`, then `npm run build`. The launcher also checks common `nvm` and macOS Homebrew paths. |
| “Build the editor first” or stale UI after updating | Run `npm ci && npm run build`, restart the server with `./braid stop && ./braid`, and reload the tab. |
| Port 4317 is busy or the browser won't open | Run `./braid open --port 4320 --no-browser` and open the printed URL (if the library already has a running server, it'll reuse that one). For startup crashes, check `server.log` in your Paperbraid home or run `./braid serve --port 4320` in the foreground. |
| Missing PDF or mismatched fingerprint | Saved annotations are tied to the exact original file, since a revised PDF can shift text around. Reopen the matching PDF beside its `.paperbraid.json`, and give revised versions a different filename for their own annotations. |
| Can't save notes on an external or read-only drive | Paperbraid needs write permission in the PDF's folder. Upload a copy to the library, or move the PDF and its sidecar to a writable folder. |
| Selecting a formula or searching a scanned page finds no text | Use **Region** to anchor an image instead, and fix missing headings in the outline editor. Text search only works when the PDF has a text layer. |
| Zotero finds the PDF, but imports 0 annotations | Check the status message, make sure the attachment is downloaded locally, and verify you picked the right attachment key. If SQLite is locked, close Zotero and re-import, or enable Zotero's local API and use **Local files first**. Re-importing won't wipe your Paperbraid edits. |
| Chrome extension won't pair or save | Make sure the reader is running, the popup's server URL matches your reader URL, and the pairing key is from the same library. Approve host access if Chrome prompts for it. For paywalled papers, sign in on the publisher's site in Chrome and retry. Remember to click **Reload** in `chrome://extensions` after updating the extension. |
| A question stays stuck waiting for an answer | Expand the agent controls to see which mode is active. **Current agent via skill** waits for your open agent chat to poll the same library. For **Codex CLI** or **Claude Code CLI**, check the error in the thread, verify you're signed in and the binary is on `PATH`, then hit **Retry**. |
| Sync asks for a fresh preview | Local edits, new remote commits, or the 30-minute timeout invalidate old previews. Finish or cancel pending questions, then preview again. For Git auth errors, test access with `git ls-remote https://github.com/OWNER/REPO.git`. |
| Two machines edited the same annotation file | Back up or export both versions before picking a winner—conflict resolution picks one whole sidecar, threads included. See [Storage and synchronization](storage-and-sync.md). |

When filing a bug report, include `braid --version`, your Node version, your browser, and the shortest steps to reproduce it. Feel free to use the [sample paper](../fixtures/sample-paper.pdf) for public repros, or only share documents/excerpts you have permission to post.
