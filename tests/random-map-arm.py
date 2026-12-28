"""Exercise every random picker outcome on the linked 3DS binary."""
from pathlib import Path
import runpy

arm=runpy.run_path(str(Path(__file__).with_name("autobuy-live-arm.py")))
call,hook,get,put,symbols,alloc,text,string,r=[arm[k] for k in
    ("call","hook","get","put","symbols","alloc","text","string","r")]
names=[string(call("CZLAN_MapName",i)) for i in range(call("CZLAN_MapCount"))]
recent=text("de_dust2,de_piranesi,de_dust2")
hook("Cvar_VariableString",lambda:recent)
card=alloc(32)
put(card+16,7)  # FRONT_RANDOM_MAP
draws=[]
def draw():
    draws.append((r(0),r(1)))
    return pick
hook("Com_RandomLong",draw)
cases=0
for group,prefix in enumerate(("de_","cs_","as_","",None)):
    put(symbols["frontGroup"],group)
    maps=([names.index("de_dust2"),names.index("de_piranesi")] if prefix is None
          else [i for i,n in enumerate(names) if n.startswith(prefix)])
    for current in range(len(names)):
        eligible=[i for i in maps if i!=current]
        for pick in range(max(1,len(eligible))):
            put(symbols["selectedMap"],current)
            draws.clear()
            call("ActivateFront",card)
            if len(maps)<2:
                assert not draws and get(symbols["selectedMap"])==current
            else:
                assert draws==[(0,len(eligible)-1)],(group,current,draws)
                assert get(symbols["selectedMap"])==eligible[pick]!=current
            cases+=1
print("PASS: random map choices",cases)

# Recent offers played maps only: no random card and no second page.
def cards(group,played,offset=0):
    global recent
    recent=text(",".join(played))
    put(symbols["page"],13)  # PAGE_MAPS
    put(symbols["frontGroup"],group)
    put(symbols["frontOffset"],offset)
    room=alloc(32*48)
    return [struct.unpack("<8I",cpu.mem_read(room+32*i,32)) for i in range(call("FrontCards",room))]
def actions(found):
    return [card[4] for card in found]
import struct
cpu=arm["cpu"]
counts={}
for count in range(1,len(names)+1):
    found=actions(cards(4,names[:count]))
    assert 7 not in found,("random card on Recent",count,found)
    counts[count]=found
full=counts[6]
assert full.count(max(set(full),key=full.count))==6,full
for count in range(7,len(names)+1):
    assert counts[count]==full,("Recent grew past one page",count)
assert 7 in actions(cards(3,[],len(names)//6*6)),"random card left the full list"
print("PASS: Recent shows up to six played maps on one page")

# Confirm the shared HUD still schedules the kill notice without echoing text.
cpu,hook_at,client_stub=arm["cpu"],arm["hook_at"],arm["client_stub"]
import struct
for name in ["14CHudScoreboard8DeathMsgEii","13CHudSpectator12DeathMessageEi","14CHudScoreboard17GetAllPlayersInfoEv"]:
    hook("czcs_client__ZN"+name,lambda:0)
# No sprite atlas in isolated ELF. Accept only its known missing-sprite diagnostic.
def console():
    assert string(r(0)).startswith("GetSpriteIndex:"),string(r(0))
hook_at(client_stub,console)
cpu.mem_write(symbols["czcs_client_gEngfuncs"],struct.pack("<I",client_stub)*64)
obj=alloc(256)
cv=alloc(32)
cpu.mem_write(obj,struct.pack("<I",cv)*64)
cpu.mem_write(cv+12,struct.pack("<f",6.0))
addr=symbols["czcs_client_rgDeathNoticeList"]
for hs in [0,1]:
    cpu.mem_write(addr,bytes(256))
    data=bytes([1,2,hs])+b"famas\x00"
    msg=alloc(len(data))
    cpu.mem_write(msg,data)
    assert call("czcs_client__ZN15CHudDeathNotice16MsgFunc_DeathMsgEPKciPv",obj,text("DeathMsg"),len(data),msg)==1
    notice=bytes(cpu.mem_read(addr,256))
    assert struct.pack("<f",6.0) in notice
    print("PASS: notice timer recorded, no duplicate kill text, headshot =",hs)
