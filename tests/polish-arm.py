"""Execute linked CS HUD changes and viewmodel transition guard."""
import runpy,re,struct,subprocess
from pathlib import Path
arm=runpy.run_path(str(Path(__file__).with_name('cs-controls-arm.py')))
cpu,sym=arm['cpu'],arm['symbols']
call,hook,hook_at,alloc,put,get,text=(arm[n] for n in ['call','hook','hook_at','alloc','put','get','text'])
from unicorn.arm_const import UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3,UC_ARM_REG_SP,UC_ARM_REG_S0
regs=[UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3]
def r(i):return cpu.reg_read(regs[i])
exprs=['(unsigned)&host.realtime','(unsigned)&clgame.viewent.curstate.modelindex','sizeof(CHudStatusIcons)',
 '(unsigned)&((CHudStatusIcons*)0)->m_IconList[0].spr','(unsigned)&((CHudStatusIcons*)0)->m_IconList[0].rc',
 '(unsigned)&((CHudStatusIcons*)0)->m_IconList[0].szSpriteName','sizeof(((CHudStatusIcons*)0)->m_IconList[0])',
 '(unsigned)&((cl_enginefunc_t*)0)->IsSpectateOnly','(unsigned)&((cl_enginefunc_t*)0)->pfnSPR_Set',
 '(unsigned)&((cl_enginefunc_t*)0)->pfnSPR_DrawGeneric','(unsigned)&((CHud*)0)->m_flScale']
args=[arm['prefix']+'gdb.exe','-nx','-batch',str(arm['elf'])]
for e in exprs:args+=['-ex','p/x '+e]
out=subprocess.check_output(args,text=True)
v=[int(x,16) for x in re.findall(r'\$\d+ = (0x[0-9a-f]+)',out)]
assert len(v)==len(exprs),out
time,model,size,spr,rc,name,stride,spOnly,spSet,spDraw,hudScale=v
cpu.mem_write(time,struct.pack('<d',100.0));put(model,11)
call('CZCS_WeaponSwitch');assert call('CZCS_ViewmodelEvents')==0
put(model,12);assert call('CZCS_ViewmodelEvents')==1
call('CZCS_WeaponSwitch');cpu.mem_write(time,struct.pack('<d',101.0));assert call('CZCS_ViewmodelEvents')==1
icons=alloc(size)
for i,label in enumerate(['buyzone','c4','other']):
 put(icons+spr+i*stride,i+1)
 cpu.mem_write(icons+rc+i*stride,struct.pack('<4i',0,20,0,20))
 cpu.mem_write(icons+name+i*stride,label.encode()+b'\0')
stub=arm['base']+0xffc000
for off,slot in enumerate([spOnly,spSet,spDraw]):put(sym['czcs_client_gEngfuncs']+slot,stub+off*4)
hook_at(stub,lambda:0);hook_at(stub+4,lambda:0)
draws=[]
def capture():
 sp=cpu.reg_read(UC_ARM_REG_SP)
 draws.append((r(1),r(2),get(sp+8),get(sp+12)))
hook_at(stub+8,capture)
call('czcs_client__ZN15CHudStatusIcons4DrawEf',icons)
assert draws[:3]==[(5,170,26,26),(5,201,26,26),(5,232,20,20)],draws
# The legacy flashlight draw exits before touching any sprite callbacks.
draws.clear();call('czcs_client__ZN14CHudFlashlight4DrawEf',alloc(256));assert not draws
print('PASS: stale outgoing-viewmodel events blocked until model change or timeout; buy/C4 130%, normal icons unchanged; flashlight hidden')

# Identification text uses a physical full-size font without changing HUD scale.
exprs=['(unsigned)&((CHudStatusBar*)0)->hud_centerid','(unsigned)&((CHud*)0)->hud_textmode','(unsigned)&((CHud*)0)->m_scrinfo.iWidth','(unsigned)&((CHud*)0)->m_scrinfo.iHeight','(unsigned)&((cvar_t*)0)->value','sizeof(CHudStatusBar)','(unsigned)&((CHudStatusBar*)0)->m_szStatusBar',
 '(unsigned)&((CHudStatusBar*)0)->m_pflNameColors','(unsigned)&((MobileEngfuncs*)0)->pfnDrawScaledCharacter']
