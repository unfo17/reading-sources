"""Create a standalone, editable Reading repository. Never overwrite an existing directory."""
import argparse
import json
from pathlib import Path
import shutil
from urllib.parse import urlsplit
from rebuild_index import build, encode, validate

parser = argparse.ArgumentParser()
parser.add_argument('directory', type=Path)
parser.add_argument('id')
parser.add_argument('name')
parser.add_argument('base_url')
parser.add_argument('--template', choices=['methods', 'library', 'community'], default='methods')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
source = json.loads((root / 'examples' / (args.template + '.json')).read_bytes())
source.update(id=args.id, name=args.name, baseUrl=args.base_url)
validate(source)
if urlsplit(args.base_url).query:
    parser.error('站点地址不能包含查询参数')
target = args.directory
target.mkdir(parents=True, exist_ok=False)
(target / 'drivers').mkdir()
(target / 'tools').mkdir()
(target / 'repository.json').write_bytes(encode({'name': args.name}))
(target / 'drivers/library.json').write_bytes(encode(source))
shutil.copyfile(root / 'tools/rebuild_index.py', target / 'tools/rebuild_index.py')
shutil.copyfile(root / 'AUTHORING.md', target / 'README.md')
build(target, False)
print('模板已生成。请按实际接口修改 drivers/library.json，增加 version 后重新生成索引。')
