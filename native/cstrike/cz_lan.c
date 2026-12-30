#include "common.h"
#include "client.h"
#include "server.h"
#include "mathlib.h"
#include "cz_lan.h"
#include "cz_lan_build.h"
#include "cz_touch_ui.h"
#include "cz_controls.h"
#include "cs3ds_diag.h"
#include "cz_memory_diag.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { netadr_t address; char text[32], map[32], identity[80]; int open; double seen; } Peer;
static Peer peers[3];
static int peerCount, scanning, pendingJoin, retries;
static unsigned nonce, previousNonce;
static double deadline, nextSend, nextSweep;
static int sweepIndex;
static netadr_t target, approved;
static int hasApproved;
static unsigned char lobby[18];
static int haveLobby, leaving;
static char status[96] = "Same Wi-Fi network required";
static char hostAddress[32];
static void Status(const char *s) { if(!strcmp(status,s))return; snprintf(status,sizeof(status),"%s",s); CZUI_Refresh(); CZDiag_Log("phase=lan_status message=%s",status); }
const char *CZLAN_Status(void) { return status; }
const char *CZLAN_HostAddress(void) { return SV_Active() ? hostAddress : ""; }
const char *CZLAN_Identity(void) { return CZ_LAN_ID; }
int CZLAN_Compatible(const char *s) { return s && !strcmp(s,CZ_LAN_ID); }
int CZLAN_MapCount(void) { return sizeof(czMaps)/sizeof(czMaps[0]); }
const char *CZLAN_MapName(int i) { return i>=0 && i<CZLAN_MapCount() ? czMaps[i].name : ""; }
int CZLAN_MapBots(int i)
{
    if (i < 0 || i >= CZLAN_MapCount()) return 0;
    file_t *nav = FS_Open(va("maps/%s.nav", czMaps[i].name), "rb", true);
    if (!nav) return 0;
    unsigned header[3];
    int valid = FS_Read(nav, header, sizeof(header)) == sizeof(header);
    FS_Close(nav);
    if (!valid || header[0] != 0xFEEDFACE || header[1] < 4 || header[1] > 5)
        return 0;
    return FS_FileSize(va("maps/%s.bsp", czMaps[i].name), false) == header[2];
}
int CZLAN_PeerCount(void) { return peerCount; }
const char *CZLAN_PeerMap(int i) { return i>=0 && i<peerCount ? peers[i].map : ""; }
const char *CZLAN_PeerAddress(int i) { return i>=0 && i<peerCount ? peers[i].text : ""; }
int CZLAN_PeerOpen(int i){return i>=0 && i<peerCount && peers[i].open;}
int CZLAN_PeerCompatible(int i) { return i>=0 && i<peerCount && CZLAN_Compatible(peers[i].identity); }
void CZLAN_Cancel(void) { scanning=pendingJoin=0; }
int CZLAN_ParseAddress(const char *s, netadr_t *a)
{
    unsigned parts[4]; const char *p=s;
    if (!s || !*s || strlen(s)>15) return 0;
    for (int i=0;i<4;++i) {
        unsigned v=0, digits=0;
        while (*p>='0' && *p<='9') { v=v*10+(*p++-'0'); if (++digits>3 || v>255) return 0; }
        if (!digits || (i<3 ? *p++!='.' : *p!=0)) return 0;
        parts[i]=v;
    }
    if (!parts[0] || parts[0]>=224 || parts[3]==255) return 0;
    memset(a,0,sizeof(*a)); a->type=NA_IP;
    for (int i=0;i<4;++i) a->ip[i]=parts[i];
    a->port=BF_BigShort(27015); return 1;
}
int CZLAN_Start(int map, int teamSize, int level, int wifi, int humanLimit)
{
    if (map<0 || map>=CZLAN_MapCount() || teamSize<1 || teamSize>5 || humanLimit<2 || humanLimit>CZLAN_MAX_HUMANS || level < -2 || level>3) return 0;
    if (wifi && !NET_CZEnable(1)) { Status("Wi-Fi unavailable. Check system connection."); return 0; }
    if (!wifi) NET_CZDisable();
    snprintf(hostAddress,sizeof(hostAddress),"%s",wifi ? NET_CZIP() : "");
    CZLAN_Cancel(); hasApproved=0;haveLobby=leaving=0;
    int bots = level!=-1 && CZLAN_MapBots(map);
    int slots=wifi && humanLimit>teamSize*2 ? humanLimit : teamSize*2;
    char command[512];
    snprintf(command,sizeof(command),"%smenu_connectionprogress localserver;wait;wait;wait;set cz_rules %d;"
        "deathmatch 1;coop 0;sv_lan 1;maxplayers %d;set cz_lan_match %d;set cz_fill_bots %d;set cz_human_limit %d;set cz_team_target %d;"
        "set cz_bot_count %d;set cz_bot_level %d;set cz_bot_match %d;set cz_neutral_bots %d;bot_quota 0;"
        "sv_allowdownload 0;sv_allowupload 0;cl_allowdownload 0;latch;map %s\n",
        SV_Active() ? "endgame;" : "",CZCS_MatchRules(),slots,wifi,bots,humanLimit,teamSize,teamSize*2-1,level<0 ? 0 : level,bots,level==-2,czMaps[map].name);
    CZDiag_Log("phase=match_setup wifi=%d map=%s slots=%d bots=%d difficulty=%d",wifi,czMaps[map].name,slots,bots,level);
    CZIO_Start();
    Cbuf_AddText(command); return 1;
}
static void SendProbe(netadr_t address)
{
    if(pendingJoin && retries<=4)CZDiag_Log("phase=lan_probe nonce=%u target=%s",nonce,NET_AdrToString(address));
    Netchan_OutOfBandPrint(NS_CLIENT,address,"cz_probe %u\n",nonce);
}
void CZLAN_Scan(void)
{
    peerCount=0; pendingJoin=0;
    if (!NET_CZEnable(0)) { scanning=0; Status("Wi-Fi unavailable. Check system connection."); return; }
    nonce=(unsigned)(host.realtime*1000)+nonce+1;
    scanning=1; retries=0; deadline=0; nextSend=nextSweep=0;sweepIndex=-1;
    Status("Searching for local games...");
}
void CZLAN_JoinAddress(const char *s)
{
    netadr_t address;
    if (!CZLAN_ParseAddress(s,&address)) { Status("Enter the host's four-part IP address."); return; }
    if (!NET_CZEnable(0)) { Status("Wi-Fi unavailable. Check system connection."); return; }
    target=address; haveLobby=leaving=0; nonce=(unsigned)(host.realtime*1000)+nonce+1;
    scanning=0; pendingJoin=1; hasApproved=0; retries=0;
    deadline=0; nextSend=0;
    Status("Checking host version and game data...");
}
void CZLAN_Join(int i)
{
    if (i<0 || i>=peerCount) return;
    if (!CZLAN_PeerCompatible(i)) { Status("Different build/data. Update both systems."); return; }
    if(!peers[i].open){Status("Host has closed joining.");return;}
    char address[16]; snprintf(address,sizeof(address),"%u.%u.%u.%u",peers[i].address.ip[0],peers[i].address.ip[1],peers[i].address.ip[2],peers[i].address.ip[3]);
    CZLAN_JoinAddress(address);
}
#include "cz_nav_batch.inc"

