"""Exercise the linked CS inventory, archived handheld preferences, and sound handles."""
import re
import runpy
import struct
import subprocess
from pathlib import Path

arm = runpy.run_path(str(Path(__file__).with_name("cs-controls-arm.py")))
cpu, sym = arm["cpu"], arm["symbols"]
call, text, put, get = (arm[n] for n in ("call", "text", "put", "get"))

def layout(expressions):
    args = [arm["prefix"] + "gdb.exe", "-nx", "-batch", str(arm["elf"])]
    for expr in expressions:
        args += ["-ex", "p/x (unsigned)(" + expr + ")"]
    result = subprocess.check_output(args, text=True)
    fields = [int(v, 16) for v in re.findall(r"\$\d+ = (0x[0-9a-f]+)", result)]
    assert len(fields) == len(expressions), result
    return fields

ammo, dead, hidden, current, fast, slot_table, stride, slot_id, slot_pos, weapon_id, cvalue, server_cmd, weapon_size = layout([
    "&((CHud*)0)->m_Ammo", "&((CHud*)0)->m_fPlayerDead", "&((CHud*)0)->m_iHideHUDDisplay",
    "&((CHudAmmo*)0)->m_pWeapon", "&((CHudAmmo*)0)->m_pHud_FastSwitch",
    "&((WeaponsResource*)0)->rgSlots", "sizeof(((WeaponsResource*)0)->rgSlots[0])",
    "&((WEAPON*)0)->iSlot", "&((WEAPON*)0)->iSlotPos", "&((WEAPON*)0)->iId",
    "&((cvar_t*)0)->value", "&((cl_enginefunc_t*)0)->pfnServerCmd", "sizeof(WEAPON)"])
hud = sym["czcs_client_gHUD"]
ammo += hud
table = sym["czcs_client_gWR"] + slot_table
names = ["weapon_usp", "weapon_knife", "weapon_hegrenade"]
weapons = []
for i, name in enumerate(names):
    ptr = arm["alloc"](weapon_size)
    cpu.mem_write(ptr, name.encode() + b"\0")
    put(ptr+slot_id, i)
    put(ptr+slot_pos, 0)
    put(ptr+weapon_id, 10+i)
    put(table + i*stride, ptr)
    weapons.append(ptr)
cv = arm["alloc"](64)
put(ammo+fast, cv)
put(cv+cvalue, 0x3f800000)
events = []
stub = arm["base"] + 0xffd700
put(sym["czcs_client_gEngfuncs"] + server_cmd, stub)
arm["hook_at"](stub, lambda: events.append(arm["string"](arm["r"](0))))
next_cmd = next(n for n in sym if n.endswith("18UserCmd_NextWeaponEv"))
prev_cmd = next(n for n in sym if n.endswith("18UserCmd_PrevWeaponEv"))
preview = sym["_ZL14czCyclePreview"]
for origin, cmd, target in [(0,next_cmd,1),(0,prev_cmd,2),(2,next_cmd,0),(2,prev_cmd,1)]:
    put(preview, 0)
    put(ammo+current, weapons[origin])
    call(cmd, ammo)
    assert events[-1] == names[target]
    assert get(sym["czcs_client_g_weaponselect"]) == 0
    assert get(preview) == weapons[target]
    assert get(sym["czcs_client_gpActiveSel"]) == 0
call(prev_cmd, ammo)  # Cycle again before the server reports the first switch.
assert events[-1] == names[0] and get(preview) == weapons[0]
count = len(events)
put(cv+cvalue,0)
call(next_cmd,ammo)
assert len(events) == count and get(sym["czcs_client_gpActiveSel"]) == weapons[0]
put(cv+cvalue,0x3f800000)
put(hud+dead,1)
call(next_cmd,ammo)
assert len(events) == count

call("Cvar_Init")
call("CZCS_RegisterSettings")
call("CZCS_ApplyDefaults")
def cvstring(name):
    return arm["string"](call("Cvar_VariableString",text(name)))
