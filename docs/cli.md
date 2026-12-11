# CLI reference

Use the `braid` CLI to open papers, poll questions, manage groups, or export notes from your terminal. Examples below assume you ran `npm link`; otherwise just use `./braid` from the project directory.

Replace `PAPER_ID` or `GROUP_ID` with the IDs from `braid list`. Because a paper can have multiple open questions at once, `poll` also returns a `REQUEST_ID` to pass to `reply`. Most commands output JSON. Run `braid COMMAND --help` for full flags.

## Start and stop

| Command | What it does |
| --- | --- |
| `braid` or `braid open` | Opens the library in your browser, starting the background server if needed. |
| `braid open "/path/to/article.pdf" --no-browser` | Registers a PDF and prints its paper ID and URL (passing just a PDF path also works). |
| `braid serve --port 4317` | Runs the server in the foreground on loopback (`--port 0` picks a free port). |
| `braid serve --dev` | Runs the dev UI with Vite hot reload. |
| `braid stop` | Stops the background server for the active library. |
| `braid list` | Lists registered papers and groups. |

`open --port PORT` sets the port when launching a new server; if the library already has a server running, `open` reuses it. Production mode serves the build from `npm run build`.

## Annotations and agents

| Command | What it does |
| --- | --- |
| `braid install-skill --target both` | Installs the agent skill for `both` (default), `codex`, or `claude`. |
| `braid poll --paper PAPER_ID --once` | Returns the oldest queued manual request for that paper, or an idle result. |
| `braid poll --paper PAPER_ID --timeout 50` | Waits up to 50 seconds (omit `--paper` to watch all papers; `--timeout 0` waits indefinitely). |
| `braid reply --paper PAPER_ID --request REQUEST_ID --file answer.md` | Posts a Markdown answer to a pending request (or use `--text "Answer"` for quick replies). |

## Exports and context

~~~sh
mkdir -p output
braid export PAPER_ID --format markdown --out output/notes.md
braid export PAPER_ID --format json --out output/notes.json
braid context --paper PAPER_ID OTHER_ID --out ./output/reading-context
braid context --group GROUP_ID
braid codex --context ./output/reading-context
braid codex --paper PAPER_ID
braid codex --group GROUP_ID --session CODEX_SESSION_ID
~~~

Without `--out`, `export` prints Markdown with embedded images straight to stdout. Writing to a file like `output/notes.md` saves cropped figures into `output/notes.assets/`, so keep that folder with the Markdown file.

Use `context` to bundle papers and discussions for an agent—give each bundle a fresh folder so you don't overwrite an older one. Pass that folder to `braid codex --context` to open Codex with it. [Agent guide](agent-setup.md)

## Groups

~~~sh
braid group list
braid group create "Reading group" --description "Seminar papers"
braid group rename GROUP_ID "Spring seminar"
braid group add GROUP_ID PAPER_ID
braid group remove GROUP_ID PAPER_ID
braid group delete GROUP_ID
~~~

Group commands also accept a PDF path instead of `PAPER_ID`, and any paper can belong to multiple groups.

## Zotero

~~~sh
braid zotero libraries --source auto
braid zotero search "network" --source local
braid zotero search "network" --source api --library groups/12345 --start 100
braid zotero attachments ITEM_KEY --library users/0
braid zotero import ATTACHMENT_KEY --library users/0
~~~

`--source` accepts `auto` (default), `local`, or `api`. Pass the **attachment** key to `import`. Your personal library is `users/0`; find group library IDs with `zotero libraries`.

## GitHub sync

| Command | What it does |
| --- | --- |
| `braid sync configure OWNER/REPO --branch BRANCH` | Saves the sync repo config (omit `--branch` for the repo default). |
| `braid sync status` | Shows the current config and last sync state. |
| `braid sync preview` | Diffs local and remote files and returns a plan ID, changes, and conflicts. |
| `braid sync apply PLAN_ID` | Applies a download-only plan. |
| `braid sync apply PLAN_ID --resolutions choices.json --confirm-upload` | Resolves conflicts (only needed when conflicts exist) and pushes approved uploads. |

## Environment

| Variable | What it sets |
| --- | --- |
| `PAPERBRAID_HOME` | Library, imports, request cache, and server state folder (default: `~/.paperbraid`). |
| `PAPERBRAID_CODEX_BIN`, `PAPERBRAID_CLAUDE_BIN` | Executable name or full path for Codex or Claude Code. |
| `PAPERBRAID_ZOTERO_DIR` | Zotero data folder containing `storage/` (and usually `zotero.sqlite`). |
| `PAPERBRAID_ZOTERO_LINKED_DIR` | Base folder for relatively linked Zotero attachments. |
| `PAPERBRAID_ZOTERO_URL` | Zotero local API origin (default: `http://127.0.0.1:23119`; `/api/` is appended automatically). |
| `CODEX_HOME` | Codex config directory for skill installation (default: `~/.codex`). |

The Claude Code skill installs to `~/.claude/skills/paperbraid/`. Legacy `PAPERPIE_HOME` and `PAPERCHAT_HOME` variables are still recognized for upgrades.
