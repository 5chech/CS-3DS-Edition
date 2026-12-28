/* Builds a Quake PAK on the console from the player's own loose files, and picks
 * up where it stopped if the console is closed, crashes or runs out of power.
 *
 * The layout is fixed before copying: header, directory, then every file in name
 * order. The full size is reserved once and data is written in large blocks. The
 * header records how far the data is safely on the card after each block. */
#include <malloc.h>
#include <fcntl.h>
#include <unistd.h>

enum { CZ_PACK_BLOCK = 512*1024, CZ_PACK_DIRECTORY = 4096, CZ_PACK_BATCH = 32 };
#define CZ_PACK_IDENT 0x4b434150u  /* "PACK" */
#define CZ_PACK_RESUME 0x31535a43u /* "CZS1" */

typedef struct {
    char name[56];
    u32 offset, size;
} CZPackEntry;

typedef struct {
    CZPackEntry entry;
    bool valve;
} CZPackItem;

/* The first three fields are the PAK header. ident stays 0 until complete. */
typedef struct {
    u32 ident, directory, length;
    u32 resume, list, files, done, check;
} CZPackHeader;

typedef struct {
    CZPackItem *items;
    unsigned count, limit;
    FS_Archive card;
    bool (*wanted)(const char *name, u64 size, bool valve);
} CZPackList;

typedef struct {
    Handle file;
    CZPackHeader header;
    CZPackEntry *directory;
    bool directoryChanged;
    u8 *buffer;
    u32 fill;
    u64 writeMs;
} CZPackOutput;

/* "Finish later" on the screen, pressed. It holds until packing is asked for again. */
static bool czPackStop;
static bool CZPack_Poll(void)
{
    hidScanInput();
    if (hidKeysDown() & KEY_TOUCH) {
        touchPosition touch;
        hidTouchRead(&touch);
        if (CZUI_FinishLaterHit(touch.px,touch.py)) czPackStop=true;
    }
    return aptMainLoop() && !czPackStop;
}

static bool CZPack_Has(const CZPackList *list, const char *name)
{
    for (unsigned i=0;i<list->count;++i)
        if (!strcasecmp(list->items[i].entry.name,name)) return true;
    return false;
}

static bool CZPack_Add(CZPackList *list, const char *name, u64 size, bool valve)
{
    if (!size || size>0x7fffffff || strlen(name)>=sizeof(list->items[0].entry.name)) return true;
    if (list->count==list->limit) return false;
    CZPackItem *item=&list->items[list->count++];
    memset(item,0,sizeof(*item));
    strcpy(item->entry.name,name);
    item->entry.size=(u32)size;
    item->valve=valve;
    return true;
}

/* A folder listing already carries sizes, so no file is opened here. */
static bool CZPack_Collect(CZPackList *list, const char *dir, bool valve, unsigned depth)
{
    if (depth>8) return true;
    char full[192];
    snprintf(full,sizeof(full),"%s/%s/%s",CZ_RUNTIME_ROOT+5,valve ? "valve" : "cstrike",dir);
    Handle handle;
    if (R_FAILED(FSUSER_OpenDirectory(&handle,list->card,fsMakePath(PATH_ASCII,full)))) return true;
    FS_DirectoryEntry *batch=malloc(CZ_PACK_BATCH*sizeof(*batch));
    bool ok=batch!=NULL;
    u32 found=0;
    while (ok && R_SUCCEEDED(FSDIR_Read(handle,&found,CZ_PACK_BATCH,batch)) && found) {
        for (u32 i=0;ok && i<found;++i) {
            char leaf[56], name[128];
            unsigned n=0;
            while (n<sizeof(leaf)-1 && batch[i].name[n] && batch[i].name[n]<0x80) { leaf[n]=(char)batch[i].name[n]; ++n; }
            if (!n || batch[i].name[n] || leaf[0]=='.') continue;
            leaf[n]=0;
            snprintf(name,sizeof(name),"%s/%s",dir,leaf);
            if (batch[i].attributes & FS_ATTRIBUTE_DIRECTORY) {
                if (!valve && strlen(name)<sizeof(list->items[0].entry.name)) ok=CZPack_Collect(list,name,valve,depth+1);
            } else if (list->wanted(name,batch[i].fileSize,valve) && !(valve && CZPack_Has(list,name))) {
                ok=CZPack_Add(list,name,batch[i].fileSize,valve);
            }
        }
        if (ok) ok=CZPack_Poll();
    }
    free(batch);
    FSDIR_Close(handle);
    return ok;
}

