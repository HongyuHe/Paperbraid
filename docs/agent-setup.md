# Working with agents

Choose who will answer a question in the agent controls at the bottom of the annotation sidebar. **Save note** saves your writing beside the PDF. **Ask agent** also creates a request containing the question and the parts of the paper you selected.

| Mode | What handles a submitted question |
| --- | --- |
| **Current agent via skill** | A Codex or Claude Code session running the installed skill polls for the request, reads the packet, and writes back an answer. |
| **Codex CLI** | Paperbraid starts the signed-in `codex` command-line program for the request. |
| **Claude Code CLI** | Paperbraid starts the signed-in `claude` command-line program for the request. |

## Use the current agent chat

The Paperbraid skill tells an existing chat how to collect a question and write an answer into the reader. Run `braid install-skill` for both clients, or add `--target codex` or `--target claude` for one. The installed skill contains the path to your copy of Paperbraid, so reinstall it if you move that directory. Start a new agent session if the skill is not listed.

In Codex, try **“Use $paperbraid to open this PDF and answer the questions I submit in the reader.”** In Claude Code, invoke **/paperbraid** with the paper path. Keep the reader on **Current agent via skill**. After selecting a passage, write a question and choose **Ask agent**. Replies appear on the annotation as soon as the sidecar changes.

The same exchange can be driven from a terminal. Substitute the paper and request IDs printed by the CLI.

~~~sh
braid list
braid poll --paper PAPER_ID --timeout 50
braid reply --paper PAPER_ID --request REQUEST_ID --file answer.md
~~~

`poll` returns the information the agent needs to answer one question. For text, the result includes the quotation, its page and coordinates, and the available paragraph and section. For a region, open the PNG listed under `images`. The result also contains the annotation’s conversation, including any passages the reader quoted from an earlier reply. When citing the same paper, use one of the supplied location links so the reader can jump to the section or figure inside Paperbraid.

`poll --once` checks the queue immediately. A bounded poll returns an idle status after the timeout. Polling reads the local queue and starts no model process. A surrounding agent chat can still use tokens when it takes its own turns. Submitted requests stay available until answered or cancelled.

## Use an on-demand CLI

Install and sign in to the provider CLI separately. Select it in the sidebar, optionally enter a model name, then submit a question. Codex receives the request through `codex exec` with its read-only sandbox and native image arguments. Claude Code receives text and image blocks with its tool list disabled. Each invocation gets the relevant thread history.

Paperbraid runs up to two managed requests concurrently. Cancelling a running request stops its process. A failed or interrupted answer shows a retry action in its thread. Use `PAPERBRAID_CODEX_BIN` or `PAPERBRAID_CLAUDE_BIN` if the server cannot find the executable on its PATH.

## Bring papers into a chat

Use **Use in Codex** on a paper or group to create a local bundle, then paste the supplied prompt into the intended chat. A bundle contains `context.md`, `context.json`, extracted text with page markers, anchors and thread revisions, and region images. Treat this directory as private research material. Generating a bundle invokes no model.

~~~sh
braid context --paper PAPER_ID OTHER_PAPER_ID --out ./output/reading-context
braid context --group GROUP_ID
braid codex --context ./output/reading-context
braid codex --group GROUP_ID --session CODEX_SESSION_ID
~~~

The `context` command returns the paths to read. The `codex` command explicitly starts a Codex session or sends context to the specified existing CLI session. A Claude Code chat can also read a generated bundle through the skill.
