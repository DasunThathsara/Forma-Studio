"""Restore SDK headers from verified SDK cabinets into a clean local layout."""
import json
from pathlib import Path
import shutil
import subprocess

root=Path(__file__).resolve().parent.parent
tools=(root/'.tools').resolve()
mapping=json.loads((tools/'sdk-headers.json').read_text(encoding='utf-8-sig'))
cache=next((tools/'msvc-cache').glob('Win11SDK*'))
destination=tools/'sdk-clean'
unpack=tools/'sdk-header-cabinets'
unpack.mkdir(exist_ok=True)
pending={m['id'].lower():m for m in mapping if not (destination/m['relative']).is_file()}
for cabinet in json.loads((tools/'sdk-needed.json').read_text(encoding='utf-8-sig')):
    if not pending:break
    if not cabinet.endswith('.cab'):continue
    listing=subprocess.run(['expand.exe','-D',str(cache/cabinet)],capture_output=True,text=True,check=True).stdout.lower()
    found=[key for key in pending if key in listing]
    if not found:continue
    subprocess.run(['expand.exe',str(cache/cabinet),'-F:*',str(unpack)],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,check=True)
    for key in found:
        item=pending.pop(key)
        target=destination/item['relative']
        if not target.resolve().is_relative_to(destination.resolve()):raise RuntimeError('Invalid SDK header destination')
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(unpack/item['id'],target)
    if not pending:break
if pending:raise RuntimeError(f'{len(pending)} headers were not located in the verified cabinets')
print(f'Restored {len(mapping)} SDK header files.')
