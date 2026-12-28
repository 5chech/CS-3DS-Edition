import fs from 'node:fs';import path from 'node:path';
export function configureLobby(root,edit) {
 for(const f of ['cz_lobby.cpp','cz_lobby.h'])fs.copyFileSync('native/cstrike/'+f,path.join(root,'regamelite/dlls',f));
 edit('regamelite/dlls/Makefile.3ds','OBJS = $(SRCS:.cpp=.o)','SRCS += cz_lobby.cpp\nOBJS = $(SRCS:.cpp=.o)');
 for(const f of ['regamelite/dlls/client.cpp','regamelite/dlls/multiplay_gamerules.cpp','regamelite/dlls/bot/cs_bot_manager.cpp'])edit(f,'#include "precompiled.h"','#include "precompiled.h"\n#include "cz_lobby.h"');
 edit('regamelite/dlls/client.cpp','void EXT_FUNC ServerActivate(edict_t *pEdictList, int edictCount, int clientMax)\n{','void EXT_FUNC ServerActivate(edict_t *pEdictList, int edictCount, int clientMax)\n{\n CZLobby_Reset();');
 edit('regamelite/dlls/client.cpp','void EXT_FUNC ClientDisconnect(edict_t *pEntity)\n{','void EXT_FUNC ClientDisconnect(edict_t *pEntity)\n{\n CZLobby_Disconnect(ENTINDEX(pEntity));');
 edit('regamelite/dlls/client.cpp','CBasePlayer *player = GetClassPtr((CBasePlayer *)pev);\n\n\tif (FStrEq(pcmd, "say"))','CBasePlayer *player = GetClassPtr((CBasePlayer *)pev);\n\tif(CZLobby_Command(player,pcmd))return;\n\n\tif (FStrEq(pcmd, "say"))');
 edit('regamelite/dlls/client.cpp','pPlayer->PreThink();','pPlayer->PreThink();\n\t\tCZLobby_Player(pPlayer);');
 // The handheld team picker is available throughout a match. Standard CS's
 // one-change-per-round gate can strand a dead spectator in the team menu.
 // The generic edit helper treats an already-present replacement suffix as
 // patched. These suffixes occur elsewhere, so remove both full gates with
 // explicit context checks instead.
 const clientFile=path.join(root,'regamelite/dlls/client.cpp');
 let client=fs.readFileSync(clientFile,'utf8').replaceAll('\r\n','\n');
 const gateA='\tif (player->m_bTeamChanged)\n\t{\n\t\tif (player->pev->deadflag != DEAD_NO)\n\t\t{\n\t\t\tClientPrint(player->pev, HUD_PRINTCENTER, "#Only_1_Team_Change");\n\t\t\treturn FALSE;\n\t\t}\n\t}\n\n';
 const gateB='\t\tif (player->m_bTeamChanged)\n\t\t{\n\t\t\tif (player->pev->deadflag != DEAD_NO)\n\t\t\t{\n\t\t\t\tClientPrint(player->pev, HUD_PRINTCENTER, "#Only_1_Team_Change");\n\t\t\t\treturn;\n\t\t\t}\n\t\t}\n\n';
 if(client.includes(gateA)&&client.includes(gateB))fs.writeFileSync(clientFile,client.replace(gateA,'').replace(gateB,''));
 else if(client.includes('#Only_1_Team_Change'))throw Error('Partial team-change gate patch');
 // Do not count an intentional team switch as a lost kill.
 edit('regamelite/dlls/client.cpp','\tif (player->pev->deadflag == DEAD_NO)\n\t{\n\t\tClientKill(player->edict());\n\t}\n\n\t// Switch their actual team...', '\tif (player->pev->deadflag == DEAD_NO)\n\t{\n\t\tClientKill(player->edict());\n\t\tplayer->pev->frags++;\n\t}\n\n\t// Switch their actual team...');
 edit('regamelite/dlls/client.cpp','\tTeamChangeUpdate(player, player->m_iTeam);\n\n\tszOldTeam = GetTeam(oldTeam);',
 '\tTeamChangeUpdate(player, player->m_iTeam);\n\tMESSAGE_BEGIN(MSG_BROADCAST, gmsgScoreInfo);\n\t\tWRITE_BYTE(ENTINDEX(player->edict()));\n\t\tWRITE_SHORT((int)player->pev->frags);\n\t\tWRITE_SHORT(player->m_iDeaths);\n\t\tWRITE_SHORT(0);\n\t\tWRITE_SHORT(player->m_iTeam);\n\tMESSAGE_END();\n\n\tszOldTeam = GetTeam(oldTeam);');
 edit('regamelite/dlls/client.cpp','\t\t\tplayer->StartObserver(VARS(pentSpawnSpot)->origin, VARS(pentSpawnSpot)->angles);','\t\t\tif (CZLobby_Waiting()) player->m_iObserverLastMode = OBS_ROAMING;\n\t\t\tplayer->StartObserver(VARS(pentSpawnSpot)->origin, VARS(pentSpawnSpot)->angles);');
 // Top-screen spectator touch controls are inaccessible on 3DS; bottom screen
 // retains the real team/quit/options controls.
 edit('csclient/cl_dll/hud/spectator_gui.cpp','int CHudSpectatorGui::Draw( float flTime )\n{','int CHudSpectatorGui::Draw( float flTime )\n{\n#ifdef _3DS\n\treturn 1;\n#endif');
 edit('regamelite/dlls/multiplay_gamerules.cpp','void CHalfLifeMultiplay::Think()\n{','void CHalfLifeMultiplay::Think()\n{\n if(CZLobby_Think()){CheckLevelInitialized();int a,b,c,d;InitializePlayerCounts(a,b,c,d);return;}');
 // Match rules: note who won each round, and start no new one once the match is decided.
 edit('regamelite/dlls/multiplay_gamerules.cpp','void CHalfLifeMultiplay::TerminateRound(float tmDelay, int iWinStatus)\n{','void CHalfLifeMultiplay::TerminateRound(float tmDelay, int iWinStatus)\n{\n CZMatch_RoundEnd(iWinStatus);');
 edit('regamelite/dlls/multiplay_gamerules.cpp','if (m_fTeamCount != 0.0f && m_fTeamCount <= gpGlobals->time)\n','if (m_fTeamCount != 0.0f && m_fTeamCount <= gpGlobals->time && !CZMatch_Holds())\n');
 edit('regamelite/dlls/bot/cs_bot_manager.cpp','Q_max(totalHumansInGame,2)','Q_max(totalHumansInGame+(CZLobby_ReserveSlot()?1:0),2)');
 edit('regamelite/dlls/bot/cs_bot_update.cpp','#include "precompiled.h"','#include "precompiled.h"\n#include "cz_lobby.h"');
 edit('regamelite/dlls/bot/cs_bot_update.cpp','void CCSBot::Upkeep()\n{','void CCSBot::Upkeep()\n{\n if(CZLobby_Waiting() || CVAR_GET_FLOAT("cz_neutral_bots"))return;');
 edit('csclient/cl_dll/cdll_int.cpp','#include "hud.h"','#include "hud.h"\n#include "cz_touch_ui.h"');
 edit('csclient/cl_dll/cdll_int.cpp','\tgHUD.Init();','\tgHUD.Init();\n\tgEngfuncs.pfnHookUserMsg("CZLobby",CZLAN_LobbyMessage);\n\tgEngfuncs.pfnHookUserMsg("CZMatch",CZMatch_Message);');
 edit('Xash3DS/engine/client/cl_main.c','void CL_Disconnect( void )\n{','void CL_Disconnect( void )\n{\n CZLAN_ClearLobby();');
 edit('Xash3DS/engine/client/cl_parse.c','\t\tcase svc_disconnect:\n','\t\tcase svc_disconnect:\n\t\t\tCZLAN_HostLeft();\n');
 edit('Xash3DS/engine/client/cl_parse.c','#include "common.h"','#include "common.h"\n#include "platform/ctr/cz_lan.h"');
 edit('Xash3DS/engine/server/sv_client.c','\tif( !SV_ProcessUserAgent( from, Cmd_Argv( 6 ) ) )','\tif(from.type!=NA_LOOPBACK && Cvar_VariableInteger("cz_lan_match") && !Cvar_VariableInteger("cz_join_open")) {\n Netchan_OutOfBandPrint(NS_SERVER,from,"errormsg\\nHost has closed joining.\\n"); Netchan_OutOfBandPrint(NS_SERVER,from,"disconnect\\n");return;\n }\n\tif( !SV_ProcessUserAgent( from, Cmd_Argv( 6 ) ) )');
 edit('Xash3DS/engine/platform/ctr/in_ctr.c','if(CZUI_Gameplay() && !keyboard_enabled && touch.py >= 2 && touch.py < 40 && touch.px < 210)','if(0 && CZUI_Gameplay() && !keyboard_enabled && touch.py >= 2 && touch.py < 40 && touch.px < 210)');
 edit('Xash3DS/engine/platform/ctr/in_ctr.c','else if(hidKeysHeld() & KEY_TOUCH)\n\t{','else if(hidKeysHeld() & KEY_TOUCH)\n\t{\n\t\tCZUI_PanelHold(touch.px,touch.py);');
 edit('Xash3DS/engine/platform/ctr/in_ctr.c','else if(hidKeysUp() & KEY_TOUCH)\n\t{','else if(hidKeysUp() & KEY_TOUCH)\n\t{\n\t\tCZUI_PanelRelease();');
}
