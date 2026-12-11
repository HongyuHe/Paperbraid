<h1 align="center">
  <img src="public/paperbraid.png" alt="" align="absmiddle" width="56" height="56">
  Paperbraid
</h1>

Paperbraid lets you ask Codex or Claude Code about whatever part of a paper you're reading. Highlight a sentence or draw a box around a figure, hit <kbd>Ask agent</kbd>, and Paperbraid sends the passage or cropped image—plus the surrounding paragraph and section when available—to your agent. The answer shows up right beside your selection.

## Run it locally

You'll need Node.js **22.13+** with npm in Bash on macOS or Linux. From the project folder, install dependencies, build the reader, and open the sample paper:

~~~sh
npm ci
npm run build
./braid open fixtures/sample-paper.pdf
~~~

On page 2, click <kbd>Region</kbd> (or press <kbd>R</kbd>), draw a box around the diagram, and hit <kbd>Save highlight</kbd>. Reopen the paper to see it restored right where you left it. You don't need an agent connected just to read and annotate.

- **Open your own PDF:** Run `./braid open "/path/to/paper.pdf"` in any writable folder (Paperbraid saves annotations next to the file), or drag a PDF into the <kbd>Library</kbd> tab to work on a copy.
- **Open the library:** Run `./braid` (defaults to `http://127.0.0.1:4317`). Stop the background server anytime with `./braid stop`.
- **Shorter CLI:** Run `npm link` once to use `braid` anywhere, or just stick with `./braid` from this repo.
- **Connect an agent:** Run `./braid install-skill` to answer questions from an existing Codex or Claude Code chat, or let Paperbraid spin up a signed-in agent CLI automatically. [Agent setup](docs/agent-setup.md)

## Features

Example paper: [NetNomos (NSDI 2026)](https://www.usenix.org/conference/nsdi26/presentation/he)

### Save a paper from Chrome

The **Paperbraid Importer** grabs the PDF and citation info straight from your browser tab—including arXiv, ACM Digital Library, author pages, and direct PDF links.

1. Open `chrome://extensions`, turn on <kbd>Developer mode</kbd>, click <kbd>Load unpacked</kbd>, and pick the `extension` folder from this repo or the unzipped source. [Extension folder](extension/) · [Download source ZIP](https://github.com/HongyuHe/Paperbraid/archive/refs/heads/main.zip)
2. In Paperbraid, go to <kbd>Settings</kbd> and click <kbd>Copy pairing key</kbd> under **Chrome importer**. Pin **Paperbraid Importer** in Chrome, open its <kbd>Connection settings</kbd>, paste the key, and click <kbd>Pair extension</kbd>.
3. On any paper page, click <kbd>Save to Paperbraid</kbd>. Pick a group under **Save to** (it remembers your last pick) or hit <kbd>Open in Paperbraid</kbd> to start reading.

<img src="docs/images/chrome-importer-dark.png" width="320" alt="Paperbraid’s Chrome importer showing NetNomos filed in the Reading queue group">

### Import from Zotero

Click <kbd>Import from Zotero</kbd> in the library, search by title (like “NetNomos”), and pick its PDF attachment. Paperbraid pulls in the paper along with your Zotero annotations.

![Dark Zotero import dialog with a local search for NetNomos and the matching conference paper](docs/images/zotero-dark.png)

### Ask about a figure

Select a figure—like Figure 2 below—and ask what's going on at a specific step. Paperbraid attaches the cropped diagram so the agent sees what you see.

![Dark reader with Figure 2 selected, the NetNomos outline, and an answer beside the diagram](docs/images/reader-dark.png)

### Reply to one sentence in an answer

Highlight a specific line in an agent's reply to follow up on just that point. <kbd>Send reply</kbd> asks right away; <kbd>Add to question</kbd> drops it into the composer so you can bundle several quotes together.

![Dark reply composer with a quoted sentence about allowed values and a draft question about digit generation](docs/images/reply-dark.png)

### Add papers and annotations to an agent’s context

Pull a single paper or an entire reading group into a Codex or Claude Code chat—including page-numbered text, highlights, notes, cropped figures/equations, and all current and archived threads. That makes cross-paper questions like “Which assumptions did I highlight across these papers?” easy.

Click <kbd>Use in Codex</kbd> from the reader or a group page, pick what to include, and hit <kbd>Prepare context</kbd>. Then click <kbd>Copy context prompt</kbd> and paste it into Codex. In Claude Code, just ask the Paperbraid skill to load the paper or group. [Agent setup and context commands](docs/agent-setup.md#bring-papers-into-a-chat)

![Paperbraid’s dark context dialog with NetNomos selected and the paper text, notes, thread history, and images included](docs/images/agent-context-dark.png)

### Sync directly with GitHub

Hit <kbd>Preview changes</kbd> to see every file that will sync—PDFs, annotations, chat history, and group memberships. Once it looks right, approve the upload and click <kbd>Publish &amp; sync</kbd> to commit and push. (The screenshot below uses a disposable local Git repo.)

![Dark GitHub sync preview listing the NetNomos PDF, its annotations and discussions, group metadata, and the upload approval control](docs/images/sync-dark.png)

### Export BibTeX

Even if you rename a paper to **NetNomos** in your library, BibTeX export keeps the full title and authors from Zotero. Click <kbd>Copy BibTeX</kbd> for a quick paste, or <kbd>Download .bib</kbd> for a whole group.

![Dark BibTeX export dialog with the generated NSDI conference citation and copy and download buttons](docs/images/bibtex-dark.png)

### Organize papers and choose a theme

Papers can live in multiple groups without duplicating files—NetNomos is in both **NSDI 2026** and **Neuro-symbolic networking**, and opening it from either shows the same threads.

![Dark library list showing NetNomos in the NSDI 2026 and Neuro-symbolic networking groups](docs/images/library-dark.png)

Switch to **Light** (or **System**) theme anytime under <kbd>Settings</kbd>.

![NetNomos title page with the outline and annotations in Paperbraid’s light theme](docs/images/reader-light.png)

## Guides

| I want to… | Start here |
| --- | --- |
| Highlight across pages, edit the outline, quote replies, or export notes | [Reading and annotations](docs/reader.md) |
| Organize groups, import from Zotero, save from Chrome, or export BibTeX | [Library and imports](docs/library.md) |
| Connect Codex or Claude Code, or load a group into chat | [Working with agents](docs/agent-setup.md) |
| Back up a library, move papers across machines, or sync with GitHub | [Storage and synchronization](docs/storage-and-sync.md) |
| Look up a CLI command, env var, or common fix | [CLI reference](docs/cli.md) · [Troubleshooting](docs/troubleshooting.md) |
| Run tests, work on the codebase, or cut a release | [Contributing](CONTRIBUTING.md) |

## Storage and privacy

Every highlight, location, and discussion lives in a JSON sidecar right next to the PDF. Keep the two files together and your threads will always reopen in the exact same spot, even after the agent chat is gone.

Reading and highlighting stay completely local. Submitting a question sends the relevant text, crops, and thread history to whichever agent you picked. The Chrome importer fetches the PDF from the site you're viewing, and BibTeX export can query Crossref by DOI to fill in missing fields.

GitHub sync uploads PDFs and private chats, so use a dedicated data repo with the visibility you actually want. Paperbraid always shows a preview for your approval before pushing. [Storage and synchronization](docs/storage-and-sync.md)

## License

Paperbraid's code and docs are under the [MIT license](LICENSE). Imported papers and the NetNomos excerpts above keep their original copyright and license terms.
