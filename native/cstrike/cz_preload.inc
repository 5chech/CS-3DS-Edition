/* Reads files ahead on a thread of its own. The game asks for a file, goes on, and takes it
   when FS_LoadFile wants that name. A file nobody has begun to read is read as before.
   What was read waits in one block of linear memory. Buffers of its own for every file, in
   among data that stays, left 10 MB of holes in the heap and the second map did not fit.
   libctru's stdio shares path buffers between threads, so this uses the file service itself. */

enum { PRE_FREE, PRE_ASKED, PRE_READING, PRE_DONE, PRE_FAILED, PRE_TAKEN, PRE_SLOTS = 48 };
#define PRE_CHUNK (512 * 1024)

typedef struct {
    int state;
    unsigned order;
    int isList, gamedir;
    u32 offset, length;     // length 0: the whole file
    void *data;
    char name[96], path[256];
} PreItem;

static PreItem preItem[PRE_SLOTS];
static Thread preThread;
static LightEvent preGo;
static int preQuit;
static u8 *preSpace;            // files wait here; lists are malloc'd and handed over
static u32 preSize, preWanted = 3 * 1024 * 1024;
static unsigned preOrder;
static FS_Archive preArchive;

extern unsigned long long CZLoose_HashName(const char *name);

static int PreMove(PreItem *item, int from, int to)
{
    return __atomic_compare_exchange_n(&item->state,&from,to,false,__ATOMIC_ACQ_REL,__ATOMIC_ACQUIRE);
}
static int PreState(const PreItem *item) { return __atomic_load_n(&item->state,__ATOMIC_ACQUIRE); }

/* The same names and marks as CZLoose_List. */
static int PreList(PreItem *item)
{
    Handle folder;
    char path[256];
    strcpy(path,item->path+5);
    const size_t end=strlen(path);
    if (end>1 && path[end-1]=='/') path[end-1]=0;
    if (R_FAILED(FSUSER_OpenDirectory(&folder,preArchive,fsMakePath(PATH_ASCII,path)))) return 0;
    FS_DirectoryEntry *entry=malloc(16*sizeof(*entry));
    u64 *names=NULL;
    u32 count=0, room=0, got=0;
    int ok=entry!=NULL;
    while (ok) {
        if (R_FAILED(FSDIR_Read(folder,&got,16,entry))) { ok=0; break; }
        if (!got) break;
        if (count+got>room) {
            room=room ? room*2 : 64;
            u64 *grown=realloc(names,room*sizeof(*names));
            if (!grown) { ok=0; break; }
            names=grown;
        }
        for (u32 i=0; i<got; ++i) {
            char name[800];
            const ssize_t size=utf16_to_utf8((u8 *)name,entry[i].name,sizeof(name)-1);
            if (size<0 || size>=(ssize_t)sizeof(name)) { ok=0; break; }
            name[size]=0;
            names[count++]=CZLoose_HashName(name) | !!(entry[i].attributes & FS_ATTRIBUTE_DIRECTORY);
        }
    }
    FSDIR_Close(folder);
    free(entry);
    if (!ok || !count) { free(names); return 0; } // empty or odd: the game lists it itself
    item->data=names;
    item->length=count;
    return 1;
}

/* Reading thread only. The game releases space by changing an item's state. */
static u8 *PreRoom(u32 length)
{
    for (u32 at=0; length<=preSize && at<=preSize-length;) {
        u32 next=at;
        for (int i=0; i<PRE_SLOTS; ++i) {
            const PreItem *item=&preItem[i];
            const int state=PreState(item);
            if (item->isList || !item->data || state==PRE_FREE || state==PRE_ASKED) continue;
            const u32 from=(u8 *)item->data-preSpace, to=from+((item->length+15) & ~15u);
            if (from<at+length && to>at && to>next) next=to;
        }
        if (next==at) return preSpace+at;
        at=next;
    }
    return NULL;
}

/* Opening takes longer than reading. A map's textures come from two or three packs in turn. */
static struct { Handle handle; unsigned used; char path[256]; } preFile[4];

