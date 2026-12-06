// Uses the engine VFS so private PAK-contained resources work on the SD card.
void Localize_Free();
const char *Localize(const char *key) {
 if(!key)return "";
 size_t size=strlen(key);while(size && (key[size-1]=='\r' || key[size-1]=='\n'))--size;
 auto found=gTitlesTXT.find(string(key,size));
 return found==gTitlesTXT.end() ? key : found->second;
}
// Read a bounded quoted or bare token directly from UTF-16LE, without a second file buffer.
static bool CZToken(const unsigned char *data,int length,int &pos,char *out,size_t capacity) {
 auto unit=[&](int p)->unsigned{return p+1<length ? data[p]|(data[p+1]<<8) : 0;};
 for(;;) {
  while(pos+1<length && unit(pos)<=32)pos+=2;
  if(unit(pos)=='/' && unit(pos+2)=='/') {while(pos+1<length && unit(pos)!='\n')pos+=2;continue;}
  break;
 }
 if(pos+1>=length)return false;
 bool quote=unit(pos)=='"';if(quote)pos+=2;
 size_t used=0;bool fits=true;
 while(pos+1<length) {
  unsigned c=unit(pos);pos+=2;
  if(quote && c=='"')break;
  if(!quote && (c<=32 || c=='{' || c=='}')) {if(c>32 && used==0)out[used++]=(char)c;else if(c>32)pos-=2;break;}
  if(c=='\\' && quote && pos+1<length) {
   unsigned next=unit(pos);
   if(next=='n' || next=='r' || next=='t' || next=='"' || next=='\\') {pos+=2;c=next=='n'?'\n':next=='r'?'\r':next=='t'?'\t':next;}
  }
  unsigned char bytes[3];int count;
  if(c<128){bytes[0]=c;count=1;}
  else if(c<2048){bytes[0]=0xc0|(c>>6);bytes[1]=0x80|(c&63);count=2;}
  else {bytes[0]=0xe0|(c>>12);bytes[1]=0x80|((c>>6)&63);bytes[2]=0x80|(c&63);count=3;}
  if(used+count<capacity){for(int i=0;i<count;++i)out[used++]=bytes[i];}else fits=false;
 }
 out[used]=0;if(!fits)out[0]=0;return true;
}
void Localize_Init() {
 Localize_Free();int length=0;
 unsigned char *data=gEngfuncs.COM_LoadFile("resource/cstrike_english.txt",5,&length);
 if(!data)return;
 if(length<2 || length>512*1024 || (length&1) || data[0]!=255 || data[1]!=254) {
  gEngfuncs.COM_FreeFile(data);gEngfuncs.Con_Printf("CZ localization: unsupported resource\n");return;
 }
 int pos=2;char key[256],value[4096];size_t bytes=0;
 while(CZToken(data,length,pos,key,sizeof(key)) && gTitlesTXT.size()<2048) {
  if(strncmp(key,"Cstrike_",8))continue;
  if(!CZToken(data,length,pos,value,sizeof(value)))break;
  size_t n=strlen(value)+1;
  if(!value[0] || bytes+n>256*1024)continue;
  auto found=gTitlesTXT.find(key);if(found!=gTitlesTXT.end())continue;
  char *copy=new char[n];memcpy(copy,value,n);gTitlesTXT.emplace(key,copy);bytes+=n;
 }
 gEngfuncs.COM_FreeFile(data);
 gEngfuncs.Con_Printf("CZ localization: %u tokens, %u text bytes via VFS\n",(unsigned)gTitlesTXT.size(),(unsigned)bytes);
}
void Localize_Free() {for(auto &item:gTitlesTXT)delete[] item.second;gTitlesTXT.clear();}
