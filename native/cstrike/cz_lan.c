#include "common.h"
#include "client.h"
#include "server.h"
#include "mathlib.h"
#include "cz_lan.h"
#include "cz_lan_build.h"
#include "cz_touch_ui.h"
#include "cz3ds_diag.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { netadr_t address; char text[32], map[32], identity[80]; } Peer;
static Peer peers[3];
static int peerCount, scanning, pendingJoin, retries;
static unsigned nonce;
static double deadline, nextSend;
static netadr_t target, approved;
static int hasApproved;
static char status[96] = "Same Wi-Fi network required";
static char hostAddress[32];
static void Status(const char *s) { snprintf(status,sizeof(status),"%s",s); CZUI_Refresh(); CZDiag_Log("phase=lan_status message=%s",status); }
const char *CZLAN_Status(void) { return status; }
const char *CZLAN_HostAddress(void) { return SV_Active() ? hostAddress : ""; }
const char *CZLAN_Identity(void) { return CZ_LAN_ID; }
int CZLAN_Compatible(const char *s) { return s && !strcmp(s,CZ_LAN_ID); }
int CZLAN_MapCount(void) { return sizeof(czMaps)/sizeof(czMaps[0]); }
const char *CZLAN_MapName(int i) { return i>=0 && i<CZLAN_MapCount() ? czMaps[i].name : ""; }
int CZLAN_MapBots(int i) { return i>=0 && i<CZLAN_MapCount() && czMaps[i].nav && FS_FileExists(va("maps/%s.nav",czMaps[i].name),true); }
int CZLAN_PeerCount(void) { return peerCount; }
const char *CZLAN_PeerMap(int i) { return i>=0 && i<peerCount ? peers[i].map : ""; }
const char *CZLAN_PeerAddress(int i) { return i>=0 && i<peerCount ? peers[i].text : ""; }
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
int CZLAN_Start(int map, int teamSize, int level, int wifi)
{
    if (map<0 || map>=CZLAN_MapCount() || teamSize<1 || teamSize>3 || level < -1 || level>3) return 0;
    if (wifi && !NET_CZEnable(1)) { Status("Wi-Fi unavailable. Check system connection."); return 0; }
    if (!wifi) NET_CZDisable();
    snprintf(hostAddress,sizeof(hostAddress),"%s",wifi ? NET_CZIP() : "");
    CZLAN_Cancel(); hasApproved=0;
    int bots = level>=0 && CZLAN_MapBots(map);
    char command[512];
    snprintf(command,sizeof(command),"%smenu_connectionprogress localserver;wait;wait;wait;"
        "deathmatch 1;coop 0;sv_lan 1;maxplayers %d;set cz_lan_match %d;set cz_fill_bots %d;"
        "set cz_bot_count %d;set cz_bot_level %d;set cz_bot_match %d;bot_quota 0;"
        "sv_allowdownload 0;sv_allowupload 0;cl_allowdownload 0;latch;map %s\n",
        SV_Active() ? "endgame;" : "",teamSize*2,wifi,bots,teamSize*2-1,level<0 ? 0 : level,bots,czMaps[map].name);
    CZDiag_Log("phase=match_setup wifi=%d map=%s slots=%d bots=%d difficulty=%d",wifi,czMaps[map].name,teamSize*2,bots,level);
    Cbuf_AddText(command); return 1;
}
static void SendProbe(netadr_t address)
{
    CZDiag_Log("phase=lan_probe nonce=%u target=%s",nonce,NET_AdrToString(address));
    Netchan_OutOfBandPrint(NS_CLIENT,address,"cz_probe %u\n",nonce);
}
void CZLAN_Scan(void)
{
    peerCount=0; pendingJoin=0;
    if (!NET_CZEnable(0)) { scanning=0; Status("Wi-Fi unavailable. Check system connection."); return; }
    nonce=(unsigned)(host.realtime*1000)+nonce+1;
    scanning=1; retries=0; deadline=0; nextSend=0;
    Status("Searching for local games...");
}
void CZLAN_JoinAddress(const char *s)
{
    netadr_t address;
    if (!CZLAN_ParseAddress(s,&address)) { Status("Enter the host's four-part IP address."); return; }
    if (!NET_CZEnable(0)) { Status("Wi-Fi unavailable. Check system connection."); return; }
    target=address; nonce=(unsigned)(host.realtime*1000)+nonce+1;
    scanning=0; pendingJoin=1; hasApproved=0; retries=0;
    deadline=0; nextSend=0;
    Status("Checking host version and game data...");
}
void CZLAN_Join(int i)
{
    if (i<0 || i>=peerCount) return;
    if (!CZLAN_PeerCompatible(i)) { Status("Different build/data. Update both systems."); return; }
    char address[16]; snprintf(address,sizeof(address),"%u.%u.%u.%u",peers[i].address.ip[0],peers[i].address.ip[1],peers[i].address.ip[2],peers[i].address.ip[3]);
    CZLAN_JoinAddress(address);
}
void CZLAN_Tick(void)
{
    if (!scanning && !pendingJoin) return;
    if (!deadline) deadline=host.realtime+(pendingJoin ? 8 : 5);
    if (host.realtime>=deadline) {
        scanning=pendingJoin=0;
        Status(peerCount ? "Tap a game to join" : "No host found. Try Enter IP or Refresh."); return;
    }
    if (host.realtime<nextSend || retries>=4) return;
    nextSend=host.realtime+1; ++retries;
    if (pendingJoin) SendProbe(target);
    else { netadr_t broadcast={0}; broadcast.type=NA_BROADCAST; broadcast.port=BF_BigShort(27015); SendProbe(broadcast); }
}
int CZLAN_ServerPacket(netadr_t from)
{
    if (strcmp(Cmd_Argv(0),"cz_probe")) return 0;
    if (!Cvar_VariableInteger("cz_lan_match") || !SV_Active() || Cmd_Argc()!=2) return 1;
    static double nextReply;
    if (host.realtime<nextReply) return 1;
    nextReply=host.realtime+0.05;
    Netchan_OutOfBandPrint(NS_SERVER,from,"cz_offer %s %s %s\n",Cmd_Argv(1),CZ_LAN_ID,sv.name);
    return 1;
}
int CZLAN_ClientPacket(netadr_t from)
{
    if (strcmp(Cmd_Argv(0),"cz_offer")) return 0;
    if ((!scanning && !pendingJoin) || Cmd_Argc()!=4 || from.type!=NA_IP || from.port!=(word)BF_BigShort(27015)) return 1;
    if (strtoul(Cmd_Argv(1),NULL,10)!=nonce) return 1;
    const char *identity=Cmd_Argv(2), *map=Cmd_Argv(3);
    int known=0;
    for (int i=0;i<CZLAN_MapCount();++i) if (!strcmp(map,czMaps[i].name)) known=1;
    if (!known) return 1;
    if (pendingJoin) {
        if (!NET_CompareAdr(from,target)) return 1;
        pendingJoin=0;
        if (!CZLAN_Compatible(identity)) { Status("Different build/data. Update both systems."); CZDiag_Log("phase=lan_reject reason=version"); return 1; }
        approved=from; hasApproved=1;
        Status("Connecting...");
        Cbuf_AddText(va("%scl_allowdownload 0;connect %s\n",SV_Active() ? "endgame;wait;" : "",NET_AdrToString(from)));
        CZDiag_Log("phase=lan_preflight_ok map=%s",map);
        return 1;
    }
    int i=0;
    while (i<peerCount && !NET_CompareAdr(peers[i].address,from)) ++i;
    if (i==peerCount) { if (peerCount==3) return 1; ++peerCount; }
    peers[i].address=from;
    snprintf(peers[i].text,sizeof(peers[i].text),"%s",NET_AdrToString(from));
    snprintf(peers[i].map,sizeof(peers[i].map),"%s",map);
    snprintf(peers[i].identity,sizeof(peers[i].identity),"%s",identity);
    Status("Tap a game to join"); return 1;
}
int CZLAN_Approved(netadr_t a) { return hasApproved && NET_CompareAdr(a,approved); }

void CZLAN_Host_f(void) {
 int map=-1; for(int i=0;i<CZLAN_MapCount();++i) if(!strcmp(CZLAN_MapName(i),Cmd_Argv(1)))map=i;
 CZLAN_Start(map,atoi(Cmd_Argv(2)),atoi(Cmd_Argv(3)),1);
}
void CZLAN_Join_f(void) { CZLAN_JoinAddress(Cmd_Argv(1)); }
