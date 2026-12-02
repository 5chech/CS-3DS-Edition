import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const run=(script,args=[])=>spawnSync(process.execPath,[script,...args],{encoding:'utf8',maxBuffer:4*1024*1024});
test('CS preparation is repeatable; ARM layout gate rejects an undersized player-info buffer',()=>{
 const prepared=run('tools/prepare-cstrike.mjs');assert.equal(prepared.status,0,prepared.stderr);
 const root=path.resolve(prepared.stdout.trim().split(/\r?\n/).at(-1));
 const allowed=path.resolve('build')+path.sep;
 assert.ok(root.startsWith(allowed));
 try {
  const files=['csclient/engine/cdll_int.h','csclient/common/entity_state.h','csclient/cl_dll/cs_wpn/cs_weapons.cpp','regamelite/engine/eiface.h','regamelite/dlls/client.cpp','Xash3DS/engine/common/launcher.c','Xash3DS/engine/common/zone.c','Xash3DS/engine/client/gl_studio.c','Xash3DS/engine/platform/ctr/cz_memory_diag.c','Xash3DS/engine/server/sv_init.c','Xash3DS/engine/client/cl_parse.c','csclient/cl_dll/hud/ammo.cpp','csclient/cl_dll/hud/radar.cpp','Xash3DS/engine/client/client.h','Xash3DS/engine/client/cl_game.c','Xash3DS/engine/common/filesystem.c','Xash3DS/engine/common/common.c','Xash3DS/engine/common/common.h','Xash3DS/mainui_3ds/MenuStrings.cpp','Xash3DS/engine/common/imagelib/img_utils.c','Xash3DS/engine/platform/ctr/in_ctr.c','Xash3DS/engine/common/model.c','Xash3DS/engine/platform/ctr/cz_controls.c','Xash3DS/engine/platform/ctr/cz_controls_defaults.h','Xash3DS/engine/platform/ctr/cz_touch_ui.c','csclient/cl_dll/hud/menu.cpp','regamelite/dlls/gamerules.cpp','picaGL/source/texture.c','Xash3DS/engine/common/host.c','Xash3DS/engine/client/cl_main.c','Xash3DS/engine/client/cl_frame.c','Xash3DS/engine/client/s_load.c','Xash3DS/engine/platform/ctr/snd_ctr.c','regamelite/dlls/doors.cpp','Xash3DS/engine/client/gl_image.c','Xash3DS/common/com_model.h'];
  const hashes=()=>files.map(f=>createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex'));
  const before=hashes(),again=run('tools/configure-cstrike.mjs',[root]);assert.equal(again.status,0,again.stderr);assert.deepEqual(hashes(),before);
  const good=run('tools/check-cstrike-abi.mjs',[root]);assert.equal(good.status,0,good.stderr);
  const header=path.join(root,'csclient/engine/cdll_int.h');const source=fs.readFileSync(header,'utf8');assert.ok(source.includes('uint64_t m_nSteamID;'));fs.writeFileSync(header,source.replace('uint64_t m_nSteamID;',''));
  const bad=run('tools/check-cstrike-abi.mjs',[root]);assert.equal(bad.status,2,bad.stderr);assert.match(bad.stdout,/sizeof.hud_player_info_t/);
 }finally {
  if(root.startsWith(allowed)&&fs.existsSync(path.join(root,'cstrike-preparation.json')))fs.rmSync(root,{recursive:true,force:true});
 }
});
