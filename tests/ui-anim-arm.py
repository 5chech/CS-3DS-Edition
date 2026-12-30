"""Drive the linked lower-screen animations with a set clock and save what they draw."""
import struct
import subprocess
import sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *

elf = Path(sys.argv[1]) / "Xash3DS/cs3ds.elf"
prefix = "C:/devkitPro/devkitARM/bin/arm-none-eabi-"
symbols = {}
for row in subprocess.check_output([prefix + "nm.exe", "-n", elf], text=True).splitlines():
    f = row.split()
    if len(f) == 3:
        symbols[f[2]] = int(f[0], 16)
cpu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
cpu.reg_write(UC_ARM_REG_C1_C0_2, 0xf00000)
cpu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
data = elf.read_bytes()
ph = struct.unpack_from("<I", data, 28)[0]
step, count = struct.unpack_from("<HH", data, 42)
for i in range(count):
    kind, off, addr, _, size, memsize, _, _ = struct.unpack_from("<8I", data, ph + i * step)
    if kind == 1:
        cpu.mem_map(addr, (memsize + 4095) & ~4095)
        cpu.mem_write(addr, data[off:off + size])
base = 0x4000000
cpu.mem_map(base, 0x1000000)
stack, end, fb = base + 0xff0000, base + 0xfff000, base + 0x400000
scratch = base + 4096
regs = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3]


def r(n):
    return cpu.reg_read(regs[n])


def get(addr):
    return int.from_bytes(cpu.mem_read(addr, 4), "little")


def put(addr, v):
    cpu.mem_write(addr, struct.pack("<I", v))


def string(addr):
    out = bytearray()
    while cpu.mem_read(addr + len(out), 1) != b"\0":
        out.extend(cpu.mem_read(addr + len(out), 1))
    return out.decode()


def text(s):
    cpu.mem_write(scratch, s.encode() + b"\0")
    return scratch


def hook(name, fn):
    if name not in symbols:  # inlined away in this build
        return

    def handler(vm, addr, size, user):
        vm.reg_write(UC_ARM_REG_R0, fn() or 0)
        vm.reg_write(UC_ARM_REG_PC, vm.reg_read(UC_ARM_REG_LR))
    cpu.hook_add(UC_HOOK_CODE, handler, begin=symbols[name], end=symbols[name])


def call(name, *args):
    for reg, v in zip(regs, args):
        cpu.reg_write(reg, v)
    cpu.reg_write(UC_ARM_REG_SP, stack)
    cpu.reg_write(UC_ARM_REG_LR, end)
    cpu.emu_start(symbols[name], end, count=60_000_000)
    assert cpu.reg_read(UC_ARM_REG_PC) == end, name
    return cpu.reg_read(UC_ARM_REG_R0)


clock = [100.0]


def now():
    cpu.reg_write(UC_ARM_REG_D0, struct.unpack("<Q", struct.pack("<d", clock[0]))[0])


cvars = {}


def set_cvar():
    cvars[string(r(0))] = struct.unpack("<f", struct.pack("<I", cpu.reg_read(UC_ARM_REG_S0)))[0]


hook("APT_CheckNew3DS", lambda: cpu.mem_write(r(0), b"\1"))  # a New 3DS, without asking the system
hook("Sys_DoubleTime", now)
hook("gfxGetFramebuffer", lambda: fb)
vblanks = [0]


def vblank():
    vblanks[0] += 1
    clock[0] += 1 / 60


hook("gspWaitForEvent", vblank)
for name in ("gspIsPresentPending", "GSPGPU_FlushDataCache", "gfxScreenSwapBuffers",
             "CZDiag_Log", "FS_FileExists", "fopen", "CZNavBatchLabel", "Host_WriteConfig",
             "gspLcdInit", "gspLcdExit", "CZIO_Report"):
    hook(name, lambda: 0)
hook("Cvar_VariableInteger", lambda: int(cvars.get(string(r(0)), 0)))
hook("Cvar_SetFloat", set_cvar)
commands = []
hook("Cbuf_AddText", lambda: commands.append(string(r(0))))
for name in ("NET_CZDisable", "CZIO_Start", "CZLAN_Cancel", "CZLAN_Leaving", "CZCS_MatchUnsaved", "pglFinishPresent"):
    hook(name, lambda: 0)
hook("__syscall_getreent", lambda: symbols["_impure_data"])


