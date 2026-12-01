import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(process.argv[2]??'');
if(!root.startsWith(path.resolve('build')+path.sep)||!fs.existsSync(path.join(root,'cstrike-preparation.json')))throw Error('Prepared CS candidate required');
function edit(p,before,after){const file=path.join(root,p);let s=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');if(s.includes(after))return;if(s.split(before).length!==2)throw Error('Unexpected source context '+p);fs.writeFileSync(file,s.replace(before,after));}
// Engine pfnGetPlayerInfo clears sizeof(engine hud_player_info_t) even on a missing player.
edit('csclient/engine/cdll_int.h','short bottomcolor;','short bottomcolor;\n\tuint64_t m_nSteamID;');
edit('csclient/common/entity_state.h','weapondata[ 32 ]','weapondata[ 64 ]');
// Use the already verified newer-GCC client-only beam accessors, matching effects.h.
edit('csclient/cl_dll/cs_wpn/cs_weapons.cpp','#include "monsters.h"','#include "monsters.h"\n#include "effects.h"\nconst Vector &CBeam::GetStartPos(void) { return pev->origin; }\nconst Vector &CBeam::GetEndPos(void) { return pev->angles; }');
// GoldSrc/Xash C callback passes two float pointers, not C++ Vector values.
for(const file of ['engine/eiface.h','dlls/client.h','dlls/client.cpp'])
 edit('regamelite/'+file,'Vector player_mins, Vector player_maxs','float *player_mins, float *player_maxs');
edit('regamelite/dlls/client.cpp','baseline->mins = player_mins;','baseline->mins = Vector(player_mins);');
edit('regamelite/dlls/client.cpp','baseline->maxs = player_maxs;','baseline->maxs = Vector(player_maxs);');
console.log('Configured reviewed CS ABI corrections');

edit('Xash3DS/engine/common/launcher.c','{"cz3ds","-log","-dev","2","+map","c1a0",NULL}','{"cz3ds","-game","cstrike","-log","-dev","2","+maxplayers","2","+map","de_dust2",NULL}');
edit('Xash3DS/engine/platform/ctr/cz_build_id.h','baseline-0002','cs-0001');
edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c','const char *required[]={"liblist.gam"','const char *required[]={"../cstrike/liblist.gam","../cstrike/pak0.pak","../cstrike/cz3ds.cfg","liblist.gam"');
edit('csclient/cl_dll/cdll_int.cpp','gEngfuncs = *pEnginefuncs;','gEngfuncs = *pEnginefuncs;\n\tCZDiag_Log("phase=cs_client_initialize interface=%d",iVersion);');
edit('regamelite/dlls/game.cpp','g_bIsCzeroGame = UTIL_IsGame("czero");','CZDiag_Log("phase=cs_server_initialize");\n\tg_bIsCzeroGame = UTIL_IsGame("czero");');
