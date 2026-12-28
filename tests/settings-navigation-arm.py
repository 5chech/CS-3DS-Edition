"""Exercise direct Create Game section navigation."""
from pathlib import Path
import runpy
import re
import subprocess

arm = runpy.run_path(str(Path(__file__).with_name("cs-controls-arm.py")))
cpu, symbols = arm["cpu"], arm["symbols"]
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
print("PASS: section navigation without traversing list rows")
