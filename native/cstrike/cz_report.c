#include <3ds.h>
#include <stdio.h>
#include <string.h>
#include "common.h"
#include "cz_report.h"
#include "cz_build_id.h"
#include "qrcodegen.h"

// Fixed RAM only while recording. Existing engine crash logs remain separate.
static char events[6][13], payload[224];
static int active, category, count, cursor;
static u64 begun, lastFrame, maxFrameGap;
static unsigned frames;
static uint8_t qr[qrcodegen_BUFFER_LEN_FOR_VERSION(10)];
static uint8_t scratch[qrcodegen_BUFFER_LEN_FOR_VERSION(10)];

void CZReport_Start(int selected)
{
    memset(events,0,sizeof(events));
    memset(qr,0,sizeof(qr));
    payload[0]=0; count=cursor=0;
    category=selected; begun=osGetTime();lastFrame=0;maxFrameGap=0;frames=0;active=1;
}
void CZReport_Cancel(void) { active=0; payload[0]=0; memset(qr,0,sizeof(qr)); }
int CZReport_Active(void) { return active; }
int CZReport_Count(void) { return count; }
int CZReport_Category(void) { return category; }
void CZReport_Frame(void){
    if(!active)return;
    u64 now=osGetTime();
    if(lastFrame && now>lastFrame && now-lastFrame>maxFrameGap)maxFrameGap=now-lastFrame;
    lastFrame=now;
    ++frames;
}
const uint8_t *CZReport_QR(void) { return qr[0] ? qr : NULL; }
const char *CZReport_Payload(void) { return payload; }

void CZReport_Event(const char *line)
{
    if(!active || !line)return;
    const char *phase=strstr(line,"phase=");
    if(!phase)return;
    phase+=6;
    char *out=events[cursor]; int i=0;
    // Only the phase token is retained. Names, paths and IPs never enter QR.
    while(i<12 && ((*phase>='a' && *phase<='z') || (*phase>='0' && *phase<='9') || *phase=='_'))out[i++]=*phase++;
    out[i]=0;
    if(!strcmp(out,"lan_status")){
        if(strstr(line,"did not respond"))strcpy(out,"lan_timeout");
        else if(strstr(line,"No games found"))strcpy(out,"lan_no_game");
        else if(strstr(line,"Connecting"))strcpy(out,"lan_connect");
        else if(strstr(line,"Checking host"))strcpy(out,"lan_check");
        else if(strstr(line,"Searching"))strcpy(out,"lan_search");
        else if(strstr(line,"Wi-Fi unavailable"))strcpy(out,"lan_no_wifi");
        else if(strstr(line,"Different build"))strcpy(out,"lan_version");
        else if(strstr(line,"closed joining"))strcpy(out,"lan_closed");
    }
    if(i){cursor=(cursor+1)%6;if(count<6)++count;}
}
void CZReport_Stop(void)
{
    if(!active)return;
    active=0;
    unsigned long long elapsed=(unsigned long long)((osGetTime()-begun)/1000);
    int used=snprintf(payload,sizeof(payload),"CZREPORT1|%s|C%d|D%llu|F%u|G%llu|M%lu|B%d|Y%d|E%d",
        CZ_ENGINE_BUILD_ID,category,elapsed,frames,
        (unsigned long long)maxFrameGap,(unsigned long)(linearSpaceFree()/1024),
        (int)(Cvar_VariableValue("gamma")*10+0.5f),(int)Cvar_VariableValue("r_fastsky"),count);
    for(int j=0;j<count && used>0 && used<(int)sizeof(payload)-30;++j){
        int index=(cursor-count+j+6)%6;
        used+=snprintf(payload+used,sizeof(payload)-used,"|%s",events[index]);
    }
    if(!qrcodegen_encodeText(payload,scratch,qr,qrcodegen_Ecc_MEDIUM,1,10,qrcodegen_Mask_AUTO,true)){
        snprintf(payload,sizeof(payload),"CZREPORT1|%s|C%d|D%llu|E%d",CZ_ENGINE_BUILD_ID,category,elapsed,count);
        qrcodegen_encodeText(payload,scratch,qr,qrcodegen_Ecc_LOW,1,10,qrcodegen_Mask_AUTO,false);
    }
}
