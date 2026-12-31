"""Restore x64 SDK base import libraries from the existing verified SDK cache."""
from pathlib import Path
import shutil
import subprocess
from msi_reader import files, rows

tools = (Path(__file__).resolve().parent.parent / '.tools').resolve()
cache = next((tools / 'msvc-cache').glob('Win11SDK*'))
destination = tools / 'sdk-extra-libs'
unpack = tools / 'sdk-base-lib-cabinets'
unpack.mkdir(exist_ok=True)
restored = 0
for package in cache.glob('*.msi'):
    if package.name != 'Windows SDK for Windows Store Apps Libs-x86_en-us.msi':
        continue
    sequences = dict(rows(package, 'SELECT File,Sequence FROM File', 2))
    media = sorted((int(sequence), cabinet) for sequence, cabinet in rows(package, 'SELECT LastSequence,Cabinet FROM Media', 2))
    pending = []
    for item in files(package):
        relative = item['path'].lower()
        if '/um/x64/' not in relative or not relative.endswith('.lib'):
            continue
        target = destination / item['name']
        if target.exists():
            continue
        sequence = int(sequences[item['id']])
        cabinet = next(cab for end, cab in media if sequence <= end)
        pending.append((item, cabinet, target))
    for cabinet in sorted({cab for _, cab, _ in pending}):
        subprocess.run(['expand.exe', str(cache / cabinet), '-F:*', str(unpack)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=True)
    for item, _, target in pending:
        shutil.copyfile(unpack / item['id'], target)
        restored += 1
print(f'Restored {restored} Windows x64 SDK base libraries.')
