#!/usr/bin/env python3
"""Rebuild the Reading source index from the versioned manifests."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
entries = []
seen = set()
for driver in sorted((root / 'drivers').glob('*.json')):
    source = json.loads(driver.read_text(encoding='utf-8'))
    scripts = {script.stem: script.read_text(encoding='utf-8')
               for script in sorted(driver.with_suffix('').glob('*.js'))}
    if scripts:
        source['driver']['scripts'] = scripts
    manifest = root / 'sources' / driver.name
    payload = (json.dumps(source, ensure_ascii=False, indent=2) + '\n').encode()
    if len(payload) > 256 * 1024:
        raise SystemExit(f'书源描述文件超过 256 KiB：{manifest.name}')
    manifest.write_bytes(payload)
    source_id = source['id']
    if source_id in seen or source['schema'] != 1:
        raise SystemExit(f'书源 ID 重复或格式无效：{manifest.name}')
    seen.add(source_id)
    entries.append({
        'id': source_id,
        'name': source['name'],
        'version': source['version'],
        'manifest': manifest.relative_to(root).as_posix(),
        'sha256': hashlib.sha256(payload).hexdigest(),
    })
if not entries:
    raise SystemExit('还没有可发布的书源')
index = {'schema': 1, 'name': 'Reading 书源仓库', 'extensions': entries}
(root / 'index.json').write_text(
    json.dumps(index, ensure_ascii=False, indent=2) + '\n', encoding='utf-8',
)
