import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const root=process.cwd();
if(!fs.existsSync('cstrike-preparation.json'))throw Error('CS candidate required');
const prefix='C:/devkitPro/devkitARM/bin/arm-none-eabi-';
function run(cmd,args){const r=spawnSync(prefix+cmd+'.exe',args,{encoding:'utf8',maxBuffer:32*1024*1024});if(r.error||r.status)throw Error(r.error?.message||r.stderr);return r.stdout;}
for(const lib of ['client','server','mainui']) {
 const file=path.join(root,'Xash3DS/lib/lib'+lib+'.a');
 const nm=run('nm',['-g','--defined-only',file]);
 fs.writeFileSync(path.join(root,'logs',lib+'-before.nm'),nm);
 const symbols=[...new Set(nm.split(/\r?\n/).flatMap(line=>{const m=/^[0-9a-fA-F]+\s+([A-Za-z])\s+(\S+)$/.exec(line.trim());return m&&/[ABCDGRSTVW]/.test(m[1])&&!m[2].startsWith('ctr_installdll_')?[m[2]]:[];}))].sort();
 if(!symbols.length)throw Error('No module definitions found: '+lib);
 const map=path.join(root,'symbol-maps',lib+'-all.txt');
 fs.writeFileSync(map,symbols.map(n=>n+' czcs_'+lib+'_'+n).join('\n')+'\n');
 run('objcopy',['--redefine-syms='+map,file,file+'.namespaced']);
 run('ranlib',[file+'.namespaced']);fs.renameSync(file+'.namespaced',file);
 console.log(lib+': isolated '+symbols.length+' strong/weak definitions; registration and export strings preserved');
}
