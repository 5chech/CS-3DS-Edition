"""Execute compiled LAN input validation, discovery, compatibility and host setup."""
import runpy, struct, json, subprocess, re
from pathlib import Path
arm=runpy.run_path(str(Path(__file__).with_name('cs-controls-arm.py')))
cpu,sym=arm['cpu'],arm['symbols']
text,alloc,string,put,get,hook,call=(arm[n] for n in ['text','alloc','string','put','get','hook','call'])
from unicorn.arm_const import UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3,UC_ARM_REG_SP,UC_ARM_REG_LR,UC_ARM_REG_PC
regs=[UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3]
def invoke(name,*args):
    for r,v in zip(regs,args): cpu.reg_write(r,v)
    cpu.reg_write(UC_ARM_REG_SP,arm['stack'])
    for i,v in enumerate(args[4:]):put(arm['stack']+i*4,v)
    cpu.reg_write(UC_ARM_REG_LR,arm['end'])
    cpu.emu_start(sym[name],arm['end'],count=20000000)
    assert cpu.reg_read(UC_ARM_REG_PC)==arm['end'],name
    return cpu.reg_read(UC_ARM_REG_R0)
def addr(ip):return struct.pack('<I4s10s',3,bytes(map(int,ip.split('.'))),b'\0'*10)+struct.pack('>H',27015)
def words(ip):return struct.unpack('<5I',addr(ip))
p=alloc(32)
for ip in ['192.168.1.10','10.0.0.5','172.16.0.1','127.0.0.1']:
    assert call('CZLAN_ParseAddress',text(ip),p)==1
    assert bytes(cpu.mem_read(p,20))==addr(ip)
for ip in ['', '1.2.3', '1.2.3.4;quit','256.2.3.4','-1.2.3.4','192.168.1.2:9999','1..3.4','1.2.3.4.5','224.1.2.3','0.0.0.0','1.2.3.255']:
    assert call('CZLAN_ParseAddress',text(ip),p)==0,ip
identity=string(call('CZLAN_Identity'))
assert call('CZLAN_Compatible',text(identity))==1
assert call('CZLAN_Compatible',text('cs-0018'))==0
commands=[]
hook('Cbuf_AddText',lambda:commands.append(string(cpu.reg_read(UC_ARM_REG_R0))))
ready=1
hook('NET_CZEnable',lambda:ready)
hook('NET_CZDisable',lambda:0)
hook('NET_CZIP',lambda:text('192.168.1.10'))
hook('NET_CZScanAddress',lambda:0)
nav_files = {'maps/de_dust2.nav': 3000000, 'maps/de_nuke.nav': 2000000}
open_nav = ''
def open_navigation():
    global open_nav
    open_nav = string(cpu.reg_read(UC_ARM_REG_R0))
    return int(open_nav in nav_files)
def read_navigation():
    cpu.mem_write(cpu.reg_read(UC_ARM_REG_R1),
        struct.pack('<III', 0xFEEDFACE, 5, nav_files[open_nav]))
    cpu.reg_write(UC_ARM_REG_R1, 0)
    return 12
def bsp_size():
    cpu.reg_write(UC_ARM_REG_R1, 0)
    return 3000000
hook('FS_Open', open_navigation)
hook('FS_Read', read_navigation)
hook('FS_Close', lambda:0)
hook('FS_FileSize', bsp_size)
hook('SV_Active',lambda:1)
hook('CZUI_CanPrepareNavigation',lambda:0)
count=call('CZLAN_MapCount')
indices={string(call('CZLAN_MapName',i)):i for i in range(count)}
assert count==25 and call('CZLAN_MapBots',indices['de_nuke'])==0
assert call('CZLAN_Start',indices['de_dust2'],3,2,1)==1
assert 'maxplayers 6;set cz_lan_match 1;set cz_fill_bots 1;' in commands.pop()
assert call('CZLAN_Start',indices['de_nuke'],2,2,1)==1
assert 'cz_fill_bots 0;' in commands.pop()
assert call('CZLAN_MapBots',indices['de_cbble'])==0
nav_files['maps/de_nuke.nav']=3000000
assert call('CZLAN_MapBots',indices['de_nuke'])==1
nav_files['maps/de_nuke.nav']=2000000
for args in [(-1,2,0,1),(indices['de_dust2'],4,0,1),(0,2,4,1)]:assert call('CZLAN_Start',*args)==0
ready=0
assert call('CZLAN_Start',indices['de_dust2'],2,0,1)==0 and not commands
assert 'Wi-Fi unavailable' in string(call('CZLAN_Status'))
ready=1
# Capture a probe nonce at the compiled varargs transport boundary.
probes=[]
def packet():
    sp=cpu.reg_read(UC_ARM_REG_SP)
    probes.append((string(get(sp+8)),get(sp+12)))
    return 0