def screen():
    return bytes(cpu.mem_read(fb, 320 * 240 * 2))


def pixel(shot, x, y):
    return shot[2 * (x * 240 + 239 - y):2 * (x * 240 + 239 - y) + 2]


def same(a, b, x0, y0, x1, y1):
    """The rectangle [x0,x1) x [y0,y1) is identical in both pictures."""
    return all(a[2 * (x * 240 + 240 - y1):2 * (x * 240 + 240 - y0)] ==
               b[2 * (x * 240 + 240 - y1):2 * (x * 240 + 240 - y0)] for x in range(x0, x1))


def present():
    call("CZUI_Present", 0, 0)
    return screen()


shots = []


def keep(label, shot):
    shots.append((label, shot))


def touch(x, y, release=False):
    """One tap, followed from the picture before it to the settled one."""
    assert call("CZUI_PanelTouch", x, y) == 1, (x, y)
    if release:
        call("CZUI_PanelRelease")


def wait(seconds):
    """Frames go by as on the console: a jump of the clock would count as a hitch."""
    end_at = clock[0] + seconds
    while clock[0] < end_at - 1e-9:
        clock[0] = min(clock[0] + 1 / 60, end_at)
        if call("CZUI_Dirty"):
            present()


def settle():
    if call("CZUI_Dirty"):
        present()
    wait(1.0)
    assert not call("CZUI_Dirty"), "never settles"


def run(label, at):
    """Frames at the given seconds after the change, then the settled picture."""
    start = clock[0]
    frames = [present()]
    for t in at:
        wait(start + t - clock[0])
        frames.append(screen())
    wait(start + 1.0 - clock[0])
    final = screen()
    assert not call("CZUI_Dirty"), label + " never settles"
    wait(1.0)
    for i, frame in enumerate(frames):
        keep("%s %d" % (label, i), frame)
    keep(label + " end", final)
    return frames, final


call("CZUI_SetContext", 0)
home = present()
assert not call("CZUI_Dirty"), "the first picture needs no animation"
clock[0] += 1

# Forward: the new page slides in from the right at once, with no dim on the button first.
touch(160, 90)
(dim, mid), games = run("play", [0.09])
assert mid != home and mid != games

# Back: the previous page comes in from the left.
touch(280, 16)
(dim, mid), again = run("back", [0.09])
assert again == home

# A page slide is drawn on every display frame: about a quarter second forward, more going back.
def moving_frames():
    seen = 0
    for _ in range(40):
        clock[0] += 1 / 60
        if call("CZUI_Dirty"):
            present()
            seen += 1
    return seen


touch(160, 90)
present()
forward = moving_frames()
touch(280, 16)
present()
backward = moving_frames()
assert forward >= 11 and backward >= forward + 2, (forward, backward)

# With animations off a tap shows the new page at once, and nothing more is drawn.
animations = [0]
hook("CZCS_Animations", lambda: animations[0])
assert "CZCS_Animations" in symbols
touch(160, 90)
first = present()
assert not call("CZUI_Dirty") and first == games, "instant"
keep("still-play", first)
touch(280, 16)
assert present() == home and not call("CZUI_Dirty")
animations[0] = 1


def stacked(shot, under, top):
    """One page lies on the other: under it to the left of an edge, the top page's left part after."""
    for edge in range(1, 320):
        if same(shot, under, 0, 0, edge, 240) and shot[edge * 480:] == top[:(320 - edge) * 480]:
            return edge
    return 0


assert stacked(mid, home, games), "Back draws the page off to the right over the one that stays put"

# Into Settings, then across a tab: title and tabs hold still while the page glides.
touch(240, 16, release=True)
(_,), display = run("settings", [])
touch(270, 50)
(first, mid, *travel), assists = run("tab", [0.1, 0.13, 0.16])
for frame in (mid, *travel):
    for x in (83, 85, 158, 160, 233, 235):
        assert pixel(frame, x, 59) == pixel(assists, x, 59), ("mark in the gap", x)
assert same(mid, assists, 0, 0, 100, 32), "the title does not move"
assert mid != display and mid != assists

# A toggle changes only its own row.
touch(100, 83)
(first, mid), on = run("toggle-on", [0.06])
assert same(mid, assists, 0, 100, 320, 240) and same(mid, assists, 0, 0, 320, 70)
assert mid != assists and mid != on and on != assists
touch(100, 83)
(first, mid), off = run("toggle-off", [0.06])
assert off == assists

