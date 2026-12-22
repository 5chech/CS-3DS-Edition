#include "precompiled.h"
#include "cz_lobby.h"
#include <string.h>
static bool enabled, started, joining=true, recovering;
static bool ready[33], ownedFreeze[33];
static int lastTeam[33], message;
static float nextUpdate, balanceUntil, nextRecovery;
static unsigned sampled[33];
static float firstSample[33];
static CBasePlayer *Player(int index) {
 CBasePlayer *p=(CBasePlayer*)UTIL_PlayerByIndex(index);
 return p && !(p->pev->flags&FL_DORMANT) ? p : NULL;
}
static bool Eligible(CBasePlayer *p) { return p && !p->IsBot() && p->m_iJoiningState==JOINED && (p->m_iTeam==CT || p->m_iTeam==TERRORIST); }
bool CZLobby_Waiting() { return enabled && !started; }
bool CZLobby_ReserveSlot() { return enabled && joining; }
static void Counts(int &eligible,int &countReady,int &potential) {
 eligible=countReady=potential=0;
 for(int i=1;i<=gpGlobals->maxClients;++i) {
  CBasePlayer *p=Player(i);
  if(!p || p->IsBot())continue;
  if(p->m_iTeam!=SPECTATOR)++potential;
  if(Eligible(p)) {++eligible;if(ready[i])++countReady;}
 }
}
void CZLobby_Reset() {
 enabled=CVAR_GET_FLOAT("cz_lan_match")==1; started=!enabled; joining=true; nextUpdate=balanceUntil=nextRecovery=0;
 recovering=false;
 memset(sampled,0,sizeof(sampled));
 memset(ready,0,sizeof(ready));memset(ownedFreeze,0,sizeof(ownedFreeze));memset(lastTeam,-1,sizeof(lastTeam));
 message=REG_USER_MSG("CZLobby",18);
 CVAR_SET_FLOAT("cz_join_open",1);
 CVAR_SET_FLOAT("bot_stop",CZLobby_Waiting() || CVAR_GET_FLOAT("cz_neutral_bots") ? 1 : 0);
 CZDiag_Log("phase=lobby_reset enabled=%d neutral=%.0f",enabled,CVAR_GET_FLOAT("cz_neutral_bots"));
}
void CZLobby_Disconnect(int i) { if(i>0 && i<33 && (ready[i] || ownedFreeze[i] || lastTeam[i]!=-1)){ready[i]=ownedFreeze[i]=false;lastTeam[i]=-1;sampled[i]=0;nextUpdate=0;} }
void CZLobby_Player(CBasePlayer *p) {
 if(!p || (p->pev->flags&FL_DORMANT))return;
 int i=p->entindex();if(i<1 || i>32)return;
 // Spectators may explore a hosted map while players choose teams and ready up.
 bool freeze=(CZLobby_Waiting() && p->m_iTeam!=SPECTATOR) ||
  (p->IsBot() && CVAR_GET_FLOAT("cz_neutral_bots")!=0);
 if(freeze) {
  if(!(p->pev->flags & FL_FROZEN)){p->pev->flags|=FL_FROZEN;ownedFreeze[i]=true;}
  p->pev->button=0;p->pev->velocity=Vector(0,0,0);p->m_bCanShoot=false;p->m_flNextAttack=1.0f;
  if(p->IsAlive() && (!sampled[i] || (sampled[i]==1 && gpGlobals->time-firstSample[i]>=3))) {
   if(!sampled[i])firstSample[i]=gpGlobals->time;
   ++sampled[i];
   CZDiag_Log("phase=stationary_sample player=%d bot=%d sample=%u x=%.2f y=%.2f frozen=%d buttons=%d",i,p->IsBot(),sampled[i],p->pev->origin.x,p->pev->origin.y,!!(p->pev->flags&FL_FROZEN),p->pev->button);
  }
 } else if(ownedFreeze[i]) {
  p->pev->flags &= ~FL_FROZEN; ownedFreeze[i]=false;p->m_flNextAttack=0;p->m_bCanShoot=true;
 }
}
bool CZLobby_Command(CBasePlayer *p,const char *cmd) {
 if(strcmp(cmd,"cz_ready") && strcmp(cmd,"cz_start") && strcmp(cmd,"cz_joining"))return false;
 if(!enabled || !p || p->IsBot())return true;
 int i=p->entindex();if(i<1 || i>32)return true;
 if(!strcmp(cmd,"cz_ready")) {
  if(CZLobby_Waiting() && Eligible(p)) {ready[i]=!ready[i];lastTeam[i]=p->m_iTeam;CZDiag_Log("phase=lobby_ready player=%d ready=%d",i,ready[i]);}
 } else if(!strcmp(cmd,"cz_joining")) {
  if(i==1){joining=!joining;CVAR_SET_FLOAT("cz_join_open",joining);CZDiag_Log("phase=lobby_joining open=%d",joining);}
 } else if(i==1 && CZLobby_Waiting()) {
  int eligible,countReady,potential;Counts(eligible,countReady,potential);
  if(eligible>=2 && eligible==potential && eligible==countReady) {
   started=true;
   for(int j=1;j<=gpGlobals->maxClients;++j)CZLobby_Player(Player(j));
   CVAR_SET_FLOAT("bot_stop",CVAR_GET_FLOAT("cz_neutral_bots") ? 1 : 0);
   g_pGameRules->RestartRound();
   memset(sampled,0,sizeof(sampled));
   CZDiag_Log("phase=lobby_started humans=%d",eligible);
  } else CZDiag_Log("phase=lobby_start_blocked eligible=%d ready=%d potential=%d",eligible,countReady,potential);
 }
 nextUpdate=0; return true;
}
bool CZLobby_Think() {
 int ct=0,t=0,joinedCT=0,joinedT=0,playingHumans=0;
 for(int i=1;i<=gpGlobals->maxClients;++i) {
  CBasePlayer *p=Player(i);
  if(!p){CZLobby_Disconnect(i);continue;}
  if(!p->IsBot() && (lastTeam[i]!=(int)p->m_iTeam || !Eligible(p))) {ready[i]=false;lastTeam[i]=p->m_iTeam;}
  CZLobby_Player(p);
  if(p->m_iTeam==CT)++ct;
  if(p->m_iTeam==TERRORIST)++t;
  if(p->m_iJoiningState==JOINED && p->m_iTeam==CT)++joinedCT;
  if(p->m_iJoiningState==JOINED && p->m_iTeam==TERRORIST)++joinedT;
  if(Eligible(p))++playingHumans;
 }
 // A team change can empty one side, so there may never be another normal
 // round end to trigger the refill. Let the stock Game_Commencing path restart
 // without awarding either side a win when a replacement finishes joining.
 if(!CZLobby_Waiting() && CVAR_GET_FLOAT("cz_fill_bots") && playingHumans &&
    (!ct || !t || recovering) && gpGlobals->time>=nextRecovery) {
  nextRecovery=gpGlobals->time+1.0f;
  if(!recovering)
   CZDiag_Log("phase=empty_team_recovery ct=%d t=%d",ct,t);
  recovering=true;
  balanceUntil=gpGlobals->time+4.0f;
  g_pGameRules->CheckWinConditions();
  if(joinedCT && joinedT) {
   recovering=false;
   CZDiag_Log("phase=empty_team_restored ct=%d t=%d",ct,t);
  }
 }
 if(enabled && gpGlobals->time>=nextUpdate) {
  nextUpdate=gpGlobals->time+0.5f;
  int eligible,countReady,potential;Counts(eligible,countReady,potential);
  unsigned humans=0,readyMask=0;
  for(int i=1;i<=gpGlobals->maxClients;++i) {
   CBasePlayer *p=Player(i);
   if(p && !p->IsBot()){humans|=1u<<(i-1);if(ready[i])readyMask|=1u<<(i-1);}
  }
  for(int i=1;i<=gpGlobals->maxClients;++i) {
   CBasePlayer *p=Player(i);if(!p || p->IsBot())continue;
   MESSAGE_BEGIN(MSG_ONE,message,NULL,p->pev);
   WRITE_BYTE(2); WRITE_BYTE(CZLobby_Waiting()); WRITE_BYTE(joining); WRITE_BYTE(i==1);
   WRITE_BYTE(ready[i]); WRITE_BYTE(eligible); WRITE_BYTE(countReady);
   WRITE_BYTE(eligible>=2 && eligible==countReady && eligible==potential);
   WRITE_LONG(humans); WRITE_LONG(readyMask); WRITE_BYTE(Eligible(p));
   WRITE_BYTE(CVAR_GET_FLOAT("cz_player_shadow_lift")!=0); MESSAGE_END();
  }
 }
 return CZLobby_Waiting();
}

