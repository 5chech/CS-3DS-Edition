/* Radio calls and voices used to come from the SD card in the middle of play, one slow
   frame for each. A thread reads them after the match has started; the game only hands
   over a buffer and collects it later. One file at a time. */
static struct
{
    Handle file;
    Thread thread;
    LightEvent go;
    void *buffer;
    u32 offset, length;
    int state; // 0 nothing asked, 1 reading, 2 read, 3 failed
    int quit;
} ahead;

static void AheadThread(void *unused)
{
    (void)unused;
    for (;;) {
        LightEvent_Wait(&ahead.go);
        if (__atomic_load_n(&ahead.quit,__ATOMIC_ACQUIRE)) return;
        u32 got=0;
        const Result result=FSFILE_Read(ahead.file,&got,ahead.offset,ahead.buffer,ahead.length);
        __atomic_store_n(&ahead.state,R_SUCCEEDED(result) && got==ahead.length ? 2 : 3,__ATOMIC_RELEASE);
    }
}

int CZAhead_Start(const char *path)
{
    if (ahead.thread) return 1;
    if (strncmp(path,"sdmc:",5)) return 0;
    if (R_FAILED(FSUSER_OpenFileDirectly(&ahead.file,ARCHIVE_SDMC,fsMakePath(PATH_EMPTY,""),fsMakePath(PATH_ASCII,path+5),FS_OPEN_READ,0))) return 0;
    LightEvent_Init(&ahead.go,RESET_ONESHOT);
    ahead.state=ahead.quit=0;
    ahead.thread=threadCreate(AheadThread,NULL,8*1024,0x36,0,false);
    if (!ahead.thread) { FSFILE_Close(ahead.file); return 0; }
    return 1;
}

void CZAhead_Read(void *buffer, unsigned offset, unsigned length)
{
    ahead.buffer=buffer;
    ahead.offset=offset;
    ahead.length=length;
    __atomic_store_n(&ahead.state,1,__ATOMIC_RELEASE);
    LightEvent_Signal(&ahead.go);
}

int CZAhead_State(void)
{
    return __atomic_load_n(&ahead.state,__ATOMIC_ACQUIRE);
}

/* Waits for the read that is under way, at most one file. */
void CZAhead_Stop(void)
{
    if (!ahead.thread) return;
    while (CZAhead_State()==1) svcSleepThread(1000000);
    __atomic_store_n(&ahead.quit,1,__ATOMIC_RELEASE);
    LightEvent_Signal(&ahead.go);
    threadJoin(ahead.thread,U64_MAX);
    threadFree(ahead.thread);
    ahead.thread=NULL;
    ahead.state=0;
    FSFILE_Close(ahead.file);
}
