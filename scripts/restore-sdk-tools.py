"""Restore the x64 Windows resource tools from the verified SDK packages."""
import json
from pathlib import Path
from msi_reader import files

tools=(Path(__file__).resolve().parent.parent/'.tools').resolve()
cache=next((tools/'msvc-cache').glob('Win11SDK*'))
mapping=json.loads((tools/'sdk-headers.json').read_text(encoding='utf-8-sig'))
added=[]
for package in cache.glob('*.msi'):
    if 'Tools' not in package.name:continue
    for entry in files(package):
        if entry['name'].lower() not in {'rc.exe','rcdll.dll','mt.exe'}:continue
        relative=entry['path'];index=relative.lower().find('/bin/')
        if index<0 or '/x64/' not in relative.lower():continue
        item={'id':entry['id'],'relative':relative[index+1:]}
        mapping.append(item);added.append(item['relative'])
(tools/'sdk-headers.json').write_text(json.dumps(mapping),encoding='utf-8')
print('Resource tools mapped:',', '.join(added))
