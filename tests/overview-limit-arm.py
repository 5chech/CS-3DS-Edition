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

# Exercise the actual HUD sprite loader and count whole-file requests at its VFS boundary.
header = bytearray(26)
opened, closed, full_reads = [], [], []
name = arm["base"]
arm["put"](arm["symbols"]["cl_sprite_nearest"], name + 0x20000)
def read_header(handle):
    assert handle == 17 and cpu.reg_read(arm["regs"][2]) == 26
    cpu.mem_write(cpu.reg_read(arm["regs"][1]), bytes(header))
    cpu.reg_write(arm["regs"][1], 0)  # High word of the VFS off_t result.
    return len(header)
arm["hook"]("FS_Open", lambda _: opened.append(17) or 17)
arm["hook"]("FS_Read", read_header)
arm["hook"]("FS_Close", closed.append)
arm["hook"]("FS_LoadFile", lambda _: full_reads.append(True) or 0)

for number, (width, height, map_sprite, expected_full) in enumerate((
    (1024, 768, 1, False), (1024, -768, 1, False), (512, 512, 1, True),
    (2, -2147483648, 1, False), (1024, 768, 0, True))):
    # Another map each time: a file that was too big is remembered by name.
    cpu.mem_write(name, b"overviews/map%d.bmp\0" % number)
    header[:] = b"BM" + bytes(12) + struct.pack("<Iii", 40, width, height)
    opened.clear()
    closed.clear()
    full_reads.clear()
    assert (call("pfnLoadMapSprite", name) if map_sprite else call("pfnSPR_LoadExt", name, 0)) == 0
    assert bool(full_reads) == expected_full, (width, height, map_sprite, opened, closed, full_reads)
    assert opened == closed == ([17] if map_sprite else [])
    if map_sprite and not expected_full:
        assert call("pfnLoadMapSprite", name) == 0 and opened == [17] and not full_reads

header[:] = b"BM"
cpu.mem_write(name, b"overviews/short.bmp\0")
full_reads.clear()
assert call("pfnLoadMapSprite", name) == 0 and full_reads
assert opened == closed
print("PASS: map BMP header rejection precedes whole-file allocation, preserves normal HUD loads and closes short files")
