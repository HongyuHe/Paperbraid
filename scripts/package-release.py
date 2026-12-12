"""Build portable Paperbraid packages from a clean production build."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import zipfile

ROOT = Path(__file__).resolve().parents[1]
TARGETS = {
    "macos-arm64": ("darwin", "arm64", "tar.gz"),
    "macos-x64": ("darwin", "x64", "tar.gz"),
    "linux-arm64": ("linux", "arm64", "tar.xz"),
    "linux-x64": ("linux", "x64", "tar.xz"),
    "windows-arm64": ("win", "arm64", "zip"),
    "windows-x64": ("win", "x64", "zip"),
}
NPM = shutil.which("npm")
SHAS = {name: sha for sha, name in (line.split() for line in
        (ROOT / "scripts/node-shasums.txt").read_text().splitlines())}


def digest(file):
    result = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def runtime(app, cache, system, cpu, suffix):
    filename, = [name for name in SHAS if name.endswith(f"-{system}-{cpu}.{suffix}")]
    version = filename.split("-")[1]
    package = cache / filename
    if not package.exists():
        subprocess.run(["curl", "-fsSL", "--retry", "3", "--proto", "=https",
                        f"https://nodejs.org/dist/{version}/{filename}", "-o", package], check=True)
    if digest(package) != SHAS[filename]:
        raise ValueError(f"Invalid Node.js checksum for {filename}")
    prefix = f"node-{version}-{system}-{cpu}/"
    dest = app / "runtime"
    dest.mkdir()
    if system == "win":
        with zipfile.ZipFile(package) as archive:
            for name in ("node.exe", "LICENSE"):
                (dest / name).write_bytes(archive.read(prefix + name))
    else:
        with tarfile.open(package, "r:*") as archive:
            for name in ("bin/node", "LICENSE"):
                with archive.extractfile(prefix + name) as src, (dest / Path(name).name).open("wb") as out:
                    shutil.copyfileobj(src, out)
        (dest / "node").chmod(0o755)


def dependencies(app, system, cpu):
    platform = "win32" if system == "win" else system
    shutil.copyfile(ROOT / "package-lock.json", app / "package-lock.json")
    subprocess.run([NPM, "ci", "--omit=dev", "--include=optional", "--no-fund", "--no-audit",
                    "--no-bin-links", "--ignore-scripts", f"--os={platform}", f"--cpu={cpu}",
                    "--libc=glibc"], cwd=app, check=True)
    (app / "package-lock.json").unlink()
    modules = app / "node_modules"
    (modules / ".package-lock.json").unlink(missing_ok=True)
    backend = f"canvas-{platform}-{cpu}" + {"win": "-msvc", "linux": "-gnu"}.get(system, "")
    for native in (modules / "@napi-rs").glob("canvas-*"):
        if native.name != backend:
            shutil.rmtree(native)
    binaries = list(modules.rglob("*.node"))
    if len(binaries) != 1 or binaries[0].parent.name != backend:
        raise RuntimeError(f"Expected the {backend} PDF renderer, got {binaries}")
    for name in ("lucide-react", "react", "react-dom", "react-markdown"):
        licenses = app / "licenses" / name
        licenses.mkdir(parents=True)
        for file in (modules / name).iterdir():
            if file.name.lower().startswith(("license", "notice")):
                shutil.copyfile(file, licenses / file.name)
        if not any(licenses.iterdir()):
            raise FileNotFoundError(f"Missing license for {name}")
        shutil.rmtree(modules / name)
    for file in modules.rglob("*.map"):
        file.unlink()


def build(target, app, cache, dest, tag):
    print(f"Building {target}", flush=True)
    system, cpu, suffix = TARGETS[target]
    files = ["LICENSE", "package.json", "bin/braid.js", "skills/braid/SKILL.md",
             "scripts/zotero-index.py", "server/*.js", "shared/*.js", "fixtures/sample-paper.pdf",
             "dist/client/index.html", "dist/client/paperbraid.png", "dist/client/assets/*"]
    files += ["braid.cmd"] if system == "win" else ["braid", "scripts/node-run"]
    for pattern in files:
        sources = list(ROOT.glob(pattern))
        if not sources:
            raise FileNotFoundError(pattern)
        for src in sources:
            if src.is_symlink() or not src.is_file():
                raise ValueError(f"Unexpected release input {src}")
            out = app / src.relative_to(ROOT)
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(src, out)
    with zipfile.ZipFile(dest / f"Paperbraid-{tag}-chrome.zip") as importer:
        importer.extractall(app / "extension")
    if system == "win":
        batch = app / "braid.cmd"
        batch.write_bytes(batch.read_text().replace("\n", "\r\n").encode())
        launch = "Double-click braid.cmd or run .\\braid.cmd in PowerShell."
    elif system == "darwin":
        launcher = app / "Paperbraid.command"
        launcher.write_text('#!/bin/bash\nexec "$(dirname "$0")/braid" open\n')
        launcher.chmod(0o755)
        launch = "Double-click Paperbraid.command or run ./braid in Terminal."
    else:
        launch = "Open this directory in a terminal and run ./braid. Requires Linux with glibc."
    command = ".\\braid.cmd" if system == "win" else "./braid"
    (app / "START-HERE.txt").write_text(f"""Paperbraid {tag} for {target}

