"""scan.py <emulator folder> <prepared folder> <map> <out file> [cpu=33] [seconds=95]
Times up to 240 views of a map (60 places, four directions) on a tree from build-fight.ps1, with the
bots stopped. Prints the slowest views. Emulator times: they compare views and builds, nothing more."""
import sys,time,re,pathlib,subprocess
emu,prep=(pathlib.Path(a).resolve() for a in sys.argv[1:3]); m,out=sys.argv[3:5]
opt=dict(a.split('=') for a in sys.argv[5:]); cpu=opt.get('cpu','33'); limit=float(opt.get('seconds','110'))
sd=emu/'user/sdmc/3ds/cs3ds'; config=emu/'user/config/qt-config.ini'; script=sd/'runtime/cstrike/userconfig.d/mapcheck.cfg'
flag=sd/'runtime/cstrike/cz-test-mode.flag'; shots=sd/'shots'; shots.mkdir(exist_ok=True); [f.unlink() for f in shots.iterdir()]
script.parent.mkdir(exist_ok=True); saved=config.read_bytes(); text=saved.decode('utf-8','replace')
for k,v in(('use_gdbstub','false'),('frame_limit','100'),('cpu_clock_percentage',cpu)):
    text=re.sub(rf'(?m)^{k}=.*$',f'{k}={v}',text); text=re.sub(rf'(?m)^{k}\\default=.*$',lambda _:f'{k}\\default=false',text)
made=not flag.exists(); e=None; t0=time.time(); old={p.name for p in sd.glob('engine-*-0.log')}; body=''
try:
    config.write_bytes(text.encode()); flag.touch(); (shots/'scan.on').touch()
    script.write_text('\n'.join(['wait','wait','fps_max 60','set cz_lan_match 0','set cz_test_match 1','set cz_bot_match 1','alias cz_pause "wait;wait;wait;wait;wait"','alias cz_settle "cz_pause;cz_pause;cz_pause;cz_pause"','alias cz_mapcheck_play "cz_settle;jointeam 2;cz_settle;joinclass 1"','maxplayers 10;latch;set cz_bot_count 9;set cz_fill_bots 1;set cz_team_target 5',f'map {m}','']))
    e=subprocess.Popen([str(emu/'azahar.exe'),str(prep/'Xash3DS/cs3ds.3dsx')],cwd=emu)
    while time.time()-t0<limit and e.poll() is None:
        logs=[p for p in sd.glob('engine-*-0.log') if p.name not in old]
        body=logs[0].read_text(errors='replace') if logs else ''
        if 'phase=scan_done' in body: break
        time.sleep(1)
finally:
    if e: e.kill(); e.wait()
    config.write_bytes(saved); script.unlink(missing_ok=True); [f.unlink() for f in shots.iterdir()]
    if made: flag.unlink(missing_ok=True)
rows=[dict(re.findall(r'(\w+)=(\S+)',l)) for l in body.splitlines() if 'phase=scan ' in l]
pathlib.Path(out).write_text('\n'.join(l for l in body.splitlines() if 'phase=scan ' in l))
v=sorted(rows,key=lambda r:-float(r['draw_ms'])); f=lambda k:sum(float(r[k]) for r in rows)/max(len(rows),1)
print(m,prep.name[9:28],'views',len(rows),'mean draw %.2f entities %.2f'%(f('draw_ms'),f('entities_ms')),'over 12 ms:',sum(float(r['draw_ms'])>12 for r in rows),'done' if 'scan_done' in body else 'stopped at the time limit')
for r in v[:int(opt.get('top','8'))]: print('  ',r['at'],'yaw',r['yaw'],'draw',r['draw_ms'],'entities',r['entities_ms'],'solid',r['solid'],'trans',r['trans'])
