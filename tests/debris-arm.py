"""Compare the client's actual bounce choices against its map registration."""
import re, runpy, subprocess
from pathlib import Path
from unicorn.arm_const import UC_ARM_REG_S0, UC_ARM_REG_LR, UC_ARM_REG_PC
from unicorn import UC_HOOK_CODE
a=runpy.run_path(str(Path(__file__).with_name("autobuy-live-arm.py")))
call,hook,get,put,symbols,alloc,text,string,r,cpu=[a[k] for k in
    ("call","hook","get","put","symbols","alloc","text","string","r","cpu")]
args=[a["prefix"]+"gdb.exe","-nx","-batch",str(a["elf"])]
for expr in ["(unsigned)&cl.sound_precache[1]","sizeof(cl.sound_precache[1])",
             "(unsigned)&((TEMPENTITY*)0)->hitSound","sizeof(TEMPENTITY)"]:
    args.extend(["-ex","p/x "+expr])
base,stride,hit,size=[int(x,16) for x in re.findall(r"\$\d+ = (0x[0-9a-f]+)",subprocess.check_output(args,text=True))]
temp=alloc(size)
put(symbols["cl_allow_levelshots"],alloc(128))
put(symbols["scr_loading"],alloc(128))
for name in ("CZLAN_LoadBegin","CZUI_Loading","MsgDev","S_BeginRegistration","CZLAN_LoadKeepalive","Cvar_SetFloat","S_StartSound"):
    hook(name,lambda:0)
def stop(vm,addr,size,data):
    vm.reg_write(UC_ARM_REG_PC,a["end"])
addr=symbols["S_EndRegistration"]
cpu.hook_add(UC_HOOK_CODE,stop,begin=addr,end=addr)
registered=[]
hook("S_RegisterSound",lambda:registered.append(string(r(0))))
hook("Com_RandomLong",lambda:variant if r(0)==1 else 0)
materials=[(1,"glass","glass",4),(2,"metal","metal",6),(8,"crate","wood",4)]
for mask in (0,1,2,8,3,11):
    cues=["player/pl_step1.wav"]
    for bit,cue,mat,count in materials:
        if mask&bit:
            cues.append("debris/bust"+cue+"1.wav")
            cues.extend("debris/"+mat+str(i)+".wav" for i in range(1,4))
    cpu.mem_write(base,bytes(stride*16))
    for i,name in enumerate(cues): cpu.mem_write(base+i*stride,name.encode()+b"\0")
    registered.clear()
    call("CL_PrepSound")
    prepared=set(registered)
    for bit,cue,mat,count in materials:
        for variant in range(1,count+1):
            expected="debris/"+mat+str(variant)+".wav"
            assert (expected in prepared)==bool(mask&bit),(expected,mask,prepared)
            if not mask&bit: continue
            put(temp+hit,bit)
            cpu.reg_write(UC_ARM_REG_S0,0x3f800000)
            registered.clear()
            call("CL_TEntPlaySound",temp)
            assert registered==[expected],registered
print("PASS: metal, glass and wood bounce selections already registered for matching maps")
