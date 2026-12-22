"""Linked regression for thin HUD geometry, subnet bounds and packed localization."""
import runpy,re,struct,subprocess
from pathlib import Path
arm=runpy.run_path(str(Path(__file__).with_name('polish-arm.py')))
cpu,sym=arm['cpu'],arm['sym']
call,hook,hook_at,alloc,put,get,text=(arm[n] for n in ['call','hook','hook_at','alloc','put','get','text'])
from unicorn.arm_const import UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_SP

def r(i):return cpu.reg_read([UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2][i])
def string(p):
 b=bytearray()
 while cpu.mem_read(p+len(b),1)!=b'\0':b.extend(cpu.mem_read(p+len(b),1))
 return b.decode()
# Actual post-scale engine draw quads, including both horizontal and vertical arms.
for name in ['glTexEnvi','glDisable','glTexEnvfv','glAlphaFunc','glDepthMask']:
 if name in sym:hook(name,lambda:0)
put(arm['iw'],667);put(arm['ih'],400)
for key,value in [('scr_width',400),('scr_height',240)]:
 cv=alloc(256);cpu.mem_write(cv+arm['cvValue'],struct.pack('<f',value));put(sym[key],cv)
for fn in ['CL_FillRGBA','CL_FillRGBABlend']:
 for x,y,w,h in [(325,200,7,1),(339,200,7,1),(333,190,1,7),(333,204,1,7)]:
  arm['invoke'](fn,x,y,w,h,255,255,255,255)
  q=arm['quads'][-1]
  assert q[2]>=1 and q[3]>=1,(fn,q)
  assert (q[3]==1 if h==1 else q[2]==1),q
print('PASS: all four crosshair arms retain >=1 physical pixel at HUD scale 0.6')
# Exercise compiled subnet selection, with the official SDK service boundary mocked.
put(sym['SOC_buffer'],1)
ip='192.168.50.51';mask='255.255.255.0';result=0

def ipinfo():
 if result:return result
 cpu.mem_write(r(0),bytes(map(int,ip.split('.'))))
 cpu.mem_write(r(1),bytes(map(int,mask.split('.'))))
 return 0
hook('SOCU_GetIPInfo',ipinfo)
a=alloc(20)
def addresses():
 out=[]
 for n in range(256):
  if not call('NET_CZScanAddress',n,a):return out
  out.append('.'.join(map(str,bytes(cpu.mem_read(a+4,4)))))
 raise AssertionError('unbounded subnet sweep')
values=addresses();assert len(values)==253 and '192.168.50.20' in values and ip not in values
assert '192.168.50.0' not in values and '192.168.50.255' not in values
mask='255.255.255.224';values=addresses();assert len(values)==29 and all(32<int(x.split('.')[-1])<63 for x in values)
mask='255.255.0.0';assert len(addresses())==253
mask='255.0.255.0';assert addresses()==[]
result=0xffffffff;assert addresses()==[]
print('PASS: /24, /27 and bounded /16 fallback; local/network/broadcast excluded; service failure and invalid masks stop safely')
# Exercise the actual paced browser sweep at 20 FPS; preserve late-host replies.
result=0;mask='255.255.255.0';sent=[]
from unicorn.arm_const import UC_ARM_REG_R3
hook('NET_CZEnable',lambda:1);hook('CZCS_AutoJoin',lambda:0)
def probe():
 sp=cpu.reg_read(UC_ARM_REG_SP)
 words=[r(1),r(2),cpu.reg_read(UC_ARM_REG_R3),get(sp),get(sp+4)]
 address=struct.pack('<5I',*words)
 sent.append((struct.unpack('<I',address[:4])[0],'.'.join(map(str,address[4:8])),get(sp+12)))
 return 0
hook('Netchan_OutOfBandPrint',probe)
call('CZLAN_Scan')
for frame in range(72):
 cpu.mem_write(arm['time'],struct.pack('<d',1000+frame*.05));call('CZLAN_Tick')
firstNonce=sent[0][2]
first=[p for p in sent if p[2]==firstNonce and p[0]==3]
assert len(first)==253 and len({p[1] for p in first})==253,(len(first),sent[-5:])
assert '192.168.50.254' in {p[1] for p in first}
assert len({p[2] for p in sent})==1,'nonce changed before delayed tail replies'
call('CZLAN_Cancel');before=len(sent);call('CZLAN_Tick');assert len(sent)==before
print('PASS: full paced subnet sweep at 20 FPS, stable nonce for tail replies, cancellation')
# Construct the actual client dictionary as startup would, hook only allocation and file services.
for name in ['_Znwj','_Znaj']:
 if name in sym:hook(name,lambda:alloc(r(0)))
for name in ['_ZdlPv','_ZdaPv','_ZdlPvj','_ZdaPvj']:
 if name in sym:hook(name,lambda:0)
