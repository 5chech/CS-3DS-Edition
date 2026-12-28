/* Models and sprites gathered into one PAK, so a map load opens one file instead
 * of hundreds (about 76 ms each on the card). Built by cz_pack_build.inc from the
 * player's own files. Files in custom/ and downloaded/ are not packed and still
 * take priority. */
enum { CZ_MODEL_FILES = 2048 };

/* Files outside cstrike/models and cstrike/sprites that the game loads. Each is
 * taken from cstrike/ when present there, otherwise from valve/. */
static const char *const czExtraModelFiles[] = {
#include "cz_model_cache_files.inc"
};
enum { CZ_MODEL_EXTRAS = sizeof(czExtraModelFiles)/sizeof(czExtraModelFiles[0]) };

static bool czModelMounted;
const char *CZModelCache_Path(void) { return czModelMounted ? CZ_MODEL_PAK : NULL; }

static bool CZModel_InFolders(const char *name)
{
    return !strncmp(name,"models/",7) || !strncmp(name,"sprites/",8);
}

static bool CZModel_Wanted(const char *name, u64 size, bool valve)
{
    (void)size;
    if (valve) {
        for (unsigned i=0;i<CZ_MODEL_EXTRAS;++i)
            if (!strcasecmp(czExtraModelFiles[i],name)) return true;
        return false;
    }
    const size_t length=strlen(name);
    if (length<5) return false;
    const char *extension=name+length-4;
    return !strcasecmp(extension,".mdl") || !strcasecmp(extension,".spr") ||
        !strcasecmp(extension,".txt") || !strcasecmp(extension,".tga");
}

/* The few extras that live outside the listed folders. */
static bool CZModel_CollectText(CZPackList *list)
{
    for (unsigned i=0;i<CZ_MODEL_EXTRAS;++i) {
        const char *name=czExtraModelFiles[i];
        if (CZModel_InFolders(name)) continue;
        for (int valve=0;valve<2;++valve) {
            char full[160];
            struct stat info;
            snprintf(full,sizeof(full),CZ_RUNTIME_ROOT "/%s/%s",valve ? "valve" : "cstrike",name);
            if (stat(full,&info)) continue;
            if (!CZPack_Add(list,name,(u64)info.st_size,valve!=0)) return false;
            break;
        }
    }
    return true;
}

static bool CZModel_Build(void)
{
    CZPackList list;
    CZUI_ModelCacheProgress("Finding model files",0);
    const bool success=CZPack_Begin(&list,CZ_MODEL_FILES,CZModel_Wanted) &&
        CZPack_Collect(&list,"models",false,0) && CZPack_Collect(&list,"sprites",false,0) &&
        CZPack_Collect(&list,"models",true,0) && CZPack_Collect(&list,"sprites",true,0) &&
        CZModel_CollectText(&list) &&
        CZPack_Build(&list,CZ_MODEL_PAK,CZ_MODEL_PART,"Packing models",CZUI_ModelCacheProgress);
    CZPack_End(&list);
    if (success) for (unsigned i=0;i<sizeof(czOldPacks)/sizeof(czOldPacks[0]);++i) remove(czOldPacks[i]);
    return success;
}

void CZModelCache_Prepare(void)
{
    czModelMounted=false;
    if (!CZDiag_UsesLooseSteamData() || !CZPack_Poll()) return;
    czModelMounted=readable(CZ_MODEL_PAK) || (CZPacks_Wanted() && CZModel_Build());
    CZUI_ModelCacheProgress(NULL,0);
    // Both done, perhaps over two launches: nothing is left to ask for.
    if (czAudioMounted && czModelMounted && readable(CZ_PACK_WANTED)) remove(CZ_PACK_WANTED);
    CZDiag_Log("phase=model_cache enabled=%d",czModelMounted);
}

/* 0 while there is packing still to do. */
int CZPacks_Ready(void)
{
    return !CZDiag_UsesLooseSteamData() || (czAudioMounted && czModelMounted);
}

/* Asked for from the menu: makes the packs and mounts them while the game runs. */
int CZPacks_Make(void)
{
    extern void CZ_MountCaches(const char *audio, const char *models);
    if (CZPacks_Ready() || readable(CZ_AUDIO_RESET)) return CZPacks_Ready();
    FILE *wanted=fopen(CZ_PACK_WANTED,"wb");
    if (wanted) fclose(wanted);
    const bool hadAudio=czAudioMounted, hadModels=czModelMounted;
    czPackStop=false;
    if (!czAudioMounted) CZAudioCache_Prepare();
    if (!czModelMounted) CZModelCache_Prepare();
    CZ_MountCaches(!hadAudio && czAudioMounted ? CZ_AUDIO_PAK : NULL,
        !hadModels && czModelMounted ? CZ_MODEL_PAK : NULL);
    if (czAudioMounted && czModelMounted) remove(CZ_PACK_WANTED);
    return CZPacks_Ready();
}
