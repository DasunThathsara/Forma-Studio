"""Development utility: extract a minimal Windows x64 SDK into project tools.

Uses the inspected vsdownload.py helper staged by the developer. All downloads
retain the SHA-256 checks from Microsoft's manifest. No system installation.
"""
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
tools = (root / '.tools').resolve()
sys.path.insert(0,str(tools))
import vsdownload as helper

def main():
    libs_only = '--libs-only' in sys.argv
    parser = helper.getArgsParser()
    arguments = ['--major', '17', '--architecture', 'x64', '--with-default', 'no', '--with-sdk', 'yes', '--accept-license', '--dest', str(tools / 'msvc'), '--cache', str(tools / 'msvc-cache'), 'Microsoft.VC.14.44.17.14.Tools.HostX64.TargetX64.base', 'Microsoft.VC.14.44.17.14.CRT.x64.Desktop.base', 'Microsoft.VC.14.44.17.14.CRT.Headers.base']
    manifest_path = tools / 'vs-manifest.json'
    if manifest_path.exists():
        arguments.extend(['--manifest', str(manifest_path)])
    args = parser.parse_args(arguments)
    args.host_arch = 'x64'
    manifest = helper.getManifest(args)
    manifest_path.write_text(json.dumps(manifest), encoding='utf-8')
    packages = helper.getPackages(manifest, 'x64', 'en')
    helper.setPackageSelection(args, packages)
    helper.lowercaseIgnores(args)
    selected = helper.getSelectedPackages(packages, args)
    needed = set(json.loads((tools / ('sdk-libs-needed.json' if libs_only else 'sdk-needed.json')).read_text(encoding='utf-8-sig')))
    if libs_only:
        selected = [package for package in selected if package['id'].startswith('Win11SDK')]
    for package in selected:
        if package['id'].startswith('Win11SDK'):
            package['payloads'] = [payload for payload in package['payloads'] if helper.getPayloadName(payload) in needed]
            found = {helper.getPayloadName(p) for p in package['payloads']}
            if needed - found:
                raise RuntimeError(f'Manifest is missing selected SDK payloads: {needed - found}')
    print('Selected minimal compiler/SDK download: %.1f MB' % (helper.sumDownloadSize(selected) / 1048576), flush=True)
    helper.downloadPackages(selected, str(tools / 'msvc-cache'))
    destination = tools / 'msvc'
    unpack = destination / ('unpack-libs' if libs_only else 'unpack')
    helper.extractPackages(selected, str(tools / 'msvc-cache'), str(unpack))
    helper.moveVCSDK(str(unpack), str(destination))
    print('Portable Windows compiler and SDK ready.', flush=True)

if __name__ == '__main__':
    main()
