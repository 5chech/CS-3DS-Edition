#define WALL_LIBRARY_DIR WALL_DIR "library/"
enum { WALL_FIRST_IMPORT = 6, WALL_MAX_ID = 101, WALL_PAGE_SIZE = 6, WALL_PAGE_TABS = 8 };
static const int wallPresets[] = {4,1,2,0,3};
static const char *const wallPresetTitles[] = {"3DS Edition","Classic gold","Blurred Logo","CT Squad","Phoenix"};
static int libraryIds[WALL_MAX_ID+1], libraryCount, libraryLoaded, libraryPage;
static int wallSelected, wallRemove;
static int wallThumbCursor, wallGridDrawn;
static char wallTitles[WALL_PAGE_SIZE][48], libraryMessage[64];

static void LibraryPath(char *path, size_t size, int id, const char *extension)
{
    snprintf(path,size,WALL_LIBRARY_DIR "%03d.%s",id,extension);
}

static int IsPresetWallpaper(int id)
{
    return id>=0 && id<5;
}

static void ScanWallpaperLibrary(void)
{
    libraryCount = 0;
    char path[WALL_PATH];
    // A download ships only some of the preset pictures: list the ones on the card.
    for (unsigned i=0; i<sizeof(wallPresets)/sizeof(*wallPresets); ++i) {
        PresetPath(path,sizeof(path),wallPresets[i]);
        FILE *preset = fopen(path,"rb");
        if (!preset) continue;
        fclose(preset);
        libraryIds[libraryCount++] = wallPresets[i];
    }
    if (CustomWallpaperPath(path)) libraryIds[libraryCount++] = 5;
    unsigned char present[WALL_MAX_ID+1] = {0};
    DIR *dir = opendir(WALL_LIBRARY_DIR);
    if (dir) {
        struct dirent *entry;
        while ((entry=readdir(dir))) {
            const char *name = entry->d_name;
            if (strlen(name)!=7 || Q_stricmp(name+3,".bmp") ||
                name[0]<'0' || name[0]>'9' || name[1]<'0' || name[1]>'9' ||
                name[2]<'0' || name[2]>'9') continue;
            int id = atoi(name);
            if (id>=WALL_FIRST_IMPORT && id<=WALL_MAX_ID) present[id] = 1;
        }
        closedir(dir);
    }
    for (int id=WALL_FIRST_IMPORT; id<=WALL_MAX_ID; ++id)
        if (present[id]) libraryIds[libraryCount++] = id;
    if (libraryPage>libraryCount/WALL_PAGE_SIZE) libraryPage=libraryCount/WALL_PAGE_SIZE;
    libraryLoaded = 1;
}

static void LibraryTitle(int id, char *title, size_t size)
{
    for (unsigned i=0; i<sizeof(wallPresets)/sizeof(*wallPresets); ++i)
        if (wallPresets[i] == id) { snprintf(title,size,"%s",wallPresetTitles[i]); return; }
    if (id==5) { snprintf(title,size,"Custom image"); return; }
    char path[WALL_PATH];
    LibraryPath(path,sizeof(path),id,"txt");
    FILE *file = fopen(path,"rb");
    if (file) {
        size_t length = fread(title,1,size-1,file);
        fclose(file);
        title[length] = 0;
        for (size_t i=0;i<length;++i)
            if ((unsigned char)title[i]<32 || (unsigned char)title[i]>126) title[i]=' ';
        if (length) return;
    }
    snprintf(title,size,"Wallpaper %d",id-WALL_FIRST_IMPORT+1);
}

static int LibrarySlot(void)
{
    char path[WALL_PATH];
    /* Rescan after each import or removal so restarted sessions keep their files. */
    ScanWallpaperLibrary();
    if (mkdir(WALL_LIBRARY_DIR,0777) != 0) {
        struct stat status;
        if (stat(WALL_LIBRARY_DIR,&status)!=0 || !S_ISDIR(status.st_mode)) return -1;
    }
    for (int id=WALL_FIRST_IMPORT; id<=WALL_MAX_ID; ++id) {
        LibraryPath(path,sizeof(path),id,"bmp");
        struct stat info;
        if (stat(path,&info)!=0 && errno==ENOENT) return id;
    }
    return -1;
}

