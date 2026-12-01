import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {parseBsp,parseNav,parseWad,auditGame} from '../tools/asset-audit.mjs';
function bsp() {
  const ent=Buffer.from('{\n"classname" "worldspawn"\n"wad" "C:\\build\\test.wad;TEST.WAD;other.wad"\n}\n\0');
  const b=Buffer.alloc(124+ent.length); b.writeInt32LE(30); b.writeInt32LE(124,4); b.writeInt32LE(ent.length,8); ent.copy(b,124); return b;
}
function nav(version=5,size=123) { const b=Buffer.alloc(12); b.writeUInt32LE(0xfeedface); b.writeUInt32LE(version,4); b.writeUInt32LE(size,8); return b; }
test('BSP30 metadata, Windows WAD paths and case folding',()=>{const r=parseBsp(bsp());assert.equal(r.classes.worldspawn,1);assert.deepEqual(r.wads,['test.wad','other.wad']);assert.equal(r.lumps.faces.count,0);assert.match(r.sha256,/^[a-f0-9]{64}$/);});
test('BSP rejects truncated and unsupported headers',()=>{assert.throws(()=>parseBsp(Buffer.alloc(123)),/truncated/);const b=bsp();b.writeInt32LE(29);assert.throws(()=>parseBsp(b),/version 29/);});
test('BSP rejects negative, out-of-range and overlapping lumps',()=>{for(const value of [-1,0x7fffffff]){const b=bsp();b.writeInt32LE(value,4);assert.throws(()=>parseBsp(b),/range/);}const b=bsp();b.writeInt32LE(124,4+8*4);b.writeInt32LE(1,8+8*4);assert.throws(()=>parseBsp(b),/overlapping/);});
test('BSP rejects partial fixed-size records',()=>{const b=bsp();b.writeInt32LE(124,4+8*7);b.writeInt32LE(1,8+8*7);assert.throws(()=>parseBsp(b),/partial record/);});
test('BSP rejects corrupt texture directories and dimensions',()=>{const b=bsp();b.writeInt32LE(124,4+8*2);b.writeInt32LE(b.length-124,8+8*2);b.writeInt32LE(0,8);b.writeInt32LE(100000,124);assert.throws(()=>parseBsp(b),/range/);});
test('NAV header checks version, truncation and map size',()=>{assert.equal(parseNav(nav(),123).bspSizeMatches,true);assert.equal(parseNav(nav(),124).bspSizeMatches,false);assert.equal(parseNav(nav(3),123).savedBspBytes,null);assert.throws(()=>parseNav(nav(6)),/version 6/);assert.throws(()=>parseNav(Buffer.alloc(8)),/magic/);assert.throws(()=>parseNav(nav().subarray(0,10)),/size truncated/);});
test('WAD directory and entry bounds',()=>{const b=Buffer.alloc(44);b.write('WAD3');b.writeInt32LE(1,4);b.writeInt32LE(12,8);b.writeInt32LE(12,12);b[24]=0x43;b.write('WALL',28);assert.equal(parseWad(b).entries[0].name,'wall');b.writeInt32LE(999,16);assert.throws(()=>parseWad(b),/range/);});
test('Audit reads game files without changing bytes or mtimes; output never inside game root',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cz-audit-'));
  try {
    const game=path.join(tmp,'game');fs.mkdirSync(path.join(game,'czero','maps'),{recursive:true});fs.mkdirSync(path.join(game,'valve'));fs.writeFileSync(path.join(game,'valve','liblist.gam'),'game '+String.fromCharCode(34)+'Half-Life'+String.fromCharCode(34));const file=path.join(game,'czero','maps','test.bsp');fs.writeFileSync(file,bsp());const before=fs.readFileSync(file),mtime=fs.statSync(file).mtimeMs;
    const r=auditGame(game);assert.equal(r.games.find(g=>g.name==='czero').maps.length,1);assert.deepEqual(fs.readFileSync(file),before);assert.equal(fs.statSync(file).mtimeMs,mtime);
    const run=spawnSync(process.execPath,['tools/asset-audit.mjs',game,path.join(game,'bad.json')],{encoding:'utf8'});assert.equal(run.status,1);assert.match(run.stderr,/outside/);assert.equal(fs.existsSync(path.join(game,'bad.json')),false);
    const out=path.join(tmp,'out.json');const ok=spawnSync(process.execPath,['tools/asset-audit.mjs',game,out],{encoding:'utf8'});assert.equal(ok.status,0,ok.stderr);assert.equal(JSON.parse(fs.readFileSync(out,'utf8')).fileCount,2);const repeat=spawnSync(process.execPath,['tools/asset-audit.mjs',game,out],{encoding:'utf8'});assert.equal(repeat.status,1);assert.match(repeat.stderr,/exists/);
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
});

