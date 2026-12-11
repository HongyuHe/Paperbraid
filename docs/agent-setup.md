# Working with agents

Pick who answers your questions using the agent controls at the bottom of the annotation sidebar. **Save note** just saves your writing beside the PDF; **Ask agent** also queues a request with your question and selected context.

| Mode | How it answers |
| --- | --- |
| **Current agent via skill** | An existing Codex or Claude Code chat running the Paperbraid skill polls for your question and posts the reply back. |
| **Codex CLI** | Paperbraid runs your signed-in `codex` CLI on demand. |
| **Claude Code CLI** | Paperbraid runs your signed-in `claude` CLI on demand. |

## Use the current agent chat

The Paperbraid skill teaches an existing chat how to pick up your questions and write answers back to the reader. Install it for both clients with `braid install-skill` (or pass `--target codex` / `--target claude`). Because the skill stores the path to your Paperbraid checkout, reinstall it if you move the folder—and start a fresh agent session if it doesn't show up right away.

In Codex, try: **“Use $paperbraid to open this PDF and answer the questions I submit in the reader.”** In Claude Code, run **/paperbraid** with the PDF path. Leave the reader on **Current agent via skill**, highlight something, type your question, and hit **Ask agent**. Replies pop up as soon as the sidecar updates.

You can also drive the exact same loop from your terminal using the IDs printed by the CLI:

~~~sh
braid list
braid poll --paper PAPER_ID --timeout 50
braid reply --paper PAPER_ID --request REQUEST_ID --file answer.md
~~~

`poll` hands back everything needed for one question: for text, that's the quote, page/coordinates, and surrounding paragraph and section; for a region, open the PNG listed under `images`. It also includes the thread history and any reply passages you quoted. When referencing another part of the same paper, use the supplied location links so clicking them jumps right to that section or figure in Paperbraid.

Use `poll --once` for an immediate check, or set a timeout so it returns an idle status instead of waiting forever. Polling only reads the local queue—it doesn't launch a model—though an active chat wrapper still uses tokens on its own turns. Questions stay queued until answered or cancelled.

## Use an on-demand CLI

Install and sign in to `codex` or `claude` first, pick it in the sidebar (with an optional model name), and ask away. Paperbraid runs Codex via `codex exec` in its read-only sandbox with native image inputs, and runs Claude Code with text/image blocks and tools disabled. Each call gets the relevant thread history.

Up to two managed requests can run at once. Cancelling kills the process, and failed or interrupted replies show a **Retry** button. If the server can't find your CLI on `PATH`, point to it with `PAPERBRAID_CODEX_BIN` or `PAPERBRAID_CLAUDE_BIN`.

## Bring papers into a chat

From the reader or a group page, click **Use in Codex**, pick a paper or group under **Include**, and hit **Prepare context**. Paperbraid writes a local snapshot with page-numbered text, highlights, notes, all threads, and cropped region images (no model calls involved). Hit **Copy context prompt** and paste it into any Codex chat that can read local files.

In Claude Code, just ask the skill directly—for example, **/paperbraid Load the NSDI 2026 group and its annotations into this chat.** Or build a snapshot from the CLI (`context.md` for readable Markdown, `context.json` for structured data, and `images/` for crops):

~~~sh
braid context --paper PAPER_ID OTHER_PAPER_ID --out ./output/reading-context
braid context --group GROUP_ID
braid codex --context ./output/reading-context
braid codex --group GROUP_ID --session CODEX_SESSION_ID
~~~

`context` prints the paths to read, and `codex` launches Codex with that bundle (or sends it to an existing CLI session via `--session`). If you add new annotations later, just regenerate the snapshot.