static Handle PreOpen(const char *path)
{
    static unsigned uses;
    int oldest=0;
    for (int i=0; i<4; ++i) {
        if (preFile[i].handle && !strcmp(preFile[i].path,path)) { preFile[i].used=++uses; return preFile[i].handle; }
        if (!preFile[i].handle || (preFile[oldest].handle && preFile[i].used<preFile[oldest].used)) oldest=i;
    }
    if (preFile[oldest].handle) FSFILE_Close(preFile[oldest].handle);
    preFile[oldest].handle=0;
    Handle file;
    if (R_FAILED(FSUSER_OpenFile(&file,preArchive,fsMakePath(PATH_ASCII,path+5),FS_OPEN_READ,0))) return 0;
    strcpy(preFile[oldest].path,path);
    preFile[oldest].used=++uses;
    return preFile[oldest].handle=file;
}

/* 1 read, 0 failed, -1 no room for it yet. */
static int PreRead(PreItem *item)
{
    const Handle file=PreOpen(item->path);
    if (!file) return 0;
    if (!item->length) {
        u64 size=0;
        if (R_FAILED(FSFILE_GetSize(file,&size)) || !size || size>preSize) return 0;
        item->length=size;
    }
    if (item->length>preSize) return 0;
    u8 *data=PreRoom(item->length);
    if (!data) return -1;
    for (u32 at=0; at<item->length;) {
        const u32 want=item->length-at<PRE_CHUNK ? item->length-at : PRE_CHUNK;
        u32 got=0;
        if (R_FAILED(FSFILE_Read(file,&got,item->offset+at,data+at,want)) || got!=want) return 0;
        at+=got;
    }
    item->data=data;
    return 1;
}

/* Runs above the game, so the next read starts while the game is working. It only ever waits
   for the card, so it takes next to no time itself. */
static void PreThread(void *unused)
{
    (void)unused;
    while (!__atomic_load_n(&preQuit,__ATOMIC_ACQUIRE)) {
        PreItem *next=NULL;
        for (int i=0; i<PRE_SLOTS; ++i)
            if (PreState(&preItem[i])==PRE_ASKED && (!next || preItem[i].order<next->order)) next=&preItem[i];
        if (!next) { LightEvent_Wait(&preGo); continue; }
        if (!PreMove(next,PRE_ASKED,PRE_READING)) continue;
        const int ok=next->isList ? PreList(next) : PreRead(next);
        __atomic_store_n(&next->state,ok<0 ? PRE_ASKED : ok ? PRE_DONE : PRE_FAILED,__ATOMIC_RELEASE);
        if (ok<0) LightEvent_Wait(&preGo); // until something is released or asked for
    }
    for (int i=0; i<4; ++i) {
        if (preFile[i].handle) FSFILE_Close(preFile[i].handle);
        preFile[i].handle=0;
    }
}

static PreItem *PreFind(const char *name, int isList)
{
    for (int i=0; i<PRE_SLOTS; ++i)
        if (PreState(&preItem[i])!=PRE_FREE && PreState(&preItem[i])!=PRE_TAKEN && preItem[i].isList==isList && !strcasecmp(preItem[i].name,name)) return &preItem[i];
    return NULL;
}

/* How much may wait at once. Takes effect with the first file. */
void CZPre_Space(unsigned bytes) { preWanted=bytes; }

/* 1 when the file is on its way, 0 when there is no room yet, -1 when it cannot be read this
   way. A path without a drive starts at the data folder, the working directory. */
int CZPre_Ask(const char *name, const char *path, unsigned offset, unsigned length, int isList, int gamedir)
{
    char full[256];
    const int size=snprintf(full,sizeof(full),"%s%s",strchr(path,':') ? "" : CZ_RUNTIME_ROOT "/",path);
    if (size<0 || size>=(int)sizeof(full) || strncmp(full,"sdmc:/",6) || strlen(name)>=sizeof(preItem[0].name)) return -1;
    for (const char *p=full; *p; ++p) if (*p & 0x80) return -1;
    if (PreFind(name,isList)) return 1;
    for (int i=0; i<PRE_SLOTS; ++i) {
        PreItem *item=&preItem[i];
        if (PreState(item)!=PRE_FREE) continue;
        if (!preThread) {
            if (R_FAILED(FSUSER_OpenArchive(&preArchive,ARCHIVE_SDMC,fsMakePath(PATH_EMPTY,"")))) return -1;
            LightEvent_Init(&preGo,RESET_ONESHOT);
            preQuit=0;
            preThread=threadCreate(PreThread,NULL,16*1024,0x2F,0,false);
            if (!preThread) { FSUSER_CloseArchive(preArchive); return -1; }
        }
        if (!isList && !preSpace) {
            preSize=preWanted;
            preSpace=linearSpaceFree()<preSize+4*1024*1024 ? NULL : linearAlloc(preSize);
            if (!preSpace) return -1;
        }
        strcpy(item->name,name);
        strcpy(item->path,full);
        item->offset=offset;
        item->length=length;
        item->isList=isList;
        item->gamedir=gamedir;
        item->data=NULL;
        item->order=++preOrder;
        __atomic_store_n(&item->state,PRE_ASKED,__ATOMIC_RELEASE);
        LightEvent_Signal(&preGo);
        return 1;
    }
    return 0;
}

