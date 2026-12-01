import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const image='devkitpro/devkitarm@sha256:116afba8df8453961de2936ffab20dd441edf4d682856c1ec8b0e53d7ed0bbf5';
const args=process.argv.slice(2);
if(args.some(a=>!['--docker','--check'].includes(a))) throw new Error('Usage: node tools/build-probe.mjs [--docker] [--check]');
const docker=args.includes('--docker'), check=args.includes('--check');
const exe=n=>process.platform==='win32'?`${n}.exe`:n;
const dkp=process.env.DEVKITPRO, arm=process.env.DEVKITARM||(dkp?path.join(dkp,'devkitARM'):null);
function run(command,args,options={}) {
 const r=spawnSync(command,args,{cwd:root,encoding:'utf8',...options});
 if(r.error||r.status!==0) throw new Error(`${command}: ${r.error?.message??r.stderr??r.stdout} (exit ${r.status})`);
 return r.stdout;
}
try {
 if(docker) {
   console.log(run('docker',['version','--format','{{.Server.Os}}']).trim()==='linux'?'Linux Docker engine available':(()=>{throw new Error('A Linux Docker engine is required');})());
 } else {
   const required=[arm&&path.join(arm,'bin',exe('arm-none-eabi-gcc')),dkp&&path.join(dkp,'libctru','include','3ds.h'),dkp&&path.join(dkp,'libctru','lib','libctru.a'),dkp&&path.join(dkp,'tools','bin',exe('3dsxtool'))];
   if(required.some(p=>!p||!fs.existsSync(p))) throw new Error('Native devkitARM/libctru/3dsxtool unavailable. Install official devkitPro 3ds-dev and set DEVKITPRO/DEVKITARM, or use --docker with a working Linux Docker engine. No OS settings were changed.');
   const machine=run(path.join(arm,'bin',exe('arm-none-eabi-gcc')),['-dumpmachine']).trim();
   if(machine!=='arm-none-eabi') throw new Error(`Unexpected target: ${machine}`);
 }
 if(check) {console.log('Tool availability checks passed. No compilation performed.');process.exit(0);}
 const stamp=new Date().toISOString().replaceAll(/[:.]/g,'-');
 const out=path.join(root,'build','probe',stamp);fs.mkdirSync(out,{recursive:true});
 const manifest={schema:1,kind:'environment probe, not game build',time:new Date().toISOString(),hardwareTested:false,mode:docker?'docker':'native',image:docker?image:null,sourceSha256:createHash('sha256').update(fs.readFileSync(path.join(root,'native/probe/main.c'))).digest('hex')};
 if(docker) {
   run('docker',['run','--rm','--network=none','--mount',`type=bind,source=${path.join(root,'native/probe')},target=/src,readonly`,'--mount',`type=bind,source=${out},target=/out`,image,'bash','/src/build.sh','/out'],{stdio:'inherit'});
 } else {
   const cc=path.join(arm,'bin',exe('arm-none-eabi-gcc'));
   manifest.compiler=run(cc,['--version']);
   const flags=['-march=armv6k','-mtune=mpcore','-mfloat-abi=hard','-mtp=soft','-mword-relocations','-D__3DS__','-std=gnu11','-g','-O2','-Wall','-Wextra','-Werror','-ffunction-sections','-fdata-sections'];
   manifest.flags=flags;
   run(cc,[...flags,`-I${path.join(dkp,'libctru/include')}`,'-c',path.join(root,'native/probe/main.c'),'-o',path.join(out,'probe.o')]);
   run(cc,[...flags,'-specs=3dsx.specs',path.join(out,'probe.o'),`-L${path.join(dkp,'libctru/lib')}`,`-Wl,--gc-sections,-Map,${path.join(out,'probe.map')}`,'-lctru','-lm','-o',path.join(out,'cz3ds-probe.elf')]);
   run(path.join(dkp,'tools/bin',exe('3dsxtool')),[path.join(out,'cz3ds-probe.elf'),path.join(out,'cz3ds-probe.3dsx')]);
   manifest.libctruArchiveSha256=createHash('sha256').update(fs.readFileSync(path.join(dkp,'libctru/lib/libctru.a'))).digest('hex');
 }
 manifest.outputSha256=createHash('sha256').update(fs.readFileSync(path.join(out,'cz3ds-probe.3dsx'))).digest('hex');
 fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 const dist=path.join(root,'dist',`probe-${stamp}`);fs.mkdirSync(dist,{recursive:true});
 for(const name of ['cz3ds-probe.3dsx','manifest.json']) fs.copyFileSync(path.join(out,name),path.join(dist,name));
 console.log(`Built environment probe: ${dist}. Not yet hardware tested.`);
} catch(e) {console.error(e.message);process.exitCode=1;}