hook('Netchan_OutOfBandPrint',packet)
call('CZLAN_Scan')
args=[arm['prefix']+'gdb.exe','-nx','-batch',str(arm['elf']),'-ex','p/x (unsigned)&host.realtime']
realtime=int(re.search(r'\$1 = (0x[0-9a-f]+)',subprocess.check_output(args,text=True))[1],16)
cpu.mem_write(realtime,struct.pack('<d',100.0))
call('CZLAN_Tick')
nonce=get(sym['nonce'])
call('Cmd_TokenizeString',text(f'cz_offer {nonce+1} {identity} de_dust2 1'))
assert invoke('CZLAN_ClientPacket',*words('192.168.1.10'))==1
assert call('CZLAN_PeerCount')==0
call('Cmd_TokenizeString',text(f'cz_offer {nonce} cs-0018 de_dust2 1'))
invoke('CZLAN_ClientPacket',*words('192.168.1.10'))
assert call('CZLAN_PeerCount')==1 and call('CZLAN_PeerCompatible',0)==0
call('CZLAN_Join',0)
assert not commands and 'Update both' in string(call('CZLAN_Status'))
call('Cmd_TokenizeString',text(f'cz_offer {nonce} {identity} de_dust2 1'))
invoke('CZLAN_ClientPacket',*words('192.168.1.10'))
assert call('CZLAN_PeerCompatible',0)==1
call('CZLAN_Join',0);call('CZLAN_Tick');nonce=probes[-1][1]
call('Cmd_TokenizeString',text(f'cz_offer {nonce} {identity} de_dust2 1'))
invoke('CZLAN_ClientPacket',*words('192.168.1.11'))
assert not commands
invoke('CZLAN_ClientPacket',*words('192.168.1.10'))
assert commands.pop()=='endgame;wait;cl_allowdownload 0;cl_updaterate 30;cl_cmdrate 30;ex_interp 0.1;connect 192.168.1.10:27015\n'
assert invoke('CZLAN_Approved',*words('192.168.1.10'))==1
assert invoke('CZLAN_Approved',*words('192.168.1.11'))==0
# Browsing polls indefinitely at three seconds, retains hosts through missed replies, then expires after 60 seconds.
call('CZLAN_Scan');call('CZLAN_Tick');nonce=get(sym['nonce'])
call('Cmd_TokenizeString',text(f'cz_offer {nonce} {identity} de_dust2 0'))
invoke('CZLAN_ClientPacket',*words('192.168.1.10'))
assert call('CZLAN_PeerOpen',0)==0
call('CZLAN_Join',0);assert not commands and 'closed joining' in string(call('CZLAN_Status'))
n=len(probes)
cpu.mem_write(realtime,struct.pack('<d',103.1));call('CZLAN_Tick')
cpu.mem_write(realtime,struct.pack('<d',103.7));call('CZLAN_Tick');assert len(probes)==n+2
cpu.mem_write(realtime,struct.pack('<d',110.1));call('CZLAN_Tick');assert call('CZLAN_PeerCount')==1
# A reply from the preceding sweep is accepted while browsing, refreshing the row.
old=get(sym['previousNonce']);call('Cmd_TokenizeString',text(f'cz_offer {old} {identity} de_dust2 1'))
invoke('CZLAN_ClientPacket',*words('192.168.1.10'));assert call('CZLAN_PeerCount')==1
cpu.mem_write(realtime,struct.pack('<d',171));call('CZLAN_Tick');assert call('CZLAN_PeerCount')==0
call('CZLAN_Cancel')
# Native readiness messages are length/range checked, no remote host controls.
payload=alloc(11)
cpu.mem_write(payload,bytes([1,1,1,0,0,2,1,0,3,1,1]))
assert call('CZLAN_LobbyMessage',text('CZLobby'),10,payload)==0
assert call('CZLAN_LobbyMessage',text('CZLobby'),11,payload)==1
assert call('CZLAN_CanReady')==1 and call('CZLAN_CanStart')==0
call('CZLAN_StartReady');call('CZLAN_JoiningToggle');assert not commands
call('CZLAN_ReadyToggle');assert commands.pop()=='cmd cz_ready\n'
cpu.mem_write(payload,bytes([1,1,1,0,0,2,3,0,3,1,1]))
assert call('CZLAN_LobbyMessage',text('CZLobby'),11,payload)==0
assert call('CZLAN_Readies')==1
call('CZLAN_ClearLobby');assert call('CZLAN_InMatch')==0
# The actual server connection entry rejects old builds before user-agent admission.
args=[arm['prefix']+'gdb.exe','-nx','-batch',str(arm['elf']),'-ex','p/x (unsigned)&svs.initialized']
off=int(re.search(r'\$1 = (0x[0-9a-f]+)',subprocess.check_output(args,text=True))[1],16)
put(off,1)
call('Cmd_TokenizeString',text('connect 48 27005 1 "\\name\\Old client" 0 "\\cz\\cs-0018"'))
probes.clear()
invoke('SV_DirectConnect',*words('192.168.1.20'))
assert any('Incompatible CZ3DS' in p[0] for p in probes),probes
print('PASS: LAN IPv4 validation, source/map identity, bot/map bounds, nonce and address filtering, mismatch rejection and matching join')

