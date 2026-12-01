import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
function run(cmd,args,cwd=process.cwd(),extra={}) { const r=spawnSync(cmd,args,{cwd,encoding:'utf8',maxBuffer:128*1024*1024,...extra}); if(r.error||r.status)throw Error(r.error?.message||r.stderr||r.stdout); return r.stdout; }
const result=run(process.execPath,['tools/prepare-baseline.mjs']);
const root=result.match(/Prepared baseline source at (.+)/)[1].trim();
run(process.execPath,['tools/configure-baseline.mjs',root]);
for(const [src,dest] of [['source/cs16-client','csclient'],['source/regamelite','regamelite']]) {
 const dir=path.join(root,dest); fs.mkdirSync(dir,{recursive:true});
 run('tar',['-xf','-','--exclude=android','-C',dir],process.cwd(),{input:run('git',['archive','--format=tar','HEAD'],src,{encoding:null})});
 fs.copyFileSync('native/cstrike/compat.h',path.join(dir,'cz_compat.h'));
 fs.copyFileSync('source/Xash3DS/engine/platform/ctr/dll_ctr.h',path.join(dir,'dll_ctr.h'));
 const module=dest==='csclient'?'client':'server', sub=module==='client'?'cl_dll':'dlls';
 const original=fs.readFileSync(path.join(dir,sub,'Makefile.vita'),'utf8').replaceAll('\r\n','\n');
 const list=original.split(/OBJS\s*[:=]/)[0].replace(/^(SRCS|SRC)\s*:=/,'SRCS :=')
  .split('\n').filter(line=>!line.includes('vita_hacks.cpp')).join('\n')
  .replace('../utils/vita/vita_'+module+'.cpp','../cz_exports.cpp');
 if(list.includes('vita_hacks'))throw Error('Vita source exclusion failed');
 const inc=module==='client'?'-Iinclude -Iinclude/hud -Iinclude/studio -Iinclude/math -I../dlls':'-I./hostage -I./bot -I../game_shared/bot';
 fs.writeFileSync(path.join(dir,sub,'Makefile.3ds'),list+`
OBJS = $(SRCS:.cpp=.o)
CXX = $(DEVKITARM)/bin/arm-none-eabi-g++
AR = $(DEVKITARM)/bin/arm-none-eabi-ar
INCLUDES = -I. -I.. -I../common -I../engine -I../public -I../pm_shared -I../game_shared ${inc} -include ../cz_compat.h
DEFINES = -D_GNU_SOURCE -D__3DS__ -D_3DS -Dstricmp=strcasecmp -D_stricmp=strcasecmp -D_strnicmp=strncasecmp -Dstrnicmp=strncasecmp -D_vsnprintf=vsnprintf -D_strdup=strdup -D_write=write -D_close=close -DCLIENT_WEAPONS ${module==='client'?'-DCLIENT_DLL':'-DNO_VOICEGAMEMGR -D_STDINT -D_LINUX'}
CXXFLAGS = -MMD -MP -march=armv6k -mtune=mpcore -mfloat-abi=hard -mtp=soft -O2 -g -fno-strict-aliasing -fsigned-char -fno-short-enums -ffunction-sections -fdata-sections -fno-exceptions -fno-threadsafe-statics -std=gnu++11 -fpermissive -Wno-write-strings $(DEFINES) $(INCLUDES)
-include $(OBJS:.o=.d)
.DEFAULT_GOAL := all
all: lib${module}.a
lib${module}.a: $(OBJS)
\t$(AR) rcs $@ $^
`);
 let exports=fs.readFileSync(path.join(dir,'utils/vita/vita_'+module+'.cpp'),'utf8').replaceAll('#include "vita_defs.h"','').replaceAll('vita_exports','cz_'+module+'_exports');
 exports+='\nextern "C" int ctr_installdll_'+module+'(void) { return dll_register("'+module+'", cz_'+module+'_exports); }\n';
 fs.writeFileSync(path.join(dir,'cz_exports.cpp'),exports);
 if(module==='client') { const port=path.join(dir,'common/port.h'); const s=fs.readFileSync(port,'utf8'); fs.writeFileSync(port,s.replace('#if !defined(__vita__)','#if defined(__3DS__)\n\t\t#include "dll_ctr.h"\n\t#elif !defined(__vita__)')); }
}
fs.writeFileSync(path.join(root,'cstrike-preparation.json'),JSON.stringify({scope:'experimental native CS static modules; not linked or hardware-tested',sources:JSON.parse(fs.readFileSync('upstreams.json'))},null,2));
run(process.execPath,['tools/configure-cstrike.mjs',root]);
console.log(root);
