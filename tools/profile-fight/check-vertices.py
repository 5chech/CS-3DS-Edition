"""check-vertices.py <emulator folder> <prepared folder> <map> <out.json> [fight] [wait=N]
Draws one real frame twice, with and without the original-speed path, and compares every model vertex."""
import sys,time,re,pathlib,subprocess,socket,struct,json,collections,bisect
from unicorn import *; from unicorn.arm_const import *
emu,prep=(pathlib.Path(a).resolve() for a in sys.argv[1:3]); m,out=sys.argv[3:5]; A=sys.argv[5:]
port=24701 if emu.name.endswith('-b') else 24702; frames=int(next((a[7:] for a in A if a.startswith('frames=')),'1'))
sd=emu/'user/sdmc/3ds/cs3ds'; config=emu/'user/config/qt-config.ini'; script=sd/'runtime/cstrike/userconfig.d/mapcheck.cfg'; flag=sd/'runtime/cstrike/cz-test-mode.flag'
nm=subprocess.run(['C:/devkitPro/devkitARM/bin/arm-none-eabi-nm','-C','-n',str(prep/'Xash3DS/cs3ds.elf')],capture_output=True,text=True).stdout
syms=[(int(l[:8],16),l[11:].split('(')[0]) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'tTwW']; addrs=[a for a,_ in syms]; by={n:a for a,n in syms}; dsym={l[11:]:int(l[:8],16) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'dDbBrR'}; by.update({l[11:]:int(l[:8],16) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'dDbBrR' and 'impure' in l})
def fn(pc): return syms[bisect.bisect_right(addrs,pc)-1][1]
script.parent.mkdir(exist_ok=True); saved=config.read_bytes(); text=saved.decode('utf-8','replace')
for k,v in(('use_gdbstub','true'),('gdbstub_port',str(port)),('frame_limit','100'),('cpu_clock_percentage','33')):
    text=re.sub(rf'(?m)^{k}=.*$',f'{k}={v}',text); text=re.sub(rf'(?m)^{k}\\default=.*$',lambda _:f'{k}\\default=false',text)