static int CZPack_Order(const void *a, const void *b)
{
    return strcasecmp(((const CZPackItem*)a)->entry.name,((const CZPackItem*)b)->entry.name);
}

static u32 CZPack_Hash(u32 hash, const void *data, size_t size)
{
    const u8 *p=data;
    while (size--) hash=(hash^*p++)*16777619u;
    return hash;
}

static bool CZPack_WriteAt(Handle file, u32 offset, const void *data, u32 size)
{
    u32 written=0;
    return R_SUCCEEDED(FSFILE_Write(file,&written,offset,data,size,FS_WRITE_FLUSH)) && written==size;
}

static u32 CZPack_Check(const CZPackHeader *header)
{
    return CZPack_Hash(2166136261u,&header->resume,4*sizeof(u32));
}

/* Data first, then the record that says it is there. */
static bool CZPack_Save(CZPackOutput *out)
{
    const u64 started=osGetTime();
    bool ok=!out->fill || CZPack_WriteAt(out->file,out->header.done,out->buffer,out->fill);
    if (ok && out->directoryChanged) {
        ok=CZPack_WriteAt(out->file,CZ_PACK_DIRECTORY,out->directory,out->header.length);
        out->directoryChanged=!ok;
    }
    if (ok) {
        out->header.done+=out->fill;
        out->header.check=CZPack_Check(&out->header);
        ok=CZPack_WriteAt(out->file,0,&out->header,sizeof(out->header));
        out->fill=0;
    }
    out->writeMs+=osGetTime()-started;
    return ok;
}

static bool CZPack_Resume(CZPackOutput *out, const CZPackHeader *expected, u32 base, u32 total)
{
    CZPackHeader saved;
    u32 got=0;
    u64 size=0;
    if (R_FAILED(FSFILE_GetSize(out->file,&size)) || size!=total ||
        R_FAILED(FSFILE_Read(out->file,&got,0,&saved,sizeof(saved))) || got!=sizeof(saved) ||
        saved.resume!=CZ_PACK_RESUME || saved.check!=CZPack_Check(&saved) || saved.list!=expected->list ||
        saved.files!=expected->files || saved.done<base || saved.done>total) return false;
    /* The saved directory may have entries dropped because a file was unreadable. */
    if (R_FAILED(FSFILE_Read(out->file,&got,CZ_PACK_DIRECTORY,out->directory,expected->length)) ||
        got!=expected->length) return false;
    out->header.done=saved.done;
    return true;
}

