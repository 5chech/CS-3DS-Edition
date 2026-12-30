"""Run linked CS indexed texture conversion and zone lifetime tests under Unicorn 2.1.4."""
import re
import struct
import subprocess
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_PC, UC_ARM_REG_LR, UC_ARM_REG_SP

elf = Path(sys.argv[1]) / "Xash3DS/cs3ds.elf"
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
from unicorn.arm_const import UC_ARM_REG_C1_C0_2, UC_ARM_REG_FPEXC
cpu.reg_write(UC_ARM_REG_C1_C0_2, 0xf00000)
cpu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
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
    if size > 1048704:
        assert model_bytes < size < model_bytes + 128
        return model_source if allow_model else 0
    assert 1048576 < size < 1048704
    return linear if allow_slot else 0
hook("malloc", malloc)
hook("free", lambda address: live.remove(address) if address else None)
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

# A large model input can occupy linear RAM only while GPU headroom permits.
# Nested inputs and a fragmented linear allocator still use the ordinary pool.
model_source = base + 0x2000000
model_bytes = 1048576 + 4096
cpu.mem_map(model_source, 0x200000)
model_headroom = model_bytes + 3 * 1048576
allow_model = True
hook("linearSpaceFree", lambda _: model_headroom)
pool = call("_Mem_AllocPool", base, base, 1)
def model_input():
    return call("CZMem_AllocModelInput", pool, model_bytes, base, 1)
outer = model_input()
assert model_source < outer < model_source + 128
inner = model_input()
assert not model_source < inner < model_source + 0x200000
release(inner)
release(outer)
assert linear_releases[-1] == model_source
model_headroom = model_bytes + 1048576
fallback = model_input()
assert not model_source < fallback < model_source + 0x200000
release(fallback)
model_headroom += 2 * 1048576
allow_model = False
fallback = model_input()
assert not model_source < fallback < model_source + 0x200000
release(fallback)
allow_model = True
assert model_input() == outer
call("_Mem_EmptyPool", pool, base, 1)
assert linear_releases.count(model_source) == 2
put(pool_field, pool)
call("Image_Shutdown")
assert not live
print("PASS: large temporary studio input, GPU reserve, nested fallback, failed linear allocation and pool cleanup")

# Renderer scratch must retain its larger backing block for smaller uploads,
# and every call must write the complete requested rectangle.
from unicorn.arm_const import UC_ARM_REG_C1_C0_2, UC_ARM_REG_FPEXC
cpu.reg_write(UC_ARM_REG_C1_C0_2, 0xf00000)
cpu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
pool = call("_Mem_AllocPool", base, base, 1)
put(symbols["r_temppool"], pool)
def scale(side, color):
    cpu.mem_write(pixels, bytes(color) * 4)
    put(stack, side)  # fifth AAPCS argument, output height
    put(stack + 4, 0)
    addr = call("GL_ResampleTexture", pixels, 2, 2, side)
    assert bytes(cpu.mem_read(addr, side * side * 4)) == bytes(color) * (side * side)
    return addr
large = scale(128, (17, 73, 219, 255))
assert scale(64, (220, 11, 48, 255)) == large
larger = scale(256, (24, 79, 120, 255))
assert scale(128, (1, 2, 3, 4)) == larger
put(pool_field, pool)
call("Image_Shutdown")
assert not live
print("PASS: renderer scratch grows on demand and reuses its storage with correct output pixels")
