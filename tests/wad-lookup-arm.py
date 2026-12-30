"""Check linked ARM WAD lookup and BSP worldspawn parsing against owned Dust2 assets."""
import struct
import subprocess
import sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *
elf = Path(sys.argv[1]) / "Xash3DS/cs3ds.elf"
prefix = "C:/devkitPro/devkitARM/bin/arm-none-eabi-"
symbols = {}
for line in subprocess.check_output([prefix+"nm.exe","-n",elf],text=True).splitlines():
    f=line.split()
    if len(f)==3: symbols[f[2]]=int(f[0],16)
cpu=Uc(UC_ARCH_ARM,UC_MODE_ARM)
b=elf.read_bytes()
ph=struct.unpack_from("<I",b,28)[0]
step,count=struct.unpack_from("<HH",b,42)
for i in range(count):
    kind,off,addr,_,size,memsize,_,_=struct.unpack_from("<8I",b,ph+i*step)
    if kind==1:
        cpu.mem_map(addr,(memsize+4095)&~4095)
        cpu.mem_write(addr,b[off:off+size])
base=0x04000000
cpu.mem_map(base,0x2000000)
stack,end=base+0x1ff0000,base+0x1fff000
next_addr=base+0x100000
def put(addr,v): cpu.mem_write(addr,struct.pack("<I",v))
def get(addr): return int.from_bytes(cpu.mem_read(addr,4),"little")
def string(addr):
    out=bytearray()
    while cpu.mem_read(addr+len(out),1)!=b"\0": out.extend(cpu.mem_read(addr+len(out),1))
    return out.decode("ascii")
regs=[UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3]
def r(n):return cpu.reg_read(regs[n])
def allocate(size):
    global next_addr
    result=next_addr
    next_addr+=(size+31)&~15
    assert next_addr<stack
    return result
def hook(name,fn):
    def handle(vm,addr,size,data):
        vm.reg_write(UC_ARM_REG_R0,fn() or 0)
        vm.reg_write(UC_ARM_REG_PC,vm.reg_read(UC_ARM_REG_LR))
    cpu.hook_add(UC_HOOK_CODE,handle,begin=symbols[name],end=symbols[name])
def call(name,*args):
    for reg,value in zip(regs,args):cpu.reg_write(reg,value)
    cpu.reg_write(UC_ARM_REG_SP,stack)
    cpu.reg_write(UC_ARM_REG_LR,end)
    cpu.emu_start(symbols[name],end,count=60000000)
    assert cpu.reg_read(UC_ARM_REG_PC)==end,name
    return r(0)
def text(value):
    addr=allocate(len(value)+1)
    cpu.mem_write(addr,value.encode()+b"\0")
    return addr
handles={}
active=set()
peak=0
def openfile():
    global peak
    if len(active)>=16:return -1
    path=string(r(0))
    data=Path(path).read_bytes()
    fd=len(handles)+10
    handles[fd]=[data,0]
    active.add(fd)
    peak=max(peak,len(active))
    return fd
def read():
    data,pos=handles[r(0)]
    chunk=data[pos:pos+r(2)]
    cpu.mem_write(r(1),chunk)
    handles[r(0)][1]+=len(chunk)
    return len(chunk)
def seek():
    # SDK off_t is 64-bit and aligned to r2/r3.
    fd=r(0)
    off=r(2)|(r(3)<<32)
    whence=get(cpu.reg_read(UC_ARM_REG_SP))
    data,pos=handles[fd]
    target=off if whence==0 else pos+off if whence==1 else len(data)+off
    handles[fd][1]=target
    cpu.reg_write(UC_ARM_REG_R1,0)
    return target
hook("_Mem_Alloc",lambda:allocate(r(1)))
hook("_Mem_AllocPool",lambda:allocate(512))
hook("_Mem_Free",lambda:0)
hook("open",openfile)
hook("read",read)
hook("lseek",seek)
hook("close",lambda:active.discard(r(0)))
hook("stat",lambda:0)
hook("MsgDev",lambda:0)
head=0
for path in sorted(Path("Half-Life/valve").glob("*.wad")) + sorted(Path("Half-Life/cstrike").glob("*.wad")):
    wad=call("W_Open",text(str(path).replace(chr(92),"/")),text("rb"))
    assert wad,path
    search=allocate(1040)
    put(search+1028,wad)
    put(search+1036,head)
    head=search
put(symbols["fs_searchpaths"],head)
bsp=Path("Half-Life/cstrike/maps/de_dust2.bsp").read_bytes()
offset,length=struct.unpack_from("<ii",bsp,4+2*8)
texture_count=struct.unpack_from("<i",bsp,offset)[0]
found=missing=embedded=0
assert len(active)<=4, "Archive indexing kept more than the four packs it may keep open"
for i in range(texture_count):
    rel=struct.unpack_from("<i",bsp,offset+4+i*4)[0]
    if rel<0:continue
    name=bsp[offset+rel:offset+rel+16].split(b"\0")[0].decode()
    internal=struct.unpack_from("<i",bsp,offset+rel+24)[0]>0
    if internal:embedded+=1;continue
    result=0
    for wad in ["cs_dust","decals","halflife"]:
        result=call("FS_FindFileInternal",text(wad+".wad/"+name+".mip"),0,0,0)
        if result:break
    if result:
        found+=1
        index=base+512
        result=call("FS_FindFileInternal",text(wad+".wad/"+name+".mip"),index,0,0)
        archive=get(result+1028)
        entry=get(archive+1044)+32*get(index)
        out_size=base+520
        loaded=call("W_ReadLump",archive,entry,out_size)
        assert loaded and get(out_size)>40,name
        assert string(loaded).lower()==name.lower(),name
        assert len(active)<=4, "More than four archives left open"
    else:
        print("missing",name)
        missing+=1
print("WAD",found,"missing",missing,"embedded",embedded)
assert missing==0


args=[prefix+"gdb.exe","-nx","-batch",elf]
for expr in ["world.loading","loadmodel","mod_base","wadlist.count","wadlist.wadnames"]:
    args.extend(["-ex","p/x (unsigned)&"+expr])
import re
addresses=[int(v,16) for v in re.findall(r"\$\d+ = (0x[0-9a-f]+)",subprocess.check_output(args,text=True))]
loading,model_ptr,base_ptr,count_ptr,names_ptr=addresses
data=allocate(len(bsp))
cpu.mem_write(data,bsp)
put(loading,1)
put(model_ptr,allocate(512))
put(base_ptr,data)
call("Mod_LoadEntities",data+4)
names=[string(names_ptr+i*32) for i in range(get(count_ptr))]
print("Parsed world WADs",names)
assert names[:3]==["halflife","decals","cs_dust"]

assert len(active)<=4 and peak<=5
print("PASS: all WADs indexed and Dust2 lumps read with a 16-handle limit; peak",peak)
