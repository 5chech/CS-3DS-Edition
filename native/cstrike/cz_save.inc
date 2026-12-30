/* Saves settings files on a thread of its own. Saving config.cfg took 275 small writes and seven
   changes to its folder while a map loaded or a menu waited. The text is now put together in memory,
   and one that matches the file on the card is not written at all. Included by cs3ds_diag.c.
   libctru's stdio shares path buffers between threads, so this uses the file service itself. */

enum { SAVE_IDLE, SAVE_WAITING, SAVE_WRITING, SAVE_JOBS = 4 };

typedef struct {
    int state;
    int saved;              // the card holds this text
    char path[128];         // from the root of the card
    char *text;             // kept, to compare with the next one
    size_t size, room;
} SaveJob;

static SaveJob saveJob[SAVE_JOBS];
static Thread saveThread;
static LightEvent saveGo;
static int saveQuit;

static int SaveState(const SaveJob *job) { return __atomic_load_n(&job->state,__ATOMIC_ACQUIRE); }
static int SaveMove(SaveJob *job, int from, int to)
{
    return __atomic_compare_exchange_n(&job->state,&from,to,false,__ATOMIC_ACQ_REL,__ATOMIC_ACQUIRE);
}

/* The new file is complete on the card before the old one makes way for it. */
static int SaveWrite(const SaveJob *job)
{
    FS_Archive card;
    Handle file;
    char fresh[136], old[136];
    u32 done=0;
    int ok=0;
    snprintf(fresh,sizeof(fresh),"%s.new",job->path);
    snprintf(old,sizeof(old),"%s.bak",job->path);
    if (R_FAILED(FSUSER_OpenArchive(&card,ARCHIVE_SDMC,fsMakePath(PATH_EMPTY,"")))) return 0;
    if (R_SUCCEEDED(FSUSER_OpenFile(&file,card,fsMakePath(PATH_ASCII,fresh),FS_OPEN_WRITE|FS_OPEN_CREATE,0))) {
        ok=R_SUCCEEDED(FSFILE_SetSize(file,job->size)) &&
            R_SUCCEEDED(FSFILE_Write(file,&done,0,job->text,job->size,FS_WRITE_FLUSH|FS_WRITE_UPDATE_TIME)) && done==job->size;
        if (R_FAILED(FSFILE_Close(file))) ok=0;
    }
    if (ok) {
        FSUSER_DeleteFile(card,fsMakePath(PATH_ASCII,old));
        // fails when there is no file yet; otherwise it must not be in the way
        if (R_FAILED(FSUSER_RenameFile(card,fsMakePath(PATH_ASCII,job->path),card,fsMakePath(PATH_ASCII,old))))
            FSUSER_DeleteFile(card,fsMakePath(PATH_ASCII,job->path));
        ok=R_SUCCEEDED(FSUSER_RenameFile(card,fsMakePath(PATH_ASCII,fresh),card,fsMakePath(PATH_ASCII,job->path)));
    }
    FSUSER_CloseArchive(card);
    return ok;
}

static void SaveThread(void *unused)
{
    (void)unused;
    for (;;) {
        int worked=0;
        for (int i=0; i<SAVE_JOBS; ++i) {
            SaveJob *job=&saveJob[i];
            if (!SaveMove(job,SAVE_WAITING,SAVE_WRITING)) continue;
            job->saved=SaveWrite(job);
            __atomic_store_n(&job->state,SAVE_IDLE,__ATOMIC_RELEASE);
            worked=1;
        }
        if (worked) continue;
        if (__atomic_load_n(&saveQuit,__ATOMIC_ACQUIRE)) return;
        LightEvent_Wait(&saveGo);
    }
}

int CZSave_Busy(void)
{
    for (int i=0; i<SAVE_JOBS; ++i) if (SaveState(&saveJob[i])!=SAVE_IDLE) return 1;
    return 0;
}

/* Before reading a settings file, and before the game ends. */
void CZSave_Wait(void) { while (CZSave_Busy()) svcSleepThread(1000000); }

/* The job for this file, at rest, or NULL. A path without a drive starts at the data folder. */
static SaveJob *SaveFind(const char *path)
{
    char full[160];
    const int size=snprintf(full,sizeof(full),"%s%s",strchr(path,':') ? "" : CZ_RUNTIME_ROOT "/",path);
    if (size<0 || size>=(int)(sizeof(saveJob[0].path)+5) || strncmp(full,"sdmc:/",6)) return NULL;
    for (const char *p=full; *p; ++p) if (*p & 0x80) return NULL;
    for (int i=0; i<SAVE_JOBS; ++i) {
        SaveJob *job=&saveJob[i];
        if (job->path[0] && strcasecmp(job->path,full+5)) continue;
        if (!SaveMove(job,SAVE_WAITING,SAVE_IDLE)) while (SaveState(job)!=SAVE_IDLE) svcSleepThread(1000000);
        else job->saved=0; // it was not written yet, and is replaced
        strcpy(job->path,full+5);
        return job;
    }
    return NULL;
}

static int SaveKeep(SaveJob *job, const void *text, size_t size)
{
    if (size>job->room) {
        const size_t room=(size+4096) & ~(size_t)4095;
        char *grown=realloc(job->text,room);
        if (!grown) return 0;
        job->text=grown;
        job->room=room;
    }
    memcpy(job->text,text,size);
    job->size=size;
    return 1;
}

/* What the card holds, seen when the game read it. */
void CZSave_Loaded(const char *path, const void *text, size_t size)
{
    SaveJob *job=SaveFind(path);
    if (job) job->saved=SaveKeep(job,text,size);
}

/* 1 when the text is saved or on its way, 0 when the caller must write it. */
int CZSave_Put(const char *path, const void *text, size_t size)
{
    SaveJob *job=SaveFind(path);
    if (!job || !size) return 0;
    if (job->saved && job->size==size && !memcmp(job->text,text,size)) return 1;
    job->saved=0;
    if (!SaveKeep(job,text,size)) return 0;
    if (!saveThread) {
        LightEvent_Init(&saveGo,RESET_ONESHOT);
        saveQuit=0;
        saveThread=threadCreate(SaveThread,NULL,8*1024,0x2F,0,false);
        if (!saveThread) return job->saved=SaveWrite(job);
    }
    __atomic_store_n(&job->state,SAVE_WAITING,__ATOMIC_RELEASE);
    LightEvent_Signal(&saveGo);
    return 1;
}

void CZSave_End(void)
{
    if (!saveThread) return;
    CZSave_Wait();
    __atomic_store_n(&saveQuit,1,__ATOMIC_RELEASE);
    LightEvent_Signal(&saveGo);
    threadJoin(saveThread,U64_MAX);
    threadFree(saveThread);
    saveThread=NULL;
}