kinds=collections.Counter()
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
    config.write_bytes(text.encode()); flag.touch(); (sd/'shots').mkdir(exist_ok=True); modes=[sd/'shots'/(a+'.on') for a in ('follow','idle') if a in A]; [f.touch() for f in modes]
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
    res=[]
    mem0={}; meshes=[[],[]]
    for k in range(2):
        if k==0: g.c.sendall(b'\x03'); g.recv()
        start=by['Host_ServerFrame']
        if k==0: print('bp',g.cmd(f'Z0,{start:x},4')); r=g.cmd('c'); g.cmd(f'z0,{start:x},4'); regs=g.cmd('g'); raw=bytes.fromhex(regs)
        R=struct.unpack_from('<16I',raw)
        if k==0: print(r[:60],'reglen',len(raw),'pc %x sp %x'%(R[15],R[13]))
        uc=Uc(UC_ARCH_ARM,UC_MODE_ARM); uc.ctl_set_cpu_model(UC_CPU_ARM_1176)
        uc.reg_write(UC_ARM_REG_C1_C0_2,0xf<<20); uc.reg_write(UC_ARM_REG_FPEXC,1<<30)
        for i in range(13): uc.reg_write(UC_ARM_REG_R0+i,R[i])
        uc.reg_write(UC_ARM_REG_SP,R[13]); uc.reg_write(UC_ARM_REG_LR,R[14]); uc.reg_write(UC_ARM_REG_FPSCR,0x03c00000)
        tls=int(re.search(r'x',"x").start())
        pages=[0]
        def unmapped(u,acc,addr,size,val,_):
            for pg in {addr&~0xfff,(addr+size-1)&~0xfff}:
                d=mem0.get(pg,b'')
                for o in (range(0,4096,1024) if not d else ()):
                    x=g.cmd(f'm{pg+o:x},400')
                    if x.startswith('E') or len(x)!=2048: print('unreadable %x pc %x %s'%(addr,u.reg_read(UC_ARM_REG_PC),fn(u.reg_read(UC_ARM_REG_PC)))); d=None; break
                    d+=bytes.fromhex(x)
                try: u.mem_map(pg,4096)
                except UcError: continue
                if d: mem0[pg]=bytes(d); u.mem_write(pg,mem0[pg])
                pages[0]+=1
            return True
        uc.hook_add(UC_HOOK_MEM_UNMAPPED,unmapped)
        TL=0x7fff0000; uc.mem_map(TL,4096)
        ip=next((by[n] for n in ('_global_impure_ptr','_impure_ptr') if n in by),None); rv=struct.unpack('<I',bytes.fromhex(g.cmd(f'm{ip:x},4')))[0] if ip else 0
        for o in range(0,0x200,4): uc.mem_write(TL+o,struct.pack('<I',rv))
        uc.mem_write(TL,struct.pack('<I',0x21545624))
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
        def block(u,a,sz,_):
            f=fc.get(a)
            if f is None: f=fc[a]=fn(a)
            cur[1]=f; I[f]+=sz>>2
            if a==MS or a==MC: big[(f,fn(u.reg_read(UC_ARM_REG_LR)))]+=u.reg_read(UC_ARM_REG_R2)
            elif a==HG: big[(f,fn(u.reg_read(UC_ARM_REG_LR)))]+=1
            for l in range(a>>5,(a+sz+31)>>5):
                if touch(ic,l): IM[f]+=1
        def mem(u,acc,a,sz,v,_):
            r=touch(dc,a>>5,acc==UC_MEM_WRITE)
            if r: DM[cur[1]]+=1; DP[(cur[1],a>>12)]+=1
            if r==2: DW[cur[1]]+=1
        uc.hook_add(UC_HOOK_BLOCK,block); uc.hook_add(UC_HOOK_MEM_READ|UC_HOOK_MEM_WRITE,mem)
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
        snaps=[]
        def mark(u,a,sz,_): snaps.append((dict(I),dict(IM),dict(DM),dict(DW)))
        uc.hook_add(UC_HOOK_CODE,mark,begin=by['Host_ClientFrame'],end=by['Host_ClientFrame']+3)
        def rd(x,n):
            for pg in range(x&~4095,x+n,4096):
                try: uc.mem_read(pg,1)
                except UcError: unmapped(uc,0,pg,1,0,None)
            return bytes(uc.mem_read(x,n))
        def draw(u,a,sz,_,k=k):
            v,ix,n=(u.reg_read(UC_ARM_REG_R0+i) for i in range(3)); idx=struct.unpack(f'<{n}H',rd(ix,2*n)); c=max(idx)+1; meshes[k].append((idx,rd(v,24*c))); kinds[k,'mesh']+=1
        def skin(u,a,sz,_,k=k):
            v,t_,ix,n=(u.reg_read(UC_ARM_REG_R0+i) for i in range(4)); idx=struct.unpack(f'<{n}H',rd(ix,2*n)); c=max(idx)+1; P=rd(v,16*c); T=rd(t_,8*c); kinds[k,'skin']+=1
            meshes[k].append((idx,b''.join(P[16*i:16*i+16]+T[8*i:8*i+8] for i in range(c))))
        uc.hook_add(UC_HOOK_CODE,draw,begin=by['glCZMeshDraw'],end=by['glCZMeshDraw']+3); uc.hook_add(UC_HOOK_CODE,skin,begin=by['glCZSkinDraw'],end=by['glCZSkinDraw']+3)
        sc=dsym['cz_slowCpu']
        def force(u,a,sz,_,k=k): u.mem_write(sc,struct.pack('<I',k))
        try: uc.mem_map(sc&~4095,4096); uc.mem_write(sc&~4095,b''.join(bytes.fromhex(g.cmd(f'm{(sc&~4095)+o:x},400')) for o in range(0,4096,1024)))
        except UcError as x: print('map',x)
        force(uc,0,0,0)
        t=time.time()
        try: uc.emu_start(start,by['CZPerf_Frame'],timeout=40*10**6)
        except UcError as x: print('stopped',x,'pc %x %s lr %s'%(uc.reg_read(UC_ARM_REG_PC),fn(uc.reg_read(UC_ARM_REG_PC)),fn(uc.reg_read(UC_ARM_REG_LR))))
        done=uc.reg_read(UC_ARM_REG_PC)==by['CZPerf_Frame']
        print('frame',k,'finished' if done else 'INCOMPLETE '+fn(uc.reg_read(UC_ARM_REG_PC))+' lr '+fn(uc.reg_read(UC_ARM_REG_LR))+' r0-3 %x %x %x'%tuple(uc.reg_read(UC_ARM_REG_R0+i) for i in range(3)),'sec',round(time.time()-t),'pages',pages[0],'svc',dict(svcs))
        print('callers',big.most_common(16))
        res.append((snaps[0] if snaps else None,(dict(I),dict(IM),dict(DM),dict(DW))))
    a,b=meshes; print(dict(kinds),'meshes',len(a),len(b),'vertices',sum(len(x[1])//24 for x in a),sum(len(x[1])//24 for x in b))
    bad=0; pd=ud=0.0; cd=collections.Counter()
    for (ia,va),(ib,vb) in zip(a,b):
        if ia!=ib: bad+=1; continue
        for o in range(0,len(va),24):
            p=struct.unpack_from('<3fI2f',va,o); q=struct.unpack_from('<3fI2f',vb,o)
            pd=max(pd,*(abs(p[n]-q[n]) for n in range(3))); ud=max(ud,abs(p[4]-q[4]),abs(p[5]-q[5]))
            cd[max(abs((p[3]>>s&255)-(q[3]>>s&255)) for s in (0,8,16,24))]+=1
    print('index lists differ',bad,'| largest position error',pd,'| largest texture error',ud,'| colour steps',dict(sorted(cd.items())))
finally:
    if e: e.kill(); e.wait()
    config.write_bytes(saved); script.unlink(missing_ok=True); [f.unlink(missing_ok=True) for f in modes]
    if made: flag.unlink(missing_ok=True)
