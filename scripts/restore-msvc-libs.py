"""Restore shared CRT import/compatibility libraries from Microsoft's manifest."""
import hashlib,json,urllib.request,urllib.parse,zipfile
from pathlib import Path

tools=(Path(__file__).resolve().parent.parent/'.tools').resolve()
manifest=json.loads((tools/'vs-manifest.json').read_text())
destination=tools/'sdk-extra-libs'
for suffix in ['Store','OneCore.Desktop','OneCore.Store']:
    package=next((p for p in manifest['packages'] if p['id']==f'Microsoft.VC.14.44.17.14.CRT.x64.{suffix}.base'),None)
    if not package:continue
    payload=package['payloads'][0];archive=tools/f'msvc-crt-{suffix}.vsix'
    if not archive.exists():urllib.request.urlretrieve(payload['url'],archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest().lower()!=payload['sha256'].lower():raise RuntimeError('Microsoft CRT checksum mismatch')
    with zipfile.ZipFile(archive) as z:
        count=0
        for item in z.namelist():
            name=urllib.parse.unquote(item).replace('\\','/')
            if '/lib/x64/' not in name.lower() or not name.lower().endswith('.lib') or '/enclave/' in name.lower():continue
            target=destination/Path(name).name
            if not target.exists():target.write_bytes(z.read(item));count+=1
        print(f'Restored {count} additional runtime libraries from {suffix}.',flush=True)
    if (destination/'legacy_stdio_definitions.lib').exists():break
if not (destination/'legacy_stdio_definitions.lib').exists():raise RuntimeError('SDK is still missing legacy_stdio_definitions.lib')
