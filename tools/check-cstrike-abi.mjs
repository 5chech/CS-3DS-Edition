import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const root=path.resolve(process.argv[2]??'');
if(!root.startsWith(path.resolve('build')+path.sep)||!fs.existsSync(path.join(root,'cstrike-preparation.json')))throw Error('Prepared CS candidate required');
const out=path.join(root,'abi');fs.mkdirSync(out,{recursive:true});
const prefix='C:/devkitPro/devkitARM/bin/arm-none-eabi-';
const shared=['entity_state_t','clientdata_t','usercmd_t','playermove_t','physent_t','pmtrace_t'];
const clientTypes=['hud_player_info_t','SCREENINFO','cl_enginefunc_t','render_api_t','mobile_engfuncs_t','local_state_t','cl_entity_t'];
function fields(file,type){const s=fs.readFileSync(file,'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'');const end=s.indexOf('} '+type+';');if(end<0)throw Error('Missing type '+type);const start=s.lastIndexOf('typedef struct',end);return s.slice(start,end).split(';').flatMap(statement=>{const m=/\(\s*\*\s*(\w+)\s*\)/.exec(statement);return m?[m[1]]:[];});}
const clientTables=[['engine/cdll_int.h','cl_enginefunc_t'],['common/render_api.h','render_api_t'],['engine/mobility_int.h','mobile_engfuncs_t'],['pm_shared/pm_defs.h','playermove_t']];
const serverTables=[['engine/eiface.h','enginefuncs_t'],['engine/eiface.h','DLL_FUNCTIONS'],['engine/eiface.h','NEW_DLL_FUNCTIONS'],['pm_shared/pm_defs.h','playermove_t']];
const probes={};
for(const kind of ['engine','client','server']) {
 const base=path.join(root,kind==='engine'?'Xash3DS':kind==='client'?'csclient':'regamelite');
 const types=kind==='server'?[...shared,'globalvars_t','entvars_t','enginefuncs_t','DLL_FUNCTIONS','NEW_DLL_FUNCTIONS']:[...shared,...clientTypes,...(kind==='engine'?['globalvars_t','entvars_t','enginefuncs_t','DLL_FUNCTIONS','NEW_DLL_FUNCTIONS']:[])];
 const tables=kind==='client'?clientTables:kind==='server'?serverTables:[...clientTables,...serverTables];
 const values=types.map(t=>({name:'sizeof.'+t,expr:'sizeof('+t+')'}));
 for(const [file,type] of tables)for(const f of fields(path.join(base,file),type))values.push({name:type+'.'+f,expr:'offsetof('+type+','+f+')'});
 const includes=kind==='engine'?'#include "common.h"\n#include "client.h"\n#include "eiface.h"\n#include "mobility_int.h"':kind==='client'?'#include "hud.h"\n#include "cl_util.h"\n#include "pm_defs.h"\n#include "render_api.h"\n#include "mobility_int.h"':'#include "precompiled.h"';
 const source=path.join(out,kind+(kind==='engine'?'.c':'.cpp'));
 fs.writeFileSync(source,includes+'\n#include <stddef.h>\nconst unsigned cz_abi_data[] __attribute__((section(".cz_abi"),used)) = {'+values.map(x=>x.expr).join(',')+'};\n');
 const dirs=kind==='engine'?['engine/common','include','engine','common','engine/client','engine/server','pm_shared','engine/common/soundlib','engine/common/imagelib']:kind==='client'?['cl_dll/include','cl_dll/include/hud','cl_dll/include/math','cl_dll/include/studio','cl_dll','common','engine','dlls','public','pm_shared','game_shared']:['dlls','dlls/hostage','dlls/bot','common','engine','public','pm_shared','game_shared','game_shared/bot'];
 const flags=[kind==='engine'?'-std=gnu11':'-std=gnu++11','-march=armv6k','-mfloat-abi=hard','-fno-short-enums','-D_3DS','-D__3DS__','-D_GNU_SOURCE'];
 if(kind==='engine')flags.push('-DARM11','-DSINGLE_BINARY','-DXASH_INTERNAL_GAMELIBS','-DXASH_GL_STATIC');
 else flags.push('-include',path.join(base,'cz_compat.h'),'-Dstricmp=strcasecmp','-D_stricmp=strcasecmp','-Dstrnicmp=strncasecmp',...(kind==='client'?['-DCLIENT_DLL','-DCLIENT_WEAPONS']:['-D_STDINT','-D_LINUX','-DNO_VOICEGAMEMGR']));
 const obj=path.join(out,kind+'.o');
 const r=spawnSync(prefix+(kind==='engine'?'gcc':'g++')+'.exe',[...flags,'-I'+base,...dirs.map(d=>'-I'+path.join(base,d)),'-IC:/devkitPro/libctru/include','-c',source,'-o',obj],{encoding:'utf8'});
 fs.writeFileSync(path.join(out,kind+'-compile.log'),r.stderr||'');if(r.error||r.status)throw Error(kind+' ABI probe failed; see '+path.join(out,kind+'-compile.log'));
 const bin=path.join(out,kind+'.bin');const copy=spawnSync(prefix+'objcopy.exe',['-O','binary','-j','.cz_abi',obj,bin],{encoding:'utf8'});if(copy.status)throw Error(copy.stderr);
 const data=fs.readFileSync(bin);if(data.length!==values.length*4)throw Error('ABI section size unexpected');
 probes[kind]=Object.fromEntries(values.map((x,i)=>[x.name,data.readUInt32LE(i*4)]));
}
const mismatches=[],prefixExtensions=[];
for(const side of ['client','server'])for(const [name,value]of Object.entries(probes[side]))if(probes.engine[name]!==undefined&&value!==probes.engine[name]){const difference={side,name,engine:probes.engine[name],game:value};if((name==='sizeof.playermove_t'&&probes.engine[name]-value===16)||(side==='client'&&name==='sizeof.mobile_engfuncs_t'&&probes.engine[name]-value===12))prefixExtensions.push(difference);else mismatches.push(difference);}
const report={scope:'ARM compiler sizes and function table member offsets; callback type semantics and unlisted structures still require review',probes,prefixExtensions,mismatches};
fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({mismatches,prefixExtensions},null,2));if(mismatches.length)process.exitCode=2;