# Auto-join is opt-in and remains behind nonce/identity/open-host preflight.
call('CZLAN_Scan');call('CZLAN_Tick');nonce=get(sym['nonce'])
call('Cmd_TokenizeString',text(f'cz_offer {nonce} {identity} de_dust2 1'))
invoke('CZLAN_ClientPacket',*words('192.168.1.10'))
commands.clear();call('CZLAN_Tick');assert not commands
hook('CZCS_AutoJoin',lambda:1)
call('CZLAN_Tick');call('CZLAN_Tick');nonce=get(sym['nonce'])
assert not commands
call('Cmd_TokenizeString',text(f'cz_offer {nonce} {identity} de_dust2 1'))
invoke('CZLAN_ClientPacket',*words('192.168.1.10'))
assert commands.pop().endswith('connect 192.168.1.10:27015\n')
call('CZLAN_Cancel');commands.clear();call('CZLAN_Tick');assert not commands
print('PASS: auto-join disabled by default, explicit opt-in rechecks host, never joins outside browsing')

# The first-launch batch skips an existing NAV and can stop without losing it.
args=[arm['prefix']+'gdb.exe','-nx','-batch',str(arm['elf']),'-ex','p/x (unsigned)&cls.state']
cls_state=int(re.search(r'\$1 = (0x[0-9a-f]+)',subprocess.check_output(args,text=True))[1],16)
put(cls_state,1)  # ca_disconnected
ready_for_setup = 1
hook('CZUI_CanPrepareNavigation',lambda:ready_for_setup)
hook('SV_Active',lambda:0)
installed = {'maps/de_dust.bsp','maps/de_dust2.bsp','maps/de_dust.nav'}
hook('FS_FileExists',lambda:int(string(cpu.reg_read(UC_ARM_REG_R0)) in installed))
commands.clear()
call('CZLAN_Tick')
assert 'de_dust2' in string(call('CZNavBatchLabel'))
assert 'map de_dust2' in commands[-1]
call('CZNavBatchCancel')
assert call('CZNavBatchLabel')==0
assert 'endgame' in commands[-1]
commands.clear();call('CZLAN_Tick')
assert not commands
print('PASS: first-launch bot setup skips completed maps and can be deferred')

# A completed file advances the same session to the next map.
put(sym['navBatchChecked'],0)
put(sym['navBatchMap'],0xffffffff)
put(sym['navBatchTotal'],0)
put(sym['navBatchDone'],0)
installed.remove('maps/de_dust.nav')
call('CZLAN_Tick')
assert '1 / 2' in string(call('CZNavBatchLabel'))
assert 'map de_dust\n' in commands[-1]
active = 1
put(cls_state,4)  # ca_active
hook('SV_Active',lambda:active)
args=[arm['prefix']+'gdb.exe','-nx','-batch',str(arm['elf']),'-ex','p/x (unsigned)&sv.name']
server_name=int(re.search(r'\$1 = (0x[0-9a-f]+)',subprocess.check_output(args,text=True))[1],16)
cpu.mem_write(server_name,b'de_dust\0')
call('CZLAN_Tick')
assert commands[-1]=='bot_add_t\n'
nav_files['maps/de_dust.nav']=3000000
installed.add('maps/de_dust.nav')
hook('Cvar_VariableInteger',lambda:int(string(cpu.reg_read(UC_ARM_REG_R0))=='cz_nav_batch_saved'))
cpu.mem_write(realtime,struct.pack('<d',175))
call('CZLAN_Tick')
assert '2 / 2' in string(call('CZNavBatchLabel'))
assert 'map de_dust2\n' in commands[-1]
call('CZNavBatchCancel')
print('PASS: a saved and compatible NAV advances the existing batch to the next map')
