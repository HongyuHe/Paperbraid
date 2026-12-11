"""Build a standalone Chrome importer ZIP from release inputs."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def main():
    root = Path(__file__).resolve().parents[1]
    extension = root / "extension"
    manifest = json.loads((extension / "manifest.json").read_text(encoding="utf-8"))
    package = json.loads((root / "package.json").read_text(encoding="utf-8"))
    if manifest["version"] != package["version"]:
        raise SystemExit("Match extension/manifest.json and package.json versions before packaging.")

    files = {name: extension / name for name in (
        "manifest.json", "background.js", "detect.js", "transfer.js",
        "popup.html", "popup.css", "popup.js", "icon.png",
    )}
    files["LICENSE"] = root / "LICENSE"
    destination = root / "output" / "paperbraid-chrome.zip"
    destination.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=destination.parent) as staging:
        staged = Path(staging) / destination.name
        with ZipFile(staged, "w") as archive:
            for name, source in sorted(files.items()):
                entry = ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, source.read_bytes(), compress_type=ZIP_DEFLATED)
        staged.replace(destination)
    print(destination)


if __name__ == "__main__":
    main()
