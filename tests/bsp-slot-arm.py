"""Exercise the linked allocator's BSP loan across nested loads and pool teardown."""
import runpy
from pathlib import Path

arm = runpy.run_path(str(Path(__file__).with_name('indexed-slot-arm.py')))
cpu, call = (arm[k] for k in ('cpu', 'call'))
base, live = arm['base'], arm['live']
assert not live
arena = 0x08000000
cpu.mem_map(arena, 0x04000000)
# The fixture's allocator never reuses freed addresses. Give these large-loan
# checks a fresh range and move its stack/bound within that mapped range.
arm['malloc'].__globals__['next_addr'] = arena
arm['malloc'].__globals__['stack'] = arena + 0x03f00000

pool = call('_Mem_AllocPool', base, base, 1)
def load(size): return call('CZMem_AllocFileInput', pool, size, base, 1)
def release(address): call('_Mem_Free', address, base, 1)

first = load(5460001)
cpu.mem_write(first, b'BSP outer loan')
nested = load(65536)
assert nested != first and bytes(cpu.mem_read(first, 14)) == b'BSP outer loan'
release(nested)
release(first)
assert load(7156241) == first
call('_Mem_EmptyPool', pool, base, 1)
assert load(8388608) == first
release(first)
oversize = load(8388609)
assert oversize != first
release(oversize)
assert load(4096) == first
holder = base + 512
arm['put'](holder, pool)
call('_Mem_FreePool', holder, base, 1)
assert len(live) == 1, live  # Only the reserved slot survives its owner's pool.
call('CZMem_EndFileInput')
assert not live
call('CZMem_EndFileInput')
assert not live
print('PASS: BSP reuse, nested isolation, 8 MiB bound, oversize fallback, pool teardown and shutdown')
