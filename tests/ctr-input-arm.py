"""Exercise the linked 3DS frame input, including key releases across menu changes."""
import struct
import subprocess
import sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *
elf=Path(sys.argv[1])/"Xash3DS/cz3ds.elf"
prefix="C:/devkitPro/devkitARM/bin/arm-none-eabi-"
symbols={}
for row in subprocess.check_output([prefix+"nm.exe","-n",elf],text=True).splitlines():
    f=row.split()
    if len(f)==3: symbols[f[2]]=int(f[0],16)
cpu=Uc(UC_ARCH_ARM,UC_MODE_ARM)
cpu.reg_write(UC_ARM_REG_C1_C0_2,0xf00000)
cpu.reg_write(UC_ARM_REG_FPEXC,0x40000000)
b=elf.read_bytes()
ph=struct.unpack_from("<I",b,28)[0]
step,count=struct.unpack_from("<HH",b,42)
for i in range(count):
    kind,off,addr,_,size,memsize,_,_=struct.unpack_from("<8I",b,ph+i*step)
    if kind==1:
        cpu.mem_map(addr,(memsize+4095)&~4095)
        cpu.mem_write(addr,b[off:off+size])
base=0x4000000
cpu.mem_map(base,0x10000)
stack,end=base+0xe000,base+0xf000
regs=[UC_ARM_REG_R0,UC_ARM_REG_R1]
events=[]
down=up=held=0
touch=(0,0)
def r(n):return cpu.reg_read(regs[n])
def hook(name,fn):
    def handler(vm,addr,size,data):
        vm.reg_write(UC_ARM_REG_R0,fn() or 0)
        vm.reg_write(UC_ARM_REG_PC,vm.reg_read(UC_ARM_REG_LR))
    cpu.hook_add(UC_HOOK_CODE,handler,begin=symbols[name],end=symbols[name])
hook("hidScanInput",lambda:0)
hook("hidTouchRead",lambda:cpu.mem_write(r(0),struct.pack("<HH",*touch)))
hook("hidCircleRead",lambda:cpu.mem_write(r(0),b"\0"*4))
hook("irrstCstickRead",lambda:cpu.mem_write(r(0),b"\0"*4))
hook("hidKeysDown",lambda:down)
hook("hidKeysUp",lambda:up)
hook("hidKeysHeld",lambda:held)
hook("Joy_AxisMotionEvent",lambda:0)
hook("CZUI_Present",lambda:0)  # Framebuffer behavior has its own ARM regression.
hook("Key_Event",lambda:events.append((r(0),r(1))))
hook("Key_GetBinding",lambda:0)
hook("CZDiag_Log",lambda:0)
import re
out=subprocess.check_output([prefix+"gdb.exe","-nx","-batch",elf,"-ex","p/x (unsigned)&cls.key_dest"],text=True)
dest=int(re.search(r"\$1 = (0x[0-9a-f]+)",out)[1],16)
out=subprocess.check_output([prefix+"gdb.exe","-nx","-batch",elf,"-ex","p/x (unsigned)&cls.state"],text=True)
state=int(re.search(r"\$1 = (0x[0-9a-f]+)",out)[1],16)
cpu.mem_write(state,struct.pack("<I",4))
scales=[]
hook("CZCS_AdjustHUD",lambda:scales.append(r(0)))
def frame(new_down=0,new_up=0,mode=1,coords=(0,0)):
    global down,up,held,touch
    down,up,held,touch=new_down,new_up,new_down,coords
    cpu.mem_write(dest,struct.pack("<I",mode))
    cpu.reg_write(UC_ARM_REG_SP,stack)
    cpu.reg_write(UC_ARM_REG_LR,end)
    cpu.emu_start(symbols["ctr_IN_Frame"],end,count=100000)
    assert cpu.reg_read(UC_ARM_REG_PC)==end