void CZLAN_Tick(void)
{
    if (CZNavBatchTick()) return;
    if (!scanning && !pendingJoin) return;
    if(scanning) {
        for(int i=0;i<peerCount;) {
            if(host.realtime-peers[i].seen>60) {memmove(&peers[i],&peers[i+1],(--peerCount-i)*sizeof(Peer));CZUI_Refresh();}
            else ++i;
        }
        if(CZCS_AutoJoin())for(int i=0;i<peerCount;++i)if(CZLAN_PeerCompatible(i) && CZLAN_PeerOpen(i)){CZLAN_Join(i);return;}
        if(sweepIndex>=0 && host.realtime>=nextSweep) {
            nextSweep=host.realtime+0.08;
            for(int n=0;n<8;++n) {
                netadr_t address;
                if(!NET_CZScanAddress(sweepIndex++,&address)){
                    sweepIndex=-1;
                    if(nextSend<host.realtime+0.5)nextSend=host.realtime+0.5;
                    break;
                }
                SendProbe(address);
            }
        }
        if(host.realtime<nextSend || sweepIndex>=0)return;
        nextSend=host.realtime+3; ++retries;
        if(!peerCount && retries>1)Status("No games found. Searching...");
        previousNonce=nonce;nonce++;sweepIndex=0;nextSweep=0;
        for(int i=0;i<peerCount;++i)SendProbe(peers[i].address);
        if(retries<=3)CZDiag_Log("phase=lan_scan cycle=%d fallback=local_subnet port=27015",retries);
        netadr_t broadcast={0};broadcast.type=NA_BROADCAST;broadcast.port=BF_BigShort(27015);SendProbe(broadcast);
        return;
    }
    if (!deadline) deadline=host.realtime+8;
    if(host.realtime>=deadline){pendingJoin=0;Status("Host did not respond. Try again.");return;}
    if(host.realtime<nextSend || retries>=4)return;
    nextSend=host.realtime+1;++retries;SendProbe(target);
}
int CZLAN_ServerPacket(netadr_t from)
{
    if (strcmp(Cmd_Argv(0),"cz_probe")) return 0;
    if (!Cvar_VariableInteger("cz_lan_match") || !SV_Active() || Cmd_Argc()!=2) return 1;
    static double nextReply;
    if (host.realtime<nextReply) return 1;
    nextReply=host.realtime+0.05;
    Netchan_OutOfBandPrint(NS_SERVER,from,"cz_offer %s %s %s %d\n",Cmd_Argv(1),CZ_LAN_ID,sv.name,Cvar_VariableInteger("cz_join_open"));
    return 1;
}
int CZLAN_ClientPacket(netadr_t from)
{
    if (strcmp(Cmd_Argv(0),"cz_offer")) return 0;
    if ((!scanning && !pendingJoin) || Cmd_Argc()!=5 || from.type!=NA_IP || from.port!=(word)BF_BigShort(27015)) return 1;
    unsigned replyNonce=strtoul(Cmd_Argv(1),NULL,10);
    if(replyNonce!=nonce && !(scanning && replyNonce==previousNonce))return 1;
    const char *identity=Cmd_Argv(2), *map=Cmd_Argv(3);
    int known=0;
    for (int i=0;i<CZLAN_MapCount();++i) if (!strcmp(map,czMaps[i].name)) known=1;
    if (!known) return 1;
    if (pendingJoin) {
        if (!NET_CompareAdr(from,target)) return 1;
        pendingJoin=0;
        if (!CZLAN_Compatible(identity)) { Status("Different build/data. Update both systems."); CZDiag_Log("phase=lan_reject reason=version"); return 1; }
        if(!atoi(Cmd_Argv(4))){Status("Host has closed joining.");return 1;}
        approved=from; hasApproved=1;
        Status("Connecting...");
        Cbuf_AddText(va("%scl_allowdownload 0;cl_updaterate 30;cl_cmdrate 30;ex_interp 0.1;connect %s\n",SV_Active() ? "endgame;wait;" : "",NET_AdrToString(from)));
        CZDiag_Log("phase=lan_preflight_ok map=%s",map);
        return 1;
    }
    int i=0;
    while (i<peerCount && !NET_CompareAdr(peers[i].address,from)) ++i;
    if (i==peerCount) { if (peerCount==3) return 1; ++peerCount; }
    peers[i].open=atoi(Cmd_Argv(4))!=0;peers[i].seen=host.realtime;
    peers[i].address=from;
    snprintf(peers[i].text,sizeof(peers[i].text),"%s",NET_AdrToString(from));
    snprintf(peers[i].map,sizeof(peers[i].map),"%s",map);
    snprintf(peers[i].identity,sizeof(peers[i].identity),"%s",identity);
    Status("Tap a game to join"); return 1;
}
int CZLAN_Approved(netadr_t a) { return hasApproved && NET_CompareAdr(a,approved); }

