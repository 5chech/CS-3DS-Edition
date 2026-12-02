"""Exercise live HUD scale bounds and direct Create Game section navigation."""
from pathlib import Path
import runpy
import re
import struct
import subprocess
from unicorn.arm_const import UC_ARM_REG_S0

arm = runpy.run_path(str(Path(__file__).with_name("cs-controls-arm.py")))
cpu, symbols = arm["cpu"], arm["symbols"]
current_scale = 0.5
messages = []
def value():
    cpu.reg_write(UC_ARM_REG_S0, struct.unpack("<I",struct.pack("<f",current_scale))[0])
def set_value():
    global current_scale
    assert arm["string"](arm["r"](0)) == "hud_scale"
    current_scale = struct.unpack("<f",struct.pack("<I",cpu.reg_read(UC_ARM_REG_S0)))[0]
arm["hook"]("Cvar_VariableValue", value)
arm["hook"]("Cvar_SetFloat", set_value)
arm["hook"]("CL_CenterPrint",lambda:messages.append(arm["string"](arm["r"](0))))
arm["call"]("CZCS_AdjustHUD",1)
assert abs(current_scale - 0.525) < 0.00001 and messages[-1]=="HUD scale 0.525"
for _ in range(10): arm["call"]("CZCS_AdjustHUD",1)
assert current_scale==0.625
for _ in range(30): arm["call"]("CZCS_AdjustHUD",0xffffffff)
assert abs(current_scale-0.3)<0.00001
arm["put"](arm["dest"],2)
arm["call"]("CZCS_AdjustHUD",1)
assert abs(current_scale-0.3)<0.00001

expressions=["sizeof(CMenuCreateGame)"]
expressions += ["(unsigned)&((CMenuCreateGame*)0)->"+name for name in
                ("msgBox.iFlags","mapsList","hostName","password","done")]
args=[arm["prefix"]+"gdb.exe","-nx","-batch",str(arm["elf"])]
for expr in expressions:args.extend(["-ex","p/x "+expr])
out=subprocess.check_output(args,text=True)
size,hidden,maps,host,password,done=[int(v,16) for v in re.findall(r"\$\d+ = (0x[0-9a-f]+)",out)]
obj=arm["alloc"](size)
button=arm["alloc"](1024)
arm["put"](obj+hidden,0x80000000)
arm["put"](obj+done,button)
arm["hook"]("czcs_mainui__ZNK15CMenuBaseWindow9IsVisibleEv",lambda:0)
selected=[]
focus=[button]
arm["hook"]("czcs_mainui__ZN16CMenuItemsHolder12ItemAtCursorEv", lambda:focus[0])
arm["hook"]("czcs_mainui__ZN16CMenuItemsHolder15SetCursorToItemER13CMenuBaseItemb",
            lambda:selected.append(arm["r"](1)))
def navigate(start,key,want):
    focus[0]=start
    assert arm["call"]("czcs_mainui__ZN15CMenuCreateGame7KeyDownEi",obj,key)==1
    assert selected[-1]==want
    assert arm["call"]("czcs_mainui__ZN15CMenuCreateGame5KeyUpEi",obj,key)==1
navigate(button,131,obj+host)
navigate(obj+host,131,obj+maps)
navigate(obj+maps,130,obj+host)
navigate(obj+password,130,button)
navigate(obj+maps,131,button)
print("PASS: live HUD step, center value, lower/upper limits, menu guard and section navigation without traversing list rows")
