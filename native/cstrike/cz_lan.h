#ifndef CZ_LAN_H
#define CZ_LAN_H
#include "netchan.h"
#ifdef __cplusplus
extern "C" {
#endif
int CZLAN_LobbyMessage(const char *name,int size,void *data);
int CZLAN_Waiting(void);
int CZLAN_IsHost(void);
int CZLAN_JoiningOpen(void);
int CZLAN_Ready(void);
int CZLAN_CanReady(void);
int CZLAN_CanStart(void);
int CZLAN_Humans(void);
int CZLAN_Readies(void);
int CZLAN_PlayerReady(int index);
int CZLAN_InMatch(void);
void CZLAN_ReadyToggle(void);
void CZLAN_StartReady(void);
void CZLAN_JoiningToggle(void);
void CZLAN_HostLeft(void);
void CZLAN_Leaving(void);
int NET_CZEnsureSockets(void);
void NET_CZReleaseIdleSockets(void);
int NET_CZEnable(int hosting);
void NET_CZDisable(void);
const char *NET_CZIP(void);
int NET_CZActive(void);
int NET_CZScanAddress(int index,netadr_t *address);
int CZLAN_Compatible(const char *identity);
const char *CZLAN_Identity(void);
int CZLAN_MapCount(void);
const char *CZLAN_MapName(int index);
int CZLAN_MapBots(int index);
enum { CZLAN_MAX_HUMANS = 12 };
int CZLAN_Start(int map, int teamSize, int difficulty, int wifi, int humanLimit);
void CZLAN_Scan(void);
void CZLAN_Host_f(void);
void CZLAN_Join_f(void);
void CZLAN_Join(int index);
void CZLAN_JoinAddress(const char *address);
void CZLAN_Cancel(void);
int CZLAN_ParseAddress(const char *text, netadr_t *address);
void CZLAN_Tick(void);
const char *CZNavBatchLabel(void);
const char *CZNavBatchStage(void);
void CZNavBatchCancel(void);
int CZUI_CanPrepareNavigation(void);
int CZLAN_ServerPacket(netadr_t from);
int CZLAN_ClientPacket(netadr_t from);
int CZLAN_Approved(netadr_t address);
int CZLAN_PeerCount(void);
const char *CZLAN_PeerMap(int index);
const char *CZLAN_PeerAddress(int index);
int CZLAN_PeerCompatible(int index);
int CZLAN_PeerOpen(int index);
void CZLAN_ClearLobby(void);
const char *CZLAN_Status(void);
const char *CZLAN_HostAddress(void);
#ifdef __cplusplus
}
#endif
#endif

double CZLAN_LoadBegin(void);
void CZLAN_LoadKeepalive(void);
void CZLAN_LoadEnd(double start);