assert abs(float(cvstring("hud_scale")) - 0.60) < 1e-5
assert abs(float(cvstring("cz_radar_size")) - 0.50) < 1e-5
assert call("CZCS_AutoJoin")==0
call("CZCS_ToggleAutoJoin")
assert call("CZCS_AutoJoin")==1 and float(cvstring("cz_auto_join"))==1
call("CZCS_RegisterSettings")
assert call("CZCS_AutoJoin")==1
call("CZCS_ToggleAutoJoin")
assert call("CZCS_AutoJoin")==0
assert call("CZCS_ShowFPS") == 0 and call("CZCS_ReportsEnabled") == 0 and call("CZCS_Stereo") == 1
call("CZCS_ToggleFPS")
assert call("CZCS_ShowFPS") == 1 and float(cvstring("cl_showfps")) == 1
call("CZCS_ToggleFPS")
assert call("CZCS_ShowFPS") == 0 and float(cvstring("cl_showfps")) == 0
call("CZCS_SetSize",1,1)
assert abs(float(cvstring("cz_radar_size")) - .525) < 1e-5
assert abs(float(cvstring("hud_scale")) - .600) < 1e-5
# The layout follows the console until one is chosen; custom starts with nothing on it.
console=next(a for n,a in sym.items() if n=="has" or n.startswith("has."))
def c_stick(on): put(console,int(on))
def row(n): return arm["string"](call("CZCS_RowValue",n))
FIRE,JUMP,CROUCH,MOVE,LOOK=8,10,11,18,19
A,R,X,DUP,CPAD_UP,CSTICK_UP=1,6,3,9,14,18
c_stick(True); assert call("CZCS_Layout")==0 and row(LOOK)=="C-Stick" and row(FIRE)=="R" and row(JUMP)=="X"
c_stick(False); assert call("CZCS_Layout")==1 and row(LOOK)=="A B X Y" and row(JUMP)=="D-pad Up" and row(MOVE)=="Circle Pad"
c_stick(True); call("CZCS_NextLayout"); assert call("CZCS_Layout")==1
call("CZCS_NextLayout"); assert call("CZCS_Layout")==2
assert all(row(n)=="Not set" for n in range(20))
call("CZCS_Bind",FIRE,R); assert row(FIRE)=="R"
call("CZCS_Bind",CROUCH,R); assert row(CROUCH)=="R" and row(FIRE)=="Not set"
call("CZCS_Bind",MOVE,CPAD_UP); assert row(MOVE)=="Circle Pad"
call("CZCS_Bind",LOOK,DUP); assert row(LOOK)=="D-pad" and row(MOVE)=="Circle Pad"
call("CZCS_Bind",JUMP,CSTICK_UP); assert row(JUMP)=="Not set"  # one button, not a stick
call("CZCS_Bind",MOVE,0); assert row(MOVE)=="Not set"
c_stick(False); assert call("CZCS_Layout")==2  # a chosen layout stays, whatever the console
call("CZCS_ApplyDefaults"); assert call("CZCS_Layout")==2
call("CZCS_ResetSettings"); assert call("CZCS_Layout")==1
c_stick(True); assert call("CZCS_Layout")==0
call("CZCS_NextLayout"); call("CZCS_NextLayout"); assert row(CROUCH)=="Not set"
call("CZCS_ResetSettings")
assert float(cvstring("cl_showfps")) == 0

initialized, = layout(["&dma.initialized"])
put(initialized,1)
put(sym["s_registering"],1)
sounds = [call("S_RegisterSound",text("test/s%d.wav" % i)) for i in range(70)]
assert sounds == list(range(70))
pointers = [call("S_GetSfxByHandle", i) for i in sounds]
assert len(set(pointers)) == 70
call(next(n for n in sym if n == "S_FreeSound" or n.startswith("S_FreeSound.part.")),pointers[12])
assert call("S_RegisterSound",text("test/replacement.wav")) == 12
assert call("S_GetSfxByHandle",12) == pointers[12]
assert call("S_RegisterSound",text("test/s69.wav")) == 69
assert call("S_GetSfxByHandle",70) == 0
arm["hook"]("S_StopAllSounds",lambda:0)
cache, = layout(["&((sfx_t*)0)->cache"])
sample_buffers = [arm["alloc"](32), arm["alloc"](32)]
for i in range(2):
    put(pointers[i] + cache, sample_buffers[i])
freed_samples = []
arm["hook"]("FS_FreeSound", lambda: freed_samples.append(arm["r"](0)) or 0)
call("S_ReleaseMapSamples")
call("S_ReleaseMapSamples")
assert freed_samples == sample_buffers
assert all(get(pointers[i] + cache) == 0 for i in range(2))
assert call("S_RegisterSound", text("test/s1.wav")) == 1
assert call("S_GetSfxByHandle", 1) == pointers[1]
# Loose installs keep 5 MB of sounds between maps, and 512 KB of radio. Other voices go.
wav_size, wav_size_offset = layout(["sizeof(wavdata_t)", "&((wavdata_t*)0)->size"])
arm["hook"]("CZDiag_UsesLooseSteamData",lambda:1)
shared = [call("S_GetSfxByHandle",call("S_RegisterSound",text(name)))
          for name in ("weapons/test_a.wav","weapons/test_b.wav","ambience/test.wav","radio/test.wav","bot/test.wav")]
decoded = [arm["alloc"](wav_size) for _ in shared]
for ptr, wav, size in zip(shared,decoded,(3<<20,3<<20,32,32,32)):
    put(wav+wav_size_offset,size)
    put(ptr+cache,wav)
call("S_ReleaseMapSamples")
assert [get(ptr+cache) for ptr in shared] == [decoded[0],0,decoded[2],decoded[3],0]
assert freed_samples[-2:] == [decoded[1],decoded[4]]
call("S_FreeSounds")
assert call("S_GetSfxByHandle",0) == 0
assert call("S_RegisterSound",text("test/new.wav")) == 0
print("PASS: immediate and preview wheel paths, wraparound, dead guard, preferences, custom mapping, sound handle reuse and teardown")
