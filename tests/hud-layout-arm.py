"""Exercise the linked radar callback and physical HUD dimensions."""
from pathlib import Path
import runpy
import subprocess
import re
import struct

arm = runpy.run_path(str(Path(__file__).with_name("cs-controls-arm.py")))
cpu, symbols = arm["cpu"], arm["symbols"]
expressions = [
    "&((CHud *)0)->m_iWeaponBits", "&((CHud *)0)->m_fPlayerDead",
    "&((CHud *)0)->m_Radar", "&((CHud *)0)->m_Radar.m_hRadarOpaque.rect",
    "&((cl_enginefunc_t *)0)->IsSpectateOnly", "&((cl_enginefunc_t *)0)->pfnSPR_Set",
    "&((cl_enginefunc_t *)0)->pfnSPR_DrawGeneric",
    "&((CHud *)0)->m_Radar.cl_radartype"
]
# Namespaced globals retain their original debug type metadata.
args = [arm["prefix"]+"gdb.exe", "-nx", "-batch", str(arm["elf"])]
for expr in expressions:
    args.extend(["-ex", "p/x (unsigned)("+expr+")"])
out = subprocess.check_output(args, text=True, stderr=subprocess.STDOUT)
fields = [int(v,16) for v in re.findall(r"\$\d+ = (0x[0-9a-f]+)", out)]
assert len(fields) == len(expressions), out
fields = [value + symbols["czcs_client_gEngfuncs" if index in (4,5,6) else "czcs_client_gHUD"] for index,value in enumerate(fields)]
bits, dead, radar, rect, spectate, sprite_set, sprite_draw, radar_type = fields
arm["put"](bits, 0x80000000)
arm["put"](dead, 0)
cpu.mem_write(rect, struct.pack("<4i", 0,128,0,128))
stub = arm["base"] + 0xffd000
for offset, slot in enumerate((spectate, sprite_set, sprite_draw)):
    arm["put"](slot, stub + offset*4)
arm["hook_at"](stub, lambda: 0)
arm["hook_at"](stub+4, lambda: 0)
# A zero cvar is enough for the transparent radar path.
cvar = arm["alloc"](128)
arm["put"](radar_type, cvar)
captured = []
def draw():
    sp = cpu.reg_read(arm["UC_ARM_REG_SP"])
    assert arm["r"](3) == 0, "A source rectangle would crop the resized background"
    assert arm["r"](1) == arm["r"](2) == 0
    captured.extend(struct.unpack("<4I", bytes(cpu.mem_read(sp,16))))
    cpu.reg_write(arm["UC_ARM_REG_LR"], arm["end"])
    cpu.emu_stop()
arm["hook_at"](stub+8, draw)
name = next(n for n in symbols if n.endswith("_ZN9CHudRadar4DrawEf"))
arm["call"](name, radar, 0)
assert captured[2:] == [149,149], captured
# 128 source pixels -> 80 before, 55.875 now, anchored at zero.
assert abs(captured[2] * 0.375 / 80 - 0.7) < 0.003
print("PASS: linked radar emits a 30-percent-smaller background with zero-edge anchor")