# Mobile API typedef differs between legacy headers; obtain the field from its global.
exprs[-1]='(unsigned)&((mobile_engfuncs_t*)0)->pfnDrawScaledCharacter'
args=[arm['prefix']+'gdb.exe','-nx','-batch',str(arm['elf'])]
for e in exprs:args+=['-ex','p/x '+e]
out=subprocess.check_output(args,text=True)
v=[int(x,16) for x in re.findall(r'\$\d+ = (0x[0-9a-f]+)',out)]
assert len(v)==9,out
centerid,textmode,screenW,screenH,cvarValue,size,bartext,colors,scaled=v
cv=alloc(64);cpu.mem_write(cv+cvarValue,struct.pack("<f",1));put(sym["czcs_client_gHUD"]+textmode,cv)
put(sym["czcs_client_gHUD"]+screenW,667);put(sym["czcs_client_gHUD"]+screenH,400)
status=alloc(size);center=alloc(64);put(status+centerid,center);message=b'Enemy: Test\0'
cpu.mem_write(status+bartext,message)
color=alloc(12);cpu.mem_write(color,struct.pack('<3f',1,0,0));put(status+colors,color)
cpu.mem_write(sym['czcs_client_gHUD']+hudScale,struct.pack('<f',0.6))
put(sym['czcs_client_g_iMobileAPIVersion'],1)
put(sym['czcs_client_gMobileAPI']+scaled,stub+12)
chars=[]
def character():
 chars.append((r(0),r(1),r(2),struct.unpack('<f',struct.pack('<I',cpu.reg_read(UC_ARM_REG_S0)))[0]))
 return 13
hook_at(stub+12,character)
call('czcs_client__ZN13CHudStatusBar4DrawEf',status)
assert len(chars)==11 and all(abs(c[3]-1/0.6)<1e-5 for c in chars),chars
assert 190<=chars[0][1]*0.6<=196,chars[0]
print('PASS: target identification has 1.0 physical font scale above the lower HUD')

# Execute the engine renderer, not merely the client callback arguments.
args=[arm['prefix']+'gdb.exe','-nx','-batch',str(arm['elf'])]
for e in ['(unsigned)&clgame.scrInfo.iWidth','(unsigned)&clgame.scrInfo.iHeight','(unsigned)&((convar_t*)0)->value']:
 args+=['-ex','p/x '+e]
out=subprocess.check_output(args,text=True);iw,ih,cvValue=[int(x,16) for x in re.findall(r'\$\d+ = (0x[0-9a-f]+)',out)]
put(iw,64);put(ih,64)
for key in ['scr_width','scr_height']:
 cv=alloc(256);cpu.mem_write(cv+cvValue,struct.pack('<f',64));put(sym[key],cv)
def sprite_size():
 if r(0):put(r(0),64)
 if r(1):put(r(1),64)
hook('R_GetSpriteParms',sprite_size);hook('R_GetSpriteTexture',lambda:7)
for key in ['glEnable','glBlendFunc','glColor4ubv','glColor4ub','glColor4f']:
 if key in sym:hook(key,lambda:0)
quads=[]
def quad():
 quads.append([struct.unpack('<f',struct.pack('<I',cpu.reg_read(UC_ARM_REG_S0+i)))[0] for i in range(8)])
hook('R_DrawStretchPic',quad)
def invoke(name,*args):
 for i,value in enumerate(args[4:]):put(arm['stack']+i*4,value)
 return call(name,*args)
rect=alloc(16);cpu.mem_write(rect,struct.pack('<4i',16,36,8,28))
invoke('pfnSPR_DrawGeneric',0,5,170,rect,1,1,26,26)
assert quads[-1]==[5,170,26,26,.25,.125,.5625,.4375],quads[-1]
invoke('pfnSPR_DrawGeneric',0,5,170,rect,1,1,0xffffffff,0xffffffff)
assert quads[-1]==[5,170,20,20,.25,.125,.5625,.4375],quads[-1]
invoke('pfnSPR_DrawGeneric',0,0,0,0,1,1,26,26)
assert quads[-1]==[0,0,26,26,0,0,1,1],quads[-1]
print('PASS: actual engine scales a cropped icon to 130% with correct UVs; legacy crop and full-image scaling preserved')