static int WriteLibraryFile(const char *path, const void *data, size_t size)
{
    char temporary[WALL_PATH];
    snprintf(temporary,sizeof(temporary),WALL_LIBRARY_DIR "pending.tmp");
    FILE *file = fopen(temporary,"wb");
    if (!file) return 0;
    int ok = fwrite(data,1,size,file)==size;
    if (fclose(file)!=0) ok=0;
    if (ok && rename(temporary,path)==0) return 1;
    remove(temporary);
    return 0;
}

static void SetLibraryTitle(int id, const char *title)
{
    char path[WALL_PATH];
    LibraryPath(path,sizeof(path),id,"txt");
    WriteLibraryFile(path,title,strlen(title));
}

static int SaveLocalWallpaper(const char *source, const char *title)
{
    uint16_t *pixels = malloc(WALL_W*WALL_H*sizeof(*pixels));
    int valid = pixels && ReadWallpaper(source,pixels,WALL_W,WALL_H,WALL_H);
    if (!valid) { free(pixels); return -1; }
    int slot = LibrarySlot();
    if (slot < 0) { free(pixels); return 0; }
    /* Save a screen-sized copy. The original can be moved or deleted independently. */
    unsigned char *bmp = calloc(1,54+WALL_W*WALL_H*3);
    if (!bmp) { free(pixels); return 0; }
    unsigned size = 54+WALL_W*WALL_H*3;
    bmp[0]='B'; bmp[1]='M';
    for (int i=0;i<4;++i) bmp[2+i]=(size>>(8*i))&255;
    bmp[10]=54; bmp[14]=40; bmp[18]=WALL_W&255; bmp[19]=WALL_W>>8;
    bmp[22]=WALL_H; bmp[26]=1; bmp[28]=24;
    for (int y=0;y<WALL_H;++y) for (int x=0;x<WALL_W;++x) {
        uint16_t rgb = pixels[x*WALL_H+y];
        unsigned char *bgr=bmp+54+(y*WALL_W+x)*3;
        bgr[0]=(rgb&31)*255/31;
        bgr[1]=((rgb>>5)&63)*255/63;
        bgr[2]=(rgb>>11)*255/31;
    }
    char path[WALL_PATH];
    LibraryPath(path,sizeof(path),slot,"bmp");
    int saved = WriteLibraryFile(path,bmp,size);
    free(bmp);
    free(pixels);
    if (!saved) return 0;
    SetLibraryTitle(slot,title);
    return slot;
}

static void ResetWallpaperGrid(void)
{
    wallFocus = wallThumbCursor = wallGridDrawn = 0;
    wallThumbMask = 0;
    memset(wallTitles,0,sizeof(wallTitles));
    dirty = 1;
}

/* Draw the grid before reading the SD card, then load one preview per frame. */
void CZUI_WallpaperFrame(void)
{
    UpdateFrame(wallTopEnabled && !wallKeyboard);
    if (!wallGridDrawn || page!=PAGE_WALLPAPER || gspIsPresentPending(GFX_BOTTOM)) return;
    if (!libraryLoaded) {
        ScanWallpaperLibrary();
        dirty=1;
        return;
    }
    int start=libraryPage*WALL_PAGE_SIZE;
    if (wallThumbCursor>=WALL_PAGE_SIZE || start+wallThumbCursor>=libraryCount) return;
    if (!wallThumbs) {
        wallThumbs=malloc(sizeof(*wallThumbs)*WALL_PAGE_SIZE);
        if (!wallThumbs) { wallThumbCursor=WALL_PAGE_SIZE; dirty=1; return; }
    }
    int cell=wallThumbCursor++;
    int id=libraryIds[start+cell];
    char path[WALL_PATH];
    LibraryTitle(id,wallTitles[cell],sizeof(wallTitles[cell]));
    if (WallpaperPath(path,sizeof(path),id) && ReadWallpaper(path,wallThumbs[cell],
        THUMB_W,THUMB_H,THUMB_H)) wallThumbMask |= 1u<<cell;
    dirty=1;
}
