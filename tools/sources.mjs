import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const specs=[
 ['source/Xash3DS','engine baseline'],
 ['source/Xash3DS/mainui_3ds','3DS baseline menu'],
 ['source/Xash3DS/mainui_3ds/miniutl','menu utility dependency'],
 ['source/picaGL','3DS graphics baseline'],
 ['source/hlsdk_3ds','Half-Life baseline client/server; not Counter-Strike'],
 ['source/cs16-client','older portable client candidate; Condition Zero support incomplete'],
 ['source/regamelite','portable Counter-Strike server/bot candidate'],
 ['source/libctru','API reference version 2.7.0; not a locally installed binary toolchain']
];
function git(args,cwd=root) {
 const r=spawnSync('git',args,{cwd,encoding:'utf8',env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'}});
 if(r.error||r.status) throw new Error(`git ${args.join(' ')}: ${r.error?.message??r.stderr}`);
 return r.stdout.trim();
}
const command=process.argv[2]??'check';
try {
 if(command==='record') {
  if(fs.existsSync(path.join(root,'upstreams.json'))) throw new Error('Lock already exists; source upgrades require an explicit reviewed edit');
  const entries=specs.map(([p,role])=>({path:p,role,url:git(['remote','get-url','origin'],path.join(root,p)),revision:git(['rev-parse','HEAD'],path.join(root,p))}));
  fs.writeFileSync(path.join(root,'upstreams.json'),JSON.stringify({schema:1,entries},null,2)+'\n');
 } else if(command==='sync') {
  // hlsdk_3ds contains an unmapped self-gitlink; the old client also references retired optional services.
  // Initialize the known top-level libraries, then recurse only into the engine's required menu dependency.
  git(['submodule','update','--init','--',...specs.filter(([p])=>p.split('/').length===2).map(([p])=>p)]);
  git(['submodule','update','--init','--recursive'],path.join(root,'source/Xash3DS'));
  console.log('Required source checkouts synchronized. Run node tools/sources.mjs check.');
 } else if(command==='check') {
  const lock=JSON.parse(fs.readFileSync(path.join(root,'upstreams.json'),'utf8'));
  for(const e of lock.entries) {
   const dir=path.join(root,e.path), actual=git(['rev-parse','HEAD'],dir);
   if(actual!==e.revision) throw new Error(`${e.path}: revision mismatch; expected ${e.revision}, got ${actual}`);
   const status=git(['status','--porcelain','--untracked-files=normal','--ignore-submodules=none'],dir);
   if(status) throw new Error(`${e.path}: modified source; preserve changes before rebuilding:\n${status}`);
   console.log(`${e.revision.slice(0,12)} ${e.path}`);
  }
  console.log('All 8 required source checkouts match their lock and are clean.');
 } else throw new Error('Usage: node tools/sources.mjs [record|sync|check]');
} catch(e) {console.error(e.message);process.exitCode=1;}