/* Returns true once the finished PAK is in place. Stopping early keeps the part file. */
static bool CZPack_Build(CZPackList *list, const char *pak, const char *part, const char *label,
    void (*progress)(const char *message, unsigned percent))
{
    CZPackOutput out={0};
    const u64 started=osGetTime();
    u64 openMs=0, readMs=0, reserveMs=0;
    unsigned dropped=0, resumed=0;
    bool success=false, valid=false;
    if (!list->count) return false;
    qsort(list->items,list->count,sizeof(*list->items),CZPack_Order);

    const u32 length=list->count*sizeof(CZPackEntry);
    const u32 base=(CZ_PACK_DIRECTORY+length+4095)&~4095u;
    u64 total=base;
    u32 hash=2166136261u;
    for (unsigned i=0;i<list->count;++i) {
        list->items[i].entry.offset=(u32)total;
        total+=list->items[i].entry.size;
        hash=CZPack_Hash(hash,&list->items[i],sizeof(CZPackEntry)+1);
    }
    out.header=(CZPackHeader){0,CZ_PACK_DIRECTORY,length,CZ_PACK_RESUME,hash,list->count,base,0};
    out.directory=memalign(4096,length);
    out.buffer=memalign(4096,CZ_PACK_BLOCK);
    if (!out.directory || !out.buffer || total>0x7fffffff) goto done;

    const FS_Path path=fsMakePath(PATH_ASCII,part+5);
    if (R_SUCCEEDED(FSUSER_OpenFile(&out.file,list->card,path,FS_OPEN_READ|FS_OPEN_WRITE,0))) {
        valid=CZPack_Resume(&out,&out.header,base,(u32)total);
        if (!valid) { FSFILE_Close(out.file); out.file=0; FSUSER_DeleteFile(list->card,path); }
    }
    if (!valid) {
        const u64 at=osGetTime();
        for (unsigned i=0;i<list->count;++i) out.directory[i]=list->items[i].entry;
        if (R_FAILED(FSUSER_OpenFile(&out.file,list->card,path,FS_OPEN_READ|FS_OPEN_WRITE|FS_OPEN_CREATE,0))) {
            out.file=0;
            goto done;
        }
        out.directoryChanged=true;
        valid=R_SUCCEEDED(FSFILE_SetSize(out.file,total)) && CZPack_Save(&out);
        reserveMs=osGetTime()-at;
        if (!valid) goto done;
    }
    resumed=(unsigned)((u64)(out.header.done-base)*100/(total-base));

    unsigned shown=101;
    for (unsigned i=0;i<list->count;++i) {
        const CZPackItem *item=&list->items[i];
        u32 at=out.header.done+out.fill;
        const u32 end=item->entry.offset+item->entry.size;
        if (end<=at) continue;
        char full[192];
        snprintf(full,sizeof(full),CZ_RUNTIME_ROOT "/%s/%s",item->valve ? "valve" : "cstrike",item->entry.name);
        u64 tick=osGetTime();
        int input=open(full,O_RDONLY);
        openMs+=osGetTime()-tick;
        bool readableFile=input>=0 && lseek(input,at-item->entry.offset,SEEK_SET)>=0;
        while (at<end) {
            const u32 room=CZ_PACK_BLOCK-out.fill;
            const u32 want=end-at<room ? end-at : room;
            tick=osGetTime();
            if (readableFile && read(input,out.buffer+out.fill,want)!=(ssize_t)want) readableFile=false;
            readMs+=osGetTime()-tick;
            if (!readableFile) memset(out.buffer+out.fill,0,want);
            out.fill+=want;
            at+=want;
            if (!readableFile && out.directory[i].size) {
                /* Leave this one out; the game then uses the original file. */
                snprintf(out.directory[i].name,sizeof(out.directory[i].name),"unused/%u",i);
                out.directory[i].size=0;
                out.directoryChanged=true;
                ++dropped;
            }
            if (out.fill==CZ_PACK_BLOCK && !CZPack_Save(&out)) { if (input>=0) close(input); goto done; }
            const unsigned percent=(unsigned)((u64)(at-base)*100/(total-base));
            if (percent!=shown) progress(label,shown=percent);
            if (!CZPack_Poll()) { if (input>=0) close(input); CZPack_Save(&out); goto done; }
        }
        if (input>=0) close(input);
    }
    out.header.ident=CZ_PACK_IDENT;
    if (!CZPack_Save(&out)) goto done;
    FSFILE_Close(out.file);
    out.file=0;
    success=rename(part,pak)==0;

done:
    if (out.file) {
        FSFILE_Close(out.file);
        if (!valid) FSUSER_DeleteFile(list->card,path);
    }
    CZDiag_Log("phase=model_cache_build pak=%s success=%d files=%u dropped=%u kb=%lu resumed=%u saved=%lu ms=%lu reserve_ms=%lu open_ms=%lu read_ms=%lu write_ms=%lu",
        strrchr(pak,'/')+1,success,list->count,dropped,(unsigned long)(total/1024),resumed,
        (unsigned long)(total>base ? (u64)(out.header.done-base)*100/(total-base) : 0),
        (unsigned long)(osGetTime()-started),(unsigned long)reserveMs,(unsigned long)openMs,
        (unsigned long)readMs,(unsigned long)out.writeMs);
    free(out.directory);
    free(out.buffer);
    return success;
}

static bool CZPack_Begin(CZPackList *list, unsigned limit, bool (*wanted)(const char*,u64,bool))
{
    memset(list,0,sizeof(*list));
    list->limit=limit;
    list->wanted=wanted;
    list->items=malloc(limit*sizeof(*list->items));
    return list->items && R_SUCCEEDED(FSUSER_OpenArchive(&list->card,ARCHIVE_SDMC,fsMakePath(PATH_EMPTY,"")));
}

static void CZPack_End(CZPackList *list)
{
    if (list->card) FSUSER_CloseArchive(list->card);
    free(list->items);
    list->items=NULL;
}
