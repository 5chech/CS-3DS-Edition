"""Check linked game-rules selection and bottom-screen UI behavior."""
import re
import struct
import subprocess
import sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *
elf=Path(sys.argv[1])/"Xash3DS/cz3ds.elf"
prefix="C:/devkitPro/devkitARM/bin/arm-none-eabi-"
symbols={}
for row in subprocess.check_output([prefix+"nm.exe","-n",elf],text=True).splitlines():
    f=row.split()
    if len(f)==3:symbols[f[2]]=int(f[0],16)
cpu=Uc(UC_ARCH_ARM,UC_MODE_ARM)
cpu.reg_write(UC_ARM_REG_C1_C0_2,0xf00000)
cpu.reg_write(UC_ARM_REG_FPEXC,0x40000000)
b=elf.read_bytes()
ph=struct.unpack_from("<I",b,28)[0]
step,count=struct.unpack_from("<HH",b,42)
for i in range(count):
    kind,off,addr,_,size,memsize,_,_=struct.unpack_from("<8I",b,ph+i*step)
    if kind==1:
        cpu.mem_map(addr,(memsize+4095)&~4095)
        cpu.mem_write(addr,b[off:off+size])
base=0x4000000
cpu.mem_map(base,0x1000000)
stack,end,client_stub,quit_stub=base+0xff0000,base+0xfff000,base+0xffe000,base+0xffe004
next_addr=base+4096
regs=[UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3]
def r(n):return cpu.reg_read(regs[n])
def get(addr):return int.from_bytes(cpu.mem_read(addr,4),"little")
def put(addr,v):cpu.mem_write(addr,struct.pack("<I",v))
def string(addr):
    out=bytearray()
    while cpu.mem_read(addr+len(out),1)!=b"\0":
        out.extend(cpu.mem_read(addr+len(out),1))
    return out.decode()
def alloc(size):
    global next_addr
    result=next_addr
    next_addr+=(size+31)&~15
    assert next_addr<stack
    return result
def text(s):
    a=alloc(len(s)+1)
    cpu.mem_write(a,s.encode()+b"\0")
    return a
def hook_at(addr,fn):
    def handler(vm,addr,size,data):
        vm.reg_write(UC_ARM_REG_R0,fn() or 0)
        vm.reg_write(UC_ARM_REG_PC,vm.reg_read(UC_ARM_REG_LR))
    cpu.hook_add(UC_HOOK_CODE,handler,begin=addr,end=addr)
def hook(name,fn):hook_at(symbols[name],fn)
def call(name,*args):
    for reg,v in zip(regs,args):cpu.reg_write(reg,v)
    cpu.reg_write(UC_ARM_REG_SP,stack)
    for i,v in enumerate(args[4:]): put(stack+4*i,v)
    cpu.reg_write(UC_ARM_REG_LR,end)
    try:
        cpu.emu_start(symbols[name],end,count=20000000)
    except Exception:
        print(name, "pc", hex(cpu.reg_read(UC_ARM_REG_PC)), "r0-r3", [hex(r(i)) for i in range(4)])
        raise
    assert cpu.reg_read(UC_ARM_REG_PC)==end,name
    return r(0)

hook("__syscall_getreent",lambda:symbols["_impure_data"])
hook("CZDiag_Log",lambda:0)
hook("_Znwj",lambda:alloc(r(0)))

# Execute the actual game-rules branch. Stub constructors and engine command sinks.
args=[prefix+"gdb.exe","-nx","-batch",elf]
for expr in ["(unsigned)&((globalvars_t*)0)->deathmatch",
             "(unsigned)&((globalvars_t*)0)->maxClients",
             "(unsigned)&((enginefuncs_t*)0)->pfnServerCommand",
             "(unsigned)&((enginefuncs_t*)0)->pfnServerExecute"]:
    args.extend(["-ex","p/x "+expr])
