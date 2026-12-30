import {configureMatch} from './configure-match.mjs';
import {configurePolish} from './configure-polish.mjs';
import {configureLobby} from './configure-lobby.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {lanMaps} from './lan-assets.mjs';
const targets=['Xash3DS/engine/common/network.c','Xash3DS/engine/server/sv_client.c','Xash3DS/engine/server/sv_init.c','Xash3DS/engine/client/cl_main.c','Xash3DS/engine/common/netchan.h','Xash3DS/engine/client/cl_frame.c','Xash3DS/engine/platform/ctr/in_ctr.c','regamelite/dlls/bot/cs_bot_manager.cpp','regamelite/dlls/client.cpp','Xash3DS/mainui_3ds/menus/CreateGame.cpp','regamelite/dlls/bot/cs_bot_update.cpp','regamelite/dlls/Makefile.3ds','regamelite/dlls/multiplay_gamerules.cpp','csclient/cl_dll/cdll_int.cpp','Xash3DS/engine/client/cl_parse.c','Xash3DS/engine/common/host.c','Xash3DS/engine/client/gl_studio.c','csclient/cl_dll/hud/ammo.cpp','csclient/cl_dll/hud/hud_redraw.cpp','csclient/cl_dll/hud/flashlight.cpp','csclient/cl_dll/hud/status_icons.cpp','csclient/cl_dll/hud/statusbar.cpp','Xash3DS/engine/client/cl_game.c','csclient/cl_dll/vgui_parser.cpp','csclient/cl_dll/hud/text_message.cpp'];
export function restoreLan(root) {
 const dir=path.join(root,'lan-inputs');
 for(const f of targets) { const saved=path.join(dir,f); if(fs.existsSync(saved))fs.copyFileSync(saved,path.join(root,f)); }
}
export function configureLan(root) {
 for(const f of targets) { const saved=path.join(root,'lan-inputs',f); fs.mkdirSync(path.dirname(saved),{recursive:true}); fs.copyFileSync(path.join(root,f),saved); }

 const edit=(p,a,b)=>{const f=path.join(root,p);let s=fs.readFileSync(f,'utf8').replaceAll('\r\n','\n');if(s.includes(b))return;if(s.split(a).length!==2)throw Error('LAN patch context: '+p+' '+a.slice(0,60));fs.writeFileSync(f,s.replace(a,b));};
 const maps=lanMaps();
 const sources=['upstreams.json','tools/configure-cstrike.mjs','tools/configure-lan.mjs','tools/configure-lobby.mjs','tools/configure-polish.mjs','tools/configure-match.mjs','tools/lan-assets.mjs',...fs.readdirSync('native/cstrike').sort().map(f=>'native/cstrike/'+f),...fs.readdirSync('native/third_party/qrcodegen').sort().map(f=>'native/third_party/qrcodegen/'+f)];
 const hash=createHash('sha256'); for(const f of sources)hash.update(f).update(fs.readFileSync(f));
 const dataDigest=createHash('sha256').update(JSON.stringify(maps)); for(const f of ['BotProfile.db','BotChatter.db'])dataDigest.update(fs.readFileSync('Half-Life/czero/'+f)); const dataHash=dataDigest.digest('hex').slice(0,12);
 const identity='cs-0026-'+hash.digest('hex').slice(0,12)+'-'+dataHash;
 for(const f of ['cz_lan.c','cz_lan.h','cz_nav_batch.inc'])fs.copyFileSync('native/cstrike/'+f,path.join(root,'Xash3DS/engine/platform/ctr',f));
 fs.writeFileSync(path.join(root,'Xash3DS/engine/platform/ctr/cz_lan_build.h'),'#define CZ_LAN_ID '+JSON.stringify(identity)+'\nstatic const struct { const char *name; int nav; } czMaps[] = {\n'+maps.map(m=>' {'+JSON.stringify(m.name)+','+(m.nav?1:0)+'},').join('\n')+'\n};\n');
 fs.writeFileSync(path.join(root,'lan-compatibility.json'),JSON.stringify({identity,maps,historyFrames:32},null,2));
 const inc='#include "platform/ctr/cz_lan.h"';
 for(const p of ['Xash3DS/engine/common/network.c','Xash3DS/engine/server/sv_client.c','Xash3DS/engine/server/sv_init.c','Xash3DS/engine/client/cl_main.c'])edit(p,'#include "common.h"','#include "common.h"\n'+inc);
 edit('Xash3DS/engine/common/network.c',inc,inc+'\n#include "platform/ctr/cs3ds_diag.h"\n#include "platform/ctr/cz_touch_ui.h"');
 const network='Xash3DS/engine/common/network.c';
 const f=path.join(root,network);let ns=fs.readFileSync(f,'utf8');
 const a=ns.indexOf('\tSOC_buffer = (uint32_t*)memalign',ns.indexOf('void NET_Init( void )'));
 const b=ns.indexOf('\n#endif',a);
 if(a<0||b<0)throw Error('SOC lazy initialization context');
 ns=ns.slice(0,a)+'\t// SOC is initialized on demand; offline launch must work without Wi-Fi.'+ns.slice(b);
 fs.writeFileSync(f,ns);
 edit(network,'\twinsockInitialized = false;\n}', '\twinsockInitialized = false;\n#ifdef _3DS\n if (SOC_buffer && !CZUI_UpdateNetworkBusy()) { socExit(); free(SOC_buffer); SOC_buffer=NULL; }\n#endif\n}');
 edit(network,'void NET_Restart_f( void )\n{', `int NET_CZActive(void) { return !noip; }
const char *NET_CZIP(void)
{
 static char ip[24]; struct in_addr address;
 address.s_addr = SOC_buffer ? gethostid() : 0;
 Q_strncpy(ip,inet_ntoa(address),sizeof(ip)); return ip;
}
int NET_CZEnsureSockets(void)
{
 if (SOC_buffer) return 1;
 SOC_buffer=(uint32_t*)memalign(SOC_ALIGN,SOC_BUFFERSIZE);
 if (!SOC_buffer) return 0;
 int result=socInit(SOC_buffer,SOC_BUFFERSIZE);
 CZDiag_Log("phase=lan_soc result=%08x",result);
 if (result) { free(SOC_buffer); SOC_buffer=NULL; return 0; }
 return 1;
}
void NET_CZReleaseIdleSockets(void)
{
 if (noip && SOC_buffer && !CZUI_UpdateNetworkBusy()) {
  socExit(); free(SOC_buffer); SOC_buffer=NULL;
 }
}
int NET_CZEnable(int hosting)
{
 if (!NET_CZEnsureSockets() || !gethostid()) return 0;
 noip=false;
 NET_Config(true,true);
 noip = !ip_sockets[NS_CLIENT] || (hosting && !ip_sockets[NS_SERVER]);
 CZDiag_Log("phase=lan_sockets host=%d ready=%d ip=%s",hosting,!noip,NET_CZIP());
 return !noip;
}
void NET_CZDisable(void) { NET_Config(false,false); noip=true; }
void NET_Restart_f( void )
{`);
 edit(network,'pGetHostName( buff, 512 );','Q_strncpy(buff,NET_CZIP(),sizeof(buff));');
 edit('Xash3DS/engine/common/netchan.h','#define MULTIPLAYER_BACKUP\t\t128','#define MULTIPLAYER_BACKUP\t\t32');
 edit('Xash3DS/engine/server/sv_init.c','svgame.globals->maxClients == 1 || Sys_CheckParm("-noip")','svgame.globals->maxClients == 1 || !NET_CZActive()');
 edit('Xash3DS/engine/client/cl_main.c','Netchan_OutOfBandPrint( NS_CLIENT, adr, "connect %i %i %i',
  'if (adr.type != NA_LOOPBACK && !CZLAN_Approved(adr)) { CL_Disconnect(); CZUI_Loading("Use Join Wi-Fi to check host compatibility"); return; }\n\tInfo_SetValueForKey(useragent,"cz",CZLAN_Identity(),sizeof(useragent));\n\tNetchan_OutOfBandPrint( NS_CLIENT, adr, "connect %i %i %i');
 edit('Xash3DS/engine/server/sv_client.c','\tif( !SV_ProcessUserAgent( from, Cmd_Argv( 6 ) ) )',
  '\tif (from.type != NA_LOOPBACK && !CZLAN_Compatible(Info_ValueForKey(Cmd_Argv(6),"cz"))) {\n\t Netchan_OutOfBandPrint(NS_SERVER,from,"errormsg\\nIncompatible CS 3DS Edition build or game data. Install the same package on both systems.\\n");\n\t Netchan_OutOfBandPrint(NS_SERVER,from,"disconnect\\n"); return;\n\t}\n\tif( !SV_ProcessUserAgent( from, Cmd_Argv( 6 ) ) )');
 edit('Xash3DS/engine/server/sv_client.c',inc,inc+'\n#include "platform/ctr/cs3ds_diag.h"');
 edit('Xash3DS/engine/server/sv_client.c','\tNetchan_Setup( NS_SERVER, &newcl->netchan, from, qport );','\tCZDiag_Log("phase=lan_admitted remote=%d",from.type != NA_LOOPBACK);\n\tNetchan_Setup( NS_SERVER, &newcl->netchan, from, qport );');
 edit('Xash3DS/engine/server/sv_client.c','\tif( !Q_strcmp( c, "ping" )) SV_Ping( from );','\tif (CZLAN_ServerPacket(from)) return;\n\tif( !Q_strcmp( c, "ping" )) SV_Ping( from );');
 edit('Xash3DS/engine/client/cl_main.c','\t// server connection\n\tif( !Q_strcmp( c, "client_connect" ))','\tif (CZLAN_ClientPacket(from)) return;\n\t// server connection\n\tif( !Q_strcmp( c, "client_connect" ))');
 edit('Xash3DS/engine/platform/ctr/in_ctr.c','#include "platform/ctr/cz_touch_ui.h"','#include "platform/ctr/cz_touch_ui.h"\n'+inc);
 edit('Xash3DS/engine/platform/ctr/in_ctr.c','\tCZUI_SetContext(context);','\tCZUI_SetContext(context);\n\tCZLAN_Tick();');
 edit('Xash3DS/engine/client/cl_main.c','Cmd_AddCommand ("info", NULL,','Cmd_AddCommand("cz_lan_host",CZLAN_Host_f,"diagnostic LAN host: map teamSize difficulty");\n\tCmd_AddCommand("cz_lan_join",CZLAN_Join_f,"check and join local IPv4 host");\n\tCmd_AddCommand ("info", NULL,');
 edit('Xash3DS/engine/client/cl_frame.c','Sys_CheckParm("-noip") && NET_IsLocalAddress(cls.netchan.remote_address) && Cvar_VariableInteger("cz_test_match") == 1','Sys_CheckParm("-noip") && Cvar_VariableInteger("cz_test_match") == 1');
 edit('Xash3DS/mainui_3ds/menus/CreateGame.cpp','EngFuncs::CvarSetValue("bot_quota", 0);','EngFuncs::CvarSetValue("bot_quota", 0);\n\tEngFuncs::CvarSetValue("cz_lan_match",0);\n\tEngFuncs::CvarSetValue("cz_fill_bots",0);');
 const bot='regamelite/dlls/bot/cs_bot_manager.cpp';
 edit(bot,'\tint desiredBotCount = (int)cv_bot_quota.value;', '\tint desiredBotCount = (int)cv_bot_quota.value;\n\tif (CVAR_GET_FLOAT("cz_lan_match") == 1)\n\t desiredBotCount = CVAR_GET_FLOAT("cz_fill_bots") ? Q_max(0,gpGlobals->maxClients-Q_max(totalHumansInGame,2)) : 0;');
 edit(bot,'\tint botsInGame = UTIL_BotsInGame();','\tint botsInGame = UTIL_BotsInGame();\n\tstatic int lastHumans=-1,lastBots=-1;\n\tif (CVAR_GET_FLOAT("cz_lan_match") == 1 && (lastHumans!=totalHumansInGame || lastBots!=botsInGame)) {\n\t lastHumans=totalHumansInGame; lastBots=botsInGame; CZDiag_Log("phase=lan_population humans=%d bots=%d target=%d ct=%d t=%d",totalHumansInGame,botsInGame,desiredBotCount,mp->m_iNumCT,mp->m_iNumTerrorist);\n\t}');
 edit(bot,'\t// add bots if necessary','\tif (CVAR_GET_FLOAT("cz_lan_match") == 1) {\n\t if (mp->m_iNumCT > gpGlobals->maxClients/2 && UTIL_KickBotFromTeam(CT)) return;\n\t if (mp->m_iNumTerrorist > gpGlobals->maxClients/2 && UTIL_KickBotFromTeam(TERRORIST)) return;\n\t}\n\t// add bots if necessary');
 edit('regamelite/dlls/client.cpp','\t// same team just to choose a new appearance)\n\n\tif (mp->TeamFull(team))','\t// same team just to choose a new appearance)\n\n\tif (CVAR_GET_FLOAT("cz_lan_match") == 1 && !player->IsBot() && player->m_iTeam != team &&\n\t (team == CT ? mp->m_iNumCT : mp->m_iNumTerrorist) >= gpGlobals->maxClients/2 && !UTIL_KickBotFromTeam(team)) {\n\t ClientPrint(player->pev,HUD_PRINTCENTER,team == CT ? "#CTs_Full" : "#Terrorists_Full"); return FALSE;\n\t}\n\tif (mp->TeamFull(team))');
 edit(bot,'if (cv_bot_auto_vacate.value > 0.0)','if (cv_bot_auto_vacate.value > 0.0 && CVAR_GET_FLOAT("cz_lan_match") != 1)');
 edit(bot,'CVAR_SET_FLOAT("bot_auto_vacate", 0);','CVAR_SET_FLOAT("bot_auto_vacate", CVAR_GET_FLOAT("cz_lan_match") == 1 ? 1 : 0);');
 edit(bot,'void CCSBotManager::ServerActivate()\n{','void CCSBotManager::ServerActivate()\n{\n if (CVAR_GET_FLOAT("cz_lan_match") == 1) CVAR_SET_FLOAT("bot_auto_vacate",1);');
 configureLobby(root,edit);
 configurePolish(root,edit);
 configureMatch(root,edit);
}
