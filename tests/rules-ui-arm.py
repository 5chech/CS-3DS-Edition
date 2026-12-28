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
# Exercise front menu focus and touch paths with the same tiles shipped on SD.
art = Path("build/cz-menu-art.bin")
if art.exists():
    data = art.read_bytes()
    bank_size = 25*(32+120*78*2)
    assert len(data) == 162872 + 2*bank_size and data[:8] == b"CZMENU04"
    addr = alloc(162872-8)
    cpu.mem_write(addr, data[8:162872])
    put(symbols["frontArtwork"], addr)
    map_tile = alloc(bank_size)
    put(symbols["mapArtwork"], map_tile)
    pos = [0]
    reads = []
    def open_art():
        assert string(r(0)).endswith("/cz-menu-art.bin")
        pos[0] = 0
        return 1
    def read_art():
        size = r(1)*r(2)
        payload = data[pos[0]:pos[0]+size]
        if len(payload) != size:
            return 0
        reads.append((pos[0],size))
        cpu.mem_write(r(0),payload)
        pos[0] += size
        return r(2)
    def seek_art():
        assert r(2) == 1
        pos[0] += r(1)
        return 0
    hook("fopen",open_art)
    hook("fread",read_art)
    hook("fseek",seek_art)
    hook("fclose",lambda:0)
else:
    put(symbols["mapArtTried"],2)
put(symbols["frontArtTried"], 1)
draw(); save("bottom-menu.png")
a, b, right, down, up = 1, 2, 16, 128, 64
focus=lambda: get(symbols["frontFocus"])
visible=lambda: get(symbols["frontFocusVisible"])
assert not visible()
assert call("CZUI_FrontKeys",down)==down and visible() and focus()==1
assert call("CZUI_FrontKeys",right)==right and focus()==2
assert call("CZUI_FrontKeys",right)==right and focus()==3
assert call("CZUI_FrontKeys",down)==down and focus()==0
assert call("CZUI_FrontKeys",down)==down and focus()==2
assert call("CZUI_FrontKeys",up)==up and focus()==0
assert call("CZUI_PanelTouch",110,232)==0 and not visible()
assert call("CZUI_FrontKeys", a) == a
draw(); save("bottom-game-type.png")
assert call("CZUI_FrontKeys", a) == a
draw(); save("bottom-map-grid.png")
if art.exists():
    assert (162872+bank_size,bank_size) in reads
assert call("CZUI_PanelTouch", 210, 16) == 1
draw(); save("bottom-map-grid-page2.png")
assert call("CZUI_PanelTouch", 186, 16) == 1
assert call("CZUI_FrontKeys", a) == a
draw(); save("bottom-match-setup.png")
if art.exists():
    assert (162872,bank_size) in reads

def configure_match(level_x, team_x):
    assert call("CZUI_PanelTouch", level_x,134) == 1
    assert call("CZUI_PanelTouch", team_x,171) == 1
    assert call("CZUI_PanelTouch",160,209) == 1

def open_setup():
    assert call("CZUI_PanelTouch",160,85) == 1
    assert call("CZUI_PanelTouch",60,90) == 1
    assert call("CZUI_PanelTouch",60,63) == 1

# Repeated edits must replace the selection rather than form a back loop.
for _ in range(6):
    assert call("CZUI_PanelTouch",160,60)==1
    assert call("CZUI_PanelTouch",150,90)==1
    assert call("CZUI_PanelTouch",60,64)==1
assert call("CZUI_FrontKeys", b) == b   # Match setup -> maps
assert call("CZUI_FrontKeys", b) == b   # Maps -> categories
assert call("CZUI_FrontKeys", b) == b   # Categories -> home
assert get(symbols["page"]) == 0
# Confirm only after a separate explicit selection.
assert call("CZUI_PanelTouch",294,16)==1
draw(); save("bottom-close-game.png")
assert call("CZUI_FrontKeys",a)==a and not commands
assert call("CZUI_PanelTouch",294,16)==1
assert call("CZUI_PanelTouch",220,129)==1 and commands.pop()=="quit\n"
assert call("CZUI_FrontKeys",b)==b and get(symbols["page"])==0
open_setup()
assert get(symbols["frontFocus"])==0
assert call("CZUI_FrontKeys",a)==a and "map de_airstrip" in commands.pop()
open_setup()
configure_match(276,260)
assert "maxplayers 6;set cz_lan_match 0;set cz_fill_bots 1;set cz_bot_count 5;set cz_bot_level 3;" in commands.pop()
open_setup()
configure_match(34,54)
assert "maxplayers 2;set cz_lan_match 0;set cz_fill_bots 0;set cz_bot_count 1;set cz_bot_level 0;" in commands.pop()
assert call("CZUI_PanelTouch",160,85)==1
assert call("CZUI_PanelTouch",65,194)==1
draw(); save("bottom-all-maps.png")
assert call("CZUI_PanelTouch",234,16)==1
assert get(symbols["frontOffset"])==24
draw(); save("bottom-all-maps-page5.png")
assert call("CZUI_FrontKeys",b)==b
for i in range(6):
    put(symbols["recentMaps"]+4*i,i)
