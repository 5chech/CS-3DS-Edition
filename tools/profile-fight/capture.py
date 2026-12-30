"""capture.py <emulator folder> <prepared folder> <map> <out prefix> [fight] [host] [wait=N] [frames=N] [slider=0..100: 3D on] [mixer: sounds are mixed]
Saves real frames of a nine-bot match, at a third of the clock, as <out prefix>.<n>.snap for replay.py.
"at=CCSBot11ComputePathE" (part of a symbol) saves single calls of one function instead of frames.
"spot=x,y,z,yaw" holds the camera at one place (see scan.py). It and "fight" need a tree from build-fight.ps1. Give each run its own emulator folder; one named *-b uses another port."""
import pickle,sys,time,re,pathlib,subprocess,socket,struct,json,collections,bisect
from unicorn import *; from unicorn.arm_const import *
emu,prep=(pathlib.Path(a).resolve() for a in sys.argv[1:3]); m,out=sys.argv[3:5]; A=sys.argv[5:]
slider=next((a[7:] for a in A if a.startswith('slider=')),'0')
port=24701 if emu.name.endswith('-b') else 24702; frames=int(next((a[7:] for a in A if a.startswith('frames=')),'1'))
sd=emu/'user/sdmc/3ds/cs3ds'; config=emu/'user/config/qt-config.ini'; script=sd/'runtime/cstrike/userconfig.d/mapcheck.cfg'; flag=sd/'runtime/cstrike/cz-test-mode.flag'
# The emulator has no sound: this mixes for nobody, so that its cost is there to be measured.
mixer=sd/'runtime/cstrike/cz-mapcheck-mixer.flag'
nm=subprocess.run(['C:/devkitPro/devkitARM/bin/arm-none-eabi-nm','-C','-n',str(prep/'Xash3DS/cs3ds.elf')],capture_output=True,text=True).stdout
syms=[(int(l[:8],16),l[11:].split('(')[0]) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'tTwW']; addrs=[a for a,_ in syms]; by={n:a for a,n in syms}; by.update({l[11:]:int(l[:8],16) for l in nm.splitlines() if l[:8].strip() and l[9:10] in 'dDbBrR' and 'impure' in l})
starts={a:n for a,n in syms}
def fn(pc): return syms[bisect.bisect_right(addrs,pc)-1][1]
script.parent.mkdir(exist_ok=True); saved=config.read_bytes(); text=saved.decode('utf-8','replace')
for k,v in(('use_gdbstub','true'),('gdbstub_port',str(port)),('frame_limit','100'),('cpu_clock_percentage','33'),('render_3d','1' if slider!='0' else '0'),('factor_3d',slider)):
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
    config.write_bytes(text.encode()); flag.touch(); 'mixer' in A and mixer.touch(); (sd/'shots').mkdir(exist_ok=True); modes=[sd/'shots'/(a+'.on') for a in ('follow','idle','fight') if a in A]; [f.touch() for f in modes]
    spot=next((a[5:] for a in A if a.startswith('spot=')),None)
    if spot: modes+=[sd/'shots/scan.on',sd/'shots/spot.on']; modes[-2].touch(); modes[-1].write_text(spot.replace(',',' '))
    script.write_text('\n'.join(['wait','wait','fps_max 60','set cz_lan_match 0','set cz_test_match 1','set cz_bot_match 1',f"set cz_stereo {int(slider!='0')}",'alias cz_pause "wait;wait;wait;wait;wait"','alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"','alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1"','maxplayers 10;latch;set cz_bot_count 9;set cz_fill_bots 1;set cz_team_target 5',(f'cz_lan_host {m} 5 0' if 'host' in A else f'map {m}'),'']))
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
        at=next((a[3:] for a in A if a.startswith('at=')),None); start=min(a for n,a in by.items() if at in n) if at else by['Host_ServerFrame']; print('bp',g.cmd(f'Z0,{start:x},4'))
        r=g.cmd('c'); 
        g.cmd(f'z0,{start:x},4'); regs=g.cmd('g'); raw=bytes.fromhex(regs)
        R=struct.unpack_from('<16I',raw)
        stop=R[14]&~1 if at else by['CZPerf_Frame']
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
        t=time.time()
        try: uc.emu_start(start,stop,timeout=40*10**6)
        except UcError as x: print('stopped',x,'pc %x %s lr %s'%(uc.reg_read(UC_ARM_REG_PC),fn(uc.reg_read(UC_ARM_REG_PC)),fn(uc.reg_read(UC_ARM_REG_LR))))
        done=uc.reg_read(UC_ARM_REG_PC)==stop
        print('frame',k,'finished' if done else 'INCOMPLETE '+fn(uc.reg_read(UC_ARM_REG_PC))+' lr '+fn(uc.reg_read(UC_ARM_REG_LR))+' r0-3 %x %x %x'%tuple(uc.reg_read(UC_ARM_REG_R0+i) for i in range(3)),'sec',round(time.time()-t),'pages',pages[0],'svc',dict(svcs))
        pickle.dump((regs,start,stop,rv,saved_pages),open(f'{out}.{k}.snap','wb'))
        g.send('c'); time.sleep(gap)
finally:
    if e: e.kill(); e.wait()
    config.write_bytes(saved); script.unlink(missing_ok=True); [f.unlink(missing_ok=True) for f in modes]
    mixer.unlink(missing_ok=True)
    if made: flag.unlink(missing_ok=True)
