"""check-moves.py <emulator folder> <prepared folder> <map> <out prefix> [fight] [wait=N] [cases=N]
Box moves and position tests of every hull with and without the quick bounds test, and every
navigation link through the packed copy and through the original lists. Results must be the same."""
import pickle,sys,time,re,pathlib,subprocess,socket,struct,json,collections,bisect
from unicorn import *; from unicorn.arm_const import *
emu,prep=(pathlib.Path(a).resolve() for a in sys.argv[1:3]); m,out=sys.argv[3:5]; A=sys.argv[5:]
port=24701 if emu.name.endswith('-b') else 24702; CASES=int(next((a[6:] for a in A if a.startswith('cases=')),'3000')); frames=int(next((a[7:] for a in A if a.startswith('frames=')),'1'))
sd=emu/'user/sdmc/3ds/cs3ds'; config=emu/'user/config/qt-config.ini'; script=sd/'runtime/cstrike/userconfig.d/mapcheck.cfg'; flag=sd/'runtime/cstrike/cz-test-mode.flag'
nm=subprocess.run(['C:/devkitPro/devkitARM/bin/arm-none-eabi-nm','-C','-n',str(prep/'Xash3DS/cs3ds.elf')],capture_output=True,text=True).stdout
syms=[(int(l[:8],16),l[11:].split('(')[0]) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'tTwW']; addrs=[a for a,_ in syms]; by={n:a for a,n in syms}; by.update({l[11:]:int(l[:8],16) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'dDbBrR' and re.search('impure|cz_box|areanodes|cz_solidLists| box[.]|NavAreaList|m_linksPacked',l)})
starts={a:n for a,n in syms}
def fn(pc): return syms[bisect.bisect_right(addrs,pc)-1][1]
script.parent.mkdir(exist_ok=True); saved=config.read_bytes(); text=saved.decode('utf-8','replace')
for k,v in(('use_gdbstub','true'),('gdbstub_port',str(port)),('frame_limit','100'),('cpu_clock_percentage','33')):
    text=re.sub(rf'(?m)^{k}=.*$',f'{k}={v}',text); text=re.sub(rf'(?m)^{k}\\default=.*$',lambda _:f'{k}\\default=false',text)
class RSP:
    def __init__(s):
        for _ in range(40):
            try: s.c=socket.create_connection(('127.0.0.1',port),30); break
            except OSError: time.sleep(.5)
        s.b=b''
    def send(s,p): s.c.sendall(b'$'+p.encode()+b'#%02x'%(sum(p.encode())&255))
    def recv(s,t=60):
        s.c.settimeout(t)
        while True:
            i=s.b.find(b'$'); j=s.b.find(b'#',i)
            if i>=0 and j>0 and len(s.b)>=j+3: r=s.b[i+1:j]; s.b=s.b[j+3:]; s.c.sendall(b'+'); return r.decode('latin1')
            d=s.c.recv(65536)
            if not d: raise EOFError
            s.b+=d
    def cmd(s,p,t=60): s.send(p); return s.recv(t)
