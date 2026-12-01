import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
function run(file,args=[]){const r=spawnSync(process.execPath,[file,...args],{encoding:'utf8',maxBuffer:8*1024*1024});assert.equal(r.status,0,r.stderr);return r.stdout;}
function snapshot(dir,base=dir,out={}){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())snapshot(p,base,out);else out[path.relative(base,p)]=createHash('sha256').update(fs.readFileSync(p)).digest('hex');}return out;}
test('Baseline configuration is repeatable from pinned source and preserves the source checkouts',()=>{
 const result=run('tools/prepare-baseline.mjs');const dir=/Prepared baseline source at (.+)/.exec(result)?.[1].trim();assert.ok(dir);
 const buildRoot=fs.realpathSync('build')+path.sep;
 try{run('tools/configure-baseline.mjs',[dir]);const first=snapshot(dir);run('tools/configure-baseline.mjs',[dir]);assert.deepEqual(snapshot(dir),first);assert.match(run('tools/sources.mjs',['check']),/clean/);}
 finally{const resolved=fs.realpathSync(dir);if(!resolved.startsWith(buildRoot))throw new Error('Refusing cleanup outside build root');fs.rmSync(resolved,{recursive:true,force:true});}
});