# A help panel lifts in and drops away.
touch(295, 83)
(dim, mid), helped = run("panel-open", [0.09])
assert mid != helped and mid != assists
touch(280, 16)
(dim, mid), closed = run("panel-close", [0.09])
assert closed == assists and mid != helped and mid != closed

# Back to the map grid: a selection fades, a map page wipes.
touch(280, 16)
run("out", [])
touch(160, 90)
run("to-modes", [])
touch(60, 190)
run("to-maps", [])
page1 = screen()
# Page buttons end at x 245, 24 apart, after "All Maps" plus its random tile.
first_button = 248 - (call("CZLAN_MapCount") + 1 + 5) // 6 * 24 + 10
touch(first_button + 24, 16)
(first, mid, *travel), page2 = run("map-page-next", [0.08, 0.1, 0.12])
for frame in (mid, *travel):
    for x in (first_button + 11, first_button + 12):  # between the first two page numbers
        assert pixel(frame, x, 25) == pixel(page2, x, 25), ("mark in the gap", x)
assert same(mid, page2, 0, 0, 100, 24), "the heading holds still"
assert pixel(mid, 30, 100) == pixel(page2, 30, 100) and mid != page2, "forward reveals left to right"
touch(first_button, 16)
(first, mid), back1 = run("map-page-back", [0.08])
assert back1 == page1
names = [string(call("CZLAN_MapName", i)) for i in range(6)]
recent = base + 0x300000
cpu.mem_write(recent, ",".join(names).encode() + b"\0")
hook("Cvar_VariableString", lambda: recent if string(r(0)) == "cz_recent_maps" else base + 0x300800)
touch(280, 16)
run("back-to-modes", [])
touch(260, 200)
(_,), six = run("recent", [])
assert call("CZUI_FrontKeys", 0x100) and not same(six, home, 0, 0, 320, 240)
settle()
for y in (60, 150):
    assert same(screen(), six, 0, y, 320, y + 20), "R must not leave the only page"
call("CZUI_FrontKeys", 2)  # B
settle()
touch(60, 190)
(_,), grid = run("all-again", [])
touch(60, 90)
(first, mid), setup = run("to-setup", [0.1])
assert not same(mid, grid, 0, 0, 100, 30), "match setup fades in: a slide would leave the left as it was"
touch(270, 181)  # 5v5 (no bot navigation here, so no difficulty row)
(first, mid), picked = run("team-size", [0.1])
assert same(mid, setup, 0, 0, 320, 100), "the rest of the screen holds still"
assert mid != setup and mid != picked

# The D-pad highlight fades from one card to the next.
call("CZUI_FrontKeys", 64)  # up: the first press only shows it
settle()
lit = screen()
call("CZUI_FrontKeys", 128)  # down
(first, mid), moved = run("dpad", [0.08])
assert mid != lit and mid != moved and lit != moved


assert not call("CZUI_Moving"), "nothing is moving"

# Going into a load plays through before CZUI_Loading returns, so the load cannot cut it up.
before = vblanks[0]
call("CZUI_Loading", text("Loading map de_dust2"))
assert vblanks[0] - before >= 8, "the fade is waited for"
loading = screen()
assert call("CZUI_Moving"), "a load is not background work's time"
keep("loading", loading)
clock[0] += 2
call("CZUI_SetContext", 1)
(first, mid, late), game = run("enter-match", [0.07, 0.2])
assert first != loading and first != game and mid != game and late != game


def parts(shot, i):
    v = struct.unpack_from("<H", shot, i)[0]
    return v >> 11, (v >> 5) & 63, v & 31


# Through the dark: each mixed pixel lies between the background colour and the screen it shows.
ink = (19 >> 3, 20 >> 2, 18 >> 3)
for frame, view in ((first, loading), (mid, loading), (late, game)):
    for i in range(0, len(frame), 2 * 97):
        assert all(min(k, v) <= p <= max(k, v) for p, k, v in zip(parts(frame, i), ink, parts(view, i)))

# In a match at a good frame rate the scoreboard and menus animate...


def play(seconds_per_frame, frames=60):
    for _ in range(frames):
        clock[0] += seconds_per_frame
        if call("CZUI_Dirty"):
            present()


def buy():
    menu = text("Buy Item\n1. Pistol\n2. Shotgun\n3. SMG\n")
    call("CZUI_SetMenu", 7 | 512, menu, 1)