void CZLAN_Host_f(void) {
 int map=-1; for(int i=0;i<CZLAN_MapCount();++i) if(!strcmp(CZLAN_MapName(i),Cmd_Argv(1)))map=i;
 CZLAN_Start(map,atoi(Cmd_Argv(2)),atoi(Cmd_Argv(3)),1,CZCS_MaxPlayers());
}
void CZLAN_Join_f(void) { CZLAN_JoinAddress(Cmd_Argv(1)); }

int CZLAN_LobbyMessage(const char *name,int size,void *data) {
 if(size!=sizeof(lobby) || !data)return 0;
 const unsigned char *p=data;
 if(p[0]!=2 || p[1]>1 || p[2]>1 || p[3]>1 || p[4]>1 || p[5]>32 || p[6]>p[5] || p[7]>1 || p[16]>1 || p[17]>1)return 0;
 if(!haveLobby || memcmp(lobby,p,sizeof(lobby))){memcpy(lobby,p,sizeof(lobby));CZUI_Refresh();}
 haveLobby=1;return 1;
}
int CZLAN_InMatch(void){return haveLobby;}
int CZLAN_Waiting(void){return haveLobby && lobby[1];}
int CZLAN_IsHost(void){return haveLobby && lobby[3];}
int CZLAN_JoiningOpen(void){return haveLobby && lobby[2];}
int CZLAN_Ready(void){return haveLobby && lobby[4];}
int CZLAN_CanReady(void){return CZLAN_Waiting() && lobby[16];}
int CZLAN_CanStart(void){return CZLAN_Waiting() && lobby[3] && lobby[7];}
int CZLAN_Humans(void){return haveLobby ? lobby[5] : 0;}
int CZLAN_Readies(void){return haveLobby ? lobby[6] : 0;}
int CZLAN_PlayerReady(int index)
{
 if(!CZLAN_Waiting() || index<1 || index>32) return -1;
 unsigned byte=(index-1)/8, mask=1u<<((index-1)%8);
 return lobby[8+byte]&mask ? !!(lobby[12+byte]&mask) : -1;
}
int CZLAN_ShadowBoost(void)
{
 return haveLobby ? lobby[17] : Cvar_VariableInteger("cz_player_shadow_lift")!=0;
}
void CZLAN_ReadyToggle(void){if(CZLAN_CanReady())Cbuf_AddText("cmd cz_ready\n");}
void CZLAN_StartReady(void){if(CZLAN_CanStart())Cbuf_AddText("cmd cz_start\n");}
void CZLAN_JoiningToggle(void){if(CZLAN_IsHost())Cbuf_AddText("cmd cz_joining\n");}
void CZLAN_Leaving(void){leaving=1;}
void CZLAN_HostLeft(void){
 if(haveLobby && !lobby[3] && !leaving){CZDiag_Log("phase=lan_host_left");CZUI_Notice("The host ended the match.");}
 haveLobby=0;hasApproved=0;
}

