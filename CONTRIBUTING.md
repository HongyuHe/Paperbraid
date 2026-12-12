# Contributing to Paperbraid

## Set up a development library

Use a temporary library while developing so test imports, deletions, or migrations don't touch your real notes. You'll need Node.js 22.13+, npm, Bash, Git, and Python 3. From the repo root, spin up a temp library and copy the sample PDF into it (copying matters because Paperbraid writes sidecars next to the PDF you open):

~~~sh
npm ci
export PAPERBRAID_HOME="$(mktemp -d)"
cp fixtures/sample-paper.pdf "$PAPERBRAID_HOME/example.pdf"
./braid serve --dev --port 4320
~~~

Open the printed URL and paste the copied PDF's path into **Open paper**. Hit `Ctrl+C` to stop the dev server. For a production build, run `npm run build` then `./braid serve --port 4320` in the same shell. Need a fresh synthetic PDF (with text, a raster figure, an equation, and a scanned page)? Run `./scripts/node-run scripts/create-fixture.js` to write `output/sample-paper.pdf`.

## Project layout

| Path | What lives here |
| --- | --- |
| [braid](braid) and [bin/braid.js](bin/braid.js) | Shell launcher, CLI commands, background server discovery, and skill installer. |
| [web/](web/) | React UI, PDF.js layers, annotation composer, threads, library, and settings. |
| [server/app.js](server/app.js) and [server/store.js](server/store.js) | Loopback HTTP API, sidecar/library writes, file watching, and SSE updates. |
| [server/pdf.js](server/pdf.js), [server/references.js](server/references.js) | Text/layout extraction, outline, reference targets, and region cropping. |
| [server/context.js](server/context.js), [server/agents.js](server/agents.js), [skills/](skills/) | Context bundles, exports, provider runners, and agent skill instructions. |
| [server/zotero-local.js](server/zotero-local.js), [scripts/zotero-index.py](scripts/zotero-index.py), [server/zotero.js](server/zotero.js) | Local filesystem + read-only SQLite import, plus Zotero Desktop API fallback. |
| [server/sync.js](server/sync.js), [server/github.js](server/github.js) | Sync plans, validation, local staging, and Git transport. |
| [extension/](extension/) and [server/connector.js](server/connector.js) | Unpacked Chrome importer and pairing-key-protected import endpoints. |
| [shared/](shared/), [tests/](tests/), [scripts/](scripts/) | Shared data/geometry helpers, automated tests, and browser scripts. |

Notes and questions go through the same write path: the browser sends the selection to the local server, which locks the sidecar and saves it. **Ask agent** also attaches a request ID so the CLI or skill session can match its reply to the right question. The server watches for sidecar changes and pushes answers to the browser over SSE—dropping any late reply if the question was deleted or restarted in the meantime.

## Run checks

~~~sh
npm run check
npx --no-install playwright install chromium
npm run test:browser
npm run test:reader-actions
npm run test:responses
npm run package:extension
~~~

On Linux, install Chromium system deps with `npx --no-install playwright install --with-deps chromium`. Build before running browser tests. All three suites use isolated browser profiles and temp libraries, writing reports and screenshots under `output/playwright/`.

| Check | What it covers |
| --- | --- |
| `npm test` | Store, API, extraction/anchors, exports, provider packets, Zotero, citations, and Git sync (pushes only to temp local bare repos). |
| `npm run build` | Production UI and bundled PDF worker in `dist/client/`. `npm run check` runs both `npm test` and `npm run build`. |
| `npm run test:browser` | Unpacked Chrome extension, paired import, duplicate handling, BibTeX, and Markdown/math editing. |
| `npm run test:reader-actions` | Text selection and copying, folder counts, tab switching, and permanent deletion on temp PDF copies (optionally pass two PDF paths after `--`). |
| `npm run test:responses` | Single and bundled reply quotes, Markdown/math, drafts, and archived/deleted source replies. |

Automated tests use fictional paper content, mocked agent replies, and local test services—live publisher access, provider accounts, and GitHub permissions depend on your setup. When reporting a bug, include the failing command and the smallest shareable repro.

To regenerate the README's [Features](README.md#features) screenshots, build the reader, install Chromium, and pass a local copy of the NetNomos PDF (from its [USENIX proceedings page](https://www.usenix.org/conference/nsdi26/presentation/he)):

~~~sh
npm run docs:screenshots -- "/path/to/netnomos.pdf"
~~~

The script sets up a temp Zotero library, imports a sample Figure 2 annotation, stages a Git preview against a temp bare repo, and loads the Chrome importer in a disposable profile using a scripted reply. Output goes to `docs/images/`.

## Prepare a GitHub release

1. Bump the same numeric version in `package.json`, the root entries of `package-lock.json`, and `extension/manifest.json` (the CLI and health endpoint read `package.json`; Chrome shows `version_name`).
2. Run all checks above from a clean checkout, open the sample paper, save a highlight, and make sure reopening restores it.
3. Run `npm run package:extension` to build `output/paperbraid-chrome.zip` (extension files at root plus the MIT license). Unzip it to test Chrome's **Load unpacked** flow (the repo's `extension/` folder is also directly loadable).
4. Audit tracked/untracked files with `git ls-files --cached --others --exclude-standard`. Keep personal PDFs, sidecars, pairing keys, context bundles, and logs out of releases. The sample paper comes from [scripts/create-fixture.js](scripts/create-fixture.js); only use approved excerpts for public screenshots and credit the paper.
5. Double-check [README.md](README.md), docs links, and [LICENSE](LICENSE). Wait for [GitHub Actions](.github/workflows/check.yml) on Linux and macOS and the Windows storage tests before publishing.
6. From a clean checkout on macOS or Linux with npm 10+, Python 3.10+, and curl, run `npm run package:release`. For a single build, use `npm run package:release -- --target macos-arm64`. The packager checks the official Node.js archives against [pinned checksums](scripts/node-shasums.txt), installs the target's production dependencies from the lockfile, and writes the app archives, standalone Chrome ZIP, and `SHA256SUMS` to `output/releases/<tag>/`. Move any earlier output for the same version before rebuilding.
7. On a matching host, run `python3 scripts/verify-package.py output/releases/<tag>/<archive>` to check the checksum, install the skill into a temporary home, open the sample PDF, save a region annotation, and export it after stopping the server.
8. Attach the contents of that release directory to one GitHub release targeting the tested commit. After publishing, check [Verify published packages](.github/workflows/release-check.yml) for every platform. Use **Run workflow** with the release tag to repeat these checks. When upgrading the runtime, replace all six pins from the same official Node.js release.