offsets=[int(v,16) for v in re.findall(r"\$\d+ = (0x[0-9a-f]+)",subprocess.check_output(args,text=True))]
death,maxclients,servercmd,serverexec=offsets
globals_ptr=alloc(256)
put(symbols["czcs_server_gpGlobals"],globals_ptr)
put(globals_ptr+maxclients,2)
put(symbols["czcs_server_g_engfuncs"]+servercmd,client_stub)
put(symbols["czcs_server_g_engfuncs"]+serverexec,quit_stub)
server_commands=[]
hook_at(client_stub,lambda:server_commands.append(string(r(0))))
hook_at(quit_stub,lambda:0)
selected=[]
hook("czcs_server__ZN17CHalfLifeTrainingC1Ev",lambda:selected.append("training"))
hook("czcs_server__ZN18CHalfLifeMultiplayC1Ev",lambda:selected.append("multiplayer"))
for value,want in [(0.0,"training"),(1.0,"multiplayer")]:
    cpu.mem_write(globals_ptr+death,struct.pack("<f",value))
    call("czcs_server__Z16InstallGameRulesv")
    assert selected[-1]==want
assert server_commands==["exec game.cfg\n"]*2

# Exercise the native menu through public methods, with a real framebuffer and font.
call("CZUI_SetContext",1)
commands=[]
hook("Cbuf_AddText",lambda:commands.append(string(r(0))))
fb=base+0x400000
guard=b"\x92"*16
cpu.mem_write(fb-16,guard)
cpu.mem_write(fb+320*240*2,guard)
def draw(keyboard=0):
    call("CZUI_Draw",fb,keyboard)
    assert cpu.mem_read(fb-16,16)==guard
    assert cpu.mem_read(fb+320*240*2,16)==guard
