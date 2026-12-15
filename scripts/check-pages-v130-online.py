"""Read-only public Pages check. No CloudBase calls."""
import hashlib
import json
import pathlib
import urllib.request
import time
import sys
import subprocess
from concurrent.futures import ThreadPoolExecutor
base = "https://fengruiwang.github.io/diaper-manager/"
root = pathlib.Path("release-candidate/pages-v1.3.0-final")
def fetch(name):
    req = urllib.request.Request(base + name + "?r2check=" + str(time.time_ns()), headers={"Cache-Control": "no-cache", "User-Agent": "XiaoBao-release-check"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        assert resp.status == 200, name
        return resp.read()
if len(sys.argv) in (4, 5):
    root = pathlib.Path(sys.argv[1])
    deployment, source = sys.argv[2:4]
    revision = sys.argv[4] if len(sys.argv) == 5 else "R3"
    assert revision in ("R3", "R4", "R4.1", "R4.2", "R4.3", "R4.3.1")
    files = sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file())
    assert len(files) == 23 if revision == "R3" else len(files) >= 27
    git_files = subprocess.check_output(["git", "ls-tree", "-r", "--name-only", deployment], text=True).splitlines()
    # The legacy Pages branch also contains four pre-existing repository files.
    # Keep them unchanged, and compare the complete 23-file static package.
    extras = [".github/workflows/regression.yml", "README.md", "tests/growth.test.cjs", "tests/integration.test.cjs"]
    assert sorted(git_files) == sorted(files + extras), git_files
    for name in extras:
        assert subprocess.check_output(["git", "cat-file", "blob", deployment + ":" + name]) == subprocess.check_output(["git", "cat-file", "blob", "be4163f61a2fa6297848b1d2a0a7e2ddf6d8d68e:" + name]), name
    for name in files:
        assert subprocess.check_output(["git", "cat-file", "blob", deployment + ":" + name]) == (root / name).read_bytes(), name
    print(f"{revision}_GIT_MATCH: {len(files)}/{len(files)} files", deployment, flush=True)
    version = json.loads(fetch("version.json"))
    assert (version["version"], version["channel"], version["revision"], version["source_sha"]) == ("1.3.0", "stable", revision, source), version
    print("ONLINE version:", version, flush=True)
    def check(name):
        actual = fetch(name)
        assert actual == (root / name).read_bytes(), name
        return name, hashlib.sha256(actual).hexdigest()
    served = [name for name in files if name != ".nojekyll"]
    with ThreadPoolExecutor(max_workers=6) as work:
        for name, digest in work.map(check, served):
            print("ONLINE_MATCH", name, digest, flush=True)
    assert fetch("") == (root / "index.html").read_bytes(), "root"
    assert ('content="' + source + '"').encode() in (root / "index.html").read_bytes()
    assert ("xiaobao-shell-v1.3.0-" + revision.lower()).encode() in (root / "sw.js").read_bytes()
    if revision in ("R4", "R4.1"):
        assert b't12-review.html' not in (root / "sw.js").read_bytes()
        assert b'data-t12-family-reference' in (root / "index.html").read_bytes()
        assert b'id="t12Research"' not in (root / "index.html").read_bytes()
    if revision in ("R4.2", "R4.3", "R4.3.1"):
        html = (root / "index.html").read_bytes()
        assert b'id="maternalRecoveryTab"' in html and b'id="t12Guide"' not in html
        assert b'./t12/product.js' in (root / "sw.js").read_bytes()
    if revision in ("R4.3", "R4.3.1"):
        assert b'id="maternalProfileMode"' in html and b'id="maternalProfileEdit"' in html
    if revision == "R4.3.1":
        assert b'id="maternalProfileDisclosure"' in html
    print(f"ONLINE_{revision}_PASS: {len(served)}/{len(served)} served files and root match", deployment, flush=True)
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