e=None; made=not flag.exists(); modes=[]
try:
    config.write_bytes(text.encode()); flag.touch(); (sd/'shots').mkdir(exist_ok=True); modes=[sd/'shots'/(a+'.on') for a in ('follow','idle','fight') if a in A]; [f.touch() for f in modes]
    script.write_text('\n'.join(['wait','wait','fps_max 60','set cz_lan_match 0','set cz_test_match 1','set cz_bot_match 1','alias cz_pause "wait;wait;wait;wait;wait"','alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"','alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1"','maxplayers 10;latch;set cz_bot_count 9;set cz_fill_bots 1;set cz_team_target 5',(f'cz_lan_host {m} 5 0' if 'host' in A else f'map {m}'),'']))
    old={p.name for p in sd.glob('engine-*-0.log')}
    e=subprocess.Popen([str(emu/'azahar.exe'),str(prep/'Xash3DS/cs3ds.3dsx')],cwd=emu); time.sleep(3); g=RSP(); g.cmd('?')
    g.send('c'); t0=time.time(); log=None
    while time.time()-t0<100:
        log=log or next((p for p in sd.glob('engine-*-0.log') if p.name not in old),None)
        if log and 'phase=class_begin' in log.read_text(errors='replace'): break
        time.sleep(.3)
    else: raise SystemExit('no match')
    time.sleep(float(next((a[5:] for a in A if a.startswith('wait=')),'6')))
    gap=float(next((a[4:] for a in A if a.startswith('gap=')),'1.3')); res=[]; INCS=[]; CNTS=[]
    for k in range(frames):
        g.c.sendall(b'\x03'); g.recv()
        start=by['PM_PlayerTraceExt']; print('bp',g.cmd(f'Z0,{start:x},4'))
        r=g.cmd('c'); 
        g.cmd(f'z0,{start:x},4'); regs=g.cmd('g'); raw=bytes.fromhex(regs)
        R=struct.unpack_from('<16I',raw)
        if k==0: print(r[:60],'reglen',len(raw),'pc %x sp %x'%(R[15],R[13]))
        uc=Uc(UC_ARCH_ARM,UC_MODE_ARM); uc.ctl_set_cpu_model(UC_CPU_ARM_1176)
        uc.reg_write(UC_ARM_REG_C1_C0_2,0xf<<20); uc.reg_write(UC_ARM_REG_FPEXC,1<<30)
        for i in range(13): uc.reg_write(UC_ARM_REG_R0+i,R[i])
        uc.reg_write(UC_ARM_REG_SP,R[13]); uc.reg_write(UC_ARM_REG_LR,R[14]); uc.reg_write(UC_ARM_REG_FPSCR,0x03c00000)
        tls=int(re.search(r'x',"x").start())
        pages=[0]; saved_pages={}
        def unmapped(u,acc,addr,size,val,_):
            for pg in {addr&~0xfff,(addr+size-1)&~0xfff}:
                for o in range(0,4096,1024): g.send(f'm{pg+o:x},400')
                d=[g.recv() for _ in range(4)]
                if any(x.startswith('E') or len(x)!=2048 for x in d): print('unreadable %x pc %x %s'%(addr,u.reg_read(UC_ARM_REG_PC),fn(u.reg_read(UC_ARM_REG_PC)))); d=None
                else: d=bytes.fromhex(''.join(d))
                try: u.mem_map(pg,4096)
                except UcError: continue
                if d: u.mem_write(pg,d); saved_pages[pg]=d
                pages[0]+=1
            return True
        uc.hook_add(UC_HOOK_MEM_UNMAPPED,unmapped)
        TL=0x7fff0000; uc.mem_map(TL,4096)
        ip=next((by[n] for n in ('_global_impure_ptr','_impure_ptr') if n in by),None); rv=struct.unpack('<I',bytes.fromhex(g.cmd(f'm{ip:x},4')))[0] if ip else 0
        for o in range(0,0x200,4): uc.mem_write(TL+o,struct.pack('<I',rv))
        uc.mem_write(TL,struct.pack('<I',0x21545624))
        skip=[by[n] for n in ('_queueWaitAndClear','_queueRun','_queuePresent','GX_FlushCacheRegions','GX_ProcessCommandList','GX_DisplayTransfer','GX_TextureCopy','gspWaitForVBlank','gspIsPresentPending','CZDiag_Log','GSPGPU_FlushDataCache','NET_GetPacket','sendto','recvfrom','HTTP_Run') if n in by]
        def stub(u,a,sz,_):
            if a in skipset: u.reg_write(UC_ARM_REG_R0,0); u.reg_write(UC_ARM_REG_PC,u.reg_read(UC_ARM_REG_LR))
        skipset=set(skip)
        for a in skip: uc.hook_add(UC_HOOK_CODE,stub,begin=a,end=a+3)
        tick=[1<<40]; svcs=collections.Counter()
        def intr(u,no,_):
            pc=u.reg_read(UC_ARM_REG_PC); ins=struct.unpack('<I',u.mem_read(pc-4,4))[0]; n=ins&0xff; svcs[n]+=1
            if n==0x28: tick[0]+=3000; u.reg_write(UC_ARM_REG_R0,tick[0]&0xffffffff); u.reg_write(UC_ARM_REG_R1,tick[0]>>32)
            else: u.reg_write(UC_ARM_REG_R0,0)
        uc.hook_add(UC_HOOK_INTR,intr)
        uc.reg_write(UC_ARM_REG_C13_C0_3,TL)
        import random
        STOP=0x7ffe0000; uc.mem_map(STOP,4096); ARG=STOP+0x100; rng=random.Random(5); bad=[0]
        def call(f,*a):
            uc.reg_write(UC_ARM_REG_SP,R[13]-0x400); uc.reg_write(UC_ARM_REG_LR,STOP)
            for i,x in enumerate(a[:4]): uc.reg_write(UC_ARM_REG_R0+i,x)
            for i,x in enumerate(a[4:]): uc.mem_write(R[13]-0x400+4*i,struct.pack('<I',x&0xffffffff))
            uc.emu_start(f,STOP,count=30000000); return uc.reg_read(UC_ARM_REG_R0)
        def rd(a,n):
            for pg in range(a&~4095,a+n,4096):
                try: uc.mem_read(pg,1)
                except UcError: unmapped(uc,0,pg,1,0,None)
            return bytes(uc.mem_read(a,n))
        w=lambda a:struct.unpack('<I',rd(a,4))[0]
        rd(R[13]-0x1c00,0x1c80); pm=R[1]; num,ents=w(R[13]+4),w(R[13]+8); PE=224; f3=lambda a:struct.unpack('<3f',rd(a,12))
        num,ents=w(R[13]+4),w(R[13]+8); PE=224; OFF=ents-pm; hull=pm+188
        f3=lambda a:struct.unpack('<3f',rd(a,12)); objects=[]
        for i in range(1,num):
            p=ents+PE*i; mo=w(p+48); o=f3(p+36)
            lo,hi=(f3(mo+84),f3(mo+96)) if mo else (f3(p+60),f3(p+72))
            objects.append((i,mo,o,lo,hi))
        print('server',w(pm+4),'objects',num,'with a brush model',sum(1 for b in objects if b[1]))
        MISS=next(a for n,a in by.items() if n.startswith('CZ_MoveMissesBounds')); code=rd(MISS,8); hits=[0]
        uc.hook_add(UC_HOOK_CODE,lambda u,a,s,_:hits.__setitem__(0,hits[0]+1),begin=MISS,end=MISS+3)
        def spot(k):
            b=rng.choice(objects); return [rng.uniform(b[2][q]+b[3][q]-k,b[2][q]+b[4][q]+k) for q in range(3)]
        moves=[]
        for q in range(CASES):
            a=spot(rng.choice((20,45,90))); r=rng.choice((3,12,40,90)); moves.append((a,[x+rng.uniform(-r,r) for x in a],rng.choice((0,0,0,1,8)),q%4))
        TEST=by['PM_TestPlayerPosition']; steps=[0]
        uc.hook_add(UC_HOOK_BLOCK,lambda u,a,s,_:steps.__setitem__(0,steps[0]+s//4))
        def run(full):
            uc.ctl_remove_cache(MISS,MISS+64); uc.mem_write(MISS,struct.pack('<II',0xe3a00000,0xe12fff1e) if full else code); uc.ctl_flush_tb()
            out=[]; at=[]; steps[0]=0
            for a,b,fl,h in moves:
                uc.mem_write(hull,struct.pack('<i',h)); uc.mem_write(ARG,struct.pack('<6f',*a,*b)+bytes(200))
                call(start,ARG+64,pm,ARG,ARG+12,fl,num,ents,-1,0); out.append(bytes(uc.mem_read(ARG+64,68)))
            t=steps[0]
            for a,b,fl,h in moves:
                uc.mem_write(hull,struct.pack('<i',h)); uc.mem_write(ARG,struct.pack('<6f',*a,*b)+bytes(200)); at.append(call(TEST,pm,ARG,0,0))
            return out,at,t,steps[0]-t
        x=run(False); y=run(True); d=[i for i in range(CASES) if x[0][i]!=y[0][i]]; dp=[i for i in range(CASES) if x[1][i]!=y[1][i]]
        fr=[struct.unpack_from('<f',v,16)[0] for v in x[0]]; en=[struct.unpack_from('<i',v,48)[0] for v in x[0]]
        for h in range(4): print('hull',h,'hit something',sum(fr[i]<1 for i in range(h,CASES,4)),'hit an object',sum(fr[i]<1 and en[i]>0 for i in range(h,CASES,4)),'stuck in an object',sum(0<x[1][i]<1<<31 for i in range(h,CASES,4)))
        print('moves',CASES,'different',len(d),'| instructions',x[2],'against',y[2]); print('positions',CASES,'different',len(dp),'| instructions',x[3],'against',y[3])
        for i in (d+dp)[:6]: print(moves[i],x[1][i],y[1][i],struct.unpack('<4i8f',x[0][i][:48]),struct.unpack('<4i8f',y[0][i][:48]))
        uc.mem_write(MISS,code); uc.ctl_flush_tb()
        packed=next(a for n,a in by.items() if 'm_linksPacked' in n); areas=[]
        # A list is: memory, size, growth, head, tail, first free, count, used, last, elements. An element is: value, previous, next.
        def walk(l):
            base=w(l); at=w(l+12); out=[]
            while at!=0xffffffff: out.append(w(base+at*12)); at=w(base+at*12+8)
            return out
        def sane(l,n): return w(l+24)==n and ((w(l+12)<n+64 and 0x100000<w(l)<0x20000000) if n else w(l+12)==0xffffffff)
        areas=walk(by['czcs_server_TheNavAreaList']); print('areas',len(areas),'packed',rd(packed,1)[0])
        rd(areas[0],4096); isc=next(a for n,a in by.items() if 'CNavArea11IsConnected' in n); wrong=links=0; pairs=[]
        LISTS=next(o for o in range(128,900,4) if all(sane(a+o+40*q,rd(a+48+q,1)[0]) for a in areas[:12] for q in range(4)))
        for a in areas:
            row=w(a+44)
            for q in range(4):
                n=rd(a+48+q,1)[0]; mine=[w(row+4*i) for i in range(n)]; row+=4*n; own=walk(a+LISTS+40*q); links+=n; wrong+=mine!=own
                pairs+=[(a,b,q) for b in mine]+[(a,rng.choice(areas),rng.randrange(5))]
        def ask(on): uc.mem_write(packed,bytes([on])); return [call(isc,*p)&255 for p in pairs]
        p1,p0=ask(1),ask(0); print('links',links,'sides that differ',wrong,'| connection questions',len(pairs),'different',sum(m!=n for m,n in zip(p1,p0)),'| yes',sum(p1))
        g.send('c'); time.sleep(gap)
finally:
    if e: e.kill(); e.wait()
    config.write_bytes(saved); script.unlink(missing_ok=True); [f.unlink(missing_ok=True) for f in modes]
    if made: flag.unlink(missing_ok=True)
