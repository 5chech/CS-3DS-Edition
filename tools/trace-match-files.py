"""List the files and folders the game opens during a bot match, after loading.

usage: trace-match-files.py <emulator-dir-in-build> <3dsx> <prepared-dir> <map> <out.json> [seconds] [bots]

Every entry is SD card work during play (about 76 ms per open on the tested New
3DS), so any of them can show as a hitch. Uses Azahar's GDB stub.
"""
import json, pathlib, queue, re, subprocess, sys, threading, time

emu, exe, prepared = (pathlib.Path(a).resolve() for a in sys.argv[1:4])
map_name, out = sys.argv[4], pathlib.Path(sys.argv[5])
seconds = int(sys.argv[6]) if len(sys.argv) > 6 else 200
bots = int(sys.argv[7]) if len(sys.argv) > 7 else 9
sd = emu / "user/sdmc/3ds/cz3ds"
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


def wait(prefix, limit=30):
    end = time.time() + limit
    while time.time() < end:
        try:
            line = lines.get(timeout=max(0.01, end - time.time()))
        except queue.Empty:
            break
        if line.startswith(prefix):
            return line
    raise TimeoutError(prefix)


def value(expression):
    send(f"-data-evaluate-expression {expression}")
    match = re.search(r'value="(.*)"$', wait("^"))
    return match[1] if match else ""


try:
    config.write_bytes(text.encode("utf-8"))
    if made_flag:
        flag.write_text("")
    half = (bots + 1) // 2
    script.write_text("\n".join([
        "wait", "wait", "set cz_lan_match 0", "set cz_test_match 1", "set cz_bot_match 1",
        'alias cz_pause "wait;wait;wait;wait;wait"',
        'alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"',
        'alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1;cz_settle;cz_settle;cz_settle;+attack;cz_settle;-attack;+forward;cz_settle;cz_settle;-forward;+attack;cz_settle;-attack"',
        f"maxplayers {bots + 1};latch;set cz_bot_count {bots};set cz_fill_bots 1;set cz_team_target {half}",
        f"map {map_name}", ""]))
    existing = {p.name for p in sd.glob("engine-*-0.log")}
    emulator = subprocess.Popen([str(emu / "azahar.exe"), str(exe)], cwd=emu)
    time.sleep(4)
    gdb = subprocess.Popen(
        ["C:/devkitPro/devkitARM/bin/arm-none-eabi-gdb.exe", "-nx", "-q", "--interpreter=mi2",
         str(prepared / "Xash3DS/cz3ds.elf")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
    threading.Thread(target=lambda: [lines.put(l.rstrip()) for l in gdb.stdout], daemon=True).start()
    send("-gdb-set mi-async on")
    send("-gdb-set remotetimeout 15")
    send(f"-target-select remote 127.0.0.1:{port}")
    wait("^connected", 60)
    send("-exec-continue")
    wait("^running")
    deadline = time.time() + 600
    while True:                    # the match is playable at ui_ready context=1
        log = next((p for p in sd.glob("engine-*-0.log") if p.name not in existing), None)
        if log and "phase=ui_ready context=1" in log.read_text(errors="replace"):
            break
        assert time.time() < deadline, "map did not finish loading"
        time.sleep(1)
    send("-exec-interrupt --all")
    wait("*stopped")
    for name in ("*__wrap__open_r", "*opendir"):
        send(f"-break-insert {name}")
        wait("^done")
    send("-exec-continue --all")
    wait("^running")

    events, start = [], time.time()
    while time.time() - start < seconds:
        try:
            stop = wait("*stopped", max(1, seconds - (time.time() - start)))
        except TimeoutError:
            break
        directory = 'func="opendir"' in stop
        path = value("(char*)$r0" if directory else "(char*)$r1")
        send("-stack-list-frames 0 12")
        frames = re.findall(r'func="([^"]+)"', wait("^"))
        path = re.sub(r'^0x[0-9a-f]+ (<[^>]*> )?', "", path).replace('\\"', "").strip('"')
        events.append(dict(at=round(time.time() - start, 1), kind="folder" if directory else "file",
                           path=path.split("cz3ds/runtime/")[-1], stack=frames[:12]))
        send("-exec-continue --all")
        wait("^running")
    out.write_text(json.dumps(events, indent=1))
    print(f"{len(events)} opens in {seconds}s of play -> {out}")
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
