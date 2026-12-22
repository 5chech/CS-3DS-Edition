"""Linked zone allocator: map ownership, fragmentation, realloc and coalescing."""
import runpy
from pathlib import Path
a=runpy.run_path(str(Path(__file__).with_name('bsp-slot-arm.py')))
call,cpu,base,live=a['call'],a['cpu'],a['base'],a['live']
assert not live
pool=call('_Mem_AllocPool',base,base,1)
call('CZMem_WorldPool',pool)
def alloc(n): return call('_Mem_Alloc',pool,n,base,1)
def free(p): call('_Mem_Free',p,base,1)
for cycle in range(12):
    blocks=[alloc(4096+i*13) for i in range(80)]
    for i,p in enumerate(blocks): cpu.mem_write(p,bytes([i])*64)
    for i in range(0,80,2): free(blocks[i])
    large=alloc(1351664)
    for i in range(1,80,2):
        assert bytes(cpu.mem_read(blocks[i],64))==bytes([i])*64
        free(blocks[i])
    free(large)
    # Individual frees must coalesce back into one large reusable region.
    whole=alloc(11*1024*1024)
    free(whole)
small=alloc(128)
cpu.mem_write(small,b'reallocated geometry')
from unicorn.arm_const import UC_ARM_REG_SP
# _Mem_Realloc has a fifth argument, the diagnostic line number.
cpu.mem_write(cpu.reg_read(UC_ARM_REG_SP), (1).to_bytes(4,'little'))
grown=call('_Mem_Realloc',pool,small,8192,base)
assert bytes(cpu.mem_read(grown,20))==b'reallocated geometry'
call('_Mem_Check',base,1)
holder=base+512
a['arm']['put'](holder,pool)
call('_Mem_FreePool',holder,base,1)
assert len(live)==1
call('CZMem_EndWorld')
assert not live
print('PASS: world-pool isolation, interleaved frees, full coalescing, realloc preservation, sentinels and teardown')
# Decoded sounds occupy a separate region and cannot consume geometry holes.
pool=call('_Mem_AllocPool',base,base,1)
call('CZMem_SoundPool',pool)
sounds=[alloc(1000000) for _ in range(5)]
for p in sounds[::2]: free(p)
for p in sounds[1::2]: free(p)
large=alloc(7*1024*1024)
free(large)
a['arm']['put'](holder,pool)
call('_Mem_FreePool',holder,base,1)
call('CZMem_EndSound')
assert not live
print('PASS: decoded sound region fragmentation, coalescing and teardown')
