"""mixer-arm.py <prepared tree>: random sounds through the linked mixer against a plain copy of the
engine's own sums in Python. Also passes on trees from before the fast mixer (cz_mix.inc)."""
import ctypes,random,struct,subprocess,sys
from pathlib import Path
from unicorn import Uc,UC_ARCH_ARM,UC_MODE_ARM,UC_HOOK_CODE
from unicorn.arm_const import *
elf=Path(sys.argv[1])/'Xash3DS/cz3ds.elf'; symbols={}
for row in subprocess.check_output(['C:/devkitPro/devkitARM/bin/arm-none-eabi-nm.exe','-n',elf],text=True).splitlines():
    f=row.split()
    if len(f)==3: symbols.setdefault(f[2],int(f[0],16))
cpu=Uc(UC_ARCH_ARM,UC_MODE_ARM); cpu.ctl_set_cpu_model(UC_CPU_ARM_1176); cpu.reg_write(UC_ARM_REG_C1_C0_2,0xf00000); cpu.reg_write(UC_ARM_REG_FPEXC,0x40000000)
b=elf.read_bytes(); ph=struct.unpack_from('<I',b,28)[0]; step,count=struct.unpack_from('<HH',b,42)
for i in range(count):
    kind,off,addr,_,size,memsize,_,_=struct.unpack_from('<8I',b,ph+i*step)
    if kind==1: cpu.mem_map(addr,(memsize+4095)&~4095); cpu.mem_write(addr,b[off:off+size])
BASE=0x4000000; cpu.mem_map(BASE,0x1000000); STACK=BASE+0xff0000; END=BASE+0xfff000; top=[BASE+4096]
def alloc(n): a=top[0]; top[0]+=(n+47)&~31; assert top[0]<STACK-65536; return a
def put(a,*v): cpu.mem_write(a,struct.pack('<%dI'%len(v),*(x&0xffffffff for x in v)))
REG=[UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3]
def call(name,*args):
    sp=STACK; rest=args[4:]
    if rest: sp-=(len(rest)*4+7)&~7; put(sp,*rest)
    keep=[UC_ARM_REG_R4,UC_ARM_REG_R5,UC_ARM_REG_R6,UC_ARM_REG_R7,UC_ARM_REG_R8,UC_ARM_REG_R9,UC_ARM_REG_R10,UC_ARM_REG_R11]
    for i,r in enumerate(keep): cpu.reg_write(r,0x1000+i)
    for r,v in zip(REG,args): cpu.reg_write(r,v&0xffffffff)
    cpu.reg_write(UC_ARM_REG_SP,sp); cpu.reg_write(UC_ARM_REG_LR,END); cpu.emu_start(symbols[name],END,count=20_000_000)
    assert cpu.reg_read(UC_ARM_REG_PC)==END,name+' did not return'
    assert cpu.reg_read(UC_ARM_REG_SP)==sp and all(cpu.reg_read(r)==0x1000+i for i,r in enumerate(keep)),name+' lost registers'
def s32(x): return (x+2**31)%2**32-2**31
rng=random.Random(5)
call('S_InitScaletable') if 'S_InitScaletable' in symbols else None

# One sound into the mix.
def mixed(width,data,vol,start,rate,n):
    out=[]; i=0; frac=start
    for _ in range(n):
        s=data[i]
        out+=[s*(v&~1) if width==1 else (s*v)>>8 for v in vol]
        frac+=rate; i+=frac>>28; frac&=(1<<28)-1
    return out
src,dst,volume=alloc(40000),alloc(9000),alloc(8)
for case in range(400):
    width=rng.choice((1,1,2)); n=rng.choice((0,1,2,3,4,5,7,8,rng.randrange(1,1025))); rate=rng.choice((1<<28,1<<28,rng.randrange(1<<26,1<<29),2<<28,rng.randrange(1<<28,6<<28)))
    start=rng.randrange(1<<28); need=((start+rate*n)>>28)+2; odd=rng.randrange(4)*width; plain=rate==1<<28
    data=[rng.choice((-1<<(8*width-1),(1<<(8*width-1))-1,rng.randrange(-1<<(8*width-1),1<<(8*width-1)))) for _ in range(need)]
    vol=[rng.choice((0,1,255,254,rng.randrange(256))) for _ in 'lr']; before=[rng.randrange(-10**6,10**6) for _ in range(2*n+8)]
    cpu.mem_write(src+odd,struct.pack('<%d%s'%(need,'b' if width==1 else 'h'),*data)); put(volume,*vol); put(dst,*before)
    call('S_Mix8Mono' if width==1 else 'S_Mix16Mono',dst,volume,src+odd,start,rate,n)
    got=struct.unpack('<%di'%len(before),cpu.mem_read(dst,4*len(before))); want=[a+b for a,b in zip(before,mixed(width,data,vol,0 if plain else start,rate,n)+[0]*8)]
    assert list(got)==want,('mix',case,width,n,hex(rate),vol)
