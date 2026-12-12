"""Test a released app archive in a clean directory on its target platform."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import zipfile
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen


def exercise(app, home):
    env = {**os.environ, "HOME": str(home), "USERPROFILE": str(home),
           "CODEX_HOME": str(home / ".codex"), "PAPERBRAID_HOME": str(home / "library")}
    windows = os.name == "nt"
    launcher = app / ("braid.cmd" if windows else "braid")
    version = json.loads((app / "package.json").read_text())["version"]

    def run(*args):
        return subprocess.check_output([str(launcher), *args], cwd=app, env=env,
                                       encoding="utf-8", timeout=60).strip()

    assert run("--version") == version
    manifest = json.loads((app / "extension/manifest.json").read_text())
    assert manifest["version"] == version
    installed = json.loads(run("install-skill"))["installed"]
    assert len(installed) == 2
    for folder in installed:
        skill = Path(folder) / "SKILL.md"
        assert skill.is_relative_to(home) and skill.parent.name == "braid"
        assert str(launcher) in skill.read_text(encoding="utf-8")
    try:
        opened = json.loads(run("open", "fixtures/sample-paper.pdf", "--no-browser", "--port", "0"))
        url = urlsplit(opened["url"])
        assert url.hostname == "127.0.0.1"
        paper_id = parse_qs(url.query)["paper"][0]
        route = "/api/papers/" + paper_id

        def get(path, body=None):
            request = Request(f"http://{url.netloc}{path}",
                              data=json.dumps(body).encode() if body is not None else None,
                              headers={"Content-Type": "application/json"})
            with urlopen(request, timeout=30) as res:
                return res.read()

        assert json.loads(get("/api/health"))["version"] == version
        page = get("/")
        assert b"<title>Paperbraid</title>" in page
        assert get(route + "/pdf").startswith(b"%PDF")
        assert len(json.loads(get(route + "/index"))["pages"]) >= 2
        mark = json.loads(get(route + "/annotations", {
            "kind": "region", "note": "Package verification",
            "anchor": {"page": 2, "rects": [{"x": 0.08, "y": 0.2, "width": 0.8, "height": 0.25}]},
        }))
        assert mark["anchor"]["image"]["data"]
        assert json.loads(get(route))["annotations"][0]["id"] == mark["id"]
    except Exception:
        log = home / "library" / "server.log"
        if log.exists():
            print(log.read_text(encoding="utf-8")[-2000:], file=sys.stderr)
        raise
    finally:
        run("stop")
    exported = json.loads(run("export", paper_id, "--format", "json"))
    assert exported["annotations"][0]["note"] == "Package verification"


def main():
    file = Path(sys.argv[1]).resolve()
    checks = (file.parent / "SHA256SUMS").read_text().splitlines()
    expected, = [line.split()[0] for line in checks if line.split()[1] == file.name]
    if hashlib.sha256(file.read_bytes()).hexdigest() != expected:
        raise ValueError(f"Bad checksum for {file.name}")
    with TemporaryDirectory(prefix="Paperbraid test ") as directory:
        root = Path(directory).resolve()
        if file.suffix == ".zip":
            with zipfile.ZipFile(file) as archive:
                archive.extractall(root)
        else:
            subprocess.run(["tar", "-xf", str(file), "-C", root], check=True)
        app, = root.iterdir()
        exercise(app, root)
    print(f"Passed {file.name} ({expected})")


if __name__ == "__main__":
    main()
