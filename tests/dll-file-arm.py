"""Exercise the linked CS file loader and menu dictionary parser with Unicorn 2.1.4.
Run from the project root: python tests/dll-file-arm.py <prepared-build>
The test substitutes SD reads, heap allocation, console output and dictionary insertion.
"""
import struct
import subprocess
import sys
from pathlib import Path

from unicorn import Uc, UC_ARCH_ARM, UC_MODE_ARM, UC_HOOK_CODE
from unicorn.arm_const import UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3, UC_ARM_REG_SP, UC_ARM_REG_LR, UC_ARM_REG_PC

elf = Path(sys.argv[1]) / "Xash3DS/cs3ds.elf"
binary = elf.read_bytes()
nm = Path("C:/devkitPro/devkitARM/bin/arm-none-eabi-nm.exe")
symbols = {}
for line in subprocess.check_output([nm, "-n", elf], text=True).splitlines():
    fields = line.split()
    if len(fields) == 3:
        symbols[fields[2]] = int(fields[0], 16)

def u32(value):
    return struct.pack("<I", value)

def check(case, payload, *, menu=False, fail=0, short=False, missing=False, wad=False, words=None, expected_item=None):
    cpu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
    phoff = struct.unpack_from("<I", binary, 28)[0]
    phsize, count = struct.unpack_from("<HH", binary, 42)
    for i in range(count):
        kind, offset, addr, _, size, memsize, _, _ = struct.unpack_from("<8I", binary, phoff + i * phsize)
        if kind == 1:
            cpu.mem_map(addr, (memsize + 4095) & ~4095)
            cpu.mem_write(addr, binary[offset:offset+size])

    # Stub file_t layout from the pinned 3DS filesystem (handle and real_length).
    base = 0x04000000
    stream, path, length_ptr = base + 128, base + 256, base + 384
    first_heap, stack, stop = base + 4096, base + 0x1ff000, base + 0x1ffff0
    cpu.mem_map(base, 0x200000)
    cpu.mem_write(stream, struct.pack("<IIq", 17, 0, len(payload)))
    cpu.mem_write(path, b"resource/cstrike_english.txt\0")
    cpu.mem_write(length_ptr, u32(0xdeadbeef))
    regs = [UC_ARM_REG_R0, UC_ARM_REG_R1, UC_ARM_REG_R2, UC_ARM_REG_R3]
    def reg(i):
        return cpu.reg_read(regs[i])
    def cstr(addr):
        result = bytearray()
        while cpu.mem_read(addr + len(result), 1) != b"\0":
            result.extend(cpu.mem_read(addr + len(result), 1))
        return bytes(result)
    def hook(name, callback):
        def call(vm, address, size, _):
            value = callback()
            vm.reg_write(UC_ARM_REG_R0, value or 0)
            vm.reg_write(UC_ARM_REG_PC, vm.reg_read(UC_ARM_REG_LR))
        addr = symbols[name]
        cpu.hook_add(UC_HOOK_CODE, call, begin=addr, end=addr)

    allocations, live, freed_stream, reports, items, messages = [], {}, [], [], [], []
    def allocate():
        size = reg(0)
        allocations.append(size)
        if len(allocations) == fail:
            return 0
        addr = first_heap + sum((n + 31) & ~15 for n in allocations[:-1])
        assert addr + size + 8 < stack
        live[addr] = size
        cpu.mem_write(addr, b"\xa5" * (size + 8))
        return addr
    def release():
        addr = reg(0)
        size = live.pop(addr)
        assert cpu.mem_read(addr + size, 8) == b"\xa5" * 8
        cpu.mem_write(addr, b"\xdd" * size)
    def read():
        assert reg(0) == stream and reg(2) == len(payload)
        chunk = payload[:-1] if short else payload
        cpu.mem_write(reg(1), chunk)
        cpu.reg_write(UC_ARM_REG_R1, 0)  # 64-bit fs_offset_t result
        return len(chunk)
    hook("malloc", allocate)
    hook("free", release)
    hook("FS_Open", lambda: 0 if missing or wad else stream)
    search, archive, lump = base + 0x100000, base + 0x101000, base + 0x102000
    if wad:
        # Pinned searchpath_t::wad and wfile_t::lumps (target addresses).
        cpu.mem_write(search + 1028, u32(archive))
        cpu.mem_write(archive + 1044, u32(archive + 2048))
        cpu.mem_write(lump, payload)
    def find_file():
        cpu.mem_write(reg(1), u32(0))
        return search if wad else 0
    def read_lump():
        assert wad and reg(0) == archive
        cpu.mem_write(reg(2), struct.pack("<q", len(payload)))
        return lump
    hook("FS_FindFile", find_file)
    hook("W_ReadLump", read_lump)
    hook("FS_Read.part.0", read)
    hook("close", lambda: None if reg(0) == 17 else sys.exit("wrong file descriptor"))
    hook("_Mem_Free", lambda: freed_stream.append(reg(0)))
    hook("CZMem_Snapshot", lambda: reports.append((cstr(reg(0)),reg(2))))

    if menu:
        # Slots of the pinned ui_enginefuncs_t used by this menu entry point.
        callbacks = symbols["czcs_mainui__ZN8EngFuncs8engfuncsE"]
        for slot, fn in [(92, "Con_Printf"), (192, "COM_LoadFileForMe"),
                         (196, "COM_ParseFile"), (200, "COM_FreeFile")]:
            cpu.mem_write(callbacks + slot, u32(symbols[fn]))
        def format_name():
            name = cstr(reg(3))
            lang = cstr(struct.unpack("<I", cpu.mem_read(cpu.reg_read(UC_ARM_REG_SP), 4))[0])
            formatted = b"resource/" + name + b"_" + lang + b".txt"
            assert len(formatted) < reg(1)
            cpu.mem_write(reg(0), formatted + b"\0")
            return len(formatted)
        hook("snprintf", format_name)
        hook("Con_Printf", lambda: messages.append(cstr(reg(0))))
        hook("_ZL17Dictionary_InsertPKcS0_", lambda: items.append((cstr(reg(0)), cstr(reg(1)))))
        cpu.mem_write(path, b"cstrike\0")
        cpu.mem_write(length_ptr, b"english\0")

    cpu.reg_write(UC_ARM_REG_SP, stack)
    cpu.reg_write(UC_ARM_REG_LR, stop)
    cpu.reg_write(UC_ARM_REG_R0, path)
    cpu.reg_write(UC_ARM_REG_R1, length_ptr)
    entry = "_ZL24Localize_AddToDictionaryPKcS0_" if menu else "COM_LoadFileForMe"
    cpu.emu_start(symbols[entry], stop, count=80000000)
    assert cpu.reg_read(UC_ARM_REG_PC) == stop, case
    assert freed_stream == ([] if missing else [lump if wad else stream]), case
    assert reports == ([(b"dll_file_alloc_failed", len(payload)+1)] if fail == 1 else []), case
    if menu:
        assert not live and len(items) == (words or 0), case
        if expected_item:
            assert items == [expected_item], case
        if words:
            assert any(b"loaded %i words" in message for message in messages)
        if fail == 2:
            assert any(b"Could not allocate" in message for message in messages)
    else:
        length = struct.unpack("<I", cpu.mem_read(length_ptr, 4))[0]
        if fail or short or missing:
            assert reg(0) == 0 and length == 0 and not live, case
        else:
            assert length == len(payload) and live == {reg(0): len(payload)+1}, case
            assert cpu.mem_read(reg(0), length+1) == payload + b"\0"
            release()
    print(case, "PASS", allocations, len(items), flush=True)

data = Path("Half-Life/cstrike/resource/cstrike_english.txt").read_bytes()
check("file bytes", data)
check("empty file", b"")
check("missing file", b"", missing=True)
check("short read", data, short=True)
check("file allocation refused", data, fail=1)
check("complete CS dictionary", data, menu=True, words=1379)
check("menu file allocation refused", data, menu=True, fail=1)
check("menu conversion allocation refused", data, menu=True, fail=2)
check("malformed dictionary", b"\xff\xfe\x22", menu=True)


check("WAD lump", b"abc", wad=True)
check("WAD allocation refused", b"abc", wad=True, fail=1)
sample = '"lang" { "Language" "English" "Tokens" { "Sample" "Grüße 界" } }'
check("UTF-16LE without on-disk NUL", b"\xff\xfe" + sample.encode("utf-16le"), menu=True,
      words=1, expected_item=(b"Sample", "Grüße 界".encode()))
