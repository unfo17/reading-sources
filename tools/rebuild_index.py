"""Validate all source declarations before publishing any files."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit


def check(condition, message):
    if not condition:
        raise ValueError(message)


def encode(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode()


def validate(source):
    check(source.get('schema') == 1, 'schema 必须为 1')
    check(re.fullmatch(r'[a-z0-9]+(?:[.-][a-z0-9]+)+', source['id']) and len(source['id']) <= 96, '书源 ID 无效')
    check(type(source['version']) is int and 0 < source['version'] <= 2147483647, '版本应为正整数')
    check(0 < len(source['name'].strip()) <= 100, '书源名称无效')
    if 'baseUrl' in source:
        base = urlsplit(source['baseUrl'])
        check(base.scheme == 'https' and base.hostname and not base.username and not base.password
              and base.port in (None, 443) and not base.fragment, '需要 HTTPS 网站地址')
    fmt = source['format']
    check(fmt in ('html', 'json', 'connector'), '不支持的书源格式')
    driver = source['driver'] if fmt == 'connector' else source
    for area, fields in driver.get('returns', {}).items():
        check(area in ('book','detail','chapter','volume') and len(fields)<=48, '返回类型无效')
        for key, rule in fields.items():
            check(rule.get('op','first') in ('first','join','matches','seconds','html'), f'{key} 转换无效')
            paths=rule['paths']
            check(isinstance(paths,list) and 0<len(paths)<=16 and all(isinstance(p,str) and 0<len(p)<=256 for p in paths), f'{key} 路径无效')
            check(all(isinstance(rule.get(k,''),str) for k in ('separator','item','contains')) and isinstance(rule.get('oneOf',[]),list), f'{key} 参数错误')
    if fmt=='connector' and source['version']>=4:
        for key in source['catalogues']:
            menu=source['menus'][key]
            check(menu['label'] and (not menu.get('provider') or menu.get('periods')), '栏目配置错误')
        for section, keys in driver['required'].items():
            check(all(driver[section].get(k) for k in keys), f'{section} 依赖缺失')
    if 'methods' in source:
        methods = source['methods']
        check(fmt == 'json' and isinstance(methods, dict), 'methods 仅适用于 JSON 书源')
        for name, path in methods.items():
            check(name in ('detail', 'chapters', 'chapter'), '未知请求方法')
            token = '{chapter}' if name == 'chapter' else '{book}'
            check(isinstance(path, str) and token in path and path.startswith('/')
                  and not path.startswith('//') and not re.search(r'[{}#\\]', path.replace(token, '1')),
                  f'{name} 需要包含 {token} 的站内路径')
    if 'searchModes' in source:
        modes=source['searchModes']
        check(isinstance(modes,list) and 1<=len(modes)<=24, '搜索方式需要 1 至 24 项')
        seen=set()
        for mode in modes:
            key=mode['id']
            check(re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_-]{0,47}',key) and key not in seen, '搜索编号无效或重复')
            seen.add(key)
            check(0<len(mode['name'].strip())<=24 and 0<len(mode.get('hint','-').strip())<=100,'搜索名称或提示无效')
            if 'path' in mode:
                path=mode['path']
                check(path.startswith('/') and not path.startswith('//') and '{query}' in path, '搜索路径必须包含 {query} 且同源')
    for section in [source,*source.get('sections',[])]:
        filters=section.get('filters',[])
        check(isinstance(filters,list) and len(filters)<=12,'栏目筛选不可超过 12 项')
        seen=set()
        for item in filters:
            key=item['parameter']
            check(re.fullmatch(r'[A-Za-z][A-Za-z0-9_.-]{0,63}',key) and key not in seen,'筛选参数无效或重复')
            seen.add(key)
            options=item['options']
            check(0<len(item['name'].strip())<=48 and isinstance(options,dict) and 0<len(options)<=64 and
                  all(0<len(k.strip())<=128 and 0<len(v.strip())<=64 for k,v in options.items()), '筛选选项无效')
    if fmt != 'connector':
        check(source.get('catalog'), '缺少 catalog')
        check(not source.get('requiresLogin') or source.get('webAccount'), '缺少账户配置')
        if fmt == 'html':
            for field in ('books', 'bookLink', 'chapters', 'chapterLink', 'content'):
                check(source['selectors'].get(field), f'缺少 selectors.{field}')
        if 'webAccount' in source:
            for field in ('login', 'logout', 'profile', 'account'):
                check(source['webAccount'].get(field), f'缺少 webAccount.{field}')
        for action in source.get('actions', []):
            check(action.get('type') in ('link', 'epub') and action.get('name') and action.get('field'), '书籍操作配置无效')
    for feature, rule in source.get('htmlReviews', {}).items():
        check(fmt == 'html' and feature in ('reviews', 'chapterReviews') and feature not in source.get('community', {}), '网页评论类型错误或重复')
        check(isinstance(rule, dict) and rule.get('items') and rule.get('content'), '网页评论缺少列表或正文选择器')
        check(all(key in ('items','content','user','quote','timestamp','ready','composeAnchor','replyPrefix') and isinstance(value,str) and 0 < len(value.strip()) <= 256 for key,value in rule.items() if key != 'nativeForm'), '网页评论选择器无效')
        if 'nativeForm' in rule:
            forms = rule['nativeForm']
            check(isinstance(forms, dict) and forms and rule.get('user') and source.get('webAccount') and source['webAccount'].get('format','html') == 'html', '原生评论需要网页账户和作者')
            for action, config in forms.items():
                check(action in ('publish','reply') and isinstance(config,dict), '未知评论操作')
                required = {'form','editor','submit'}
                if action == 'reply':
                    check(rule.get('replyPrefix') and isinstance(config.get('attribute'),str) and re.fullmatch('data-[a-zA-Z0-9_-]+',config['attribute']), '回复需要编号和目标属性')
                    required.update(('trigger','attribute','target'))
                check(required <= set(config) <= required | {'mirror'} and all(isinstance(v,str) and 0 < len(v.strip()) <= 256 for v in config.values()), '表单字段无效')
        for key in ('composeAnchor','replyPrefix'):
            if key in rule:
                check(source.get('webAccount') and re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_-]{0,63}',rule[key]), '网页发表需要账户与有效锚点')
    for area in ('community', 'volumeCommunity'):
        for feature, config in source.get(area, {}).items():
            check(feature in ('reviews', 'chapterReviews', 'favorite'), f'未知互动功能 {feature}')
            if feature == 'favorite':
                check(config.get('add') and config.get('remove') and (config.get('status') or config.get('current')), '缺少收藏操作')
            else:
                check(config.get('list'), f'{feature} 缺少 list')
            for op in ('list', 'replies', 'reply', 'publish', 'status', 'add', 'remove', 'folders'):
                if op not in config:
                    continue
                rule = config[op]
                path = rule['path']
                check(re.fullmatch(r'/[^/?#\\][^?#\\]*', path) and '..' not in path, f'{feature}.{op} 路径无效')
                write = op in ('add', 'remove', 'publish', 'reply')
                if write:
                    check(fmt == 'connector' or source.get('webAccount'), f'{op} 需要 webAccount')
                allowed = ('POST', 'PUT', 'DELETE', 'PATCH') if write else ('GET',)
                check(rule.get('method', 'GET') in allowed, f'{feature}.{op} 请求方式不匹配')
                for field in ('body', 'query'):
                    check(isinstance(rule.get(field, {}), dict), f'{feature}.{op}.{field} 需要对象')


def build(root, verify):
    config = root / 'repository.json'
    name = json.loads(config.read_text(encoding='utf-8'))['name'] if config.exists() else '自定义书源'
    check(isinstance(name, str) and 0 < len(name.strip()) <= 100, '仓库名称无效')
    index = root / 'index.json'
    previous = {e['id']: e for e in json.loads(index.read_bytes())['extensions']} if index.exists() else {}
    entries, seen, output = [], set(), {}
    for driver in sorted((root / 'drivers').glob('*.json')):
        try:
            source = json.loads(driver.read_bytes())
            scripts = {script.stem: script.read_text(encoding='utf-8')
                       for script in sorted(driver.with_suffix('').glob('*.js'))}
            if scripts:
                check(source['format'] == 'connector', '声明式书源不执行脚本')
                source['driver']['scripts'] = scripts
            validate(source)
            manifest = root / 'sources' / driver.name
            payload = encode(source)
            check(len(payload) <= 256 * 1024, '书源描述超过 256 KiB')
            key = source['id']
            check(key not in seen, '重复的书源 ID')
            seen.add(key)
            digest = hashlib.sha256(payload).hexdigest()
            old = previous.get(key)
            if old:
                check(source['version'] > old['version'] or
                      (source['version'] == old['version'] and digest == old['sha256']), '配置变化后请提高 version')
            entries.append(dict(id=key, name=source['name'], version=source['version'],
                                manifest=manifest.relative_to(root).as_posix(), sha256=digest))
            output[manifest] = payload
        except (ValueError, TypeError, KeyError, AttributeError) as error:
            raise SystemExit(f'{driver.name}: {error}') from error
    check(0 < len(entries) <= 256, '仓库需要 1 至 256 个书源')
    output[index] = encode(dict(schema=1, name=name, extensions=entries))
    check(len(output[index]) <= 256 * 1024, '索引超过 256 KiB')
    for path, payload in output.items():
        if verify:
            check(path.is_file() and path.read_bytes() == payload, f'请重新生成 {path.name}')
        else:
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(payload)
    print(f'{name} · {len(entries)} 个书源校验通过')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true', help='仅校验，不写入文件')
    try:
        build(Path(__file__).resolve().parents[1], parser.parse_args().check)
    except ValueError as error:
        raise SystemExit(str(error)) from error
