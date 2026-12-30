"""run-hook.py <emulator folder> <prepared folder> <map> <out folder> <flag>[=<text>] ... [cpu=100] [speed=100, 0 is unlimited] [seconds=70] [shots=0]
[slider=0..100: 3D on, with the slider there; then every picture has a .right] [cfg="command;command"] [play="command;command" once spawned] [gpu=1: Azahar estimates the time of the GPU] [mixer=1: mix sound, which the emulator otherwise leaves out]
Runs a tree from build-fight.ps1 with the given flag files (see fight-hook.cpp and picture-hook.py) and copies
the pictures. Stops after `shots` pictures or `seconds`. Prints the "phase=tough" and "phase=ab" lines.
Water both ways: spot="x y z yaw;..." shoot pair=r_waterbatch shots=N. Bots beside bomb-only scenery: tough."""
import sys,time,re,pathlib,subprocess,shutil
emu,prep=(pathlib.Path(a).resolve() for a in sys.argv[1:3]); m=sys.argv[3]; out=pathlib.Path(sys.argv[4]); out.mkdir(parents=True,exist_ok=True)
opt={'cpu':'100','speed':'100','seconds':'70','shots':'0','slider':'0','cfg':'','play':'','gpu':'0','mixer':'0'}; flags={}
for a in sys.argv[5:]:
    k,_,v=a.partition('='); (opt if k in opt else flags)[k]=v
sd=emu/'user/sdmc/3ds/cs3ds'; config=emu/'user/config/qt-config.ini'; script=sd/'runtime/cstrike/userconfig.d/mapcheck.cfg'
flag=sd/'runtime/cstrike/cz-test-mode.flag'; shots=sd/'shots'; shots.mkdir(exist_ok=True); [f.unlink() for f in shots.iterdir()]
script.parent.mkdir(exist_ok=True); saved=config.read_bytes(); text=saved.decode('utf-8','replace')
for k,v in(('use_gdbstub','false'),('frame_limit',opt['speed']),('cpu_clock_percentage',opt['cpu']),('render_3d','1' if opt['slider']!='0' else '0'),('factor_3d',opt['slider']),('simulate_3ds_gpu_timings','true' if opt['gpu']=='1' else 'false')):
    text=re.sub(rf'(?m)^{k}=.*$',f'{k}={v}',text); text=re.sub(rf'(?m)^{k}\\default=.*$',lambda _:f'{k}\\default=false',text)
mixer=flag.with_name('cz-mapcheck-mixer.flag'); made=not flag.exists(); e=None; t0=None; old={p.name for p in sd.glob('engine-*-0.log')}; body=''; want=int(opt['shots']); begin=time.time()
try:
    config.write_bytes(text.encode()); flag.touch()
    if opt['mixer']!='0': mixer.touch()
    for k,v in flags.items(): (shots/(k+'.on')).write_text(v.replace(';','\n').replace(',',' '))
    script.write_text('\n'.join(['wait','wait','fps_max 60','set cz_lan_match 0','set cz_test_match 1','set cz_bot_match 1','alias cz_pause "wait;wait;wait;wait;wait"','alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"','alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1;cz_settle;cz_settle;'+opt['play']+'"','maxplayers 10;latch;set cz_bot_count 9;set cz_fill_bots 1;set cz_team_target 5',f"set cz_stereo {int(opt['slider']!='0')}",*opt['cfg'].split(';'),f'map {m}','']))
    e=subprocess.Popen([str(emu/'azahar.exe'),str(prep/'Xash3DS/cs3ds.3dsx')],cwd=emu)
    while time.time()-begin<float(opt['seconds'])+90 and e.poll() is None:
        logs=[p for p in sd.glob('engine-*-0.log') if p.name not in old]; body=logs[0].read_text(errors='replace') if logs else ''
        if t0 is None and re.search('phase=(bench_ready|sight)',body): t0=time.time()
        if t0 and time.time()-t0>float(opt['seconds']): break
        if want and len([f for f in shots.glob('*.raw') if f.stat().st_size==192000])>=want: time.sleep(1.5); break
        time.sleep(.5)
finally:
    if e: e.kill(); e.wait()
    config.write_bytes(saved); script.unlink(missing_ok=True); mixer.unlink(missing_ok=True)
    if made: flag.unlink(missing_ok=True)
got=list(shots.glob('*.raw'))+list(shots.glob('*.cpu'))+list(shots.glob('*.right')); [shutil.move(str(f),str(out/f.name)) for f in got]; [f.unlink() for f in shots.iterdir()]
print(prep.name[9:28],m,'pictures',len(got),'seconds',round(time.time()-begin))
for l in body.splitlines():
    if re.search('phase=(tough|sight|ab|bench_ready|fatal)',l): print('  ',re.sub(r'time_ms=\d+ ','',l))
