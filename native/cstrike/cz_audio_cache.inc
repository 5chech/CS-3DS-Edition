/* Disposable audio PAK generated from the player's local files. */
#include "cz_pack_build.inc"
#define CZ_AUDIO_PAK "sdmc:/3ds/cz3ds/audio-cache-v2.pak"
#define CZ_AUDIO_PART "sdmc:/3ds/cz3ds/audio-cache-v2.part"
#define CZ_AUDIO_RESET CZ_RUNTIME_ROOT "/cstrike/cz-pack-reset.flag"
/* Built by cz_model_cache.inc; cleared by the same reset request. */
#define CZ_MODEL_PAK "sdmc:/3ds/cz3ds/model-cache-v1.pak"
#define CZ_MODEL_PART "sdmc:/3ds/cz3ds/model-cache-v1.part"
/* Asked for on the welcome screens or in Settings: the packs are made, or carried on with, here. */
#define CZ_PACK_WANTED "sdmc:/3ds/cz3ds/cz-packs.flag"
enum { CZ_AUDIO_FILES = 4096, CZ_AUDIO_MAX_WAV = 1024*1024 };

/* Left by earlier versions, whose unfinished packs could not be continued. */
static const char *const czOldPacks[] = {
    "sdmc:/3ds/cz3ds/audio-cache-v1.pak", "sdmc:/3ds/cz3ds/audio-cache-v2.tmp",
    "sdmc:/3ds/cz3ds/model-cache-v1.tmp"
};

static bool czAudioMounted;
const char *CZAudioCache_Path(void) { return czAudioMounted ? CZ_AUDIO_PAK : NULL; }

static bool CZAudio_Wanted(const char *name, u64 size, bool valve)
{
    const size_t length=strlen(name);
    return !valve && size<CZ_AUDIO_MAX_WAV && length>4 && !strcasecmp(name+length-4,".wav");
}

static bool CZAudio_Build(void)
{
    CZPackList list;
    CZUI_AudioCacheProgress("Finding audio files",0);
    const bool success=CZPack_Begin(&list,CZ_AUDIO_FILES,CZAudio_Wanted) &&
        CZPack_Collect(&list,"sound",false,0) &&
        CZPack_Build(&list,CZ_AUDIO_PAK,CZ_AUDIO_PART,"Packing audio",CZUI_AudioCacheProgress);
    CZPack_End(&list);
    if (success) for (unsigned i=0;i<sizeof(czOldPacks)/sizeof(czOldPacks[0]);++i) remove(czOldPacks[i]);
    return success;
}

static bool CZPacks_Wanted(void)
{
    // Automated test runs make them as before.
    return readable(CZ_PACK_WANTED) || readable(CZ_AUDIO_PART) || readable(CZ_MODEL_PART) ||
        readable(CZ_RUNTIME_ROOT "/cstrike/cz-test-mode.flag");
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
        if (!CZAudio_DeleteIfPresent(CZ_AUDIO_PAK) || !CZAudio_DeleteIfPresent(CZ_AUDIO_PART) ||
            !CZAudio_DeleteIfPresent(CZ_MODEL_PAK) || !CZAudio_DeleteIfPresent(CZ_MODEL_PART) ||
            !CZAudio_DeleteIfPresent(CZ_PACK_WANTED)) {
            CZDiag_Log("phase=audio_cache_reset_failed errno=%d",errno);
            return;
        }
        remove(CZ_AUDIO_RESET);
    }
    if (!CZDiag_UsesLooseSteamData() || !CZPack_Poll()) return;
    czAudioMounted=readable(CZ_AUDIO_PAK) || (CZPacks_Wanted() && CZAudio_Build());
    CZUI_AudioCacheProgress(NULL,0);
    CZDiag_Log("phase=audio_cache enabled=%d",czAudioMounted);
}
