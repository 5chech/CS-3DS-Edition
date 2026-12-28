"""Exercise the linked on-device report recorder and QR encoder in ARM emulation."""
import struct
import subprocess
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_ARM, UC_HOOK_CODE, UC_MODE_ARM
from unicorn.arm_const import UC_ARM_REG_C1_C0_2, UC_ARM_REG_FPEXC, UC_ARM_REG_LR, UC_ARM_REG_PC, UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_SP

elf = Path(sys.argv[1]) / "Xash3DS/cz3ds.elf"
prefix = "C:/devkitPro/devkitARM/bin/arm-none-eabi-"
symbols = {}
for line in subprocess.check_output([prefix + "nm.exe", "-n", elf], text=True).splitlines():
    parts = line.split()
    if len(parts) == 3:
        symbols[parts[2]] = int(parts[0], 16)

cpu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
cpu.reg_write(UC_ARM_REG_C1_C0_2, 0xf00000)
cpu.reg_write(UC_ARM_REG_FPEXC, 0x40000000)
data = elf.read_bytes()
header = struct.unpack_from("<I", data, 28)[0]
step, count = struct.unpack_from("<HH", data, 42)
for i in range(count):
    kind, offset, address, _, size, memory, _, _ = struct.unpack_from("<8I", data, header + i * step)
    if kind == 1:
        cpu.mem_map(address, (memory + 4095) & ~4095)
        cpu.mem_write(address, data[offset:offset + size])
base = 0x4000000
cpu.mem_map(base, 0x100000)
stack, end, next_address = base + 0xf0000, base + 0xff000, base + 0x1000

def text(value):
    global next_address
    raw = value.encode() + b"\0"
    location = next_address
    cpu.mem_write(location, raw)
    next_address += (len(raw) + 15) & ~15
    return location

def cstring(location):
    value = bytearray()
    while cpu.mem_read(location + len(value), 1) != b"\0":
        value.extend(cpu.mem_read(location + len(value), 1))
    return value.decode()

def hook(name, result):
    address = symbols[name]
    def handle(vm, _address, _size, _data):
        vm.reg_write(UC_ARM_REG_R0, result() if callable(result) else result)
        vm.reg_write(UC_ARM_REG_R1, 0)
        vm.reg_write(UC_ARM_REG_PC, vm.reg_read(UC_ARM_REG_LR))
    cpu.hook_add(UC_HOOK_CODE, handle, begin=address, end=address)

clock = [100000]
def now():
    clock[0] += 100
    return clock[0]
hook("osGetTime", now)
hook("linearSpaceFree", 1024 * 1024)
hook("Cvar_VariableValue", 0)
hook("__syscall_getreent", symbols["_impure_data"])

def call(name, *args):
    for reg, value in zip((UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2), args):
        cpu.reg_write(reg, value)
    cpu.reg_write(UC_ARM_REG_SP, stack)
    cpu.reg_write(UC_ARM_REG_LR, end)
    try:
        cpu.emu_start(symbols[name], end, count=10000000)
    except Exception:
        print(name, "pc", hex(cpu.reg_read(UC_ARM_REG_PC)), "r0", hex(cpu.reg_read(UC_ARM_REG_R0)))
        raise
    assert cpu.reg_read(UC_ARM_REG_PC) == end, name
    return cpu.reg_read(UC_ARM_REG_R0)

call("CZReport_Start", 0)
call("CZReport_Event", text("phase=lan_status status=Host did not respond ip=192.0.2.20 name=SamplePlayer"))
call("CZReport_Event", text("phase=map_begin map=de_dust2 path=C:/Users/Private"))
for _ in range(3):
    call("CZReport_Frame")
call("CZReport_Stop")
payload = cstring(symbols["payload"])
assert "lan_timeout" in payload and "map_begin" in payload, payload
for forbidden in ("SamplePlayer", "192.0.2", "C:/", "de_dust2"):
    assert forbidden not in payload, payload
qr = call("CZReport_QR")
size = call("qrcodegen_getSize", qr)
assert 21 <= size <= 57 and size % 4 == 1, size
modules = [call("qrcodegen_getModule", qr, x, y) for y in range(size) for x in range(size)]
assert 0 < sum(bool(v) for v in modules) < len(modules)
call("CZReport_Start", 1)
for i in range(6):
    call("CZReport_Event", text(f"phase=graphic_event_{i}_longer_than_the_recorded_limit path=C:/Secret"))
call("CZReport_Stop")
long_payload = cstring(symbols["payload"])
assert "|E6|" in long_payload and "graphic_even" in long_payload, long_payload
assert call("qrcodegen_getSize", call("CZReport_QR")) <= 57
print("PASS: ARM report captures, strips private details, and produces a bounded QR")
