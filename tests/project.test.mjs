import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {auditGame} from '../tools/asset-audit.mjs';
function emptyBsp(){const b=Buffer.alloc(124);b.writeInt32LE(30);return b;}
function header(size){const b=Buffer.alloc(12);b.writeUInt32LE(0xfeedface);b.writeUInt32LE(5,4);b.writeUInt32LE(size,8);return b;}
test('Inherited CS maps use CZ navigation; stale BSP sizes produce warnings',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cz-inherit-'));
 try {
  for(const d of ['valve','cstrike/maps','czero/maps'])fs.mkdirSync(path.join(tmp,d),{recursive:true});
  fs.writeFileSync(path.join(tmp,'valve/liblist.gam'),'game "Half-Life"');fs.writeFileSync(path.join(tmp,'czero/liblist.gam'),'fallback_dir "cstrike"');
  fs.writeFileSync(path.join(tmp,'cstrike/maps/match.BSP'),emptyBsp());fs.writeFileSync(path.join(tmp,'cstrike/maps/stale.bsp'),emptyBsp());
  fs.writeFileSync(path.join(tmp,'czero/maps/match.nav'),header(124));fs.writeFileSync(path.join(tmp,'czero/maps/stale.nav'),header(125));
  const r=auditGame(tmp), maps=r.games.find(g=>g.name==='czero').inheritedCounterStrikeMaps;
  assert.equal(maps.length,2);assert.equal(maps.find(m=>m.path.endsWith('match.BSP')).nav.bspSizeMatches,true);assert.equal(maps.find(m=>m.path.endsWith('stale.bsp')).nav.bspSizeMatches,false);assert.equal(r.findings.length,1);assert.equal(r.findings[0].severity,'warning');
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('Directory junctions or symlinks are rejected before traversing game content',t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cz-links-'));
 try{
  const root=path.join(tmp,'game'),other=path.join(tmp,'outside');fs.mkdirSync(root);fs.mkdirSync(other);
  try{fs.symlinkSync(other,path.join(root,'valve'),process.platform==='win32'?'junction':'dir');}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Host cannot create links');return;}throw e;}
  assert.throws(()=>auditGame(root),/linked game content/);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('Probe APIs are declared in the pinned official libctru source (not a compile test)',()=>{
 const files=['gfx.h','console.h','os.h','gspgpu.h','services/apt.h','services/hid.h','services/irrst.h','allocator/linear.h'];
 const api=files.map(f=>{const p=path.join('source/libctru/libctru/include/3ds',f);return fs.existsSync(p)?fs.readFileSync(p,'utf8'):'';}).join('\n');
 for(const name of ['APT_CheckNew3DS','osSetSpeedupEnable','osGetMemRegionSize','osGetMemRegionFree','linearSpaceFree','HIDUSER_EnableGyroscope','HIDUSER_GetGyroscopeRawToDpsCoefficient','HIDUSER_DisableGyroscope','hidGyroRead','hidTouchRead','hidCstickRead','gfxInitDefault','gfxSet3D','consoleInit','gfxExit'])assert.ok(new RegExp('\\b'+name+'\\b').test(api),name);
});
