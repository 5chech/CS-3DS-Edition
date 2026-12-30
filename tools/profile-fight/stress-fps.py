"""stress-fps.py <emulator folder> <prepared folder> <map> <out prefix> fight [cpu=33|100] [fps=30|60] [slider=0..100] [gpu]
slider: 3D on, with the slider there. gpu: Azahar's own estimate of the time the GPU takes (gpu_ms), otherwise it takes none.
Average FPS, server and client time while nine bots that cannot die shoot without pause. Needs a tree from build-fight.ps1."""
import subprocess,sys,time,re,pathlib,threading,queue,json,collections,socket
root=pathlib.Path('.').resolve()
emu,prep=(pathlib.Path(a).resolve() for a in sys.argv[1:3]); m,out=sys.argv[3:5]; sample='sample' in sys.argv
sd=emu/'user/sdmc/3ds/cs3ds'; config=emu/'user/config/qt-config.ini'; script=sd/'runtime/cstrike/userconfig.d/mapcheck.cfg'; flag=sd/'runtime/cstrike/cz-test-mode.flag'
script.parent.mkdir(exist_ok=True)
slider=next((a[7:] for a in sys.argv if a.startswith('slider=')),'0')
cap=next((a[4:] for a in sys.argv if a.startswith('fps=')),'30')
saved=config.read_bytes(); text=saved.decode('utf-8','replace')
for k,v in(('use_gdbstub','true' if sample else 'false'),('gdbstub_port','24701'),('frame_limit','100'),('cpu_clock_percentage',next((a[4:] for a in sys.argv if a.startswith('cpu=')),'100')),('render_3d','1' if slider!='0' else '0'),('factor_3d',slider),('simulate_3ds_gpu_timings','true' if 'gpu' in sys.argv else 'false')):
    text=re.sub(rf'(?m)^{k}=.*$',f'{k}={v}',text); text=re.sub(rf'(?m)^{k}\\default=.*$',lambda _:f'{k}\\default=false',text)
made=not flag.exists(); lines=queue.Queue(); g=None; e=None
def send(c): g.stdin.write(c+'\n'); g.stdin.flush()
def wait(p,l=30):
    end=time.time()+l
    while time.time()<end:
        try: x=lines.get(timeout=max(.01,end-time.time()))
        except queue.Empty: break
        if x.startswith(p): return x
    raise TimeoutError(p)
try:
    config.write_bytes(text.encode()); flag.touch(); (sd/'shots').mkdir(exist_ok=True); modes=[sd/'shots'/(a+'.on') for a in ('follow','verify','idle','nade','fight') if a in sys.argv]; [f.touch() for f in modes]
    ab=next((a[3:] for a in sys.argv if a.startswith('ab=')),''); (sd/'shots/ab.on').write_text(ab) if ab else None
    script.write_text('\n'.join(['wait','wait',f'fps_max {cap}','set cz_lan_match 0','set cz_test_match 1','set cz_bot_match 1','alias cz_pause "wait;wait;wait;wait;wait"','alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"','alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1"','maxplayers 10;latch;set cz_bot_count 9;set cz_fill_bots 1;set cz_team_target 5',f"set cz_stereo {int(slider!='0')}",(f'cz_lan_host {m} 5 0' if 'host' in sys.argv else f'map {m}'),'']))
    old={p.name for p in sd.glob('engine-*-0.log')}
    e=subprocess.Popen([str(emu/'azahar.exe'),str(prep/'Xash3DS/cs3ds.3dsx')],cwd=emu)
    if sample:
        time.sleep(4)
        g=subprocess.Popen(['C:/devkitPro/devkitARM/bin/arm-none-eabi-gdb.exe','-nx','-q','--interpreter=mi2',str(prep/'Xash3DS/cs3ds.elf')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,errors='replace')
        threading.Thread(target=lambda:[lines.put(l.rstrip()) for l in g.stdout],daemon=True).start()
        send('-gdb-set mi-async on'); send('-target-select remote 127.0.0.1:24701'); wait('^connected',60); send('-exec-continue'); wait('^running')
    t0=time.time(); log=None; ready=None
    while time.time()-t0<150:
        log=log or next((p for p in sd.glob('engine-*-0.log') if p.name not in old),None)
        tx=log.read_text(errors='replace') if log else ''
        if 'phase=bench_ready' in tx or (('nobench' in sys.argv) and 'phase=class_begin' in tx): break
        time.sleep(.5)
    else: raise SystemExit('bench did not start')
    mark=len(tx); S=[]
    if sample:
        time.sleep(3); s0=time.time()
        while time.time()-s0<35:
            time.sleep(.03); send('-exec-interrupt --all'); wait('*stopped'); send('-stack-list-frames --thread 1 0 14'); S.append(re.findall(r'func="([^"]+)"',wait('^'))); send('-exec-continue --all'); wait('^running')
    else:
        while time.time()-t0<150 and log.read_text(errors='replace')[mark:].count('phase=match_detail')<(7 if 'follow' in sys.argv else 4 if 'fight' in sys.argv else 3): time.sleep(.5)
    tx=log.read_text(errors='replace')[mark:]
    b=re.findall(r'match_frame_budget .*? fps=([\d.]+) .*?server_ms=([\d.]+) client_ms=([\d.]+)',tx)[1:]; d=re.findall(r'match_detail screen_ms=([\d.]+) .*?swap_ms=([\d.]+) gpu_ms=([\d.]+)',tx)[1:]
    avg=lambda r,i:round(sum(float(x[i]) for x in r)/max(1,len(r)),2)
    if 'verify' in sys.argv: print((re.findall(r'phase=hidden_check.*',tx) or ['none'])[-1])
    if 'follow' in sys.argv: print('window fps',[x[0] for x in b],'over40',re.findall(r'over_40ms=(\S+)',tx)[1:],'peak server/client',re.findall(r'peak_server_ms=(\S+) peak_client_ms=(\S+)',tx)[1:])
    if b: print(m,prep.name[9:28],'fps',avg(b,0),'server',avg(b,1),'client',avg(b,2),'screen',avg(d,0),'swap',avg(d,1),'gpu',avg(d,2),'slider',slider,'windows',len(b))
    for x in re.findall(r'phase=ab .*',tx): print(x)
    if S:
        json.dump(S,open(out+'.json','w')); idle={'Host_FilterTime','Host_Autosleep','Sys_DoubleTime','svcSleepThread','svcGetSystemTick'}
        busy=[s for s in S if s and not (set(s[:4])&{'Host_FilterTime'}) and 'Host_ServerFrame' in s or 'Host_ClientFrame' in s or 'SCR_UpdateScreen' in s]
        n=len(busy); print('samples',len(S),'busy',n)
        self_=collections.Counter(s[0] for s in busy); inc=collections.Counter(f for s in busy for f in set(s))
        print('SELF',' | '.join(f'{k} {100*v/n:.1f}' for k,v in self_.most_common(42))); print('INCL',' | '.join(f'{k} {100*v/n:.1f}' for k,v in inc.most_common(70)))
finally:
    if g: g.kill()
    if e: e.kill(); e.wait()
    config.write_bytes(saved); script.unlink(missing_ok=True)
    [f.unlink(missing_ok=True) for f in (sd/'shots').glob('*.on')]
    if made: flag.unlink(missing_ok=True)
