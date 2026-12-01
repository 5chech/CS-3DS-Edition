import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function run(command,args,cwd=root,options={}) {
 const r=spawnSync(command,args,{cwd,encoding:'utf8',maxBuffer:128*1024*1024,...options});
 if(r.error||r.status) throw new Error(`${command}: ${r.error?.message??r.stderr}`);
 return r.stdout;
}
try {
 run(process.execPath,[path.join(root,'tools/sources.mjs'),'check']);
 const stamp=new Date().toISOString().replaceAll(/[:.]/g,'-');
 const out=path.join(root,'build',`baseline-${stamp}`);fs.mkdirSync(out,{recursive:true});
 const copies=[['source/Xash3DS','Xash3DS'],['source/Xash3DS/mainui_3ds','Xash3DS/mainui_3ds'],['source/Xash3DS/mainui_3ds/miniutl','Xash3DS/mainui_3ds/miniutl'],['source/picaGL','picaGL'],['source/hlsdk_3ds','hlsdk_3ds']];
 for(const [src,dest] of copies) {
  const directory=path.join(out,dest);fs.mkdirSync(directory,{recursive:true});
  const tar=run('git',['archive','--format=tar','HEAD'],path.join(root,src),{encoding:null});
  run('tar',['-xf','-','-C',directory],root,{input:tar});
 }
 const patches=[['Xash3DS','xash3ds-dll-register-return.patch',['engine/platform/ctr/dll_ctr.c']],['Xash3DS','xash3ds-teamplay-symbol.patch',['engine/server/server.h','engine/server/sv_main.c','engine/server/sv_cmds.c','engine/server/sv_init.c']],['hlsdk_3ds','hlsdk-newer-gcc.patch',['cl_dll/hl/hl_baseentity.cpp']]];
 const applied=[];
 for(const [dest,name,files] of patches) {
  for(const file of files){const full=path.join(out,dest,file);fs.writeFileSync(full,fs.readFileSync(full,'utf8').replaceAll('\r\n','\n'));}
  const patch=path.join(root,'patches',name);
  const target=path.relative(root,path.join(out,dest)).replaceAll('\\','/');
  run('git',['apply','--no-index','--directory='+target,'--check',patch]);
  run('git',['apply','--no-index','--directory='+target,patch]);
  applied.push({name,sha256:createHash('sha256').update(fs.readFileSync(patch)).digest('hex')});
 }
 // Verify the actual changes; Git may emit CRLF under core.autocrlf on Windows.
 const dll=fs.readFileSync(path.join(out,'Xash3DS/engine/platform/ctr/dll_ctr.c'),'utf8').replaceAll('\r\n','\n');
 if(!dll.includes('dll_list = new;\n\treturn 0;')) throw new Error('Registration patch postcondition failed');
 const server=fs.readFileSync(path.join(out,'Xash3DS/engine/server/sv_main.c'),'utf8');
 if(!server.includes('*sv_teamplay;')||server.includes('convar_t\t*teamplay;')) throw new Error('Symbol rename postcondition failed');
 const beam=fs.readFileSync(path.join(out,'hlsdk_3ds/cl_dll/hl/hl_baseentity.cpp'),'utf8');
 if(!beam.includes('const Vector &CBeam::GetStartPos')) throw new Error('SDK patch postcondition failed');
 const manifest={schema:1,scope:'prepared Half-Life engine baseline source; no compilation or Counter-Strike integration',sourceLock:JSON.parse(fs.readFileSync(path.join(root,'upstreams.json'),'utf8')),patches:applied};
 fs.writeFileSync(path.join(out,'preparation.json'),JSON.stringify(manifest,null,2)+'\n');
 console.log(`Prepared baseline source at ${out}`);
 console.log('Pinned source checkouts are unchanged. No game assets were copied. No native build was performed.');
} catch(e){console.error(e.message);process.exitCode=1;}