/* 0 unknown, 1 under way, 2 read, 3 failed */
int CZPre_Ready(const char *name, int isList)
{
    const PreItem *item=preThread ? PreFind(name,isList) : NULL;
    if (!item) return 0;
    const int state=PreState(item);
    return state==PRE_DONE ? 2 : state==PRE_FAILED ? 3 : 1;
}

void CZPre_End(void);

/* The data or NULL. The caller frees a list, and calls CZPre_Done after using a file. Waits
   only for a read that has begun. */
void *CZPre_Take(const char *name, int isList, int gamedironly, unsigned *length)
{
    // A map with unusually many textures needs the space itself.
    if (preThread && linearSpaceFree()<3*1024*1024) CZPre_End();
    PreItem *item=preThread ? PreFind(name,isList) : NULL;
    if (!item || (gamedironly && !item->gamedir) || PreMove(item,PRE_ASKED,PRE_FREE)) return NULL;
    while (PreState(item)==PRE_READING) svcSleepThread(500000);
    if (PreMove(item,PRE_ASKED,PRE_FREE)) return NULL; // there was no room
    void *data=PreState(item)==PRE_DONE ? item->data : NULL;
    *length=item->length;
    if (isList) item->data=NULL;
    __atomic_store_n(&item->state,data && !isList ? PRE_TAKEN : PRE_FREE,__ATOMIC_RELEASE);
    LightEvent_Signal(&preGo);
    return data;
}

void CZPre_Done(const void *data)
{
    for (int i=0; i<PRE_SLOTS; ++i)
        if (PreState(&preItem[i])==PRE_TAKEN && preItem[i].data==data) __atomic_store_n(&preItem[i].state,PRE_FREE,__ATOMIC_RELEASE);
    LightEvent_Signal(&preGo);
}

/* Ends the thread after the read it is on, and drops what nobody took. */
void CZPre_End(void)
{
    if (!preThread) return;
    for (int i=0; i<PRE_SLOTS; ++i) PreMove(&preItem[i],PRE_ASKED,PRE_FREE);
    __atomic_store_n(&preQuit,1,__ATOMIC_RELEASE);
    LightEvent_Signal(&preGo);
    threadJoin(preThread,U64_MAX);
    threadFree(preThread);
    preThread=NULL;
    FSUSER_CloseArchive(preArchive);
    if (preSpace) linearFree(preSpace);
    preSpace=NULL;
    preWanted=3*1024*1024;
    for (int i=0; i<PRE_SLOTS; ++i) {
        if (preItem[i].isList) free(preItem[i].data);
        preItem[i].data=NULL;
        preItem[i].state=PRE_FREE;
    }
}

/* The folders that starting the game looks into, in that order. They are listed while it works on
   something else. Those that nearly everything asks about are listed at once, in cz_names.inc. */
static void CZPre_StartLists(void)
{
    static const char *const folders[]={
        "valve/scripts/","cstrike/gfx/","cstrike/gfx/shell/","valve/gfx/","valve/gfx/shell/",
        "cstrike/resource/","valve/resource/","cstrike/media/","valve/media/","cstrike/sound/","valve/sound/"
    };
    for (unsigned i=0;i<sizeof(folders)/sizeof(folders[0]);++i) CZPre_Ask(folders[i],folders[i],0,0,1,0);
}
