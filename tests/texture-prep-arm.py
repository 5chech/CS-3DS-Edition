"""Compare the texture loops of a new build with an older one, byte for byte, on an ARM11 model.

usage: texture-prep-arm.py <old prepared dir> <new prepared dir>
"""
import random, struct, subprocess, sys
from pathlib import Path
from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import *

BASE = 0x40000000
random.seed(5)


class Build:
    def __init__(self, folder):
        elf = Path(folder) / "Xash3DS/cz3ds.elf"
        self.names = {}
        out = subprocess.check_output(["C:/devkitPro/devkitARM/bin/arm-none-eabi-nm.exe", "-n", str(elf)], text=True)
        for line in out.splitlines():
            f = line.split()
            if len(f) == 3:
                self.names.setdefault(f[2], int(f[0], 16))
        raw = elf.read_bytes()
        cpu = self.cpu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        table = struct.unpack_from("<I", raw, 28)[0]
        step, count = struct.unpack_from("<HH", raw, 42)
        for i in range(count):
            kind, off, addr, _, size, mem, _, _ = struct.unpack_from("<8I", raw, table + i * step)
            if kind == 1:
                cpu.mem_map(addr, (mem + 4095) & ~4095)
                cpu.mem_write(addr, raw[off:off + size])
        cpu.mem_map(BASE, 0x2000000)
        cpu.reg_write(UC_ARM_REG_C1_C0_2, 0xF << 20)
        cpu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
        self.steps = 0
        for name in ("_Mem_Alloc", "_Mem_Free"):
            cpu.hook_add(UC_HOOK_CODE, self.stub, begin=self.names[name], end=self.names[name])

    def stub(self, cpu, *_):
        cpu.reg_write(UC_ARM_REG_R0, BASE + 0x1000000)
        cpu.reg_write(UC_ARM_REG_PC, cpu.reg_read(UC_ARM_REG_LR))

    def call(self, name, *args):
        cpu = self.cpu
        stack = BASE + 0x1F00000
        for reg, v in zip((UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3), args):
            cpu.reg_write(reg, v)
        for i, v in enumerate(args[4:]):
            cpu.mem_write(stack + 4 * i, struct.pack("<I", v))
        cpu.reg_write(UC_ARM_REG_SP, stack)
        cpu.reg_write(UC_ARM_REG_LR, BASE + 0x1FFF000)
        cpu.emu_start(self.names[name], BASE + 0x1FFF000)
        return cpu.reg_read(UC_ARM_REG_R0)


def tiled(data, w, h, alpha):
    """What picaGL's own per-pixel loop stores."""
    out = [0] * (w * h)
    for y in range(h):
        oy = h - 1 - y
        for x in range(w):
            r, g, b, a = data[4 * (x + y * w):4 * (x + y * w) + 4]
            z = sum(((x >> i & 1) << 2 * i) | ((oy >> i & 1) << 2 * i + 1) for i in range(3))
            out[(oy & ~7) * w + (x & ~7) * 8 + z] = (a >> 4 | b >> 4 << 4 | g >> 4 << 8 | r >> 4 << 12) if alpha \
                else (b >> 3 | g >> 2 << 5 | r >> 3 << 11)
    return struct.pack("<%dH" % len(out), *out)


old, new = Build(sys.argv[1]), Build(sys.argv[2])
source = BASE + 0x10000
checked = 0
for iw, ih, ow, oh in ((96, 64, 128, 64), (112, 144, 128, 128), (48, 240, 64, 256), (320, 200, 256, 256), (16, 16, 32, 8), (1, 1, 8, 8)):
    data = random.randbytes(iw * ih * 4)
    got = []
    for build in (old, new):
        build.cpu.mem_write(source, data)
        at = build.call("GL_ResampleTexture", source, iw, ih, ow, oh, 0)
        got.append(bytes(build.cpu.mem_read(at, ow * oh * 4)))
    assert got[0] == got[1], ("resample", iw, ih, ow, oh)
    checked += ow * oh
table = random.randbytes(256)
data = random.randbytes(4 * 65536)
new.cpu.mem_write(new.names["gammatable"], table)
new.cpu.mem_write(source, data)
new.call("CZ_GammaPixels", source, 65536)
assert bytes(new.cpu.mem_read(source, len(data))) == bytes(c if i % 4 == 3 else table[c] for i, c in enumerate(data)), "gamma"
for w, h in ((8, 8), (16, 8), (8, 32), (64, 64), (128, 32), (256, 128)):
    data = random.randbytes(w * h * 4)
    new.cpu.mem_write(source, data)
    for alpha in (0, 1):
        new.call("CZ_TileWhole", BASE + 0x800000, source, w, h, alpha)
        assert bytes(new.cpu.mem_read(BASE + 0x800000, w * h * 2)) == tiled(data, w, h, alpha), ("tile", w, h, alpha)
        checked += w * h
print("texture loops match:", checked + 65536, "pixels")
