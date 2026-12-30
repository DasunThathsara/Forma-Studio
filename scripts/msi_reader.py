"""Read local Windows Installer package tables without installing the package."""
import ctypes
from ctypes import wintypes

msi=ctypes.WinDLL('msi')
msi.MsiOpenDatabaseW.argtypes=[wintypes.LPCWSTR,wintypes.LPCWSTR,ctypes.POINTER(wintypes.UINT)]
msi.MsiDatabaseOpenViewW.argtypes=[wintypes.UINT,wintypes.LPCWSTR,ctypes.POINTER(wintypes.UINT)]
msi.MsiViewExecute.argtypes=[wintypes.UINT,wintypes.UINT]
msi.MsiViewFetch.argtypes=[wintypes.UINT,ctypes.POINTER(wintypes.UINT)]
msi.MsiRecordGetStringW.argtypes=[wintypes.UINT,wintypes.UINT,wintypes.LPWSTR,ctypes.POINTER(wintypes.DWORD)]
msi.MsiCloseHandle.argtypes=[wintypes.UINT]

def rows(package,sql,columns):
    database=wintypes.UINT();view=wintypes.UINT()
    status=msi.MsiOpenDatabaseW(str(package),None,ctypes.byref(database))
    if status:raise OSError(status,f'Cannot open SDK MSI: {package}')
    try:
        status=msi.MsiDatabaseOpenViewW(database,sql,ctypes.byref(view))
        if status:raise OSError(status,sql)
        status=msi.MsiViewExecute(view,0)
        if status:raise OSError(status,sql)
        result=[]
        while True:
            record=wintypes.UINT()
            status=msi.MsiViewFetch(view,ctypes.byref(record))
            if status==259:break
            if status:raise OSError(status,sql)
            try:
                values=[]
                for column in range(1,columns+1):
                    size=wintypes.DWORD(4096);buffer=ctypes.create_unicode_buffer(size.value)
                    status=msi.MsiRecordGetStringW(record,column,buffer,ctypes.byref(size))
                    if status:raise OSError(status,'Cannot read MSI field')
                    values.append(buffer.value)
                result.append(values)
            finally:msi.MsiCloseHandle(record)
        return result
    finally:
        if view.value:msi.MsiCloseHandle(view)
        msi.MsiCloseHandle(database)

def files(package):
    directories={key:(parent,name.split(':')[0].split('|')[-1]) for key,parent,name in rows(package,'SELECT Directory,Directory_Parent,DefaultDir FROM Directory',3)}
    components=dict(rows(package,'SELECT Component,Directory_ FROM Component',2))
    result=[]
    for key,name,component in rows(package,'SELECT File,FileName,Component_ FROM File',3):
        name=name.split('|')[-1];parts=[name];directory=components[component]
        while directory in directories:
            parent,part=directories[directory]
            if part!='.':parts.insert(0,part)
            directory=parent
        result.append({'id':key,'name':name,'path':'/'.join(parts)})
    return result

if __name__=='__main__':
    from pathlib import Path
    import json,sys
    tools=(Path(__file__).resolve().parent.parent/'.tools').resolve()
    cache=next((tools/'msvc-cache').glob('Win11SDK*'))
    query=sys.argv[1].lower() if len(sys.argv)>1 else 'winapifamily.h'
    matches=[]
    for package in cache.glob('*.msi'):
        try:
            for key,name,component in rows(package,'SELECT File,FileName,Component_ FROM File',3):
                if query in name.lower():matches.append({'package':package.name,'id':key,'name':name,'component':component})
        except OSError:continue
    print(json.dumps(matches))