Extract the entire archive and keep its contents together. {launch}
The reader opens in your browser. If necessary, visit http://127.0.0.1:4317/.
Run {command} stop to stop the local service before switching versions.
Run {command} install-skill for $braid in Codex and /braid in Claude Code.

Node.js and the PDF renderer are included. Git sync needs Git. Reading Zotero
metadata directly needs Python 3. Agent CLIs are optional, separate installs.
Choose the included extension folder with Chrome's Load unpacked button.
Keep the PDF and its .paperbraid.json sidecar together when moving a paper.

Documentation: https://github.com/HongyuHe/Paperbraid/tree/{tag}#readme
""", encoding="utf-8")
    dependencies(app, system, cpu)
    runtime(app, cache, system, cpu, suffix)
    stem = dest / f"Paperbraid-{tag}-{target}"
    if system == "win":
        with zipfile.ZipFile(str(stem) + ".zip", "w", zipfile.ZIP_DEFLATED) as archive:
            for file in sorted(app.rglob("*")):
                if file.is_file():
                    archive.write(file, file.relative_to(app.parent))
    else:
        with tarfile.open(str(stem) + ".tar.gz", "w:gz", compresslevel=6) as archive:
            archive.add(app, arcname=app.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=TARGETS, action="append")
    parser.add_argument("--cache", type=Path, default=ROOT / "output/node-cache")
    args = parser.parse_args()
    version = json.loads((ROOT / "package.json").read_text())["version"]
    lock = json.loads((ROOT / "package-lock.json").read_text())
    manifest = json.loads((ROOT / "extension/manifest.json").read_text())
    tag = manifest["version_name"]
    if {version, lock["version"], lock["packages"][""]["version"], manifest["version"]} != {version}:
        raise ValueError("The extension, package and lockfile versions must agree")
    if tag not in ("v" + version, "v" + version.removesuffix(".0")):
        raise ValueError("Chrome version_name must match the release tag")
    args.cache.mkdir(parents=True, exist_ok=True)
    output = ROOT / "output/releases"
    output.mkdir(parents=True, exist_ok=True)
    final = output / tag
    if final.exists():
        raise FileExistsError(f"Move the existing {final} before building a new release")
    subprocess.run([NPM, "run", "build"], cwd=ROOT, check=True)
    subprocess.run([sys.executable, ROOT / "scripts/package-extension.py"], check=True)
    with TemporaryDirectory(dir=output) as staging:
        dest = Path(staging) / tag
        dest.mkdir()
        shutil.copyfile(ROOT / "output/paperbraid-chrome.zip", dest / f"Paperbraid-{tag}-chrome.zip")
        for target in args.target or TARGETS:
            with TemporaryDirectory() as temp:
                build(target, Path(temp) / f"Paperbraid-{tag}", args.cache, dest, tag)
        checksums = "".join(f"{digest(file)}  {file.name}\n" for file in sorted(dest.iterdir()))
        (dest / "SHA256SUMS").write_text(checksums, encoding="ascii")
        dest.rename(final)
    print(f"Ready in {final}")


if __name__ == "__main__":
    main()
