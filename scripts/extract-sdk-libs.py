"""Extract SDK import libraries from the verified local cabinet files."""
import json
from pathlib import Path
import shutil
import subprocess

root=Path(__file__).resolve().parent.parent
tools=(root/'.tools').resolve()
raw_mapping=json.loads((tools/'sdk-desktop-libs.json').read_text(encoding='utf-8-sig'))
mapping=[entry for group in raw_mapping for entry in (group if isinstance(group,list) else group.get('value',[group]))]
cache=next((tools/'msvc-cache').glob('Win11SDK*'))
destination=tools/'sdk-extra-libs'
destination.mkdir(exist_ok=True)
unpack=tools/'sdk-lib-cabinets'
unpack.mkdir(exist_ok=True)
for cabinet in sorted({m['cab'] for m in mapping}):
    if any(not (unpack/m['id']).exists() for m in mapping if m['cab']==cabinet):
        subprocess.run(['expand.exe',str(cache/cabinet),'-F:*',str(unpack)],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,check=True)
missing=[m for m in mapping if not (unpack/m['id']).exists()]
if missing:
    candidates=[name for name in json.loads((tools/'sdk-needed.json').read_text(encoding='utf-8-sig')) if name.endswith('.cab')]
    for cabinet in candidates:
        listing=subprocess.run(['expand.exe','-D',str(cache/cabinet)],capture_output=True,text=True,check=True).stdout.lower()
        matched=[item for item in missing if item['id'].lower() in listing]
        if matched:
            subprocess.run(['expand.exe',str(cache/cabinet),'-F:*',str(unpack)],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,check=True)
            for item in matched:item['cab']=cabinet
            missing=[item for item in missing if item not in matched]
        if not missing:break
(tools/'sdk-desktop-libs.json').write_text(json.dumps(mapping),encoding='utf-8')
for item in mapping:
    source=unpack/item['id']
    if not source.exists():
        raise RuntimeError(f"SDK cabinet is missing {item['name']}")
    shutil.copyfile(source,destination/item['name'])
print(f'Prepared {len(mapping)} Windows x64 desktop import libraries.')
