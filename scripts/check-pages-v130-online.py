"""Read-only public Pages check. No CloudBase calls."""
import hashlib
import json
import pathlib
import urllib.request
import time
base = "https://fengruiwang.github.io/diaper-manager/"
root = pathlib.Path("release-candidate/pages-v1.3.0-final")
def fetch(name):
    req = urllib.request.Request(base + name + "?r2check=" + str(time.time_ns()), headers={"Cache-Control": "no-cache", "User-Agent": "XiaoBao-release-check"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        assert resp.status == 200, name
        return resp.read()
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