put(symbols["recentCount"],6)
assert call("CZUI_PanelTouch",245,194)==1
draw(); save("bottom-recent-maps.png")
assert call("CZUI_PanelTouch",234,16)==1 and get(symbols["frontOffset"])==6
draw(); save("bottom-random-map.png")
hook("Com_RandomLong",lambda:r(1))
assert call("CZUI_PanelTouch",60,80)==1
assert get(symbols["selectedMap"])==5
assert call("CZUI_FrontKeys",b)==b  # Setup -> maps
assert call("CZUI_FrontKeys",b)==b  # Maps -> categories
put(symbols["recentCount"],1)
assert call("CZUI_PanelTouch",245,194)==1
assert call("CZUI_PanelTouch",156,80)==0  # One map, no random tile
assert call("CZUI_FrontKeys",b)==b
put(symbols["recentCount"],0)
assert call("CZUI_PanelTouch",245,194)==1
assert call("CZUI_PanelTouch",60,80)==0  # Empty group
assert call("CZUI_FrontKeys",b)==b
assert call("CZUI_FrontKeys",b)==b
assert call("CZUI_PanelTouch",264,16)==0 and call("CZUI_KeyboardHit",264,16,0)==1 and not backlight
hook("NET_CZEnable",lambda:0)
assert call("CZUI_PanelTouch",250,172)==1 and not visible()
assert call("CZUI_FrontKeys",right)==right and visible() and focus()==1
assert call("CZUI_FrontKeys",a)==a
assert call("CZUI_FrontKeys",a)==a and string(symbols["joinAddress"])=="1"
assert call("CZUI_PanelTouch",280,184)==1 and not visible()
assert string(symbols["joinAddress"])==""
assert call("CZUI_FrontKeys",b)==b
draw(); save("bottom-wifi-unavailable.png")
assert call("CZUI_PanelTouch",246,222)==1
for key in "192.168.1.10":
    index="123456789.0<".index(key)
    call("CZUI_PanelTouch",30+(index%3)*100,107+(index//3)*26)
draw(); save("bottom-host-ip.png")
assert call("CZUI_PanelTouch",280,16)==1
assert call("CZUI_PanelTouch",280,16)==1
assert call("CZUI_PanelTouch",240,16)==1
call("CZUI_PanelRelease")
draw(); save("bottom-settings.png")
assert call("CZUI_PanelTouch",200,39)==1
draw(); save("bottom-controls.png")
customProfile=1
draw(); save("bottom-custom-controls.png")
customProfile=0
assert call("CZUI_PanelTouch",250,225)==1

# The single-touch debug gesture still works from front settings.
args=[prefix+"gdb.exe","-nx","-batch",elf,"-ex","p/x (unsigned)&host.realtime"]
realtime=int(re.search(r"\$1 = (0x[0-9a-f]+)",subprocess.check_output(args,text=True))[1],16)
cpu.mem_write(realtime,struct.pack("<d",10))
call("CZUI_PanelTouch",240,16)
cpu.mem_write(realtime,struct.pack("<d",11))
call("CZUI_PanelRelease")
open_setup()
call("CZUI_PanelTouch",90,134) # Easy
call("CZUI_PanelTouch",34,134) # Off while armed -> Neutral
draw();save("bottom-neutral.png")
call("CZUI_PanelTouch",160,209)
assert "set cz_neutral_bots 1;" in commands.pop()
open_setup()
configure_match(34,54)
assert "set cz_fill_bots 0;" in commands.pop()
call("CZUI_PanelTouch",160,85)
call("CZUI_PanelTouch",60,92)
call("CZUI_PanelTouch",250,64)
assert string(call("CZLAN_MapName",get(symbols["selectedMap"])))=="de_cbble"
draw(); save("bottom-bots-unavailable.png")
old_difficulty=get(symbols["difficulty"])
assert call("CZUI_PanelTouch",214,134)==1 and get(symbols["difficulty"])==old_difficulty and focus()==0
call("CZUI_FrontKeys",up)
assert focus()!=2
call("CZUI_FrontKeys",b)
call("CZUI_FrontKeys",b)
call("CZUI_FrontKeys",b)

call("CZUI_SetMenu",1,text("1. Hidden"),0)
assert call("CZUI_HasMenu")==0
call("CZUI_Touch",50,45)
assert commands==[]
call("CZUI_SetContext",1)
call("CZUI_ClearMenu")
draw()
call("CZUI_ScoreBegin")
for i in range(32): call("CZUI_ScoreRow",i,text("Player "+str(i)),i,i//2,25,1+i%2,0,i==0,100)
call("CZUI_ScoreEnd")
draw()
save("bottom-score-stress.png")
call("CZUI_PanelTouch",170,12);draw();save("bottom-score-page2.png")
assert get(symbols["scorePage"])==1
for _ in range(5):call("CZUI_PanelTouch",170,12)
assert get(symbols["scorePage"])==0
call("CZUI_ScoreBegin")
for i,name in enumerate(["Player", "Alpha", "Bravo", "Charlie", "Delta", "Long name for clipping test"]):
    call("CZUI_ScoreRow",i,text(name),i*2,i,25+i,2 if i<3 else 1,0,i==0,100)
call("CZUI_ScoreEnd")
assert call("CZUI_Dirty")==1
draw()
save("bottom-main.png")
before=bytes(cpu.mem_read(fb,320*240*2))
call("CZUI_ScoreBegin")
for i,name in enumerate(["Player", "Alpha", "Bravo", "Charlie", "Delta", "Long name for clipping test"]):
    call("CZUI_ScoreRow",i,text(name),i*2+1,i,25+i,2 if i<3 else 1,0,i==0,100)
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
call("CZUI_PanelTouch",240,16);call("CZUI_PanelRelease")
call("CZUI_PanelTouch",255,40);draw();save("bottom-network.png")
call("CZUI_PanelTouch",100,80)
assert auto_join[0]==1
draw();save("bottom-network-enabled.png")
call("CZUI_PanelTouch",260,225)
# Do not execute network sockets while drawing a disconnected browser.
call("CZUI_PanelTouch",250,172);draw();save("bottom-search.png")
call("CZUI_PanelTouch",280,16)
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