# Menu left/right use arrow keys. Releases retain the key selected on keydown.
frame(1<<5,mode=2)
frame(new_up=1<<5,mode=1)
assert events==[(130,1),(130,0)]
events.clear()
frame(1<<4,mode=1)
frame(new_up=1<<4,mode=2)
assert events==[] and scales==[1] # +0.025 HUD scale; release is swallowed
events.clear()
frame(1<<1,mode=2)
frame(new_up=1<<1,mode=2)
frame(1<<0,mode=2)
frame(new_up=1<<0,mode=2)
assert events==[(27,1),(27,0),(13,1),(13,0)]
for i,x in enumerate([40,155]):
    events.clear()
    frame(1<<20,coords=(x,20))
    frame(new_up=1<<20,coords=(x,20))
    assert events==[],events
# New shoulder mappings in gameplay.
for mask,key in [(1<<9,133),(1<<14,240),(1<<15,239),(1<<0,241),(1<<1,98),(1<<10,32),(1<<11,114),(1<<8,241)]:
    events.clear()
    frame(mask)
    frame(new_up=mask)
    assert events==[(key,1),(key,0)], (mask,events)
# Top gameplay controls are inactive in the engine menu.
events.clear()
frame(1<<20,mode=2,coords=(40,20))
frame(new_up=1<<20,mode=2,coords=(40,20))
assert events==[]
print("PASS: menu arrows, cancel/confirm, key release after state changes and removed top-row team touch buttons")

# An active match owns the bottom screen even when the top input destination changes.
def gameplay_on(): return int.from_bytes(cpu.mem_read(symbols["gameplay"],4),"little")==1
events.clear()
frame(1<<3,mode=1)
frame(new_up=1<<3,mode=2)
assert gameplay_on() and not events
frame(1<<2,mode=1)
frame(new_up=1<<2,mode=0)
assert gameplay_on() and events==[(126,1),(126,0)], events
events.clear()
frame(1<<20,mode=0,coords=(150,80))
frame(new_up=1<<20,mode=0,coords=(150,80))
assert gameplay_on() and not events
print("PASS: Start is suppressed in a match, Select reaches the console, and active matches keep their dock")

# Exercise the contextual keyboard toggle through the actual input function.
def keyboard_on(): return cpu.mem_read(symbols["keyboard_enabled"],1) != bytes(1)
def tap(x,y,mode=1):
    frame(1<<20,mode=mode,coords=(x,y))
    frame(new_up=1<<20,mode=mode,coords=(x,y))
assert not keyboard_on()
tap(155,225,mode=2)
assert keyboard_on() and not events
tap(160,225)
assert keyboard_on() and not events
tap(250,225)
assert not keyboard_on()
cpu.mem_write(state,struct.pack("<I",1))
tap(264,16,mode=2)
assert keyboard_on()
tap(264,16,mode=2)
assert not keyboard_on()
cpu.mem_write(state,struct.pack("<I",4))
print("PASS: keyboard open/hide through the in-match dock and front header")

# Ordinary game buttons leave blanking latched; Buy is an intentional wake.
hook("gspLcdInit",lambda:0);hook("gspLcdExit",lambda:0)
hook("GSPLCD_PowerOffBacklight",lambda:0);hook("GSPLCD_PowerOnBacklight",lambda:0)
frame(mode=1)
call_blank=symbols["CZUI_PanelTouch"]
cpu.reg_write(UC_ARM_REG_R0,250);cpu.reg_write(UC_ARM_REG_R1,220)
cpu.reg_write(UC_ARM_REG_SP,stack);cpu.reg_write(UC_ARM_REG_LR,end)
cpu.emu_start(call_blank,end,count=100000)
assert int.from_bytes(cpu.mem_read(symbols["blanked"],4),"little")==1
frame(1<<8);frame(new_up=1<<8)
assert int.from_bytes(cpu.mem_read(symbols["blanked"],4),"little")==1
frame(1<<1);frame(new_up=1<<1)
assert int.from_bytes(cpu.mem_read(symbols["blanked"],4),"little")==0
print("PASS: firing preserves bottom blanking, physical Buy wakes it")
