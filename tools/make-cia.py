"""Builds the installable .cia from a compiled tree. It carries the project's own files only;
the player adds their Counter-Strike folders on the card.

Usage: python tools/make-cia.py <compiled tree> <output folder>
Needs build/tools/makerom-0.19.0/x/makerom.exe (3DSGuy/Project_CTR releases) and build/release-assets/.
"""
import hashlib, pathlib, re, shutil, subprocess, sys, tempfile

root = pathlib.Path(__file__).resolve().parent.parent
tree = pathlib.Path(sys.argv[1]).resolve() / 'Xash3DS'
out = pathlib.Path(sys.argv[2]).resolve()
version = re.search(r'CZ_RELEASE_VERSION "([^"]+)"', (root / 'native/cstrike/cz_update_version.h').read_text()).group(1)
major, minor, micro = map(int, version.split('-')[0].split('.'))
work = pathlib.Path(tempfile.mkdtemp(prefix='cia-', dir=root / 'build'))
(work / 'romfs').mkdir()
for source, name in (('cs-generated-nav.pak', 'cs-generated-nav.pak'), ('cs-menu-art.bin', 'cs-menu-art.bin'),
                     ('3ds-edition.bmp', '3ds-edition.bmp')):
    shutil.copy(root / 'build/release-assets' / source, work / 'romfs' / name)
shutil.copy(root / 'native/cstrike/cia.rsf', work / 'cia.rsf')
subprocess.run([sys.executable, 'tools/make-banner.py', str(tree / 'banner.bnr'), str(work / 'banner.bnr')], cwd=root, check=True)
out.mkdir(parents=True, exist_ok=True)
cia = out / f'CS-3DS-Edition-{version}.cia'
subprocess.run([str(root / 'build/tools/makerom-0.19.0/x/makerom.exe'), '-f', 'cia', '-o', str(cia),
                '-elf', str(tree / 'cs3ds.elf'), '-rsf', 'cia.rsf', '-icon', str(tree / 'cs3ds.smdh'),
                '-banner', 'banner.bnr', '-exefslogo', '-target', 't',
                '-major', str(major), '-minor', str(minor), '-micro', str(micro)], cwd=work, check=True)
print(cia, cia.stat().st_size, hashlib.sha256(cia.read_bytes()).hexdigest())
