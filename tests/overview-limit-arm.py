"""Verify the optional BMP overview limit before any pixel allocation."""
from pathlib import Path
import runpy
import subprocess
import struct
import re

arm=runpy.run_path(str(Path(__file__).with_name("indexed-slot-arm.py")))
cpu,call=arm["cpu"],arm["call"]
args=[arm["prefix"]+"gdb.exe","-nx","-batch",str(arm["elf"]),
      "-ex","p/x (unsigned)&host.overview_loading"]
out=subprocess.check_output(args,text=True)
overview=int(re.search(r"\$1 = (0x[0-9a-f]+)",out)[1],16)
source=arm["pixels"]
def bmp(w,h):
    count=w*h*4
    return struct.pack("<2sIHHIIIIHHIIIIII",b"BM",54+count,0,0,54,40,w,h,1,32,0,count,0,0,0,0)
arm["put"](overview,1)
cpu.mem_write(source,bmp(1024,768))
before=set(arm["live"])
assert call("Image_LoadBMP",arm["base"],source,54+1024*768*4)==0
assert arm["live"]==before
# A small ordinary image still decodes, with the overview flag cleared.
arm["put"](overview,0)
pool=call("_Mem_AllocPool",arm["base"],arm["base"],1)
arm["put"](arm["pool_field"],pool)
pixels=bytes([3,2,1,255])*4
cpu.mem_write(source,bmp(2,2)+pixels)
assert call("Image_LoadBMP",arm["base"],source,70)==1
result=arm["get"](arm["pixels_field"])
assert bytes(cpu.mem_read(result,16))==bytes([1,2,3,255])*4
call("Image_Shutdown")
assert not arm["live"]
print("PASS: oversized overview rejected before allocating; normal BMP pixels and pool cleanup preserved")