void CZLAN_ClearLobby(void){haveLobby=0;}

int CZLAN_BotSlotAvailable(void) {
 for(int i=0;i<sv_maxclients->integer;++i)if(svs.clients[i].state==cs_free)return 1;
 return 0;
}
static double loadNext;
static int loadPackets;
void CZLAN_LoadKeepalive(void) {
 if(SV_Active() || cls.demoplayback || cls.state<ca_connected || NET_IsLocalAddress(cls.netchan.remote_address))return;
 double now=Sys_DoubleTime();if(now<loadNext)return;loadNext=now+0.5;
 byte nop=clc_nop;Netchan_Transmit(&cls.netchan,1,&nop);++loadPackets;
}
double CZLAN_LoadBegin(void){loadPackets=0;loadNext=0;CZLAN_LoadKeepalive();return Sys_DoubleTime();}
void CZLAN_LoadEnd(double start) {
 if(SV_Active() || cls.demoplayback || cls.state<ca_connected || NET_IsLocalAddress(cls.netchan.remote_address))return;
 double elapsed=Sys_DoubleTime()-start;
 // A synchronous local asset stall is not evidence of remote packet loss.
 if(elapsed>0)cls.netchan.last_received+=elapsed;
 CZLAN_LoadKeepalive();CZDiag_Log("phase=lan_load_complete seconds=%.3f keepalives=%d",elapsed,loadPackets);
}