extern "C" int CZLAN_BotSlotAvailable(void);
// Quotas include humans; refill only in the lobby or round-restart window.
bool CZLobby_BalanceBots() {
 // The configured team size includes humans in offline matches as well.
 if(!CVAR_GET_FLOAT("cz_fill_bots"))return enabled;
 if(!CZLobby_Waiting() && gpGlobals->time>=balanceUntil)return true;
 int ct=0,t=0,humans=0,bots=0;
 for(int i=1;i<=gpGlobals->maxClients;++i) {
  CBasePlayer *p=Player(i);if(!p)continue;
  if(p->m_iTeam==CT)++ct;if(p->m_iTeam==TERRORIST)++t;
  if(p->IsBot())++bots;else ++humans;
 }
 // Preserve the listen host as player 1 before any bot can claim a slot.
 if(humans==0)return true;
 const int target=(int)CVAR_GET_FLOAT("cz_team_target");
 const int cap=target>0 ? target : gpGlobals->maxClients/2;
 if(ct>=cap && t>=cap)balanceUntil=0;
 static int lastCT=-1,lastT=-1,lastHumans=-1,lastBots=-1;
 if(ct!=lastCT || t!=lastT || humans!=lastHumans || bots!=lastBots) {
  lastCT=ct;lastT=t;lastHumans=humans;lastBots=bots;
  CZDiag_Log("phase=lan_population humans=%d bots=%d target=%d ct=%d t=%d",humans,bots,Q_max(0,cap*2-humans),ct,t);
 }
 if(ct>cap){UTIL_KickBotFromTeam(CT);return true;}
 if(t>cap){UTIL_KickBotFromTeam(TERRORIST);return true;}
 if(humans+bots>=gpGlobals->maxClients || !CZLAN_BotSlotAvailable())return true;
 if(ct<cap && (ct<=t || t>=cap))CCSBotManager::BotAddCommand(BOT_TEAM_CT);
 else if(t<cap)CCSBotManager::BotAddCommand(BOT_TEAM_T);
 return true;
}

void CZLobby_Round() {
 if(!CVAR_GET_FLOAT("cz_fill_bots"))return;
 balanceUntil=gpGlobals->time+4.0f;
 // Refill before the ordinary RestartRound respawn pass, even with freezetime 0.
 // Bounded retries allow slots still in normal zombie cleanup to become reusable.
 for(int i=0;i<gpGlobals->maxClients;++i) {
  int before=UTIL_BotsInGame();CZLobby_BalanceBots();
  if(UTIL_BotsInGame()==before)break;
 }
 CZDiag_Log("phase=lan_round_balance bots=%d",UTIL_BotsInGame());
}
