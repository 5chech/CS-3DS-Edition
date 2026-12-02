"""Run the compiled CS preset through real engine command parsing and touch key dispatch."""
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
    cpu.reg_write(UC_ARM_REG_LR,end)
    try:
        cpu.emu_start(symbols[name],end,count=20000000)
    except Exception:
        print(name, "pc", hex(cpu.reg_read(UC_ARM_REG_PC)), "r0-r3", [hex(r(i)) for i in range(4)])
        raise
    assert cpu.reg_read(UC_ARM_REG_PC)==end,name
    return r(0)
hook("_Mem_Alloc",lambda:alloc(r(1)))
hook("_Mem_Free",lambda:0)
hook("__syscall_getreent",lambda:symbols["_impure_data"])
hook("MsgDev",lambda:0)
hook("Msg",lambda:0)
hook("Touch_KeyEvent",lambda:0)  # Mobile overlay is not initialized in this harness.
hook("CZDiag_Log",lambda:0)
call("Cmd_Init")
call("Key_Init")
for key,command in [(223,"map c1a0"),(224,"map t0a0"),(225,"toggleconsole"),(226,"quit")]:
    call("Key_SetBinding",key,text(command))
call("CZCS_ApplyDefaults")
expected=["jointeam 2","jointeam 1","buy"]
for key,command in zip([223,224,ord("b")],expected):
    assert string(call("Key_GetBinding",key))==command
assert call("Key_GetBinding",225)==0 and call("Key_GetBinding",226)==0
# The compiled function must derive bindings from the same native preset file.
assert "map c1a0" not in expected and "map t0a0" not in expected

args=[prefix+"gdb.exe","-nx","-batch",elf]
for expr in ["(unsigned)&cls.key_dest","(unsigned)&cls.state",
             "(unsigned)&clgame.dllFuncs.pfnKey_Event","(unsigned)ca_active"]:
    args.extend(["-ex","p/x "+expr])
values=[int(v,16) for v in re.findall(r"\$\d+ = (0x[0-9a-f]+)",subprocess.check_output(args,text=True))]
dest,state,callback,active=values
put(dest,1)
put(state,active)
put(callback,client_stub)
hook_at(client_stub,lambda:1)
commands=[]
def forward():
    argv=symbols["cmd_argv"]
    argc=get(symbols["cmd_argc"])
    commands.append([string(get(argv+4*i)) for i in range(argc)])
hook("Cmd_ForwardToServer",forward)
hook_at(quit_stub,lambda:commands.append(["quit"]))
call("Cmd_AddCommand",text("quit"),quit_stub,text("test quit"))
for key in [223,224,225,226,ord("b")]:
    call("Key_Event",key,1)
    call("Key_Event",key,0)
    call("Cbuf_Execute")
assert commands==[["jointeam","2"],["jointeam","1"],["buy"]],commands
print("PASS: inherited Half-Life keys replaced; real parser and key events deliver CT/T join and physical buy; inherited gestures cleared")