def save(name):
    from PIL import Image
    image=Image.new("RGB",(320,240))
    data=bytes(cpu.mem_read(fb,320*240*2))
    px=image.load()
    for x in range(320):
        for y in range(240):
            val=struct.unpack_from("<H",data,2*(x*240+239-y))[0]
            px[x,y]=((val>>11)*255//31,((val>>5)&63)*255//63,(val&31)*255//31)
    folder=elf.parent.parent/"host-test"
    folder.mkdir(exist_ok=True)
    image.save(folder/name)
hook("gfxGetFramebuffer",lambda:fb)
presented=[]
hook("gspIsPresentPending",lambda:0)
hook("GSPGPU_FlushDataCache",lambda:presented.append(("flush",r(0),r(1))))
hook("gfxScreenSwapBuffers",lambda:presented.append(("swap",r(0),r(1))))
hook("gspWaitForEvent",lambda:presented.append(("wait",r(0),r(1))))
hook("FS_FileExists",lambda:0)
customProfile=0
hook("CZCS_Custom",lambda:customProfile)
backlight=[]
hook("gspLcdInit",lambda:0)
hook("gspLcdExit",lambda:0)
hook("GSPLCD_PowerOffBacklight",lambda:backlight.append(("off",r(0))))
hook("GSPLCD_PowerOnBacklight",lambda:backlight.append(("on",r(0))))
call("CZUI_Loading",text("Loading map de_dust2"))
assert get(symbols["gameplay"])==0
draw()
save("bottom-loading.png")
assert call("CZUI_PanelTouch",160,225)==1 and not commands
call("CZUI_SetContext",0)
hook("FS_FileExists",lambda:1)
for _ in range(5): call("CZUI_PanelTouch",280,110)
for _ in range(5): call("CZUI_PanelTouch",280,145)
call("CZUI_PanelTouch",160,185)
assert "maxplayers 6;set cz_lan_match 0;set cz_fill_bots 1;set cz_bot_count 5;set cz_bot_level 3;" in commands.pop()
# Gap between minus and plus must consume touch without changing either value.
call("CZUI_PanelTouch",264,110)
call("CZUI_PanelTouch",264,145)
call("CZUI_PanelTouch",160,185)
assert "maxplayers 6;set cz_lan_match 0;set cz_fill_bots 1;set cz_bot_count 5;set cz_bot_level 3;" in commands.pop()
for _ in range(5): call("CZUI_PanelTouch",240,110)
for _ in range(5): call("CZUI_PanelTouch",240,145)
call("CZUI_PanelTouch",160,185)
assert "maxplayers 2;set cz_lan_match 0;set cz_fill_bots 0;set cz_bot_count 1;set cz_bot_level 0;" in commands.pop()
assert call("CZUI_PanelTouch",250,220)==0 and not backlight
draw()
save("bottom-menu.png")
hook("NET_CZEnable",lambda:0)
assert call("CZUI_PanelTouch",250,42)==1
draw()
save("bottom-wifi-unavailable.png")
assert call("CZUI_PanelTouch",155,225)==1
for key in "192.168.1.10":
    index="123456789.0<".index(key)
    call("CZUI_PanelTouch",30+(index%3)*100,90+(index//3)*32)
draw()
save("bottom-host-ip.png")
assert call("CZUI_PanelTouch",40,225)==1
call("CZUI_PanelRelease")
assert call("CZUI_PanelTouch",250,44)==1
assert call("CZUI_PanelTouch",155,42)==1
draw()
save("bottom-host-setup.png")
assert call("CZUI_PanelTouch",40,42)==1
assert call("CZUI_PanelTouch",40,225)==1
call("CZUI_PanelRelease")
draw()
save("bottom-settings.png")
assert call("CZUI_PanelTouch",200,39)==1
draw()
save("bottom-controls.png")
customProfile=1
draw()
save("bottom-custom-controls.png")
customProfile=0
assert call("CZUI_PanelTouch",250,225)==1
draw()

# Single-touch hidden gesture: long Options hold arms one Easy-minus action.
args=[prefix+"gdb.exe","-nx","-batch",elf,"-ex","p/x (unsigned)&host.realtime"]
realtime=int(re.search(r"\$1 = (0x[0-9a-f]+)",subprocess.check_output(args,text=True))[1],16)
call("CZUI_PanelTouch",280,145) # Off -> Easy
cpu.mem_write(realtime,struct.pack("<d",10))
call("CZUI_PanelTouch",40,225)
cpu.mem_write(realtime,struct.pack("<d",11))
call("CZUI_PanelRelease")
call("CZUI_PanelTouch",240,145)
draw();save("bottom-neutral.png")
call("CZUI_PanelTouch",160,185)
assert "set cz_neutral_bots 1;" in commands.pop()
call("CZUI_PanelTouch",280,145) # Neutral -> Easy
call("CZUI_PanelTouch",240,145) # ordinary minus -> Off
call("CZUI_PanelTouch",160,185)
assert "set cz_fill_bots 0;" in commands.pop()

call("CZUI_SetMenu",1,text("1. Hidden"),0)
assert call("CZUI_HasMenu")==0
call("CZUI_Touch",50,45)
assert commands==[]
call("CZUI_SetContext",1)
call("CZUI_ClearMenu")
draw()
call("CZUI_ScoreBegin")
for i in range(32): call("CZUI_ScoreRow",i,text("Player "+str(i)),i,i//2,25,1+i%2)
call("CZUI_ScoreEnd")
draw()
save("bottom-score-stress.png")
call("CZUI_PanelTouch",170,12);draw();save("bottom-score-page2.png")
assert get(symbols["scorePage"])==1
for _ in range(5):call("CZUI_PanelTouch",170,12)
assert get(symbols["scorePage"])==0
call("CZUI_ScoreBegin")
for i,name in enumerate(["Player", "Alpha", "Bravo", "Charlie", "Delta", "Long name for clipping test"]):
    call("CZUI_ScoreRow",i,text(name),i*2,i,25+i,2 if i<3 else 1)
call("CZUI_ScoreEnd")
assert call("CZUI_Dirty")==1
draw()
save("bottom-main.png")
before=bytes(cpu.mem_read(fb,320*240*2))
call("CZUI_ScoreBegin")
for i,name in enumerate(["Player", "Alpha", "Bravo", "Charlie", "Delta", "Long name for clipping test"]):
    call("CZUI_ScoreRow",i,text(name),i*2+1,i,25+i,2 if i<3 else 1)
call("CZUI_ScoreEnd")
assert call("CZUI_Dirty")==1
draw()
assert bytes(cpu.mem_read(fb,320*240*2))!=before
assert call("CZUI_PanelTouch",250,220)==1
draw()
assert not any(cpu.mem_read(fb,320*240*2))
assert call("CZUI_Wake")==1 and backlight==[("off",2),("on",2)]
assert call("CZUI_PanelTouch",275,195)==1 and not commands
draw()
save("bottom-quit.png")
assert call("CZUI_PanelTouch",100,175)==1 and not commands
assert call("CZUI_PanelTouch",275,195)==1
assert call("CZUI_PanelTouch",100,60)==1 and commands.pop()=="endgame;wait;menu_main\n"
assert call("CZUI_PanelTouch",275,195)==1
assert call("CZUI_PanelTouch",100,120)==1 and commands.pop()=="quit\n"
call("CZUI_SetMenu",19,text("Choose team\n1. Terrorist\n2. CT\n5. Auto select"),0)
draw()
save("bottom-team.png")
call("CZUI_Touch",50,160)
assert commands.pop()=="slot5\n"
call("CZUI_SetMenu",127,text("1. One\n2. Two\n3. Three\n4. Four\n5. Five\n6. Six\n7. Seven"),0)
call("CZUI_Touch",160,45)
assert commands==[]
call("CZUI_Touch",250,165)
assert commands.pop()=="slot7\n"
menu="\\yBuy equipment\n\n\\w1. Pistols\n2. Shotguns\n3. SMG\n4. Rifles\n5. Machine gun\n6. Primary ammo\n7. Secondary ammo\n8. Equipment\n9. Unavailable\n0. Exit"
call("CZUI_SetMenu",1023,text(menu),0)
assert call("CZUI_HasMenu")==1
draw()
save("bottom-buy.png")
call("CZUI_SetMenu",767,text(menu),1)
draw()
save("bottom-autobuy.png")
assert call("CZUI_PanelTouch",270,12)==1 and commands.pop()=="slot10;autobuy\n"
titles=Path("Half-Life/cstrike/titles.txt").read_text()
equipment=re.search(r"(?m)^CT_BuyItem\s*\{([^}]+)\}",titles)[1]
call("CZUI_SetMenu",1023,text(equipment),0)
draw()
save("bottom-equipment.png")
assert call("CZUI_Dirty")==0
call("CZUI_SetMenu",1023,text(equipment),0)
assert call("CZUI_Dirty")==0
call("CZUI_Touch",50,45)
assert commands==["slot1\n"] and call("CZUI_HasMenu")==0
call("CZUI_SetMenu",512,text(menu),0)
call("CZUI_Touch",50,45) # disabled first option
assert commands==["slot1\n"]
call("CZUI_Touch",200,165)
assert commands==["slot1\n","slot10\n"] and call("CZUI_HasMenu")==0
call("CZUI_SetMenu",1,text("x"*2000),0)
draw()
cpu.mem_write(fb,b"\xbe"* (320*240*2))
draw(1)
assert cpu.mem_read(fb+2*(100*240+139),2)==b"\xbe"*2
overlay=elf.parent/"engine/platform/ctr/assets/keyboardOverlay.bin"
cpu.mem_write(fb,overlay.read_bytes())
draw(1)
save("bottom-keyboard.png")
print("PASS: rules selection, bottom menu/font rendering, framebuffer bounds, valid/disabled/exit touch choices and keyboard preservation")

# Verify that the linked CS HUD bridge actually supplies and expires the native menu.
args=[prefix+"gdb.exe","-nx","-batch",elf]
for expr in ["sizeof(CHudMenu)","(unsigned)&((CHudMenu*)0)->m_bitsValidSlots",
             "(unsigned)&((CHudMenu*)0)->m_flShutoffTime","(unsigned)&((CHud*)0)->m_flTime"]:
    args.extend(["-ex","p/x "+expr])
size,slots,timeout,hudtime=[int(v,16) for v in re.findall(r"\$\d+ = (0x[0-9a-f]+)",subprocess.check_output(args,text=True))]
hud=alloc(size)
put(hud+slots,1)
cpu.mem_write(symbols["czcs_client_gHUD"]+hudtime,struct.pack("<f",20))
cpu.mem_write(hud+timeout,struct.pack("<f",-1))
cpu.mem_write(symbols["czcs_client_g_szMenuString"],menu.encode()+b"\0")
cpu.reg_write(UC_ARM_REG_S0,struct.unpack("<I",struct.pack("<f",20))[0])
call("czcs_client__ZN8CHudMenu4DrawEf",hud)
assert call("CZUI_HasMenu")==1
cpu.mem_write(hud+timeout,struct.pack("<f",1))
cpu.reg_write(UC_ARM_REG_S0,struct.unpack("<I",struct.pack("<f",20))[0])
call("czcs_client__ZN8CHudMenu4DrawEf",hud)
assert call("CZUI_HasMenu")==0
print("PASS: real CS HUD Draw publishes menus to the bottom screen and clears them on expiry")

# Server-authoritative readiness states and compact dock through compiled UI.
commands.clear()
call("CZUI_SetContext",1);call("CZUI_ClearMenu")
payload=alloc(11)
def lobby(values):
    cpu.mem_write(payload,bytes(values));assert call("CZLAN_LobbyMessage",text("CZLobby"),11,payload)==1
lobby([1,1,1,1,0,1,0,0,1,0,1])
draw();save("bottom-lobby-waiting.png")
call("CZUI_PanelTouch",230,160);assert not commands # disabled start
call("CZUI_PanelTouch",50,160);assert commands.pop()=="cmd cz_ready\n"
lobby([1,1,1,1,1,2,2,1,3,3,1])
draw();save("bottom-lobby-ready.png")
call("CZUI_PanelTouch",230,160);assert commands.pop()=="cmd cz_start\n"
call("CZUI_PanelTouch",160,195);assert commands.pop()=="cmd cz_joining\n"
call("CZUI_PanelTouch",40,195);draw();save("bottom-change-team.png")
call("CZUI_PanelTouch",100,145);assert commands.pop()=="jointeam 6\n"
call("CZLAN_Start",0,1,0,0);commands.clear()
lobby([1,0,1,0,0,2,2,1,3,3,1])
call("CZLAN_HostLeft");call("CZUI_SetContext",0)
draw();save("bottom-host-left.png")
call("CZUI_PanelTouch",100,175);draw();save("bottom-after-notice.png")
print("PASS: hidden neutral gesture, ready/unready/start dock, spectator action and retained host-ended notice")

# Complete-frame presentation and explicit network preference.
auto_join=[0]
hook("CZCS_AutoJoin",lambda:auto_join[0])
hook("CZCS_ToggleAutoJoin",lambda:auto_join.__setitem__(0,1-auto_join[0]))
call("CZUI_SetContext",0)
call("CZUI_PanelTouch",40,225);call("CZUI_PanelRelease")
call("CZUI_PanelTouch",255,40);draw();save("bottom-network.png")
call("CZUI_PanelTouch",100,80)
assert auto_join[0]==1
draw();save("bottom-network-enabled.png")
call("CZUI_PanelTouch",260,225)
# Do not execute network sockets while drawing a disconnected browser.
call("CZUI_PanelTouch",250,42);draw();save("bottom-search.png")
call("CZUI_PanelTouch",250,44)
call("CZUI_SetContext",1)
call("CZUI_ClearMenu")
for ready in [0,1]:
    lobby([1,1,1,1,ready,2,ready+1,ready,3,1+ready*2,1])
    draw();save("bottom-ready-color-"+str(ready)+".png")
    actual=struct.unpack('<H',cpu.mem_read(fb+2*(4*240+239-148),2))[0]
    rgb=(91,210,118) if ready else (237,102,88)
    expected=((rgb[0]>>3)<<11)|((rgb[1]>>2)<<5)|(rgb[2]>>3)
    assert actual==expected,(actual,expected)
call("CZUI_Present",0,0)
assert presented[-2:]==[("flush",fb,320*240*2),("swap",1,0)],presented[-2:]
print("PASS: bottom-only complete-frame flush/flip/VBlank order, network page and readiness colors")

back=fb+0x30000
front_snapshot=bytes(cpu.mem_read(fb,320*240*2))
hook("gfxGetFramebuffer",lambda:back)
call("CZUI_Present",0,0)
assert presented[-2]==("flush",back,320*240*2)
assert bytes(cpu.mem_read(fb,320*240*2))==front_snapshot
print("PASS: redraw fetches a fresh back buffer and leaves displayed pixels untouched")

busy=[1,0]
hook("gspIsPresentPending",lambda:busy.pop(0) if busy else 0)
call("CZUI_Present",0,0)
assert presented[-3:]==[("wait",2,1),("flush",back,320*240*2),("swap",1,0)]
print("PASS: a pending flip waits for VBlank before reusing a buffer; idle redraws do not wait")
