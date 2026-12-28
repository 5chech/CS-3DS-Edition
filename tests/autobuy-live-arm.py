"""Check linked handheld preset changes and server-side Auto-buy replacement."""
import re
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
    if len(f)==3:symbols[f[2]]=int(f[0],16)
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
cpu.mem_map(base,0x1000000)
stack,end,client_stub,quit_stub=base+0xff0000,base+0xfff000,base+0xffe000,base+0xffe004
next_addr=base+4096
regs=[UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3]
def r(n):return cpu.reg_read(regs[n])
def get(addr):return int.from_bytes(cpu.mem_read(addr,4),"little")
def put(addr,v):cpu.mem_write(addr,struct.pack("<I",v))
def string(addr):
    out=bytearray()
    while cpu.mem_read(addr+len(out),1)!=b"\0":
        out.extend(cpu.mem_read(addr+len(out),1))
    return out.decode()
def alloc(size):
    global next_addr
    result=next_addr
    next_addr+=(size+31)&~15
    assert next_addr<stack
    return result
def text(s):
    a=alloc(len(s)+1)
    cpu.mem_write(a,s.encode()+b"\0")
    return a
def hook_at(addr,fn):
    def handler(vm,addr,size,data):
        vm.reg_write(UC_ARM_REG_R0,fn() or 0)
        vm.reg_write(UC_ARM_REG_PC,vm.reg_read(UC_ARM_REG_LR))
    cpu.hook_add(UC_HOOK_CODE,handler,begin=addr,end=addr)
def hook(name,fn):hook_at(symbols[name],fn)
def call(name,*args):
    for reg,v in zip(regs,args):cpu.reg_write(reg,v)
    cpu.reg_write(UC_ARM_REG_SP,stack)
    for i,v in enumerate(args[4:]): put(stack+4*i,v)
    cpu.reg_write(UC_ARM_REG_LR,end)
    try:
        cpu.emu_start(symbols[name],end,count=20000000)
    except Exception:
        print(name, "pc", hex(cpu.reg_read(UC_ARM_REG_PC)), "r0-r3", [hex(r(i)) for i in range(4)])
        raise
    assert cpu.reg_read(UC_ARM_REG_PC)==end,name
    return r(0)

hook("__syscall_getreent",lambda:symbols["_impure_data"])
hook("CZDiag_Log",lambda:0)
hook("_Znwj",lambda:alloc(r(0)))


ui=Path("native/cstrike/cz_touch_ui.c").read_text()
pages=["PAGE_MAIN"]+ui.split("enum { PAGE_MAIN, ",1)[1].split(" };",1)[0].split(", ")
def page(name):
    put(symbols["page"],pages.index(name))
def current():
    return pages[get(symbols["page"])]
queue=[]
writes=[]
updates=[]
hook("Cbuf_AddText",lambda:queue.append(string(r(0))))
hook("Host_WriteConfig",lambda:writes.append(True))
values={"cz_autobuy_items":3}
def set_value():
    values[string(r(0))]=int(struct.unpack("<f",struct.pack("<I",cpu.reg_read(UC_ARM_REG_S0)))[0])
hook("Cvar_SetFloat",set_value)
hook("Cvar_VariableInteger",lambda:values.get(string(r(0)),0))
def tap(x,y):
    assert call("CZUI_PanelTouch",x,y)==1
player=alloc(32768)
clear="czcs_server__ZN11CBasePlayer16ClearAutoBuyDataEv"
add="czcs_server__ZN11CBasePlayer14AddAutoBuyDataEPKc"
cpu.mem_write(player,b"X"*32768)
call(clear,player)
offset=cpu.mem_read(player,32768).index(0)
cpu.mem_write(player,b"\0"*32768)
def buy(key=False):
    assert not queue
    put(symbols["buyMenu"],1)
    if key: assert call("CZUI_OptionKeys",1)==1
    else: tap(270,12)
    command=queue.pop()
    prefix="slot10;cmd cl_setautobuy "
    assert command.startswith(prefix),command
    tokens=command[len(prefix):].split()
    call(clear,player)
    for token in tokens: call(add,player,text(token))
    actual=string(player+offset)
    assert actual==" ".join(tokens),(actual,tokens)
    return actual
put(symbols["gameplay"],1)
page("PAGE_MAIN")
assert "aug" in buy()
tap(265,226)
assert current()=="PAGE_AUTOBUY"
tap(205,120)
assert current()=="PAGE_MAIN"
assert "awp scout" in buy(True)
page("PAGE_ASSISTS")
tap(110,179)
tap(38,120)
assert current()=="PAGE_AUTOBUY"
tap(285,15)
assert current()=="PAGE_ASSISTS"
tap(285,15)
assert current()=="PAGE_MAIN"
assert "xm1014 m3" in buy()
# In a match Custom is only picked: no configuration page.
tap(265,226)
tap(220,165)
assert current()=="PAGE_MAIN" and values["cz_autobuy_preset"]==5
# Out of a match it opens its configuration, as before.
put(symbols["gameplay"],0)
page("PAGE_AUTOBUY")
tap(220,165)
assert current()=="PAGE_AUTOBUY_CUSTOM"
tap(60,53)
put(symbols["gameplay"],1)
page("PAGE_MAIN")
assert "xm1014 m3" in buy()
# With money for anything, Rifle and Balanced ask for different guns first.
values["cz_autobuy_preset"]=1
assert buy().startswith("cz_reserve ak47 m4a1 ")
values["cz_autobuy_preset"]=0
assert buy().startswith("cz_reserve aug sg552 ")
values["cz_autobuy_preset"]=5
assert not writes
print("PASS: live Auto-buy, settings, custom, buy aliases replaced without SD writes")
# A full list cannot take another separator or spill into the next field.
call(clear,player)
cpu.mem_write(player+offset+256,b"SAFE")
call(add,player,text("x"*255))
call(add,player,text("overflow"))
assert string(player+offset)=="x"*255
assert cpu.mem_read(player+offset+256,4)==b"SAFE"