play(0.016)
buy()
(first, mid), opened = run("buy-open", [0.07])
assert mid != opened and first != game
call("CZUI_ClearMenu")
(first, mid), shut = run("buy-close", [0.07])
assert shut == game and mid != game

# ...and at original 3DS speed they simply appear.
play(0.040)
buy()
first = present()
assert first == opened and not call("CZUI_Dirty"), "no animation while the game is slow"
call("CZUI_ClearMenu")
assert present() == game and not call("CZUI_Dirty")
# Frame time between the two limits keeps whatever it had; recovering turns them back on.
play(0.025)
buy()
assert present() == opened
call("CZUI_ClearMenu")
present()
play(0.016)
buy()
assert present() != opened, "animations return when the frame rate recovers"
assert call("CZUI_Moving"), "nothing is loaded while the screen moves"
settle()
call("CZUI_ClearMenu")
settle()

# Changing team: the faction menu arrives behind a hitch. It must still fade, from what was shown.
teams = text("Select Team\n1. Terrorist Forces\n2. CT Forces\n")
call("CZUI_SetMenu", 3, teams, 0)
settle()
call("CZUI_Touch", 80, 90)
present()
clock[0] += 0.3  # the console is busy moving the player to the other team
call("CZUI_Dirty")
factions = text("Select your appearance\n1. Phoenix Connexion\n2. Elite Crew\n")
call("CZUI_SetMenu", 3, factions, 0)
(first, mid), chosen = run("faction", [0.08])
assert first != chosen and mid != chosen and mid != first, "a single hitch neither skips nor ends the fade"
call("CZUI_ClearMenu")
settle()

# Leaving a match: the quit dialog is pressed, released and left up while the match closes...
call("CZUI_OpenQuitDialog")
settle()
dialog = screen()
del commands[:]
before = vblanks[0]
touch(160, 72)
assert commands == ["endgame;wait;menu_main\n"] and vblanks[0] > before
assert screen() == dialog, "the pressed button is let go before the match closes"
# ...and the menu then comes through the dark, all of it before anything else runs.
clock[0] += 1
before = vblanks[0]
call("CZUI_SetContext", 0)
menu = present()
assert vblanks[0] - before >= 8 and not call("CZUI_Dirty")
keep("after-quit", menu)

# Start game: the loading screen arrives at once and stays while the commands run.
call("CZUI_PanelTouch", 160, 90)  # play
settle()
for tap in ((60, 190), (60, 90)):
    call("CZUI_PanelTouch", *tap)
    settle()
del commands[:]
put(symbols["wallTopEnabled"], 1)
put(symbols["wallpaperPixels"], symbols["wallpaperStorage"])
before = vblanks[0]
call("CZUI_PanelTouch", 160, 220)
assert len(commands) == 1 and "map " in commands[0], commands
assert vblanks[0] - before >= 8
starting = screen()
keep("starting", starting)
for _ in range(5):
    clock[0] += 1 / 60
    call("CZUI_SetContext", 0)
    assert not call("CZUI_Dirty") or present() == starting, "the home menu must not come back"
    call("CZUI_TopMenu", 0)  # the queued commands have taken the menu away
    assert call("CZUI_TopFrame"), "the wallpaper covers the old menu"
present()
call("CZUI_Loading", text("Loading map as_oilrig"))  # the load itself
assert get(symbols["wallpaperPixels"]) == 0

# Quitting from the power icon lets go of the button too.
call("CZUI_SetContext", 1)
settle()
call("CZUI_SetContext", 0)
settle()
call("CZUI_PanelTouch", 294, 16)
settle()
asking = screen()
del commands[:]
call("CZUI_PanelTouch", 220, 129)
assert commands == ["quit\n"] and screen() == asking

try:
    from PIL import Image, ImageDraw
except ImportError:
    pass
