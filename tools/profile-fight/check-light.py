"""check-light.py <emulator folder> <prepared folder> <map> <out prefix> [fight] [wait=N] [cases=N]
Random point traces through PM_PlayerTraceExt and light lookups through R_LightForPoint, then again with every
brush object's box made huge so that nothing is skipped. The results must be the same."""
import pickle,sys,time,re,pathlib,subprocess,socket,struct,json,collections,bisect
from unicorn import *; from unicorn.arm_const import *
emu,prep=(pathlib.Path(a).resolve() for a in sys.argv[1:3]); m,out=sys.argv[3:5]; A=sys.argv[5:]
port=24701 if emu.name.endswith('-b') else 24702; CASES=int(next((a[6:] for a in A if a.startswith('cases=')),'3000')); frames=int(next((a[7:] for a in A if a.startswith('frames=')),'1'))
sd=emu/'user/sdmc/3ds/cz3ds'; config=emu/'user/config/qt-config.ini'; script=sd/'runtime/cstrike/userconfig.d/mapcheck.cfg'; flag=sd/'runtime/cstrike/cz-test-mode.flag'
nm=subprocess.run(['C:/devkitPro/devkitARM/bin/arm-none-eabi-nm','-C','-n',str(prep/'Xash3DS/cz3ds.elf')],capture_output=True,text=True).stdout
syms=[(int(l[:8],16),l[11:].split('(')[0]) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'tTwW']; addrs=[a for a,_ in syms]; by={n:a for a,n in syms}; by.update({l[11:]:int(l[:8],16) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'dDbBrR' and re.search('impure|cz_box|areanodes|cz_solidLists| box[.]',l)})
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
    e=subprocess.Popen([str(emu/'azahar.exe'),str(prep/'Xash3DS/cz3ds.3dsx')],cwd=emu); time.sleep(3); g=RSP(); g.cmd('?')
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
        print('server',w(pm+4),'objects',num,'entity table offset',ents-pm)
        hull=next(o for o in range(pm,pm+400,4) if o==pm+188)
        brush=[]
        for i in range(1,num):
            p=ents+PE*i; mo=w(p+48)
            if mo and w(p+96)==4: brush.append((i,mo,f3(p+36),f3(mo+84),f3(mo+96),f3(p+84)))
        print('brush objects',len(brush),'turned',sum(any(b[5]) for b in brush),'odd boxes',sum(any(not -9000<l<=h<9000 for l,h in zip(b[3],b[4])) for b in brush))
        print('sample',brush[0]); uc.mem_write(hull,struct.pack('<I',2))
        def spot(k=60):
            b=rng.choice(brush); return [rng.uniform(b[2][q]+b[3][q]-k,b[2][q]+b[4][q]+k) for q in range(3)]
        lines=[]
        for q in range(CASES):
            a=spot(); lines.append((a,spot() if q%3 else [x+rng.uniform(-90,90) for x in a],rng.choice((0,1,2,8,10))))
        points=[spot(40) for _ in range(CASES//2)]; hit=[0]
        uc.hook_add(UC_HOOK_CODE,lambda u,a,s,_:hit.__setitem__(0,hit[0]+1),begin=start,end=start+3)
        def run():
            out=[]; lit=[]; steps[0]=0
            for a,b,fl in lines:
                uc.mem_write(ARG,struct.pack('<6f',*a,*b)+bytes(200)); call(start,ARG+64,pm,ARG,ARG+12,fl,num,ents,-1,0); out.append(bytes(uc.mem_read(ARG+64,68)))
            uc.mem_write(hull,struct.pack('<I',2)); t=steps[0]; hit[0]=0
            for a in points:
                uc.mem_write(ARG,struct.pack('<3f',*a)+bytes(60)); uc.reg_write(UC_ARM_REG_S0,0); call(by['R_LightForPoint'],ARG,ARG+32,0,1); lit.append(bytes(uc.mem_read(ARG+32,3)))
            return out,lit,t,steps[0]-t,hit[0]
        steps=[0]; uc.hook_add(UC_HOOK_BLOCK,lambda u,a,s,_:steps.__setitem__(0,steps[0]+s//4))
        x=run()
        box=next(a for n,a in by.items() if n.startswith('box.')); 
        for b in brush: uc.mem_write(b[1]+84,struct.pack('<6f',*[-1e6]*3,*[1e6]*3))
        rd(box,16); uc.mem_write(box,struct.pack('<4f',-1e9,-1e9,1e9,1e9))
        y=run(); d=[i for i in range(len(lines)) if x[0][i]!=y[0][i]]; dl=[i for i in range(len(points)) if x[1][i]!=y[1][i]]
        fr=[struct.unpack_from('<f',v,16)[0] for v in x[0]]; en=[struct.unpack_from('<i',v,48)[0] for v in x[0]]
        print('point traces',len(lines),'different',len(d),'| hit something',sum(f<1 for f in fr),'hit an object',sum(f<1 and e>0 for f,e in zip(fr,en)),'| instructions',x[2],'against',y[2])
        print('light lookups',len(points),'different',len(dl),'| not black',sum(v!=bytes(3) for v in x[1]),'distinct',len(set(x[1])),'| object traces',x[4],'against',y[4],'| instructions',x[3],'against',y[3])
        for i in d[:4]: print(lines[i],struct.unpack('<4i8f',x[0][i][:48]),en[i],struct.unpack('<4i8f',y[0][i][:48]),struct.unpack_from('<i',y[0][i],48))
        for i in dl[:8]: print(points[i],tuple(x[1][i]),tuple(y[1][i]))
        g.send('c'); time.sleep(gap)
finally:
    if e: e.kill(); e.wait()
    config.write_bytes(saved); script.unlink(missing_ok=True); [f.unlink(missing_ok=True) for f in modes]
    if made: flag.unlink(missing_ok=True)
