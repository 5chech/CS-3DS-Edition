/* Experimental, disposable audio PAK generated from the player's local files. */
#define CZ_AUDIO_PAK "sdmc:/3ds/cz3ds/audio-cache-v2.pak"
#define CZ_AUDIO_OLD "sdmc:/3ds/cz3ds/audio-cache-v1.pak"
#define CZ_AUDIO_RESET "sdmc:/3ds/cz3ds/audio-cache-reset.flag"
#define CZ_AUDIO_TEMP "sdmc:/3ds/cz3ds/audio-cache-v2.tmp"
enum { CZ_AUDIO_FILES = 4096, CZ_AUDIO_MAX_WAV = 1024*1024 };
typedef struct {
    char name[56];
    u32 offset, size;
} CZAudioEntry;

static bool czAudioMounted;
const char *CZAudioCache_Path(void) { return czAudioMounted ? CZ_AUDIO_PAK : NULL; }

static bool CZAudio_Poll(void)
{
    hidScanInput();
    return aptMainLoop() && !(hidKeysHeld() & KEY_B);
}

static bool CZAudio_Collect(CZAudioEntry *entries, unsigned *count, const char *dir, unsigned depth)
{
    if (depth>12) return true;
    char full[160];
    snprintf(full,sizeof(full),CZ_RUNTIME_ROOT "/cstrike/%s",dir);
    DIR *stream=opendir(full);
    if (!stream) return false;
    struct dirent *item;
    bool ok=true;
    while ((item=readdir(stream))) {
        if (item->d_name[0]=='.') continue;
        if (!CZAudio_Poll()) { ok=false; break; }
        char rel[56];
        int len=snprintf(rel,sizeof(rel),"%s/%s",dir,item->d_name);
        if (len<0 || len>=(int)sizeof(rel)) continue;
        bool folder=item->d_type==DT_DIR;
        if (item->d_type==DT_UNKNOWN) {
            struct stat info;
            snprintf(full,sizeof(full),CZ_RUNTIME_ROOT "/cstrike/%s",rel);
            folder=stat(full,&info)==0 && S_ISDIR(info.st_mode);
        }
        if (folder) {
            if (!CZAudio_Collect(entries,count,rel,depth+1)) { ok=false; break; }
        } else if (len>4 && !strcasecmp(rel+len-4,".wav")) {
            if (*count==CZ_AUDIO_FILES) { ok=false; break; }
            memcpy(entries[(*count)++].name,rel,(size_t)len+1);
        }
    }
    closedir(stream);
    return ok;
}

static bool CZAudio_Build(void)
{
    unsigned count=0, written=0;
    CZAudioEntry *entries=calloc(CZ_AUDIO_FILES,sizeof(*entries));
    u8 *buffer=malloc(CZ_AUDIO_MAX_WAV);
    FILE *pack=NULL;
    bool success=false;
    u32 header[3]={0x4b434150,0,0};

    CZUI_AudioCacheProgress("Finding audio files",0);
    if (!entries || !buffer || !CZAudio_Collect(entries,&count,"sound",0) || !count) goto done;
    pack=fopen(CZ_AUDIO_TEMP,"wb");
    if (!pack || fwrite(header,sizeof(header),1,pack)!=1) goto done;
    unsigned shown=0;
    for (unsigned i=0;i<count;++i) {
        if (!CZAudio_Poll()) goto done;
        unsigned pct=(i+1)*100/count;
        if (pct!=shown) {
            shown=pct;
            CZUI_AudioCacheProgress("Packing audio",pct);
        }
        char full[160];
        snprintf(full,sizeof(full),CZ_RUNTIME_ROOT "/cstrike/%s",entries[i].name);
        FILE *input=fopen(full,"rb");
        if (!input) continue;
        size_t n=fread(buffer,1,CZ_AUDIO_MAX_WAV,input);
        bool complete=feof(input) && !ferror(input);
        fclose(input);
        if (!complete || !n) continue;
        long offset=ftell(pack);
        if (offset<12 || fwrite(buffer,1,n,pack)!=n) goto done;
        entries[written]=entries[i];
        entries[written].offset=(u32)offset;
        entries[written++].size=(u32)n;
    }
    long end=ftell(pack);
    if (end<12 || !written || fwrite(entries,sizeof(*entries),written,pack)!=written) goto done;
    header[1]=(u32)end;
    header[2]=written*sizeof(*entries);
    if (fseek(pack,0,SEEK_SET) || fwrite(header,sizeof(header),1,pack)!=1) goto done;
    if (fclose(pack)) { pack=NULL; goto done; }
    pack=NULL;
    success=rename(CZ_AUDIO_TEMP,CZ_AUDIO_PAK)==0;
    if (success) remove(CZ_AUDIO_OLD);

done:
    if (pack) fclose(pack);
    if (!success) remove(CZ_AUDIO_TEMP);
    free(entries);
    free(buffer);
    CZDiag_Log("phase=audio_cache_build success=%d entries=%u processed=%u",
        success,count,written);
    return success;
}

int CZAudioCache_RequestReset(void)
{
    FILE *marker=fopen(CZ_AUDIO_RESET,"wb");
    return marker && fclose(marker)==0;
}

static bool CZAudio_DeleteIfPresent(const char *path)
{
    return remove(path)==0 || errno==ENOENT;
}

void CZAudioCache_Prepare(void)
{
    czAudioMounted=false;
    if (readable(CZ_AUDIO_RESET)) {
        if (!CZAudio_DeleteIfPresent(CZ_AUDIO_PAK) || !CZAudio_DeleteIfPresent(CZ_AUDIO_OLD)) {
            CZDiag_Log("phase=audio_cache_reset_failed errno=%d",errno);
            return;
        }
        remove(CZ_AUDIO_RESET);
    }
    if (!CZDiag_UsesLooseSteamData() || !CZAudio_Poll()) return;
    czAudioMounted=readable(CZ_AUDIO_PAK) || CZAudio_Build();
    CZUI_AudioCacheProgress(NULL,0);
    CZDiag_Log("phase=audio_cache enabled=%d",czAudioMounted);
}