print('single sounds ok')

# Everything that plays, into the buffer of the sound chip. The digest is that of the engine's
# own mixer, whose loudest samples were cut at 32760 instead of 32767.
ENGINE='0194d863c9131fc0079b4e33'
sizes={}
for row in subprocess.check_output(['C:/devkitPro/devkitARM/bin/arm-none-eabi-nm.exe','-S',elf],text=True).splitlines():
    f=row.split()
    if len(f)==4: sizes.setdefault(f[3],int(f[1],16))
CH,SIZE=symbols['channels'],sizes['channels']//160
def word(a): return struct.unpack('<I',cpu.mem_read(a,4))[0]
def stub(name,answer):
    def hook(u,a,n,_): u.reg_write(UC_ARM_REG_R0,answer(u)&0xffffffff); u.reg_write(UC_ARM_REG_PC,u.reg_read(UC_ARM_REG_LR))
    cpu.hook_add(UC_HOOK_CODE,hook,begin=symbols[name],end=symbols[name]+3)
stub('S_LoadSound',lambda u: word(u.reg_read(UC_ARM_REG_R0)+256)); stub('CL_GetEntityByIndex',lambda u: 0)
def cvar(name,value):
    a=alloc(64); cpu.mem_write(a+12,struct.pack('<f',value)); put(a+20,int(value)); put(symbols[name],a); return a
for n in ('s_lerping','s_reverse_channels'): cvar(n,0)
cvar('dsp_off',1); loud=cvar('s_volume',0.7); [cvar(n,0.5) for n in ('s_musicvolume',) if n in symbols]
chip=alloc(16384); put(symbols['dma'],8192,0,4096,chip,1); call('MIX_InitAllPaintbuffers')
sounds=[]
for i in range(12):
    width=rng.choice((1,1,1,2)); rate=rng.choice((11025,22050,22050,22050,44100)); n=rng.randrange(3000,30000); data=alloc(n*width+16)
    cpu.mem_write(data,rng.randbytes(n*width)); wav=alloc(64); put(wav,rate|width<<16|1<<24,0xffffffff if i%4 else 0,n,0,0,data,n*width); sfx=alloc(320); put(sfx+256,wav); sounds.append(sfx)
def play(i):
    a=CH+i*SIZE; cpu.mem_write(a,bytes(SIZE)); put(a+16,rng.choice(sounds),rng.choice((0,3,40,200,255)),rng.choice((0,4,60,180,255)))
    put(a+60,rng.choice((100,100,95,104,109,60,150))); put(a+68,1,0,1)
for i in range(24): play(i)
put(symbols['total_channels'],24); put(symbols['paintedtime'],0); put(symbols['s_rawend'],0); put(symbols['s_listener'],*[0]*27); time=0; pcm=bytearray(); loudest=0
import hashlib
total=0
for turn in range(60):
    n=min(rng.choice((4,40,364,736,1024,1480,2048,2788)),4096-time%4096); at=time%4096
    if turn%5==0: play(rng.randrange(24))
    if turn==40: put(loud+12,struct.unpack('<I',struct.pack('<f',1.0))[0])
    call('MIX_PaintChannels',time+n); time+=n; assert word(symbols['paintedtime'])==time
    v=struct.unpack('<%dh'%(2*n),cpu.mem_read(chip+at*4,n*4)); loudest+=sum(abs(x)>=32760 for x in v); pcm+=struct.pack('<%dh'%(2*n),*(max(-32760,min(32760,x)) for x in v)); total+=n
digest=hashlib.sha256(pcm).hexdigest()[:24]
assert any(pcm) and 0<loudest<total*2,'nothing, or nothing but noise'
print('samples',total,'cut',loudest,digest)
if len(sys.argv)>2: open(sys.argv[2],'wb').write(pcm)
assert digest==ENGINE,'the mix differs from the engine\'s'
print('mixer ok')
