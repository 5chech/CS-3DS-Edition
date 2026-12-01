"""Run linked CS indexed texture conversion and zone lifetime tests under Unicorn 2.1.4."""
import re
import struct
import subprocess
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_PC, UC_ARM_REG_LR, UC_ARM_REG_SP

elf = Path(sys.argv[1]) / "Xash3DS/cz3ds.elf"
prefix = "C:/devkitPro/devkitARM/bin/arm-none-eabi-"
symbols = {}
for row in subprocess.check_output([prefix+"nm.exe", "-n", elf], text=True).splitlines():
    fields = row.split()
    if len(fields) == 3:
        symbols[fields[2]] = int(fields[0], 16)

fields = ["host.imagepool", "image.rgba", "image.d_currentpal"]
args = [prefix+"gdb.exe", "-nx", "-batch", elf]
for field in fields:
    args.extend(["-ex", "p/x (unsigned)&"+field])
addresses = re.findall(r"\$\d+ = (0x[0-9a-f]+)", subprocess.check_output(args, text=True))
pool_field, pixels_field, palette_field = [int(v, 16) for v in addresses]

cpu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
binary = elf.read_bytes()
phoff = struct.unpack_from("<I", binary, 28)[0]
phsize, count = struct.unpack_from("<HH", binary, 42)
for i in range(count):
    kind, off, addr, _, size, memsize, _, _ = struct.unpack_from("<8I", binary, phoff+i*phsize)
    if kind == 1:
        cpu.mem_map(addr, (memsize+4095)&~4095)
        cpu.mem_write(addr, binary[off:off+size])

base = 0x04000000
cpu.mem_map(base, 0x1000000)
palette, pixels, linear = base+4096, base+8192, base+0x100000
stack, end = base+0xff0000, base+0xfff000
regs = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3]
def hook(name, fn):
    def handler(vm, addr, size, data):
        vm.reg_write(UC_ARM_REG_R0, fn(vm.reg_read(UC_ARM_REG_R0)) or 0)
        vm.reg_write(UC_ARM_REG_PC, vm.reg_read(UC_ARM_REG_LR))
    addr = symbols[name]
    cpu.hook_add(UC_HOOK_CODE, handler, begin=addr, end=addr)
def call(fn, *args):
    for reg, value in zip(regs, args):
        cpu.reg_write(reg, value)
    cpu.reg_write(UC_ARM_REG_SP, stack)
    cpu.reg_write(UC_ARM_REG_LR, end)
    cpu.emu_start(symbols[fn], end, count=30000000)
    assert cpu.reg_read(UC_ARM_REG_PC) == end, fn
    return cpu.reg_read(UC_ARM_REG_R0)
def put(addr, value):
    cpu.mem_write(addr, struct.pack("<I", value))
def get(addr):
    return int.from_bytes(cpu.mem_read(addr, 4), "little")

live = set()
next_addr = base+0x300000
def malloc(size):
    global next_addr
    addr = next_addr
    next_addr += (size+31)&~15
    assert next_addr < stack
    live.add(addr)
    return addr
linear_calls = []
linear_releases = []
allow_slot = True
def reserve(size):
    linear_calls.append(size)
    assert 1048576 < size < 1048704
    return linear if allow_slot else 0
hook("malloc", malloc)
hook("free", live.remove)
hook("linearAlloc", reserve)
hook("linearFree", linear_releases.append)
hook("CZDiag_Log", lambda _: None)
hook("CZMem_Snapshot", lambda _: None)
# Host_IsDedicated is inlined and the initial host state is non-dedicated.
cpu.mem_write(base, b"test\0")
pool = call("_Mem_AllocPool", base, base, 1)
put(pool_field, pool)
put(palette_field, palette)

def convert(model, dims):
    data = next(p.read_bytes() for d in ("cstrike","valve")
                if (p := Path("Half-Life") / d / "models" / model).exists())
    count, start = struct.unpack_from("<ii", data, 180)
    for i in range(count):
        w, h, offset = struct.unpack_from("<iii", data, start+80*i+68)
        if (w,h) == dims:
            break
    else:
        raise AssertionError(model)
    indices = data[offset:offset+w*h]
    rgb = data[offset+w*h:offset+w*h+768]
    lut = [rgb[i:i+3]+b"\xff" for i in range(0,768,3)]
    cpu.mem_write(palette, b"".join(lut))
    cpu.mem_write(pixels, indices)
    assert call("Image_AddIndexedImageToPack", pixels, w, h) == 1
    addr = get(pixels_field)
    assert cpu.mem_read(addr, w*h*4) == b"".join(lut[i] for i in indices)
    return addr

def release(addr):
    call("_Mem_Free", addr, base, 1)

first = convert("p_mac10.mdl", (192,199))
assert linear < first < linear+128
saved = bytes(cpu.mem_read(first, 152832))
nested = convert("v_knife.mdl", (512,512))
assert nested > linear+1048704 and cpu.mem_read(first, len(saved)) == saved
release(nested)
release(first)
assert convert("v_knife.mdl", (512,512)) == first
# Decode a 256 KiB RGBA image while the indexed result still owns the slot.
# Distinct source rows exercise TGA orientation as well as channel conversion.
def decode_tga():
    width = height = 256
    header = struct.pack("<BBBHHBHHHHBB", 0, 0, 2, 0, 0, 0, 0, 0, width, height, 24, 0)
    rows = [bytes((13, 29, row)) * width for row in range(height)]
    source = header + b"".join(rows)
    cpu.mem_write(pixels, source)
    assert call("Image_LoadTGA", base, pixels, len(source)) == 1
    result = get(pixels_field)
    expected = b"".join(bytes((row, 29, 13, 255)) * width for row in reversed(range(height)))
    assert bytes(cpu.mem_read(result, len(expected))) == expected
    return result

nested_tga = decode_tga()
assert nested_tga != first
release(nested_tga)
release(first)
assert decode_tga() == first
large = call("CZMem_AllocIndexed", pool, 1048577, base, 1)
assert large > linear+1048704
release(large)
assert len(linear_calls) == 1
call("_Mem_EmptyPool", pool, base, 1)
assert convert("p_mac10.mdl", (192,199)) == first
call("Image_Shutdown")
assert linear_releases == [linear] and not live
allow_slot = False
pool = call("_Mem_AllocPool", base, base, 1)
put(pool_field, pool)
assert convert("p_mac10.mdl", (192,199)) > linear+1048704
call("Image_Shutdown")
assert not live and linear_releases == [linear]
print("PASS: device-sized and 1 MiB RGBA pixels, nested lifetime, slot reuse, oversize, pool clear, shutdown and linear allocation refusal")
