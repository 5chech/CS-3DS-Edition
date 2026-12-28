"""Hit box bones for bullets: the short version against the full one, compiled ARM code,
   on every player model. usage: hit-bones-arm.py <prepared directory>"""
import sys,struct,subprocess,random,glob,os
from unicorn import *; from unicorn.arm_const import *
elf=sys.argv[1]+'/Xash3DS/cz3ds.elf'
nm=subprocess.run(['C:/devkitPro/devkitARM/bin/arm-none-eabi-nm',elf],capture_output=True,text=True).stdout
by={l[11:]:int(l[:8],16) for l in nm.splitlines() if l[:8].strip()}
find=lambda part:next(v for k,v in by.items() if k.startswith('czcs_server_') and part in k)
u=Uc(UC_ARCH_ARM,UC_MODE_ARM); u.ctl_set_cpu_model(UC_CPU_ARM_1176); u.reg_write(UC_ARM_REG_C1_C0_2,0xf<<20); u.reg_write(UC_ARM_REG_FPEXC,1<<30); u.reg_write(UC_ARM_REG_FPSCR,0x03c00000)
b=open(elf,'rb').read(); ph,=struct.unpack_from('<I',b,28); num,=struct.unpack_from('<H',b,44)
seg=[struct.unpack_from('<8I',b,ph+32*i) for i in range(num)]; seg=[s for s in seg if s[0]==1]
lo=min(s[2] for s in seg)&~4095; hi=max(s[2]+s[5] for s in seg)+8191&~4095; u.mem_map(lo,hi-lo)
for s in seg: u.mem_write(s[2],b[s[1]:s[1]+s[4]])
DATA=0x20000000; u.mem_map(DATA,0x1000000); END,STUB,ORIGIN,ANGLES,CONTROL,EDICT,ROT,BONES,STACK=(DATA+i for i in (0,0x100,0x200,0x210,0x220,0x1000,0x3000,0x4000,0x100000)); HDR=DATA+0x200000
put=lambda a,*v:u.mem_write(a,struct.pack('<%dI'%len(v),*v)); put(END,0xe1a00000,0xe1a00000)
state={}
def give(name,value,real=False):
    def hook(u,a,s,_):
        v=value()
        if real: u.reg_write(UC_ARM_REG_S0,struct.unpack('<I',struct.pack('<f',v))[0])
        else: u.reg_write(UC_ARM_REG_R0,v)
        u.reg_write(UC_ARM_REG_PC,u.reg_read(UC_ARM_REG_LR))
    u.hook_add(UC_HOOK_CODE,hook,begin=name,end=name+3)
give(STUB,lambda:HDR); give(find('GetPlayerYaw'),lambda:state['yaw'],1); give(find('GetPlayerPitch'),lambda:state['pitch'],1); give(find('GetPlayerGaitseq'),lambda:state['gait']); give(find('UTIL_GetPlayerGaitYaw'),lambda:state['turn'],1)
engine=by['czcs_server_IEngineStudio']; put(engine,*[STUB]*8); put(by['czcs_server_g_pRotationMatrix'],ROT); put(by['czcs_server_g_pBoneTransform'],BONES)
globals_=find('gpGlobals'); put(globals_,DATA+0x5000) if 'gpGlobals' in str(by) else None
give(find('ENTINDEX'),lambda:1) if any('ENTINDEX' in k for k in by) else None
fn=find('SV_StudioSetupBonesP7model_s'); total=0; worst=0; rng=random.Random(7); steps=[0]; cost=[0,0]
def count(u,a,s,_): steps[0]+=s//4
u.hook_add(UC_HOOK_BLOCK,count)
def run(sequence,frame,ent):
    f=lambda v:struct.unpack('<I',struct.pack('<f',v))[0]
    for r,v in ((UC_ARM_REG_R0,DATA+0x6000),(UC_ARM_REG_R1,sequence),(UC_ARM_REG_R2,ANGLES),(UC_ARM_REG_R3,ORIGIN),(UC_ARM_REG_S0,f(frame)),(UC_ARM_REG_SP,STACK),(UC_ARM_REG_LR,END)): u.reg_write(r,v)
    put(STACK,CONTROL,CONTROL,0xffffffff,ent); steps[0]=0; u.emu_start(fn,END); return steps[0]
for path in sorted(glob.glob('Half-Life/cstrike/models/player/*/*.mdl')):
    m=open(path,'rb').read()
    if len(m)<100000 or m[:4]!=b'IDST': continue
    u.mem_write(HDR,bytes(0x700000)); u.mem_write(HDR,m); H=struct.unpack_from('<27i',m,136); nseq=H[7]; boxes=sorted({struct.unpack_from('<i',m,H[6]+32*i)[0] for i in range(H[5])}); here=0
    for sequence in range(nseq):
        for ent in (EDICT,0):
            state.update(yaw=rng.uniform(0,255),pitch=rng.uniform(0,255),gait=rng.randrange(8),turn=rng.uniform(-180,180)); frame=rng.uniform(0,255); put(EDICT,0); u.mem_write(EDICT,bytes(1024))
            u.mem_write(ORIGIN,struct.pack('<3f',*[rng.uniform(-2000,2000) for _ in range(3)])); u.mem_write(ANGLES,struct.pack('<3f',rng.uniform(-10,10),rng.uniform(-180,180),0)); got=[]
            for full in (1,0):
                put(HDR+136+20,0 if full else H[5]); cost[1-full]+=run(sequence,frame,ent); got.append([struct.unpack('<12f',u.mem_read(BONES+48*k,48)) for k in boxes]); u.mem_write(BONES,bytes(128*48))
            d=max(abs(x-y) for p,q in zip(*got) for x,y in zip(p,q)); assert d<.01,(path,sequence,bool(ent),d); worst=max(worst,d); here+=1
    total+=here
print(f'PASS: {total} poses, largest difference {worst:.6f}, instructions {cost[0]//total} before, {cost[1]//total} now')
