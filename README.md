<h1 align="center">
  <img src="public/paperbraid.png" alt="" align="absmiddle" width="56" height="56">
  Paperbraid
</h1>

<p align="center">
  <strong>Take back control of how you read papers with interactive AI all in one place</strong>
</p>

Tired of whole-paper AI summaries and the hassle of pointing a separate chat to the exact passage/figure/formula you mean? **Paperbraid** keeps reading and asking questions together in one place, so you can dig into a paper interactively without bouncing between apps. Highlight a sentence or draw a box around a figure, hit <kbd>Ask agent</kbd>, and Paperbraid sends the selection (plus the surrounding paragraph and section) to your agent. The answer shows up right beside what you're reading.

**Use your existing ChatGPT or Claude subscription without an API key.** If your plan includes Codex or Claude Code, you can [connect that agent to Paperbraid](#connect-an-agent). Your plan's usage limits apply.

## Download and run

[Download Paperbraid](https://github.com/HongyuHe/Paperbraid/releases/latest) for your operating system and processor. Extract the entire archive and keep the files together. The app includes Node.js, the PDF renderer, and the Chrome importer.

| Platform | Package | Start Paperbraid |
| --- | --- | --- |
| macOS | `macos-arm64` for Apple silicon or `macos-x64` for Intel | Open `Paperbraid.command` or run `./braid` in Terminal. |
| Windows | `windows-x64` or `windows-arm64` | Open `braid.cmd` or run `.\braid.cmd` in PowerShell. |
| Linux with glibc | `linux-x64` or `linux-arm64` | Run `./braid` in the extracted directory. |

Paperbraid opens in your browser at [127.0.0.1:4317](http://127.0.0.1:4317/). Use `./braid stop` (Windows `.\braid.cmd stop`) before switching versions. The portable packages are unsigned. You can check the download against `SHA256SUMS` on the release page.

### Build from source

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

### Connect an agent

Sign in to [Codex](https://developers.openai.com/codex/auth/) with your ChatGPT account or [Claude Code](https://code.claude.com/docs/en/authentication) with your Claude account. Paperbraid uses the agent's existing sign-in. If you've configured the agent to use an API key, separate API charges may apply.

Open <kbd>Agent idle</kbd> at the bottom of the annotation sidebar to choose how the agent answers.

- Select <kbd>Codex CLI</kbd> or <kbd>Claude Code CLI</kbd> to run the agent only when you submit a question. If the answer depends on a definition, table, or proof elsewhere in the paper, the agent can [search the current PDF and read specific pages](docs/agent-setup.md#look-up-evidence-elsewhere-in-the-paper).
- Select <kbd>Current agent via skill</kbd> to have your chat answer questions from the reader. Run `./braid install-skill` (Windows `.\braid.cmd install-skill`) once, then start a new chat and use `$braid` in Codex or `/braid` in Claude Code.

See [Working with agents](docs/agent-setup.md) for setup examples.

## Features

Example paper: [NetNomos [NSDI 2026]](https://www.usenix.org/conference/nsdi26/presentation/he)

### Save a paper from Chrome

The **Paperbraid Importer** saves the PDF and citation details from the page you're viewing. It supports arXiv, ACM Digital Library, KiltHub, Figshare, author pages, and direct PDF links.

1. Open `chrome://extensions`, turn on <kbd>Developer mode</kbd>, and click <kbd>Load unpacked</kbd>. Select the [extension](extension/) folder in Paperbraid or the extracted contents of the [standalone Chrome ZIP](https://github.com/HongyuHe/Paperbraid/releases/download/v0.6.1/Paperbraid-v0.6.1-chrome.zip). The same ZIP works on all three platforms.
2. In Paperbraid, go to <kbd>Settings</kbd> and click <kbd>Copy pairing key</kbd> under **Chrome importer**. Pin **Paperbraid Importer** in Chrome, open its <kbd>Connection settings</kbd>, paste the key, and click <kbd>Pair extension</kbd>.
3. On any paper page, click <kbd>Save to Paperbraid</kbd>. Pick a folder under <kbd>Save to</kbd> or click <kbd>Open in Paperbraid</kbd> to start reading. The importer remembers your last folder.

<img src="docs/images/chrome-importer-dark.png" width="320" alt="Paperbraid’s Chrome importer showing NetNomos filed in the Reading queue folder">

### Import from Zotero

Click <kbd>Import from Zotero</kbd> in the library, search by title (like “NetNomos”), and pick its PDF attachment. Paperbraid pulls in the paper along with your Zotero annotations.

![Dark Zotero import dialog with a local search for NetNomos and the matching conference paper](docs/images/zotero-dark.png)

### Ask about a figure

Choose <kbd>Region</kbd> and draw a box around the part of the figure you want to ask about. Here, we selected step ⑤ in Figure 4 and asked why the solver chose 1. Paperbraid sends the cropped image with your question.

![Paperbraid showing step ⑤ boxed in red in NetNomos Figure 4, with the agent’s answer and a follow-up on one highlighted sentence in the sidebar](docs/images/netnomos-figure-4-dark.png)

### Reply to parts of a reply

Highlight a specific line in an agent's reply to follow up on just that point. <kbd>Send reply</kbd> asks right away; <kbd>Add to question</kbd> drops it into the composer so you can bundle several quotes together.

![Dark reply composer with a quoted sentence about allowed values and a draft question about digit generation](docs/images/reply-dark.png)

### Add papers and annotations to an agent’s context

Add a paper or an entire folder to a Codex or Claude Code chat. The agent gets page-numbered text, highlights, notes, cropped figures and equations, and all current and archived threads. That makes cross-paper questions like “Which assumptions did I highlight across these papers?” easy.

Click <kbd>Use in Codex</kbd> from the reader or an open folder, pick what to include, and hit <kbd>Prepare context</kbd>. Then click <kbd>Copy context prompt</kbd> and paste it into Codex. In Claude Code, use `/braid` to load the paper or folder. [Agent setup and context commands](docs/agent-setup.md#bring-papers-into-a-chat)

![Paperbraid’s dark context dialog with NetNomos selected and the paper text, notes, thread history, and images included](docs/images/agent-context-dark.png)

### Sync directly with GitHub

Click <kbd>Preview changes</kbd> to review PDFs, annotations, chat history, and folder memberships. For uploads, you can enter a custom commit message. Approve the upload and click <kbd>Publish &amp; sync</kbd> to commit and push. (The screenshot below uses a disposable local Git repo.)

![Dark GitHub sync preview listing the NetNomos PDF, its annotations and discussions, folder memberships, and the upload approval control](docs/images/sync-dark.png)

### Export BibTeX

Paperbraid saves citation details from the PDF, including printed ACM references, alongside metadata from Zotero or the publisher. Renaming a paper in the library keeps its full citation title. Click <kbd>Generate BibTeX</kbd> to fill in missing details for older papers, then <kbd>Copy BibTeX</kbd> or <kbd>Download .bib</kbd> for your selection.

![Dark BibTeX export dialog with the generated NSDI conference citation and copy and download buttons](docs/images/bibtex-dark.png)

### Organize papers and choose a theme

Select papers in card or list view and click <kbd>Manage folders</kbd>. You can add a paper to several folders without copying the PDF. Here, opening NetNomos from either **NSDI 2026** or **Neuro-symbolic networking** shows the same notes and threads.

![Dark library list showing NetNomos in the NSDI 2026 and Neuro-symbolic networking folders](docs/images/library-dark.png)

Switch to **Light** (or **System**) theme anytime under <kbd>Settings</kbd>.

![NetNomos title page with the outline and annotations in Paperbraid’s light theme](docs/images/reader-light.png)

## Guides

| I want to… | Start here |
| --- | --- |
| Highlight across pages, edit the outline, quote replies, or export notes | [Reading and annotations](docs/reader.md) |
| Organize folders, import from Zotero, save from Chrome, or export BibTeX | [Library and imports](docs/library.md) |
| Connect Codex or Claude Code, or load a folder into chat | [Working with agents](docs/agent-setup.md) |
| Back up a library, move papers across machines, or sync with GitHub | [Storage and synchronization](docs/storage-and-sync.md) |
| Look up a CLI command, env var, or common fix | [CLI reference](docs/cli.md) · [Troubleshooting](docs/troubleshooting.md) |
| Run tests, work on the codebase, or cut a release | [Contributing](CONTRIBUTING.md) |

## Storage and privacy

Every highlight, location, and discussion lives in a JSON sidecar right next to the PDF. Keep the two files together and your threads will always reopen in the exact same spot, even after the agent chat is gone.

Reading and highlighting stay completely local. Submitting a question sends the relevant text, crops, and thread history to whichever agent you picked. In CLI modes, the model also receives any passages it looks up in the current paper. The Chrome importer downloads PDFs from the sites you visit. For public KiltHub and Figshare articles, your local Paperbraid server fetches the citation and PDF through Figshare's API.

When a citation is incomplete, BibTeX export can send the title or DOI to Crossref, DBLP, and OpenAlex. To keep citation generation local, clear <kbd>Look up missing details online</kbd> before generating. Paperbraid remembers this choice in your browser.

GitHub sync uploads PDFs and private chats, so use a dedicated data repo with the visibility you actually want. Paperbraid always shows a preview for your approval before pushing. [Storage and synchronization](docs/storage-and-sync.md)

## License

Paperbraid's code and docs are under the [MIT license](LICENSE). Imported papers and the NetNomos excerpts above keep their original copyright and license terms.
