"""Restore shared Win32 SDK headers used by the C++ build dependencies."""
import json
from pathlib import Path
from msi_reader import rows

tools=(Path(__file__).resolve().parent.parent/'.tools').resolve()
cache=next((tools/'msvc-cache').glob('Win11SDK*'))
package=cache/'Windows SDK for Windows Store Apps Headers OnecoreUap-x86_en-us.msi'
directories={key:(parent,name.split(':')[0].split('|')[-1]) for key,parent,name in rows(package,'SELECT Directory,Directory_Parent,DefaultDir FROM Directory',3)}
components=dict(rows(package,'SELECT Component,Directory_ FROM Component',2))
mapping=json.loads((tools/'sdk-headers.json').read_text(encoding='utf-8-sig'))
added=0
for key,name,component in rows(package,'SELECT File,FileName,Component_ FROM File',3):
    name=name.split('|')[-1]
    if not name.lower().endswith(('.h','.hpp','.inc','.idl')):continue
    parts=[name];directory=components[component]
    while directory in directories:
        parent,part=directories[directory]
        if part!='.':parts.insert(0,part)
        directory=parent
    relative='/'.join(parts)
    if '/Include/' not in relative:continue
    relative=relative[relative.index('/Include/')+1:]
    mapping.append({'id':key,'relative':relative});added+=1
(tools/'sdk-headers.json').write_text(json.dumps(mapping),encoding='utf-8')
needed=set(json.loads((tools/'sdk-needed.json').read_text(encoding='utf-8-sig')))
needed.add(package.name)
needed.update(cabinet for cabinet, in rows(package,'SELECT Cabinet FROM Media',1) if cabinet and not cabinet.startswith('#'))
(tools/'sdk-needed.json').write_text(json.dumps(sorted(needed)),encoding='utf-8')
print(f'Added {added} shared SDK header records.')
