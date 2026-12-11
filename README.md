# Paperbraid

<img src="public/paperbraid.png" alt="Paperbraid logo" align="right" width="104" height="104">

Paperbraid lets you ask Codex or Claude Code about the part of a paper you are reading. Select a sentence or draw a box around a figure, then choose **Ask agent**. Paperbraid gives the agent the passage or cropped image along with the surrounding paragraph and section when the PDF provides them. The answer appears beside the selection.

Paperbraid saves each highlight, its location, and the discussion in a JSON file beside the PDF. Keep the two files together to reopen the conversation at the same place, even after the agent chat ends.

## Run it locally

Install Node.js **22.13 or later** with npm, then open the project directory in Bash on macOS or Linux. The commands below install the dependencies, build the reader, and open a sample paper.

~~~sh
npm ci
npm run build
./braid open fixtures/sample-paper.pdf
~~~

Try **Region** on page 2 of the sample. Draw a box around the diagram, choose **Save highlight**, and reopen the paper to see where the annotation was saved. You can read and annotate the whole paper this way without connecting an agent.

- To open your own PDF, run `./braid open "/path/to/paper.pdf"`. The folder must be writable so Paperbraid can save the annotations beside it. You can also drop a PDF into **Library** to work on a copy.
- To open just the library, run `./braid`. The default address is `http://127.0.0.1:4317`. Use `./braid stop` to stop its background server.
- To use the shorter command in the guides, run `npm link` once. You can always substitute `./braid` from the checkout.
- To answer questions in an existing Codex or Claude Code chat, run `./braid install-skill`. The skill gives that chat instructions for reading submitted questions and sending answers back. You can also have Paperbraid start a signed-in agent directly when you submit a question. [Agent setup](docs/agent-setup.md)

## Save a paper from Chrome

The **Paperbraid Importer** saves a PDF and its citation details from the tab you’re reading. It works on arXiv abstracts, ACM Digital Library pages, authors’ pages that link to papers, and direct PDF links.

1. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select the `extension` folder from your checkout or the extracted source ZIP. [Extension folder](extension/) · [Download source ZIP](https://github.com/HongyuHe/Paperbraid/archive/refs/heads/main.zip)
2. With Paperbraid running, choose **Settings → Chrome importer → Copy pairing key** in the reader. Pin **Paperbraid Importer** from Chrome’s Extensions menu, open its **Connection settings**, paste the key, and choose **Pair extension**.
3. While viewing a paper, click **Save to Paperbraid** in Chrome’s toolbar. Use **Save to** to file it in a group, or **Open in Paperbraid** to start reading. The importer remembers the group for your next save.

<img src="docs/images/chrome-importer-dark.png" width="320" alt="Paperbraid’s Chrome importer showing NetNomos filed in the Reading queue group">

## Demos

NetNomos uses rules learned from network data to guide a language model’s output. The demos use Figure 2 from the paper *Making Logic a First-Class Citizen in Generative ML for Networking* by Hongyu Hè, Minhao Jin, and Maria Apostolaki, published at the 2026 USENIX Symposium on Networked Systems Design and Implementation (NSDI). The notes and conversation are examples created for the walkthrough. [Paper and citation at USENIX](https://www.usenix.org/conference/nsdi26/presentation/he)

### Import from Zotero

Searching Zotero for “NetNomos” finds the paper under its publication title. Choose its PDF attachment to bring the paper and its Zotero annotations into Paperbraid. The figure selection below came from that import.

![Dark Zotero import dialog with a local search for NetNomos and the matching conference paper](docs/images/zotero-dark.png)

### Ask about a figure

Figure 2 shows where NetNomos checks the language model’s choices. The reader asks what the solver does at that step. Because the question is attached to the diagram, the agent receives the image shown above the discussion.

![Dark reader with Figure 2 selected, the NetNomos outline, and an answer beside the diagram](docs/images/reader-dark.png)

### Reply to one sentence in an answer

Selecting the sentence about allowed values keeps those exact words with the follow-up about generating one digit at a time. **Send reply** asks about that sentence immediately. **Add to question** keeps it in the composer so you can discuss several passages together.

![Dark reply composer with a quoted sentence about allowed values and a draft question about digit generation](docs/images/reply-dark.png)

### Sync directly with GitHub

Syncing NetNomos would upload three files in this example. One contains the PDF, another contains the annotations and chat history, and the third records the group memberships. With your own GitHub repository, approving the plan creates and pushes a Git commit. The screenshot uses a disposable local Git repository.

![Dark GitHub sync preview listing the NetNomos PDF, its annotations and discussions, group metadata, and the upload approval control](docs/images/sync-dark.png)

### Export BibTeX

The library calls the paper **NetNomos**, but its BibTeX entry uses the publication title and authors from Zotero. You can copy that entry into a bibliography or download a `.bib` file for an entire group.

![Dark BibTeX export dialog with the generated NSDI conference citation and copy and download buttons](docs/images/bibtex-dark.png)

### Organize papers and choose a theme

NetNomos belongs to both **NSDI 2026** and **Neuro-symbolic networking**. Opening the paper from either group brings up the same discussion.

![Dark library list showing NetNomos in the NSDI 2026 and Neuro-symbolic networking groups](docs/images/library-dark.png)

Choose **Settings → Theme → Light** to switch the interface. The title page opens with the saved Figure 2 annotation in the right sidebar.

![NetNomos title page with the outline and annotations in Paperbraid’s light theme](docs/images/reader-light.png)

## Guides

| I want to… | Start here |
| --- | --- |
| Highlight across pages, use the outline, quote part of an answer, or export a discussion | [Reading and annotations](docs/reader.md) |
| Organize papers into groups, import Zotero annotations, save from Chrome, or copy BibTeX | [Library and imports](docs/library.md) |
| Use Codex or Claude Code, answer a submitted question, or bring a group into a chat | [Working with agents](docs/agent-setup.md) |
| Back up a library, move papers between computers, or review a GitHub sync | [Storage and synchronization](docs/storage-and-sync.md) |
| Look up a command, setting, or common error | [CLI reference](docs/cli.md) and [Troubleshooting](docs/troubleshooting.md) |
| Run the test suite, change a component, or prepare a release | [Contributing](CONTRIBUTING.md) |

## What leaves the machine

Reading and highlighting use the copy of the PDF on your computer. When you submit a question, the selected agent receives the relevant text, images, and discussion. Other features contact services for specific purposes. The Chrome extension downloads a PDF from the site you are viewing, and BibTeX export can look up a digital object identifier (DOI) through Crossref to fill missing citation fields.

GitHub sync can publish PDFs and private conversations, so choose a separate data repository with the visibility you intend. Paperbraid lists the files for your approval before uploading. [Storage and synchronization](docs/storage-and-sync.md)

Paperbraid’s code and original documentation are distributed under the [MIT license](LICENSE). Imported papers and the NetNomos excerpts shown above retain their original copyright and license terms.
