# Working with agents

Pick who answers your questions using the agent controls at the bottom of the annotation sidebar. **Save note** just saves your writing beside the PDF; **Ask agent** also queues a request with your question and selected context.

| Mode | How it answers |
| --- | --- |
| **Current agent via skill** | An existing Codex or Claude Code chat running the `braid` skill polls for your question and posts the reply back. |
| **Codex CLI** | Paperbraid runs your signed-in `codex` CLI on demand. |
| **Claude Code CLI** | Paperbraid runs your signed-in `claude` CLI on demand. |

## Use the current agent chat

The `braid` skill teaches an existing chat how to pick up your questions and write answers back to the reader. Install it for both clients with `braid install-skill` (or pass `--target codex` / `--target claude`). The installer moves the previous Paperbraid skill to `braid` and saves a backup of the old instructions. Reinstall if you move the app. Start a fresh agent session to pick up the new name.

In Codex, try **“Use `$braid` to open this PDF and answer the questions I submit in the reader.”** In Claude Code, run `/braid` with the PDF path. Leave the reader on **Current agent via skill**, highlight something, type your question, and hit **Ask agent**. Replies pop up as soon as the sidecar updates.

You can also drive the exact same loop from your terminal using the IDs printed by the CLI:

~~~sh
braid list
braid poll --paper PAPER_ID --timeout 50
braid reply --paper PAPER_ID --request REQUEST_ID --file answer.md
~~~

`poll` hands back everything needed for one question: for text, that's the quote, page/coordinates, and surrounding paragraph and section; for a region, open the PNG listed under `images`. It also includes the thread history and any reply passages you quoted. When referencing another part of the same paper, use the supplied location links so clicking them jumps right to that section or figure in Paperbraid.

Use `poll --once` for an immediate check, or set a timeout so it returns an idle status instead of waiting forever. Polling only reads the local queue—it doesn't launch a model—though an active chat wrapper still uses tokens on its own turns. Questions stay queued until answered or cancelled.

## Use an on-demand CLI

Install and sign in to `codex` or `claude` first. Open <kbd>Agent idle</kbd> at the bottom of the annotation sidebar, choose <kbd>Codex CLI</kbd> or <kbd>Claude Code CLI</kbd>, and optionally specify a model. Each question includes your selection, the surrounding text, the paper outline, any selected images, and the relevant thread history.

Up to two managed requests can run at once. Cancelling kills the process, and failed or interrupted replies show a **Retry** button. If the server can't find your CLI on `PATH`, point to it with `PAPERBRAID_CODEX_BIN` or `PAPERBRAID_CLAUDE_BIN`.

### Look up evidence elsewhere in the paper

Highlight a claim in the introduction and ask “Which assumption does the appendix use to prove this?” Both CLI modes can search the current PDF and read the relevant pages. The agent gets links it can cite so you can jump straight to the evidence in Paperbraid.

Paperbraid starts a local, read-only MCP server for each submitted CLI question. It offers two tools that operate on the current PDF's extracted text.

- `search_paper` finds a word or phrase and returns short excerpts from up to eight matching pages at a time.
- `read_page` returns up to 8,000 characters from a PDF page, counting from page 1. The agent can request the next part of a long page.

Paperbraid keeps the page index local. Only the passages the agent retrieves are added to the initial context, and they count toward model usage. Neither tool can open other papers, browse files, or run commands. If the evidence is in a scan or an image-only table, use <kbd>Region</kbd> to include a crop.

Claude Code runs with its built-in tools disabled and only the Paperbraid MCP server configured. Codex runs in its read-only sandbox with shell access and web search disabled. Paperbraid uses `codex exec --ignore-user-config` to keep personal MCP servers out of these runs. Codex keeps its saved login but skips user configuration such as custom providers. If your CLI lacks this flag, update Codex or use <kbd>Current agent via skill</kbd> to work in your own session.

## Bring papers into a chat

From the reader or an open folder, click **Use in Codex**, pick a paper or folder under **Include**, and hit **Prepare context**. Paperbraid writes a local snapshot with page-numbered text, highlights, notes, all threads, and cropped region images (no model calls involved). Hit **Copy context prompt** and paste it into any Codex chat that can read local files.

In Claude Code, try `/braid Load the NSDI 2026 folder and its annotations into this chat.`

To prepare context from the terminal, use `braid folder list` to find the folder ID. Each snapshot contains `context.md` for reading, `context.json` for structured data, and `images/` for crops.

~~~sh
braid context --paper PAPER_ID OTHER_PAPER_ID --out ./output/reading-context
braid context --folder FOLDER_ID
braid codex --context ./output/reading-context
braid codex --folder FOLDER_ID --session CODEX_SESSION_ID
~~~

`context` prints the paths to read, and `codex` launches Codex with that bundle (or sends it to an existing CLI session via `--session`). If you add new annotations later, just regenerate the snapshot.
