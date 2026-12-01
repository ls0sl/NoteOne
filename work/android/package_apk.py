from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile


def normalize(directory, *libraries):
    root = Path(directory)
    root.mkdir(parents=True, exist_ok=True)
    for library in map(Path, libraries):
        with ZipFile(library) as source, ZipFile(root / library.name, 'w', ZIP_DEFLATED) as target:
            for entry in source.infolist():
                name = entry.filename
                if entry.is_dir() or name.startswith('META-INF/versions/') or name == 'module-info.class':
                    continue
                target.writestr(name, source.read(entry))


def package(resources, output, dex_dir, *libraries):
    dex_files = sorted(Path(dex_dir).glob('classes*.dex'))
    if not dex_files:
        raise RuntimeError('D8 did not produce any bytecode')
    with ZipFile(resources) as source, ZipFile(output, 'w') as target:
        for entry in source.infolist():
            target.writestr(entry.filename, source.read(entry), compress_type=entry.compress_type)
        for dex in dex_files:
            target.write(dex, dex.name, compress_type=ZIP_DEFLATED)
        seen = set(target.namelist())
        for library in map(Path, libraries):
            with ZipFile(library) as jar:
                for entry in jar.infolist():
                    name = entry.filename
                    if entry.is_dir() or name.endswith('.class'):
                        continue
                    leaf = Path(name).name
                    if leaf.upper().startswith(('LICENSE', 'NOTICE', 'COPYING', 'ABOUT')) or name.startswith('about_files/'):
                        name = 'assets/journal-licenses/' + library.stem + '/' + name
                    elif name.startswith('META-INF/') and not name.startswith('META-INF/services/'):
                        continue
                    if name not in seen:
                        target.writestr(name, jar.read(entry), compress_type=ZIP_DEFLATED)
                        seen.add(name)


if __name__ == '__main__':
    if sys.argv[1] == '--java-deps':
        normalize(*sys.argv[2:])
    else:
        package(*sys.argv[1:])
