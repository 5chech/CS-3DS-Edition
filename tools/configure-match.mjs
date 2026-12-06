import fs from 'node:fs';import path from 'node:path';
export function configureMatch(root,edit) {
 const main='Xash3DS/engine/client/cl_main.c';
 for(const name of ['CL_PrepSound','CL_PrepVideo'])edit(main,'void '+name+'( void )\n{','void '+name+'( void )\n{\n double czLoadStart=CZLAN_LoadBegin();');
 edit(main,'cl.sound_index[i+1] = S_RegisterSound( cl.sound_precache[i+1] );','cl.sound_index[i+1] = S_RegisterSound( cl.sound_precache[i+1] );\n CZLAN_LoadKeepalive();');
 edit(main,'Mod_RegisterModel( mdlname, i+1 );','Mod_RegisterModel( mdlname, i+1 );\n CZLAN_LoadKeepalive();');
 edit(main,'cl.audio_prepped = true;','CZLAN_LoadEnd(czLoadStart);\n cl.audio_prepped = true;');
 edit(main,'cl.video_prepped = true;','CZLAN_LoadEnd(czLoadStart);\n cl.video_prepped = true;');
 const network='Xash3DS/engine/common/network.c';
 edit(network,'int NET_CZActive(void) { return !noip; }',String.raw`int NET_CZActive(void) { return !noip; }
 int NET_CZScanAddress(int index,netadr_t *address)
 {
  static unsigned local,mask;
  if(index==0) {
   struct in_addr ip,netmask;
   local=mask=0;
   if(!SOC_buffer || SOCU_GetIPInfo(&ip,&netmask,NULL))return 0;
   local=ntohl(ip.s_addr);mask=ntohl(netmask.s_addr);
   unsigned inverse=~mask;
   if(!local || !mask || (inverse&(inverse+1))) {local=mask=0;return 0;}
   // Bound larger subnets to this device's /24; broadcast remains enabled.
   mask|=0xffffff00u;
  }
  unsigned hosts=~mask;
  if(!local || index<0 || hosts<3 || (unsigned)index>=hosts-2)return 0;
  unsigned offset=(unsigned)index+1;
  if(offset>=(local&hosts))++offset;
  unsigned destination=(local&mask)|offset;
  memset(address,0,sizeof(*address));address->type=NA_IP;address->port=BF_BigShort(27015);
  for(int i=0;i<4;++i)address->ip[i]=(destination>>(24-8*i))&255;
  return 1;
 }
`);
 // Earlier checks already validate challenge, build and joining policy.
 edit('Xash3DS/engine/server/sv_client.c','\tif( !newcl )\n\t{\n\t\tNetchan_OutOfBandPrint( NS_SERVER, from, "%s\\nServer is full.\\n", errorpacket );',String.raw`
 if(!newcl && from.type!=NA_LOOPBACK && Cvar_VariableInteger("cz_lan_match") && Cvar_VariableInteger("cz_join_open")) {
  for(i=sv_maxclients->integer-1;i>0;--i) {
   cl=&svs.clients[i];
   if(cl->state>=cs_connected && cl->fakeclient) {
    SV_DropClient(cl);newcl=cl;
    CZDiag_Log("phase=lan_bot_slot_reclaimed slot=%d",i+1);break;
   }
  }
 }
 if( !newcl )
 {
  Netchan_OutOfBandPrint( NS_SERVER, from, "%s\nServer is full.\n", errorpacket );`);
 edit('regamelite/dlls/multiplay_gamerules.cpp','void CHalfLifeMultiplay::RestartRound()\n{','void CHalfLifeMultiplay::RestartRound()\n{\n CZLobby_Round();');
 edit('regamelite/dlls/bot/cs_bot_manager.cpp','void CCSBotManager::MaintainBotQuota()\n{','void CCSBotManager::MaintainBotQuota()\n{\n if(CZLobby_BalanceBots())return;');
 const game='Xash3DS/engine/client/cl_game.c';
 const file=path.join(root,game);let s=fs.readFileSync(file,'utf8');
 for(const name of ['CL_FillRGBA','CL_FillRGBABlend']) {
  let a=s.indexOf('void GAME_EXPORT '+name+'('),b=s.indexOf('\n}',a);
  if(a<0 || b<0)throw Error('HUD rectangle context');
  let body=s.slice(a,b);
  body=body.replace('SPR_AdjustSize( &x1, &y1, &w1, &h1 );',String.raw`SPR_AdjustSize( &x1, &y1, &w1, &h1 );
 if(width>0 && w1<1.0f){x1=floorf(x1+0.5f);w1=1.0f;}
 if(height>0 && h1<1.0f){y1=floorf(y1+0.5f);h1=1.0f;}`);
  s=s.slice(0,a)+body+s.slice(b);
 }
 fs.writeFileSync(file,s);
 const parser='csclient/cl_dll/vgui_parser.cpp';
 let p=fs.readFileSync(path.join(root,parser),'utf8');let a=p.indexOf('const char *Localize(');
 if(a<0)throw Error('Localization context');
 fs.writeFileSync(path.join(root,parser),p.slice(0,a)+'#include "cz_localization.inc"\n');
 fs.copyFileSync('native/cstrike/cz_localization.inc',path.join(root,'csclient/cl_dll/cz_localization.inc'));
 const text='csclient/cl_dll/hud/text_message.cpp';
 s=fs.readFileSync(path.join(root,text),'utf8');a=s.indexOf('char *CHudTextMessage::LocaliseTextString(');let b=s.indexOf('// As above',a);
 s=s.slice(0,a)+String.raw`char *CHudTextMessage::LocaliseTextString(const char *msg,char *dst,int size)
{
 if(!dst || size<=0)return dst;
 int used=0;
 while(msg && *msg && used<size-1) {
  if(*msg!='#'){dst[used++]=*msg++;continue;}
  const char *start=msg++;char key[256];int n=0;
  while((*msg>='A' && *msg<='Z') || (*msg>='a' && *msg<='z') || (*msg>='0' && *msg<='9') || *msg=='_') {
   if(n<255)key[n++]=*msg; ++msg;
  }
  key[n]=0;
  client_textmessage_t *entry=TextMessageGet(key);
  const char *value=entry && entry->pMessage ? entry->pMessage : NULL;
  if(value && value[0]=='#')value=Localize(value+1);
  if(!value){const char *localized=Localize(key);if(localized!=key)value=localized;}
  if(!value){msg=start+1;dst[used++]='#';continue;}
  while(*value && used<size-1)dst[used++]=*value++;
 }
 dst[used]=0;return dst;
}

`+s.slice(b);
 s=s.replace('return (char*)msg; // lookup failed, so return the original string','{const char *value=Localize(msg+1);return value!=msg+1 ? (char*)value : msg;}');
 s=s.replace('int s = strlen( str ) - 1;','if(!str || !*str)return;\n\tint s = strlen( str ) - 1;');
 for(let i=0;i<5;++i)s=s.replace('strncpy( szBuf['+i+'], '+(i===0?'msg_text':'sstr'+i)+', MAX_TEXTMSG_STRING )','strncpy( szBuf['+i+'], '+(i===0?'msg_text':'sstr'+i)+', MAX_TEXTMSG_STRING - 1 )');
 fs.writeFileSync(path.join(root,text),s);
}
