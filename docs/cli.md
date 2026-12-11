# CLI reference

Use the `braid` command-line interface (CLI) to open a paper, collect a submitted question, or export a discussion from your terminal. The examples use `braid` after `npm link`. If you are in the project directory, `./braid` works directly.

When an example says `PAPER_ID` or `GROUP_ID`, replace it with the ID printed by `braid list`. A question also has a request ID because a paper can have several unanswered questions at once. The `poll` command returns the request ID to use with `reply`. Most commands print JSON to standard output. Use `braid COMMAND --help` for the options available on a particular command.

## Start and stop

| Command | Effect |
| --- | --- |
| `braid` or `braid open` | Open the library in the browser and start a background server if needed. |
| `braid open "/path/to/article.pdf" --no-browser` | Open/register a PDF and print its paper ID and reader URL. A PDF path alone is also accepted. |
| `braid serve --port 4317` | Run in the foreground on the local loopback interface. Port 0 chooses a free port. |
| `braid serve --dev` | Serve the development UI with Vite hot reload. |
| `braid stop` | Stop the server registered for the active library. |
| `braid list` | List registered papers and groups. |

`open --port PORT` sets the port when starting a new server. If that library already has a running server, `open` uses its existing address. The production server serves the files from `npm run build`.

## Annotations and agents

| Command | Effect |
| --- | --- |
| `braid install-skill --target both` | Install the skill for `both`, `codex`, or `claude`. The default is `both`. |
| `braid poll --paper PAPER_ID --once` | Return the oldest submitted manual request for that paper or an idle result. |
| `braid poll --paper PAPER_ID --timeout 50` | Wait up to 50 seconds. Omitting the paper searches all papers. The default timeout of 0 waits indefinitely. |
| `braid reply --paper PAPER_ID --request REQUEST_ID --file answer.md` | Attach a Markdown answer to that pending request. Use `--text "Answer"` for a short reply. |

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

`export` prints Markdown in the terminal unless you specify `--out`. When the example writes `output/notes.md`, it puts any cropped figures in `output/notes.assets/`, so keep that folder with the Markdown file. Browser and terminal exports without an output path embed the images.

Use `context` when you want an agent to read the papers as well as their discussions. Give each bundle a new directory so a later export does not overwrite its files. To start Codex with a prepared bundle, pass the directory to `braid codex --context`. [Agent guide](agent-setup.md)

## Groups

~~~sh
braid group list
braid group create "Reading group" --description "Seminar papers"
braid group rename GROUP_ID "Spring seminar"
braid group add GROUP_ID PAPER_ID
braid group remove GROUP_ID PAPER_ID
braid group delete GROUP_ID
~~~

Paper arguments for group membership also accept a PDF path. A paper can belong to multiple groups.

## Zotero

~~~sh
braid zotero libraries --source auto
braid zotero search "network" --source local
braid zotero search "network" --source api --library groups/12345 --start 100
braid zotero attachments ITEM_KEY --library users/0
braid zotero import ATTACHMENT_KEY --library users/0
~~~

The `--source` choices are `auto` (default), `local`, and `api`. Select the **attachment** key for the final import. The personal library is `users/0`. Discover group library identifiers with `zotero libraries`.

## GitHub sync

| Command | Effect |
| --- | --- |
| `braid sync configure OWNER/REPO --branch BRANCH` | Save the data repository configuration. Omit the branch to use its default. |
| `braid sync status` | Show configuration and the last sync state. |
| `braid sync preview` | Compare files and return a plan ID, changes, and conflicts. |
| `braid sync apply PLAN_ID` | Apply a download-only plan. |
| `braid sync apply PLAN_ID --resolutions choices.json --confirm-upload` | Resolve the listed conflicts and authorize publication of the reviewed uploads. The resolutions file is needed only for conflicts. |

## Environment

| Variable | Meaning |
| --- | --- |
| `PAPERBRAID_HOME` | Library, imported files, request cache, and server state directory. Defaults to `~/.paperbraid`. |
| `PAPERBRAID_CODEX_BIN`, `PAPERBRAID_CLAUDE_BIN` | Provider executable names or absolute paths. |
| `PAPERBRAID_ZOTERO_DIR` | Zotero data directory containing `storage/` and usually `zotero.sqlite`. |
| `PAPERBRAID_ZOTERO_LINKED_DIR` | Base folder for relatively linked Zotero attachments. |
| `PAPERBRAID_ZOTERO_URL` | Zotero local API server origin, by default `http://127.0.0.1:23119`. The client appends `/api/`. |
| `CODEX_HOME` | Existing Codex configuration location used when installing the skill. Defaults to `~/.codex`. |

The Claude Code skill installs in `~/.claude/skills/paperbraid/`. For library upgrades, the old `PAPERPIE_HOME` and `PAPERCHAT_HOME` names are also recognized.
