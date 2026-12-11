# Contributing to Paperbraid

## Set up a development library

Develop against a temporary library so that trying an import, deletion, or migration cannot change your research notes. Use Node.js 22.13 or later, npm, Bash, Git, and Python 3. From the project root, create a library directory and copy the sample PDF into it. Copying the PDF matters because Paperbraid writes annotations beside the PDF you open.

~~~sh
npm ci
export PAPERBRAID_HOME="$(mktemp -d)"
cp fixtures/sample-paper.pdf "$PAPERBRAID_HOME/example.pdf"
./braid serve --dev --port 4320
~~~

Open the printed URL and enter the path of the copied PDF in **Open paper**. Stop the foreground server with Ctrl+C. For a production-style run, use `npm run build` followed by `./braid serve --port 4320` in the same shell. To make another synthetic PDF with text, a raster figure, an equation, and a scanned page, run `./scripts/node-run scripts/create-fixture.js`; it writes `output/sample-paper.pdf`.

## Project layout

| Path | Responsibility |
| --- | --- |
| [braid](braid) and [bin/braid.js](bin/braid.js) | Shell launcher, command definitions, background server discovery, and skill installation. |
| [web/](web/) | React UI, PDF.js page and text layers, annotation composer, thread views, library and settings. |
| [server/app.js](server/app.js) and [server/store.js](server/store.js) | Loopback HTTP API, sidecar and library writes, file watching, and server-sent events. |
| [server/pdf.js](server/pdf.js), [server/references.js](server/references.js) | Text and layout extraction, outline, reference destinations, and region cropping. |
| [server/context.js](server/context.js), [server/agents.js](server/agents.js), [skills/](skills/) | Context and exports, provider processes, and instructions for an existing agent session. |
| [server/zotero-local.js](server/zotero-local.js), [scripts/zotero-index.py](scripts/zotero-index.py), [server/zotero.js](server/zotero.js) | Filesystem and read-only SQLite import, Zotero Desktop API fallback. |
| [server/sync.js](server/sync.js), [server/github.js](server/github.js) | Sync plans and validation, local staging, and Git transport. |
| [extension/](extension/) and [server/connector.js](server/connector.js) | Unpacked Chrome importer and the pairing-key-protected local import endpoints. |
| [shared/](shared/), [tests/](tests/), [scripts/](scripts/) | Shared data and geometry helpers, automated tests, and browser verification. |

Saving a note and asking a question share the same write path. The browser sends the selection to the local server, which locks the sidecar and saves the annotation. **Ask agent** also records a request ID so the provider or skill session can attach its answer to the right question. The server watches for changes and sends an event to the browser when an answer arrives. If the reader has deleted or restarted the question in the meantime, the store rejects the late answer.

## Run checks

~~~sh
npm run check
npx --no-install playwright install chromium
npm run test:browser
npm run test:reader-actions
npm run test:responses
npm run package:extension
~~~

On a Linux runner that needs Chromium system libraries, use `npx --no-install playwright install --with-deps chromium`. Build before the browser tests. All three suites launch isolated profiles and temporary libraries. Browser reports and screenshots are written below `output/playwright/`.

| Check | What it exercises |
| --- | --- |
| `npm test` | Store, API, extraction and anchors, exports, provider packets, Zotero, citations, and Git sync. The Git tests push only to temporary local bare repositories. |
| `npm run build` | Production reader and bundled PDF worker in `dist/client/`. `npm run check` runs the unit/integration suite and this build. |
| `npm run test:browser` | Actual unpacked Chrome extension, paired import, duplicate handling, BibTeX, and Markdown/math editing. |
| `npm run test:reader-actions` | PDF selection and copying, group-count layout, and the permanent deletion flow using temporary PDF copies. An optional pair of PDF paths can be supplied after `--`. |
| `npm run test:responses` | Individual and combined reply quotations, Markdown/math, drafts, and archived or deleted source replies. |

Automated checks use fictional paper content, simulated agent replies, and local test services. Live publisher access, provider accounts, and GitHub permissions depend on the user’s environment. When reporting a bug, include the failing command and the smallest redistributable example that reproduces it.

To refresh the screenshots in the README’s [Features section](README.md#features), build the reader, install Chromium, and pass a local copy of the NetNomos paper to the screenshot command. The paper is available from its [USENIX proceedings page](https://www.usenix.org/conference/nsdi26/presentation/he).

~~~sh
npm run docs:screenshots -- "/path/to/netnomos.pdf"
~~~

The script copies the PDF into a temporary Zotero library, imports a sample Figure 2 annotation, and prepares a Git preview against a temporary bare repository. It also loads the Chrome importer in a disposable browser profile to capture saving NetNomos from a tab. The conversation uses a scripted reply. The screenshots are written to `docs/images/`.

## Prepare a source release

1. Set the same numeric version in `package.json`, the root entries of `package-lock.json`, and `extension/manifest.json`. The CLI and health endpoint read the package version. Chrome displays the release label from the extension’s `version_name` field.
2. Run the checks above from a clean source copy. Open the sample paper and save a highlight. Confirm that reopening the PDF restores it.
3. Run `npm run package:extension` to generate `output/paperbraid-chrome.zip`. The ZIP contains the extension at its root and includes the MIT license. Extract it and choose the extracted directory in Chrome’s **Load unpacked** dialog. The project root also has a directly loadable `extension/` directory.
4. Review the source inventory with `git ls-files --cached --others --exclude-standard`. The sample paper is generated from [its source](scripts/create-fixture.js). Keep personal PDFs, sidecars, pairing keys, context bundles, and logs out of a public source release. Use approved excerpts for public screenshots and credit the paper.
5. Check the [README](README.md) instructions, docs links, and [license](LICENSE). The [GitHub Actions workflow](.github/workflows/check.yml) runs checks for pushes and pull requests on Linux and macOS. Publication of source or release assets is a separate maintainer action.
