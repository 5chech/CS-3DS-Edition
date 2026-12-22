#pragma once
#include <string.h>
enum { CT=2, TERRORIST=1, SPECTATOR=3, JOINED=0, FL_DORMANT=1, FL_FROZEN=2, MSG_ONE=1, BOT_TEAM_CT=2, BOT_TEAM_T=1 };
struct Vector { float x,y,z; Vector(float a=0,float b=0,float c=0):x(a),y(b),z(c){} };
struct Vars { int flags=0,button=0; Vector velocity,origin; };
struct CBasePlayer {
 Vars vars; Vars *pev=&vars;
 int id=0,m_iTeam=0,m_iJoiningState=JOINED; bool bot=false,alive=true,m_bCanShoot=true;
 float m_flNextAttack=0;
 bool IsBot(){return bot;} bool IsAlive(){return alive;} int entindex(){return id;}
};
struct Globals { float time; int maxClients; };
extern Globals *gpGlobals;
struct Rules { void RestartRound(); void CheckWinConditions(); };
extern Rules *g_pGameRules;
CBasePlayer *UTIL_PlayerByIndex(int);
int UTIL_BotsInGame();
bool UTIL_KickBotFromTeam(int);
struct CCSBotManager { static void BotAddCommand(int); };
float CVAR_GET_FLOAT(const char*);
void CVAR_SET_FLOAT(const char*,float);
inline void CZDiag_Log(const char*,...){}
inline int REG_USER_MSG(const char*,int){return 1;}
#define MESSAGE_BEGIN(...) ((void)0)
#define WRITE_BYTE(...) ((void)0)
#define MESSAGE_END(...) ((void)0)