else:
    columns = 4
    rows = (len(shots) + columns - 1) // columns
    sheet = Image.new("RGB", (columns * 324, rows * 256), (90, 30, 90))
    draw = ImageDraw.Draw(sheet)
    for i, (label, shot) in enumerate(shots):
        image = Image.new("RGB", (320, 240))
        px = image.load()
        for x in range(320):
            for y in range(240):
                v = struct.unpack("<H", pixel(shot, x, y))[0]
                px[x, y] = ((v >> 11) * 255 // 31, ((v >> 5) & 63) * 255 // 63, (v & 31) * 255 // 31)
        left, top = (i % columns) * 324, (i // columns) * 256
        draw.text((left + 2, top + 1), label, fill=(255, 255, 255))
        sheet.paste(image, (left, top + 14))
    folder = elf.parent.parent / "host-test"
    folder.mkdir(exist_ok=True)
    sheet.save(folder / "ui-anim.png")
print("ui animations ok")

# The update notice. The menu is up: it shows almost at once, without waiting for anything.
released = []


def os_time():
    ms = int(clock[0] * 1000)
    cpu.reg_write(UC_ARM_REG_R1, ms >> 32)
    return ms & 0xffffffff


hook("osGetTime", os_time)
hook("NET_CZEnsureSockets", lambda: 1)
hook("NET_CZReleaseIdleSockets", lambda: released.append(clock[0]))
hook("threadCreate", lambda: base + 0x300c00)
hook("CZCS_AutoUpdateCheck", lambda: 1)
for name in ("threadJoin", "threadFree"):
    hook(name, lambda: 0)
hook("CZCS_Wallpaper", lambda: 0)


def frames(seconds, menu=1):
    for _ in range(int(seconds * 60)):
        clock[0] += 1 / 60
        call("CZUI_TopMenu", menu)
        call("CZUI_WallpaperFrame")


request = symbols["updateRequest"]
toast, auto_done = symbols["updateToastState"], symbols["updateAutoDone"]
CHECKING, CURRENT, AVAILABLE = 1, 2, 3


def answer(version):
    cpu.mem_write(request + 8, struct.pack("<iiI", 0, 200, len(version)) + version.encode() + b"\0")


def start_notice():
    for name in ("updateState", "updateAutoDone", "updateToastState", "updateOwed", "updateManual"):
        put(symbols[name], 0)
    put(symbols["updateMenuSince"], 0)
    put(symbols["updateMenuSince"] + 4, 0)
    put(request, 0)
    put(request + 4, 0)


def finish_thread():
    """The next frame finds the check thread ended."""
    frames(1 / 60)


call("CZUI_SetContext", 0)
call("CZUI_TopMenu", 1)
put(symbols["page"], 0)  # the home page
settle()
start_notice()
hook("threadJoin", lambda: 0 if pending[0] else 1)
pending = [False]
frames(0.6)
assert get(toast) == CHECKING, "the notice is up within a moment of the menu"
assert call("CZUI_Moving") == 3, "nothing is loaded while it slides in"
frames(0.5)
assert call("CZUI_Moving") == 2, "a check under way allows only sounds"
answer("99.0.0")
pending[0] = True
finish_thread()
assert get(toast) == AVAILABLE and not released, "the connection is not closed under the notice"
assert call("CZUI_Moving") == 3, "nothing is loaded while the words change"
frames(1.0)
assert call("CZUI_Moving") == 1, "no players while the bar counts down"
# A match starts before the notice has had its time: it comes back with the menu.
call("CZUI_Loading", text("Loading map de_dust2"))
assert released, "closed where the picture is still anyway"
call("CZUI_SetContext", 1)
frames(1, 0)
call("CZUI_SetContext", 0)
call("CZUI_TopMenu", 1)
frames(0.5)
assert get(toast) == AVAILABLE, "an update nobody had time to read is announced again"
frames(11)
assert get(toast) == 0 and call("CZUI_Moving") == 0, "and goes when its time is up"
call("CZUI_Loading", text("Loading map de_dust2"))
call("CZUI_SetContext", 1)
frames(1, 0)
call("CZUI_SetContext", 0)
call("CZUI_TopMenu", 1)
frames(1)
assert get(toast) == 0, "once it has been seen it stays away"
# A match that starts during the check: it is asked again in the menu.
start_notice()
pending[0] = False
frames(0.6)
assert get(toast) == CHECKING
call("CZUI_Loading", text("Loading map de_dust2"))
assert get(request + 4) == 1 and get(auto_done) == 0, "canceled, and still to be done"
pending[0] = True
call("CZUI_SetContext", 1)
frames(1, 0)
assert get(request) == 0
pending[0] = False
call("CZUI_SetContext", 0)
call("CZUI_TopMenu", 1)
frames(0.6)
assert get(toast) == CHECKING, "asked again"
print("update notice ok")
