"""Compile the actual lobby policy with simulated engine/player boundaries."""
import subprocess,struct
from pathlib import Path
from unicorn import Uc,UC_ARCH_ARM,UC_MODE_ARM
from unicorn.arm_const import *
root=Path(__file__).resolve().parents[1]
out=root/'build/lobby-balance-test';out.mkdir(exist_ok=True)
prefix='C:/devkitPro/devkitARM/bin/arm-none-eabi-'
elf=out/'lobby.elf'
subprocess.run([prefix+'g++.exe','-march=armv6k','-mfloat-abi=hard','-mfpu=vfp','-O2','-fno-exceptions','-fno-rtti','-fno-unwind-tables','-fno-asynchronous-unwind-tables','-Itests/lobby-fixture','-nostartfiles','-Wl,-Ttext=0x100000,-e,test_lobby','tests/lobby-balance.cpp','native/cstrike/cz_lobby.cpp','-o',str(elf)],cwd=root,check=True)
sym={f[2]:int(f[0],16) for line in subprocess.check_output([prefix+'nm.exe',str(elf)],text=True).splitlines() if len(f:=line.split())==3}
cpu=Uc(UC_ARCH_ARM,UC_MODE_ARM);cpu.reg_write(UC_ARM_REG_C1_C0_2,0xf00000);cpu.reg_write(UC_ARM_REG_FPEXC,0x40000000)
b=elf.read_bytes();ph=struct.unpack_from('<I',b,28)[0];step,count=struct.unpack_from('<HH',b,42)
for i in range(count):
 kind,off,addr,_,size,memsize,_,_=struct.unpack_from('<8I',b,ph+i*step)
 if kind==1:
  base=addr&~4095;cpu.mem_map(base,(addr-base+memsize+4095)&~4095);cpu.mem_write(addr,b[off:off+size])
cpu.mem_map(0x4000000,0x10000);cpu.reg_write(UC_ARM_REG_SP,0x400f000);cpu.reg_write(UC_ARM_REG_LR,0x400fff0)
cpu.emu_start(sym['test_lobby'],0x400fff0,count=2000000)
assert cpu.reg_read(UC_ARM_REG_PC)==0x400fff0,'test did not return'
assert cpu.reg_read(UC_ARM_REG_R0)==0, f'failed scenario {cpu.reg_read(UC_ARM_REG_R0)}'
print('PASS: offline empty-team recovery both ways, neutral bots, next-round 2v2 quotas, waiting LAN, empty host and disabled bots')
