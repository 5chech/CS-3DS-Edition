"""train.py <prepared folder built with CZ_PGO=generate>
Plays ordinary bot matches on several maps in the two test emulators, with sound mixing on, and
puts what the game recorded into native/pgo/ for later builds to use. Nothing from the game's
files goes in there: only counts of how often each branch of the code ran."""
import pathlib, shutil, subprocess, sys, concurrent.futures as futures
root = pathlib.Path(__file__).resolve().parents[2]
prep = pathlib.Path(sys.argv[1]).resolve()
emus = [root / 'build/startup-fast-fixture', root / 'build/startup-fast-fixture-b']
maps = [['de_dust2', 'cs_office', 'de_nuke', 'de_aztec'], ['de_piranesi', 'cs_italy', 'de_inferno', 'cs_assault']]
tool = 'C:/devkitPro/devkitARM/bin/arm-none-eabi-gcov-tool.exe'


def run(side):
    emu = emus[side]
    cz = emu / 'user/sdmc/3ds/cz3ds'
    shutil.rmtree(cz / 'pgo', ignore_errors=True)
    (cz / 'pgo').mkdir()
    mixer = cz / 'runtime/cstrike/cz-mapcheck-mixer.flag'
    mixer.touch()
    try:
        for m in maps[side]:
            done = subprocess.run([sys.executable, str(root / 'tools/profile-fight/stress-fps.py'), str(emu), str(prep),
                                   m, str(root / 'build' / f'pgo-{m}'), 'nobench', 'follow', 'fps=60'],
                                  cwd=root, capture_output=True, text=True, timeout=400)
            print(m, (done.stdout or done.stderr).strip().splitlines()[-1:], flush=True)
    finally:
        mixer.unlink(missing_ok=True)
    for f in list((cz / 'pgo').glob('*.gcda')):   # A#B#name.gcda is A/B/name.gcda
        nested = cz / 'pgo' / pathlib.Path(*f.name.split('#'))
        nested.parent.mkdir(parents=True, exist_ok=True)
        f.replace(nested)
    return cz / 'pgo'


with futures.ThreadPoolExecutor(2) as pool:
    folders = list(pool.map(run, (0, 1)))
out = root / 'native/pgo'
shutil.rmtree(out, ignore_errors=True)
merged = root / 'build/pgo-merged'
shutil.rmtree(merged, ignore_errors=True)
subprocess.run([tool, 'merge', str(folders[0]), str(folders[1]), '-o', str(merged)], check=True)
shutil.copytree(merged, out)
files = list(out.rglob('*.gcda'))
print(len(files), 'recordings,', sum(f.stat().st_size for f in files) // 1024, 'KB in', out)
