"""Read-only public Pages check. No CloudBase calls."""
import hashlib
import json
import pathlib
import urllib.request
import time
import sys
import subprocess
base = "https://fengruiwang.github.io/diaper-manager/"
root = pathlib.Path("release-candidate/pages-v1.3.0-final")
def fetch(name):
    req = urllib.request.Request(base + name + "?r2check=" + str(time.time_ns()), headers={"Cache-Control": "no-cache", "User-Agent": "XiaoBao-release-check"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        assert resp.status == 200, name
        return resp.read()
if len(sys.argv) == 4:
    root = pathlib.Path(sys.argv[1])
    deployment, source = sys.argv[2:]
    files = sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file())
    assert len(files) == 23
    git_files = subprocess.check_output(["git", "ls-tree", "-r", "--name-only", deployment], text=True).splitlines()
    # The legacy Pages branch also contains four pre-existing repository files.
    # Keep them unchanged, and compare the complete 23-file static package.
    extras = [".github/workflows/regression.yml", "README.md", "tests/growth.test.cjs", "tests/integration.test.cjs"]
    assert sorted(git_files) == sorted(files + extras), git_files
    for name in extras:
        assert subprocess.check_output(["git", "cat-file", "blob", deployment + ":" + name]) == subprocess.check_output(["git", "cat-file", "blob", "be4163f61a2fa6297848b1d2a0a7e2ddf6d8d68e:" + name]), name
    for name in files:
        assert subprocess.check_output(["git", "cat-file", "blob", deployment + ":" + name]) == (root / name).read_bytes(), name
    print("R3_GIT_MATCH: 23/23 files", deployment, flush=True)
    version = json.loads(fetch("version.json"))
    assert (version["version"], version["channel"], version["revision"], version["source_sha"]) == ("1.3.0", "stable", "R3", source), version
    print("ONLINE version:", version, flush=True)
    for name in files:
        if name == ".nojekyll":
            continue
        actual = fetch(name)
        assert actual == (root / name).read_bytes(), name
        print("ONLINE_MATCH", name, hashlib.sha256(actual).hexdigest(), flush=True)
    assert fetch("") == (root / "index.html").read_bytes(), "root"
    assert ('content="' + source + '"').encode() in (root / "index.html").read_bytes()
    assert b"xiaobao-shell-v1.3.0-r3" in (root / "sw.js").read_bytes()
    print("ONLINE_R3_PASS: 22/22 served files and root match", deployment, flush=True)
    sys.exit(0)
raw = fetch("version.json")
version = json.loads(raw)
print("ONLINE version:", version, flush=True)
if version["source_sha"] == "7b619d2267c7071e2e2cceb5a708e60d6ea4ecba":
    print("ONLINE_R1: pre-release baseline; R2 verification still required", flush=True)
else:
    assert version["source_sha"] == "9ddd8af51863a12d1f781c0bc98a2b8468e56a51", version
    assert version["revision"] == "R2", version
    for local in sorted(root.rglob("*")):
        if not local.is_file() or local.name == ".nojekyll":
            continue
        name = local.relative_to(root).as_posix()
        actual = fetch(name)
        assert actual == local.read_bytes(), name
        print("ONLINE_MATCH", name, hashlib.sha256(actual).hexdigest(), flush=True)
    assert fetch("") == (root / "index.html").read_bytes(), "root"
    print("ONLINE_R2_PASS: 19 served files and root match; .nojekyll is a build marker", flush=True)
