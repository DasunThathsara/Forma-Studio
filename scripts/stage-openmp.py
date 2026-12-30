"""Stage the Microsoft runtime required by the portable ImageMagick build.

Development helper using the previously downloaded official VS manifest.
"""
import hashlib
import json
from pathlib import Path
import urllib.request
import zipfile

root=Path(__file__).resolve().parent.parent
tools=(root/'.tools').resolve()
manifest=json.loads((tools/'vs-manifest.json').read_text())
package=next(p for p in manifest['packages'] if p['id']=='Microsoft.VC.14.44.17.14.CRT.Redist.X64.base')
payload=package['payloads'][0]
archive=tools/'vc-redist-x64.vsix'
if not archive.exists() or hashlib.sha256(archive.read_bytes()).hexdigest().lower()!=payload['sha256'].lower():
    urllib.request.urlretrieve(payload['url'],archive)
if hashlib.sha256(archive.read_bytes()).hexdigest().lower()!=payload['sha256'].lower():
    raise RuntimeError('Microsoft runtime checksum mismatch')
destination=tools/'imagemagick'
with zipfile.ZipFile(archive) as z:
    all_dlls=[name for name in z.namelist() if name.lower().endswith('.dll') and '/x64/' in name.lower()]
    dlls=[name for name in all_dlls if Path(name).name.lower()=='vcomp140.dll']
    for name in all_dlls:
        stale=destination/Path(name).name
        if name not in dlls and stale.exists():
            stale.unlink()
    for name in dlls:
        (destination/Path(name).name).write_bytes(z.read(name))
    print('Microsoft runtime DLLs staged:',', '.join(Path(name).name for name in dlls))
    if not (destination/'vcomp140.dll').exists():
        raise RuntimeError('OpenMP runtime is not present in the selected Microsoft distribution')
    (tools/'vc-runtime-provenance.txt').write_text(f"Microsoft VC++ runtime\nPackage: {package['id']}\nVersion: {package['version']}\nURL: {payload['url']}\nSHA-256: {payload['sha256']}\n",encoding='utf-8')
