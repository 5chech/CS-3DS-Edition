"""Sample the emulated CPU during a map load and report where it spends time.

usage: profile-map-load.py <emulator-dir-in-build> <3dsx> <prepared-dir> <map> <out.json> [bots]

Uses Azahar's GDB stub. Shares are CPU samples, not hardware time: the virtual SD
card is far faster than a real one, and caches and the GPU are not modelled.
"""
import collections, json, pathlib, queue, re, subprocess, sys, threading, time

emu, exe, prepared = (pathlib.Path(a).resolve() for a in sys.argv[1:4])
map_name, out = sys.argv[4], pathlib.Path(sys.argv[5])
bots = int(sys.argv[6]) if len(sys.argv) > 6 else 9
sd = emu / "user/sdmc/3ds/cs3ds"
config = emu / "user/config/qt-config.ini"
script = sd / "runtime/cstrike/userconfig.d/mapcheck.cfg"
flag = sd / "runtime/cstrike/cz-test-mode.flag"
port = 24701
assert (pathlib.Path("build").resolve() in emu.parents), "use a disposable emulator inside build"

saved_config = config.read_bytes()
saved_script = script.read_bytes() if script.exists() else None
made_flag = not flag.exists()
text = saved_config.decode("utf-8", "replace")
for key, value in (("use_gdbstub", "true"), ("gdbstub_port", str(port)), ("frame_limit", "100")):
    text = re.sub(rf"(?m)^{key}=.*$", f"{key}={value}", text)
    text = re.sub(rf"(?m)^{key}\\default=.*$", lambda m: f"{key}\\default=false", text)

emulator = gdb = None
lines = queue.Queue()


def send(command):
    gdb.stdin.write(command + "\n")
    gdb.stdin.flush()


def wait(prefix, seconds=30):
    end = time.time() + seconds
    while time.time() < end:
        try:
            line = lines.get(timeout=max(0.01, end - time.time()))
        except queue.Empty:
            break
        if line.startswith(prefix):
            return line
    raise TimeoutError(prefix)


try:
    config.write_bytes(text.encode("utf-8"))
    if made_flag:
        flag.write_text("")
    half = (bots + 1) // 2
    script.write_text("\n".join([
        "wait", "wait", "set cz_lan_match 0", "set cz_test_match 1", "set cz_bot_match 1",
        f"maxplayers {bots + 1};latch;set cz_bot_count {bots};set cz_fill_bots 1;set cz_team_target {half}",
        f"map {map_name}", ""]))
    before = {p.name for p in sd.glob("engine-*-0.log")}
    emulator = subprocess.Popen([str(emu / "azahar.exe"), str(exe)], cwd=emu)
    time.sleep(4)
    gdb = subprocess.Popen(
        ["C:/devkitPro/devkitARM/bin/arm-none-eabi-gdb.exe", "-nx", "-q", "--interpreter=mi2",
         str(prepared / "Xash3DS/cs3ds.elf")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
    threading.Thread(target=lambda: [lines.put(l.rstrip()) for l in gdb.stdout], daemon=True).start()
    send("-gdb-set mi-async on")
    send("-gdb-set remotetimeout 15")
    send(f"-target-select remote 127.0.0.1:{port}")
    wait("^connected", 60)
    send("-exec-continue")
    wait("^running")

    samples, log, start, done = [], None, None, None
    deadline = time.time() + 900
    while time.time() < deadline and done is None:
        time.sleep(0.12)
        if log is None:
            log = next((p for p in sd.glob("engine-*-0.log") if p.name not in before), None)
            continue
        phases = log.read_text(errors="replace")
        begun = re.search(r"time_ms=(\d+) phase=map_begin", phases)
        if not begun:
            continue
        ready = re.search(r"time_ms=(\d+) phase=ui_ready context=1", phases)
        if ready:
            done = (int(ready[1]) - int(begun[1])) / 1000
            break
        last = re.findall(r"phase=(?!memory|studio|brush|heartbeat|file_input)(\w+)", phases)[-1]
        send("-exec-interrupt --all")
        wait("*stopped")
        send("-stack-list-frames --thread 1 0 14")
        answer = wait("^")
        names = re.findall(r'func="([^"]+)"', answer)
        if names:
            samples.append((last, names))
        send("-exec-continue --all")
        wait("^running")

    leaf = collections.Counter(s[1][0] for s in samples)
    inclusive = collections.Counter(f for s in samples for f in set(s[1]))
    stages = collections.Counter(s[0] for s in samples)
    by_stage = {stage: collections.Counter(s[1][0] for s in samples if s[0] == stage).most_common(8)
                for stage in stages}
    out.write_text(json.dumps(dict(map=map_name, emulated_load_s=done, samples=len(samples),
        stages=stages.most_common(), leaf=leaf.most_common(40), inclusive=inclusive.most_common(60),
        by_stage=by_stage, stacks=[s[1][:8] for s in samples]), indent=1))
    print(f"load {done}s, {len(samples)} samples -> {out}")
finally:
    if gdb:
        gdb.kill()
    if emulator:
        emulator.kill()
        emulator.wait()
    config.write_bytes(saved_config)
    if saved_script is None:
        script.unlink(missing_ok=True)
    else:
        script.write_bytes(saved_script)
    if made_flag:
        flag.unlink(missing_ok=True)
