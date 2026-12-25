#!/usr/bin/env python3
"""Refresh the repository index and hash the exact distributable bytes."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def write_or_check(path, expected, check):
    if path.exists() and path.read_bytes() == expected:
        return
    if check:
        raise SystemExit(f"Out of date: {path.relative_to(ROOT)}")
    path.write_bytes(expected)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="check for generated changes")
    args = parser.parse_args()
    entries = []
    manifests = []
    ids = set()
    for path in sorted(ROOT.glob("plugins/*/manifest.json")):
        manifest = json.loads(path.read_bytes())
        plugin_id = manifest["id"]
        if manifest["schema"] != 2 or plugin_id in ids or manifest["entry"] != "source.js":
            raise SystemExit(f"Invalid manifest: {path.relative_to(ROOT)}")
        ids.add(plugin_id)
        manifest["entrySha256"] = sha256(path.with_name(manifest["entry"]).read_bytes()).hexdigest()
        data = json_bytes(manifest)
        manifests.append((path, data))
        entries.append({
            "id": plugin_id,
            "manifest": path.relative_to(ROOT).as_posix(),
            "sha256": sha256(data).hexdigest(),
        })
    if not entries:
        raise SystemExit("No plugin manifests found")
    index = {"schema": 2, "name": "Reading 书源仓库", "plugins": entries}
    for path, data in [*manifests, (ROOT / "index.json", json_bytes(index))]:
        write_or_check(path, data, args.check)


if __name__ == "__main__":
    main()
