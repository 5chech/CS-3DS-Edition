"""replay.py <prepared folder> <snapshot> <out.pickle> [sound=N: samples played since the last frame, for a capture made with "mixer"]
Replays one saved frame with an original 3DS's caches: 16 KB 4-way instruction and data caches,
32-byte lines, no L2, 100 cycles per miss. GPU, sound and system calls are left out."""
import sys,time,re,pathlib,subprocess,struct,collections,bisect,pickle
from unicorn import *; from unicorn.arm_const import *
prep=pathlib.Path(sys.argv[1]).resolve(); k=0
nm=subprocess.run(['C:/devkitPro/devkitARM/bin/arm-none-eabi-nm','-C','-n',str(prep/'Xash3DS/cs3ds.elf')],capture_output=True,text=True).stdout
syms=[(int(l[:8],16),l[11:].split('(')[0]) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'tTwW']; addrs=[a for a,_ in syms]; by={n:a for a,n in syms}; by.update({l[11:]:int(l[:8],16) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'dDbBrR' and 'impure' in l})
for l in nm.splitlines():
    if l[9:10] in 'dDbBrR' and l[:8].strip(): by.setdefault(l[11:].strip(),int(l[:8],16))
starts={a:n for a,n in syms}
def fn(pc): return syms[bisect.bisect_right(addrs,pc)-1][1]
regs,start,stop,rv,saved=pickle.load(open(sys.argv[2],'rb')); raw=bytes.fromhex(regs); R=struct.unpack_from('<16I',raw)
if 1:
    if 1:
        uc=Uc(UC_ARCH_ARM,UC_MODE_ARM); uc.ctl_set_cpu_model(UC_CPU_ARM_1176)
        uc.reg_write(UC_ARM_REG_C1_C0_2,0xf<<20); uc.reg_write(UC_ARM_REG_FPEXC,1<<30)
        for i in range(13): uc.reg_write(UC_ARM_REG_R0+i,R[i])
        uc.reg_write(UC_ARM_REG_SP,R[13]); uc.reg_write(UC_ARM_REG_LR,R[14]); uc.reg_write(UC_ARM_REG_FPSCR,0x03c00000)
        for pg,b in saved.items(): uc.mem_map(pg,4096); uc.mem_write(pg,b)
        TL=0x7fff0000; uc.mem_map(TL,4096)
        for o in range(0,0x200,4): uc.mem_write(TL+o,struct.pack('<I',rv))
        uc.mem_write(TL,struct.pack('<I',0x21545624)); INCS=[]; CNTS=[]; res=[]; pages=[len(saved)]
        big=collections.Counter()
        ic=[collections.OrderedDict() for _ in range(128)]; dc=[collections.OrderedDict() for _ in range(128)]
        I=collections.Counter();IM=collections.Counter();DM=collections.Counter();DW=collections.Counter();DP=collections.Counter();cur=[0,'?']; W=[0]
        phase=collections.Counter()
        def touch(c,line,wr=False):
            s=c[line&127]
            if line in s:
                s.move_to_end(line); 
                if wr: s[line]=True
                return 0
            ev=0
            if len(s)>=4: ev=s.popitem(last=False)[1]
            s[line]=wr; return 2 if ev else 1
        fc={}; MS,MC,HG=by['memset'],by['memcpy'],by.get('hashTableGet',0)
        stack=[]; INC=collections.Counter(); CNT=collections.Counter(); run=[0.0]
        def block(u,a,sz,_):
            while stack and a==stack[-1][0]:
                _r,_f,_c=stack.pop()
                if not any(q[1]==_f for q in stack): INC[_f]+=run[0]-_c
            if a in starts:
                lr=u.reg_read(UC_ARM_REG_LR)&~1; n=starts[a]; CNT[(n,stack[-1][1] if stack else '-')]+=1
                if len(stack)<400: stack.append((lr,n,run[0]))
            run[0]+=sz>>2
            f=fc.get(a)
            if f is None: f=fc[a]=fn(a)
            cur[1]=f; I[f]+=sz>>2
            if a==MS or a==MC: big[(f,fn(u.reg_read(UC_ARM_REG_LR)))]+=u.reg_read(UC_ARM_REG_R2)
            elif a==HG: big[(f,fn(u.reg_read(UC_ARM_REG_LR)))]+=1
            for l in range(a>>5,(a+sz+31)>>5):
                if touch(ic,l): IM[f]+=1; run[0]+=100
        def mem(u,acc,a,sz,v,_):
            r=touch(dc,a>>5,acc==UC_MEM_WRITE)
            if r: run[0]+=100 if r==1 else 150; DM[cur[1]]+=1; DP[(cur[1],a>>12)]+=1
            if r==2: DW[cur[1]]+=1
        uc.hook_add(UC_HOOK_BLOCK,block); uc.hook_add(UC_HOOK_MEM_READ|UC_HOOK_MEM_WRITE,mem)
        skip=[by[n] for n in ('_queueWaitAndClear','_queueRun','_queuePresent','GX_FlushCacheRegions','GX_ProcessCommandList','GX_DisplayTransfer','GX_TextureCopy','gspWaitForVBlank','gspIsPresentPending','CZDiag_Log','GSPGPU_FlushDataCache','NET_GetPacket','sendto','recvfrom','HTTP_Run') if n in by]
        def stub(u,a,sz,_):
            if a in skipset: u.reg_write(UC_ARM_REG_R0,0); u.reg_write(UC_ARM_REG_PC,u.reg_read(UC_ARM_REG_LR))
        skipset=set(skip)
        for a in skip: uc.hook_add(UC_HOOK_CODE,stub,begin=a,end=a+3)
        sound=int(next((a[6:] for a in sys.argv if a.startswith('sound=')),'0')); word=lambda n:struct.unpack('<I',uc.mem_read(by.get(n) or next(v for k,v in by.items() if k.startswith(n+'.')),4))[0]
        if sound:
            played=[0]
            def position(u,a,sz,_):
                u.reg_write(UC_ARM_REG_R0,(word('oldsamplepos')+(sound if not played[0] else 0))&4095); played[0]+=1; u.reg_write(UC_ARM_REG_PC,u.reg_read(UC_ARM_REG_LR))
            uc.hook_add(UC_HOOK_CODE,position,begin=by['SNDDMA_GetDMAPos'],end=by['SNDDMA_GetDMAPos']+3)
            def painted(u,a,sz,_): played.append(word('paintedtime'))
            for n in ('Host_ClientFrame','CZPerf_Frame'): uc.hook_add(UC_HOOK_CODE,painted,begin=by[n],end=by[n]+3)
        tick=[1<<40]; svcs=collections.Counter()
        def intr(u,no,_):
            pc=u.reg_read(UC_ARM_REG_PC); ins=struct.unpack('<I',u.mem_read(pc-4,4))[0]; n=ins&0xff; svcs[n]+=1
            if n==0x28: tick[0]+=3000; u.reg_write(UC_ARM_REG_R0,tick[0]&0xffffffff); u.reg_write(UC_ARM_REG_R1,tick[0]>>32)
            else: u.reg_write(UC_ARM_REG_R0,0)
        uc.hook_add(UC_HOOK_INTR,intr)
        uc.reg_write(UC_ARM_REG_C13_C0_3,TL)
        snaps=[]
        def mark(u,a,sz,_): snaps.append((dict(I),dict(IM),dict(DM),dict(DW)))
        uc.hook_add(UC_HOOK_CODE,mark,begin=by['Host_ClientFrame'],end=by['Host_ClientFrame']+3)
        # A recording has the memory of one frame. More sound than in that frame needs more of the
        # sound buffer (dma.buffer, 16 KB) or of the engine's own variables, and nothing else.
        def missing(u,acc,a,sz,v,_):
            chip=word('dma')and struct.unpack('<I',u.mem_read(by['dma']+12,4))[0]
            if not (sound and (chip<=a<chip+16384 or by['paintbuffer']-65536<=a<by['paintbuffer']+65536)): return False
            u.mem_map(a&~4095,4096); return True
        uc.hook_add(UC_HOOK_MEM_UNMAPPED,missing)
        t=time.time()
        try: uc.emu_start(start,by['CZPerf_Frame'],timeout=40*10**6)
        except UcError as x: print('stopped',x,'pc %x %s lr %s'%(uc.reg_read(UC_ARM_REG_PC),fn(uc.reg_read(UC_ARM_REG_PC)),fn(uc.reg_read(UC_ARM_REG_LR))))
        done=uc.reg_read(UC_ARM_REG_PC)==by['CZPerf_Frame']
        print('frame',k,'finished' if done else 'INCOMPLETE '+fn(uc.reg_read(UC_ARM_REG_PC))+' lr '+fn(uc.reg_read(UC_ARM_REG_LR))+' r0-3 %x %x %x'%tuple(uc.reg_read(UC_ARM_REG_R0+i) for i in range(3)),'sec',round(time.time()-t),'pages',pages[0],'svc',dict(svcs))
        print('callers',big.most_common(16))
        if sound: print('sound updates',played[0],'samples mixed',word('paintedtime')-played[1])
        while stack:
            _r,_f,_c=stack.pop()
            if not any(q[1]==_f for q in stack): INC[_f]+=run[0]-_c
        INCS.append(INC); CNTS.append(CNT)
        res.append((snaps[0] if snaps else None,(dict(I),dict(IM),dict(DM),dict(DW))))

pickle.dump((res[0],INCS[0],CNTS[0],big),open(sys.argv[3],'wb'))
