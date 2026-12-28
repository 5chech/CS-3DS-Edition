"""Tap through the compiled start menu: the last team size and difficulty must come back
after going back, changing between offline and Wi-Fi, and restarting the game."""
from pathlib import Path
import runpy
import struct

arm = runpy.run_path(str(Path(__file__).with_name("cs-controls-arm.py")))
cpu, symbols = arm["cpu"], arm["symbols"]
PLAY, HOST, DIFFICULTY, TEAM, START = 0, 1, 10, 11, 12
card = arm["alloc"](32)
saves, starts = [], []
arm["hook"]("Host_WriteConfig", lambda: saves.append(1))
arm["hook"]("CZUI_Loading", lambda: 0)  # Start brings up the loading screen; drawing is tested elsewhere.
arm["hook"]("Sys_DoubleTime", lambda: 0)
arm["hook"]("CZLAN_Start", lambda: starts.append((arm["r"](1), signed(arm["r"](2)), arm["r"](3))) or 1)


def signed(value):
    return struct.unpack("<i", struct.pack("<I", value))[0]


def tap(action, value=0):
    cpu.mem_write(card, struct.pack("<7iI", 0, 0, 0, 0, action, value, -1, 0))
    arm["call"]("ActivateFront", card)


def shown():
    return arm["get"](symbols["teamSize"]), signed(arm["get"](symbols["difficulty"]))


arm["call"]("CZCS_RegisterSettings")
tap(PLAY)
assert shown() == (4, 0), "first start must be easy 4v4"
tap(START)
assert starts[-1] == (4, 0, 0) and not saves, "an unchanged choice must not write to the card"

tap(PLAY)
tap(TEAM, 5)
tap(DIFFICULTY, 1)
tap(HOST)
assert shown() == (5, 1), "offline choice must carry over to Wi-Fi hosting"
tap(START)
assert starts[-1] == (5, 1, 1) and len(saves) == 1
tap(PLAY)
assert shown() == (5, 1)
tap(START)
assert len(saves) == 1, "saved once, not for every match"

# A restart: menu variables start again from their initial values, settings come from the config.
arm["put"](symbols["teamSize"], 4)
arm["put"](symbols["difficulty"], 0)
tap(HOST)
assert shown() == (5, 1)

tap(DIFFICULTY, 0xFFFFFFFF - (1 << 32))
tap(PLAY)
assert shown() == (5, -1), "no bots is a choice too"
print("PASS: team size and difficulty survive back, offline/Wi-Fi and restart; one save per change")