constructors=[n for n in sym if '_GLOBAL__sub_I' in n and 'gTitlesTXT' in n]
assert len(constructors)==1,constructors
call(constructors[0])
exprs=['COM_LoadFile','COM_FreeFile','Con_Printf','pfnTextMessageGet']
args=[arm['arm']['prefix']+'gdb.exe','-nx','-batch',str(arm['arm']['elf'])]
for field in exprs:args+=['-ex',f'p/x (unsigned)&((cl_enginefunc_t*)0)->{field}']
values=[int(x,16) for x in re.findall(r'\$\d+ = (0x[0-9a-f]+)',subprocess.check_output(args,text=True))]
assert len(values)==4
stub=arm['arm']['base']+0xffb000
for i,v in enumerate(values):put(sym['czcs_client_gEngfuncs']+v,stub+i*4)
resource='"lang" { "Language" "English" "Tokens" { "Cstrike_TitlesTXT_Cant_buy" "You cannot buy here." "Cstrike_Test" "Line one\\nLine two" } }'
data=b'\xff\xfe'+resource.encode('utf-16le');dataPtr=alloc(len(data)+2);cpu.mem_write(dataPtr,data+b'\0\0')
paths=[];freed=[]
def load():
 paths.append(string(r(0)));put(r(2),len(data));return dataPtr
hook_at(stub,load);hook_at(stub+4,lambda:freed.append(r(0)));hook_at(stub+8,lambda:0)
loc=next(n for n in sym if n.endswith('_Z13Localize_Initv'))
lookup=next(n for n in sym if n.endswith('_Z8LocalizePKc'))
call(loc)
assert paths==['resource/cstrike_english.txt'] and freed==[dataPtr]
key=text('Cstrike_TitlesTXT_Cant_buy\n');assert string(call(lookup,key))=='You cannot buy here.'
assert string(key).endswith('\n'),'Localize mutated caller string'
assert string(call(lookup,text('Cstrike_Test')))=='Line one\nLine two'
call(loc);assert string(call(lookup,key))=='You cannot buy here.'
print('PASS: actual VFS-backed UTF-16 localization, escapes, repeated initialization, const input preserved')
# Text replacement uses translated strings, bounds output and preserves unknown tokens.
entry=alloc(32);put(entry+0,0) # direct dictionary fallback; unknown titles getter returns NULL
hook_at(stub+12,lambda:0)
method=next(n for n in sym if '_ZN15CHudTextMessage18LocaliseTextString' in n)
buffer=alloc(80);hud=alloc(32)
call(method,text('Message: #Cstrike_TitlesTXT_Cant_buy'),buffer,64)
assert string(buffer)=='Message: You cannot buy here.'
cpu.mem_write(buffer,b'G'*80)
call(method,text('#Cstrike_TitlesTXT_Cant_buy'),buffer,8)
assert bytes(cpu.mem_read(buffer,9))==b'You can\0G'
call(method,text('#Unknown_token'),buffer,64);assert string(buffer)=='#Unknown_token'
print('PASS: translated message substitution, truncation guards and unknown-token preservation')

# Synchronous loading sends bounded keepalives and excludes its duration from idle timeout.
from unicorn.arm_const import UC_ARM_REG_D0
exprs=['(unsigned)&cls.state','(unsigned)ca_connected','(unsigned)&cls.netchan.last_received']
args=[arm['arm']['prefix']+'gdb.exe','-nx','-batch',str(arm['arm']['elf'])]
for expr in exprs:args+=['-ex','p/x '+expr]
state,connected,last=[int(x,16) for x in re.findall(r'\$\d+ = (0x[0-9a-f]+)',subprocess.check_output(args,text=True))]
nop=1
put(state,connected);cpu.mem_write(last,struct.pack('<d',120));now=100.0;packets=[]
def clock():cpu.reg_write(UC_ARM_REG_D0,struct.unpack('<Q',struct.pack('<d',now))[0]);return 0
hook('Sys_DoubleTime',clock);hook('SV_Active',lambda:0);hook('NET_IsLocalAddress',lambda:0)
hook('Netchan_Transmit',lambda:packets.append((r(1),bytes(cpu.mem_read(r(2),1)))))
call('CZLAN_LoadBegin');assert packets==[(1,bytes([nop]))]
now=100.1;call('CZLAN_LoadKeepalive');assert len(packets)==1
now=100.6;call('CZLAN_LoadKeepalive');assert len(packets)==2
now=200.0;cpu.reg_write(UC_ARM_REG_D0,struct.unpack('<Q',struct.pack('<d',100.0))[0]);call('CZLAN_LoadEnd')
assert abs(struct.unpack('<d',cpu.mem_read(last,8))[0]-220)<0.001
hook('SV_Active',lambda:1);now=300;call('CZLAN_LoadKeepalive');assert len(packets)==3
print('PASS: cold-load keepalives throttled to 0.5 seconds; local stall excluded from timeout; listen/offline host sends none')
