"""Exercise the linked 3DS frame input, including key releases across menu changes."""
import struct
import subprocess
import sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *
elf=Path(sys.argv[1])/"Xash3DS/cs3ds.elf"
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
regs=[UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2]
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
axes={}
def axis():
    value=r(2)&0xffff
    axes[r(1)]=value-0x10000 if value&0x8000 else value
hook("Joy_AxisMotionEvent",axis)
hook("CZUI_Present",lambda:0)  # Framebuffer behavior has its own ARM regression.
hook("Key_Event",lambda:events.append((r(0),r(1))))
hook("Key_GetBinding",lambda:0)
hook("CZDiag_Log",lambda:0)
if "CZPreload_Frame" in symbols: hook("CZPreload_Frame",lambda:0)  # Reads files while the menu is idle.
hook("Sys_DoubleTime",lambda:0)
hook("CZCS_AutoUpdateCheck",lambda:0)  # No network here; the notice has its own test.
# The C library keeps its state per thread, which this bare CPU does not have.
hook("__syscall_getreent",lambda:symbols["_impure_data"])
import re
out=subprocess.check_output([prefix+"gdb.exe","-nx","-batch",elf,"-ex","p/x (unsigned)&cls.key_dest"],text=True)
dest=int(re.search(r"\$1 = (0x[0-9a-f]+)",out)[1],16)
out=subprocess.check_output([prefix+"gdb.exe","-nx","-batch",elf,"-ex","p/x (unsigned)&cls.state"],text=True)
state=int(re.search(r"\$1 = (0x[0-9a-f]+)",out)[1],16)
cpu.mem_write(state,struct.pack("<I",4))
# Which console this is: the function that asks remembers its answer in one variable.
console=next(a for n,a in symbols.items() if n=="has" or n.startswith("has."))
def c_stick(on): cpu.mem_write(console,struct.pack("<i",int(on)))
c_stick(True)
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
for mask,key in [(1<<9,133),(1<<14,240),(1<<15,239),(1<<1,98),(1<<10,32),(1<<11,114),(1<<8,241)]:
    events.clear()
    frame(mask)
    frame(new_up=mask)
    assert events==[(key,1),(key,0)], (mask,events)
# A plants while the bomb is out and otherwise holds Use (to defuse), and lets go
# of fire once the bomb is planted or put away.
def bomb(on): cpu.mem_write(symbols["bombOut"],struct.pack("<I",on))
events.clear(); bomb(0); frame(1<<0); frame(new_up=1<<0)
assert events==[(101,1),(101,0)],events
events.clear(); frame(1<<0); frame(); assert events==[(101,1)],events
frame(new_up=1<<0); assert events==[(101,1),(101,0)],events
events.clear()
bomb(1); frame(1<<0); frame(); assert events==[(241,1)],events
frame(new_up=1<<0); assert events==[(241,1),(241,0)],events
events.clear(); frame(1<<0); bomb(0); frame(); assert events==[(241,1),(241,0)],events
frame(new_up=1<<0); assert events==[(241,1),(241,0)],events
print("PASS: holding A plants the bomb or holds Use, and releases afterwards")
# Without a C-Stick A, B, X and Y look, and the D-pad does what they did.
c_stick(False)
bomb(0)
for button in (0,1,10,11):
    events.clear(); axes.clear(); frame(1<<button); assert events==[],(button,events)
    assert (axes[2]!=0)==(button in (0,11)) and (axes[3]!=0)==(button in (1,10)),(button,axes)
    frame(new_up=1<<button); assert events==[] and axes[2]==0 and axes[3]==0,(button,events,axes)
for mask,key in [(1<<6,32),(1<<5,114),(1<<7,98),(1<<4,101),(1<<2,239),(1<<9,133),(1<<8,241)]:
    events.clear(); axes.clear(); frame(mask); frame(new_up=mask)
    assert events==[(key,1),(key,0)] and not any(axes.values()),(mask,events,axes)
c_stick(True)
events.clear()
print("PASS: without a C-Stick the face buttons look and the D-pad jumps, reloads, buys and uses")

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
# That touch was on the quit dialog's "Return to main menu", which stays up until the match closes.
assert int.from_bytes(cpu.mem_read(symbols["page"],4),"little")==3
cpu.mem_write(symbols["page"],struct.pack("<I",0))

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
