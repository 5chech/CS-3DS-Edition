#include "lobby-fixture/precompiled.h"
#include "../native/cstrike/cz_lobby.h"
static Globals globals;
Globals *gpGlobals=&globals;
static Rules rules;
Rules *g_pGameRules=&rules;
static CBasePlayer players[4];
static bool present[4];
static int lan,fill,neutral,checks,restarts,kicks,adds;
static bool waitingForTeams;
float CVAR_GET_FLOAT(const char *name) {
 if(!strcmp(name,"cz_lan_match"))return lan;
 if(!strcmp(name,"cz_fill_bots"))return fill;
 if(!strcmp(name,"cz_neutral_bots"))return neutral;
 return 0;
}
void CVAR_SET_FLOAT(const char*,float){}
CBasePlayer *UTIL_PlayerByIndex(int i){return i>0 && i<=4 && present[i-1]?&players[i-1]:0;}
int UTIL_BotsInGame(){int n=0;for(int i=0;i<4;i++)if(present[i]&&players[i].bot)++n;return n;}
extern "C" int CZLAN_BotSlotAvailable(){return 1;}
bool UTIL_KickBotFromTeam(int team){for(int i=0;i<4;i++)if(present[i]&&players[i].bot&&players[i].m_iTeam==team){present[i]=false;++kicks;return true;}return false;}
void Rules::RestartRound(){++restarts;CZLobby_Round();}
void Rules::CheckWinConditions(){
 ++checks;int ct=0,t=0;
 for(int i=0;i<4;i++)if(present[i]){ct+=players[i].m_iTeam==CT;t+=players[i].m_iTeam==TERRORIST;}
 // Simulate the pinned engine's NeededPlayersCheck/Game_Commencing boundary.
 if(!ct||!t)waitingForTeams=true;
 else if(waitingForTeams){waitingForTeams=false;RestartRound();}
}
void CCSBotManager::BotAddCommand(int team){for(int i=0;i<globals.maxClients;i++)if(!present[i]){
 players[i]=CBasePlayer();players[i].pev=&players[i].vars;players[i].id=i+1;players[i].bot=true;players[i].m_iTeam=team;present[i]=true;++adds;
 return;
}}
static void setup(int online,int target=2){
 lan=online;fill=1;neutral=0;checks=restarts=kicks=adds=0;waitingForTeams=false;
 globals.time=10;globals.maxClients=target;
 for(int i=0;i<4;i++){players[i]=CBasePlayer();players[i].pev=&players[i].vars;players[i].id=i+1;present[i]=false;}
 CZLobby_Reset();
}
extern "C" int test_lobby(){
 for(int side=1;side<=2;side++){
  setup(0);present[0]=present[1]=true;players[0].m_iTeam=players[1].m_iTeam=side;players[1].bot=true;
  players[0].alive=false;neutral=1;
  if(CZLobby_Waiting())return 1;
  CZLobby_Think();if(checks!=1)return 2;
  CZLobby_BalanceBots();if(kicks!=1||present[1])return 3;
  CZLobby_BalanceBots();globals.time+=1;CZLobby_Think();
  if(adds!=1||players[1].m_iTeam==side||restarts!=1)return 4;
  if(players[0].m_iTeam!=side)return 5;
 }
 // Ordinary live rounds keep their population until the next round.
 setup(0,4);for(int i=0;i<4;i++){present[i]=true;players[i].m_iTeam=i==3?TERRORIST:CT;players[i].bot=i!=0;}
 CZLobby_Think();CZLobby_BalanceBots();if(kicks||adds||checks)return 6;
 CZLobby_Round();CZLobby_BalanceBots();CZLobby_BalanceBots();
 int ct=0,t=0;for(int i=0;i<4;i++)if(present[i]){ct+=players[i].m_iTeam==CT;t+=players[i].m_iTeam==TERRORIST;}
 if(ct!=2||t!=2)return 7;
 // Hosted waiting lobby still balances; no-human and bot-disabled games do not.
 setup(1);present[0]=present[1]=true;players[0].m_iTeam=players[1].m_iTeam=CT;players[1].bot=true;
 if(!CZLobby_Waiting())return 8;
 CZLobby_BalanceBots();CZLobby_BalanceBots();if(kicks!=1||adds!=1)return 9;
 setup(0);CZLobby_Round();CZLobby_BalanceBots();if(adds)return 10;
 fill=0;if(CZLobby_BalanceBots())return 11;
 setup(1);fill=0;if(!CZLobby_BalanceBots())return 12;
 return 0;
}
