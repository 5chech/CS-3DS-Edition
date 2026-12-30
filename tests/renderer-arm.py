"""Check linked picaGL output against the pinned pre-optimization command stream."""
import re
import struct
import subprocess
import sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *
elf=Path(sys.argv[1])/"Xash3DS/cs3ds.elf"
prefix="arm-none-eabi-" if not Path("C:/devkitPro/devkitARM/bin").exists() else "C:/devkitPro/devkitARM/bin/arm-none-eabi-"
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
# Pinned picaGL layout on ARM. Exercise both texture-unit configurations.
instructions=0
def count_inst(*args):
    global instructions
    instructions+=1
cpu.hook_add(UC_HOOK_CODE,count_inst)
import random,hashlib
rng=random.Random(12345)
state=alloc(32768)
buf=alloc(256)
put(symbols["pglState"],state)
put(symbols["gpuCmdBuf"],buf)
put(symbols["gpuCmdBufSize"],64)
digest=hashlib.sha256()
for i in range(1024):
    cpu.mem_write(state+2497,bytes([i%2]))
    cpu.mem_write(state+2852,rng.randbytes(32))
    put(symbols["gpuCmdBufOffset"],2)
    cpu.mem_write(buf,b'\xAB'*100)
    for j in range(3):
        cpu.reg_write(UC_ARM_REG_S0+j,rng.getrandbits(32))
    cpu.reg_write(UC_ARM_REG_SP,stack)
    cpu.reg_write(UC_ARM_REG_LR,end)
    cpu.emu_start(symbols["glVertex3f"],end,count=5000)
    assert cpu.reg_read(UC_ARM_REG_PC)==end
    n=get(symbols["gpuCmdBufOffset"])
    assert n==14+4*(i%2),n
    digest.update(cpu.mem_read(buf,100))
print(digest.hexdigest())
print("ARM instructions",instructions)
assert digest.hexdigest()=="1b5506c7f8a6bbf9c17da4980ab33a58a2b6e62c7de7a2c88438b6dfa407ac5a"
if "--vertices-only" in sys.argv:
    sys.exit(0)
state=alloc(32768)
buf=alloc(4096)
put(symbols["pglState"],state)
put(symbols["gpuCmdBuf"],buf)
put(symbols["gpuCmdBufSize"],1024)
def call(name,arg=0):
    cpu.reg_write(UC_ARM_REG_R0,arg)
    cpu.reg_write(UC_ARM_REG_SP,stack)
    cpu.reg_write(UC_ARM_REG_LR,end)
    cpu.emu_start(symbols[name],end,count=20000)
    assert cpu.reg_read(UC_ARM_REG_PC)==end
cpu.reg_write(UC_ARM_REG_D0,0)
cpu.reg_write(UC_ARM_REG_D1,0x3ff0000000000000)
call('glDepthRange')
cpu.reg_write(UC_ARM_REG_S0,0xbf800000)
cpu.reg_write(UC_ARM_REG_S1,0xc0000000)
call('glPolygonOffset')
values=[]
for toggle in ['glDisable','glEnable','glDisable']:
    put(symbols['gpuCmdBufOffset'],0)
    call(toggle,0x8037)
    call('_stateFlush')
    words=[get(buf+4*i) for i in range(get(symbols['gpuCmdBufOffset']))]
    print(toggle,list(map(hex,words)))
    values.extend(words[i-1] for i in range(1,len(words),2) if words[i]&1023==0x4e)
assert values==[0x3f0000,0x3efffe,0x3f0000],values
# Compare repeated immediate draws, a texture-unit switch and a return to single texturing.
def emit(second):
    cpu.mem_write(state+2497,bytes([second]))
    start=get(symbols["gpuCmdBufOffset"])
    call("glBegin",6)
    call("glEnd")
    return get(symbols["gpuCmdBufOffset"])-start
put(symbols["gpuCmdBufOffset"],0)
lengths=[emit(i) for i in (0,0,1,1,0)]
print("draw words",lengths)
assert lengths==[30,18,30,18,30],lengths
# Check the limit before the next primitive without invoking a real GPU.
big=alloc(0x100000)
put(symbols["gpuCmdBuf"],big)
put(symbols["gpuCmdBufSize"],0x40000)
flushes=[]
def intercept(vm,addr,size,data):
    flushes.append(get(symbols["gpuCmdBufOffset"]))
    vm.reg_write(UC_ARM_REG_PC,vm.reg_read(UC_ARM_REG_LR))
cpu.hook_add(UC_HOOK_CODE,intercept,begin=symbols["_batchFull"],end=symbols["_batchFull"])
put(symbols["gpuCmdBufOffset"],0)
for i in range(595): emit(0)
assert flushes==[595*18],flushes
state=alloc(32768)
put(symbols["pglState"],state)
# What was sent before stays known, so this draw takes the short form.
put(symbols["gpuCmdBufOffset"],0x10000-18)
emit(0)
assert flushes==[595*18,0x10000],flushes
print("PASS: declaration reuse, changes and both flush limits")
