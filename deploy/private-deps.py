"""Inspect installed production packages and the separate server dependency tree."""
import json, pathlib
root=pathlib.Path('/app')
bad={'@music163/ncm-cli','js-yaml','uglify-js','zod','image-size','timespan','jxLoader','build'}
found=[]
for path in (root/'node_modules').rglob('package.json'):
    name=json.loads(path.read_bytes()).get('name')
    if name in bad: found.append(name)
print('blocked root packages',sorted(found))
if found: raise SystemExit(1)
for path in ['node_modules/qrcode-generator/package.json','server/node_modules/zod/package.json',
             'server/dist/core/production-host.js','小手机.html','LICENSE','/ob/LICENSE','/ob/NOTICE.md']:
    if not (root/path).is_file(): raise SystemExit('missing '+path)
print('server zod',json.loads((root/'server/node_modules/zod/package.json').read_bytes())['version'])

# Root production code needs only the locked QR library. Reject unexpected
# transitive packages, even if a future CLI release changes their names.
installed=json.loads((root/'node_modules/.package-lock.json').read_bytes())['packages']
if set(installed)!={'node_modules/qrcode-generator'} or installed['node_modules/qrcode-generator']['version']!='1.4.4':
    raise SystemExit('Unexpected private root dependencies')
