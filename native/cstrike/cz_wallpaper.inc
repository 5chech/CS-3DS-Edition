#include "cz_update_version.h"
/* Wallpaper files stay on the SD card. Only the current top image and picker
 * thumbnails are cached, and both caches are released before map loading. */
enum { WALL_W = 400, WALL_H = 218, WALL_DEFAULT = 4,
       THUMB_W = 94, THUMB_H = 62, FILE_ROWS = 6, WALL_PATH = 512 };
#define WALL_ROOT "sdmc:/"
#define WALL_DIR WALL_ROOT "3ds/cs3ds/"
#define WALL_CUSTOM_PATH WALL_DIR "wallpaper-path.txt"

static const char wallpaperCredits[] =
    "https://www.steamgriddb.com/grid/739456\n"
    "https://www.steamgriddb.com/grid/3045\n"
    "https://www.steamgriddb.com/grid/282375\n"
    "https://cdn.wallpapersafari.com/24/82/a6AIBj.jpg\n"
    "https://www.deviantart.com/betelgeuselcm/art/CS-1.6-menu-background-style-CSGO-T-Phoenix-Cnt.-968469790";
/* Reserved for the whole run. A late allocation can fail once a match has
 * filled the heap, which left the engine's desktop menu on the top screen. */
static uint16_t wallpaperStorage[WALL_W*240];
static uint16_t *wallpaperPixels;
static uint16_t (*wallThumbs)[THUMB_W*THUMB_H];
static unsigned wallThumbMask;
static int wallImage = -1, wallTopEnabled, wallTopPage = -1;
static int wallReturn, wallFocus, wallKeyboard;
static char wallFolder[WALL_PATH] = WALL_ROOT;
static char wallError[64];
static int wallFilePage, wallFileCount, wallFileMore;
static struct { char name[256]; int directory; } wallFiles[FILE_ROWS];

static int IsWallpaperPage(void)
{
    return page >= PAGE_WALLPAPER && page <= PAGE_WALL_HELP;
}

static unsigned WallLE(const unsigned char *s, int bytes)
{
    unsigned value = 0;
    for (int i = 0; i < bytes; ++i) value |= (unsigned)s[i] << (8*i);
    return value;
}

/* BMP rows can be read independently. Keep only one source row in memory. */
static int ReadWallpaperStream(FILE *file, uint16_t *out, int width, int height, int pitch)
{
    if (!file) return 0;
    if (width < 1 || width > WALL_W || height < 1 || pitch < height) { fclose(file); return 0; }
    unsigned char header[54];
    unsigned char *row = NULL;
    int ok = 0;
    if (fread(header, 1, sizeof(header), file) != sizeof(header) ||
        header[0] != 'B' || header[1] != 'M' || WallLE(header+14,4) < 40 ||
        WallLE(header+26,2) != 1 || WallLE(header+28,2) != 24 ||
        WallLE(header+30,4) != 0) goto done;
    unsigned offset = WallLE(header+10,4);
    unsigned w = WallLE(header+18,4);
    int signedHeight = (int)WallLE(header+22,4);
    if (w == 0 || w > 4096 || signedHeight < -4096 || signedHeight > 4096 ||
        signedHeight == 0 || offset < 54 || offset > 64*1024*1024) goto done;
    int h = abs(signedHeight);
    unsigned span = (w*3+3)&~3u;
    if (fseek(file, 0, SEEK_END) != 0 || ftell(file) < (long)(offset+span*h)) goto done;
    int cropW = w, cropH = h;
    if ((int)w*height > h*width) cropW = h*width/height;
    else cropH = w*height/width;
    if (!cropW) cropW = 1;
    if (!cropH) cropH = 1;
    // Walk the file forwards even for bottom-up BMPs. Read a bounded
    // group of rows at once to avoid an SD seek for each output row.
    unsigned blockRows = (64u * 1024) / span;
    // Sparse thumbnail samples should not pull in rows they will skip.
    if ((unsigned)(cropH/height) >= blockRows) blockRows = 1;
    row = malloc(blockRows * span);
    if (!row) {
        blockRows = 1;
        row = malloc(span);
    }
    if (!row) goto done;
    unsigned column[WALL_W];
    for (int x = 0; x < width; ++x)
        column[x] = 3 * ((w-cropW)/2 + x*cropW/width);
    int start = -1, end = -1;
    const int lastLine = signedHeight > 0 ? h-1-(h-cropH)/2
                                        : (h-cropH)/2 + (height-1)*cropH/height;
    for (int step = 0; step < height; ++step) {
        int y = signedHeight > 0 ? height-1-step : step;
        int line = (h-cropH)/2 + y*cropH/height;
        if (signedHeight > 0) line = h-1-line;
        if (line >= end) {
            start = line;
            unsigned count = lastLine-line+1;
            if (count > blockRows) count = blockRows;
            if (fseek(file, offset+span*line, SEEK_SET) != 0 ||
                fread(row, span, count, file) != count) goto done;
            end = start+count;
        }
        const unsigned char *pixels = row + span*(line-start);
        for (int x = 0; x < width; ++x) {
            const unsigned char *bgr = pixels+column[x];
            out[x*pitch+pitch-1-y] = RGB8_to_565(bgr[2],bgr[1],bgr[0]);
        }
    }
    ok = 1;
done:
    free(row);
    fclose(file);
    return ok;
}

static int ReadWallpaper(const char *path, uint16_t *out, int width, int height, int pitch)
{
    return ReadWallpaperStream(fopen(path,"rb"),out,width,height,pitch);
}

static void FreeWallpaper(void)
{
    free(wallThumbs);
    wallpaperPixels = NULL;
    wallThumbs = NULL;
    wallThumbMask = 0;
    wallImage = wallTopPage = -1;
}

static void PresetPath(char *out, size_t size, int index)
{
    snprintf(out,size,WALL_DIR "wallpapers/%d.bmp",index+1);
}

static int CustomWallpaperPath(char *out)
{
    FILE *file = fopen(WALL_CUSTOM_PATH,"rb");
    if (!file) return 0;
    size_t size = fread(out,1,WALL_PATH-1,file);
    int complete = feof(file);
    fclose(file);
    out[size] = 0;
    return complete && strncmp(out,WALL_ROOT,sizeof(WALL_ROOT)-1) == 0;
}

static int WallpaperPath(char *path, size_t size, int id)
{
    if (id==5) return CustomWallpaperPath(path);
    if (id<5) PresetPath(path,size,id);
    else snprintf(path,size,WALL_DIR "library/%03d.bmp",id);
    return 1;
}

static void LoadTopWallpaper(int index)
{
    char path[WALL_PATH];
    wallpaperPixels = wallpaperStorage;
    wallImage = index;
    memset(wallpaperPixels,0,sizeof(wallpaperStorage));
    if (WallpaperPath(path,sizeof(path),index) && ReadWallpaper(path,wallpaperPixels,WALL_W,WALL_H,240)) return;
    PresetPath(path,sizeof(path),WALL_DEFAULT);
    if (ReadWallpaper(path,wallpaperPixels,WALL_W,WALL_H,240)) return;
    Rect(wallpaperPixels,0,0,WALL_W,WALL_H,INK);
    LargeLabel(wallpaperPixels,125,102,"COUNTER STRIKE",PAPER);
}

int CZUI_HasTopWallpaper(void)
{
    return wallTopEnabled && !gameplay;
}

void CZUI_TopMenu(int active)
{
    // Start was pressed: the old menu underneath must not come through before the load.
    if (!active && wallpaperPixels && loading[0] && UiWaitingToLoad()) return;
    wallTopEnabled = active;
    if (!active) wallTopPage = -1;
}

/* The buttons named on the black bar, as white shapes with black letters. */
enum { HINT_DPAD, HINT_A, HINT_B, HINT_X, HINT_LR, HINT_START, HINT_KINDS };
typedef struct { int icon; const char *label; } WallHintItem;

#include "cz_hint_keys.h"

// A button's picture onto the black bar.
static void HintKeyWide(uint16_t *p, int x, int y, int width, int height, const char *rows)
{
    for (int row=0;row<height;++row)
        for (int col=0;col<width;++col) {
            const char digit=rows[row*(width+1)+col];
            const int white=(digit<='9' ? digit-'0' : digit-'a'+10)*235/15;
            if (white) Rect(p,x+col,y+row,1,1,RGB8_to_565(white,white,white));
        }
}

static void HintKey(uint16_t *p, int x, int y, int size, const char *rows) { HintKeyWide(p,x,y,size,size,rows); }

static int HintIconWidth(int icon) { return icon==HINT_LR ? 24 : icon==HINT_START ? 36 : 13; }

static void HintIcon(uint16_t *p, int x, int icon)
{
    const int top=WALL_H+5;
    const uint16_t white = RGB8_to_565(235,235,235);
    if (icon==HINT_START) {	// a long key with its name in it
        Rect(p,x+1,top,34,13,white);
        Rect(p,x,top+1,36,11,white);
        Label(p,x+(36-TextWidth("START"))/2+1,top+3,34,"START",0);
    } else if (icon==HINT_DPAD) {
        Rect(p,x+4,top,5,13,white);
        Rect(p,x,top+4,13,5,white);
    } else if (icon==HINT_LR) {
        HintKey(p,x,top+1,11,hintKeyL[0]);
        HintKey(p,x+13,top+1,11,hintKeyR[0]);
    } else HintKey(p,x,top,13,icon==HINT_A ? hintKeyA[0] : icon==HINT_B ? hintKeyB[0] : hintKeyX[0]);
}

/* The hints side by side. Where the words do not all fit, the longest give up width first. */
/* The version, small and grey at the right of the black bar, in letters three by five so that it
   stays out of the way. Whatever else the bar holds is drawn over it. */
static int wallVersionRight=WALL_W-6;

static void WallVersion(uint16_t *p)
{
    static const char letters[]="0123456789.-abet";
    static const uint16_t shapes[]={	// rows of three, top row in the high bits
        0x7b6f,0x2c97,0x73e7,0x73cf,0x5bc9,0x79cf,0x79ef,0x7249,0x7bef,0x7bcf,
        0x0002,0x01c0,0x076f,0x49ae,0x0573,0x2e93};
    const char *text=CZ_RELEASE_VERSION;
    int x=wallVersionRight-4*(int)strlen(text)+1;
    for (;*text;++text,x+=4) {
        const char *found=strchr(letters,*text);
        if (!found) continue;
        for (int row=0;row<5;++row)
            for (int col=0;col<3;++col)
                if (shapes[found-letters] & (0x4000u>>(row*3+col))) Rect(p,x+col,WALL_H+9+row,1,1,RGB8_to_565(110,110,110));
    }
}

static void WallHints(uint16_t *p, const WallHintItem *items, int count)
{
    WallVersion(p);
    const uint16_t gray = RGB8_to_565(190,190,190);
    int words[HINT_KINDS], longest=0, room=WALL_W-12-(count-1)*11;
    for (int i=0;i<count;++i) {
        words[i]=TextWidth(items[i].label)-1;
        if (words[i]>longest) longest=words[i];
        room-=HintIconWidth(items[i].icon)+4;
    }
    for (;longest>16;--longest) {
        int wanted=0;
        for (int i=0;i<count;++i) wanted+=words[i]<longest ? words[i] : longest;
        if (wanted<=room) break;
    }
    int x=6;
    for (int i=0;i<count;++i) {
        const int width=words[i]<longest ? words[i] : longest;
        Rect(p,x-3,WALL_H,HintIconWidth(items[i].icon)+4+width+6,240-WALL_H,0);	// over the version
        HintIcon(p,x,items[i].icon);
        x+=HintIconWidth(items[i].icon)+4;
        FitLabel(p,x,WALL_H+8,width,items[i].label,gray);
        x+=width+11;
    }
}

static int WallpaperShoulderPageCount(void);

void CZUI_Quitting(void)
{
    const int left=12, top=191, width=376, height=34;
    const u64 start=osGetTime();
    int sweep;
    do {
        if (gspIsPresentPending(GFX_TOP)) gspWaitForEvent(GSPGPU_EVENT_VBlank0,false);
        if (gspIsPresentPending(GFX_TOP)) return;
        uint16_t *p=(uint16_t*)gfxGetFramebuffer(GFX_TOP,GFX_LEFT,NULL,NULL);
        if (!p) return;
        if (wallTopEnabled && wallpaperPixels) memcpy(p,wallpaperPixels,WALL_W*240*sizeof(*p));
        else Rect(p,0,0,WALL_W,240,INK);
        Rect(p,0,WALL_H,WALL_W,240-WALL_H,INK);
        sweep=CZCS_Animations() ? ToastEase(ToastProgress(osGetTime()-start,180)) : TOAST_UNIT;
        const int edge=width*sweep;
        const int visible=(edge+TOAST_UNIT-1)/TOAST_UNIT;
        if (visible) {
            Frame(p,left,top,visible,height,PANEL,BRASS,BRASS);
            if (visible>2) Rect(p,left+1,top+1,ToastMin(4,visible-2),height-2,AMBER);
            const int tail=ToastEase(ToastMin(TOAST_UNIT,6*(TOAST_UNIT-sweep)));
            for (int col=ToastMax(6,visible-4);col<visible && tail;++col) {
                const int coverage=ToastMax(0,ToastMin(TOAST_UNIT,3*tail+TOAST_UNIT-(edge-col*TOAST_UNIT)));
                const uint16_t under=col==visible-1 ? BRASS : PANEL;
                Rect(p,left+col,top+1,1,height-2,MixToastColor(under,AMBER,tail*coverage/TOAST_UNIT));
            }
            const char *label="Quitting game. Please wait.";
            const int room=visible-20;
            const int reveal=ToastEase(ToastMax(0,ToastMin(TOAST_UNIT,(room-TextWidthIn(label,WALL_W-60))*TOAST_UNIT/24)));
            if (reveal) Label(p,left+13,top+13,room,label,MixToastColor(PANEL,PAPER,reveal));
        }
        GSPGPU_FlushDataCache(p,WALL_W*240*sizeof(*p));
        gfxScreenSwapBuffers(GFX_TOP,false);
        gspWaitForEvent(GSPGPU_EVENT_VBlank0,false);
    } while (sweep<TOAST_UNIT);
}

int CZCL_Connecting(void);	// cl_view.c

static int loadingPictureUp;	// the top screen still shows the wallpaper a load left there

/* The picture left up by the load goes dark before the game takes the screen. */
static void FadeLoadingPicture(void)
{
    loadingPictureUp=0;
    if (!CZCS_Animations()) return;
    LoadTopWallpaper(CZCS_Wallpaper());	// let go for the load, read again for this
    if (!wallpaperPixels) return;
    const u64 start=osGetTime();
    int gone;
    do {
        while (gspIsPresentPending(GFX_TOP)) gspWaitForEvent(GSPGPU_EVENT_VBlank0,false);
        uint16_t *p=(uint16_t*)gfxGetFramebuffer(GFX_TOP,GFX_LEFT,NULL,NULL);
        if (!p) break;
        gone=(int)((osGetTime()-start)*TOAST_UNIT/350);
        if (gone>TOAST_UNIT) gone=TOAST_UNIT;
        memcpy(p,wallpaperPixels,WALL_W*240*sizeof(*p));
        Rect(p,0,WALL_H,WALL_W,240-WALL_H,0);
        Label(p,14,WALL_H+7,350,"Loading",RGB8_to_565(177,177,177));
        WallVersion(p);
        for (int i=0;i<WALL_W*240;++i) p[i]=MixToastColor(p[i],0,gone);
        GSPGPU_FlushDataCache(p,WALL_W*240*sizeof(*p));
        gfxScreenSwapBuffers(GFX_TOP,false);
        gspWaitForEvent(GSPGPU_EVENT_VBlank0,false);
    } while (gone<TOAST_UNIT);
    FreeWallpaper();
}

/* 1 means the top screen is dealt with, 0 leaves it to the engine. */
int CZUI_TopFrame(void)
{
    // While a map loads the engine would draw its own old menu: the picture already up stays.
    const int connecting=CZCL_Connecting();
    if (!ClosingGame()) CZLang_Set(CZCS_Language());
    // Start was pressed and the loading picture is up: the old menu underneath stays unseen.
    if (startShown && UiWaitingToLoad()) return 1;
    if (loading[0]) {
        // The picture stays until the match takes over: an early game frame would break its fade.
        if (!wallTopEnabled || !wallpaperPixels) return loadingPictureUp || connecting || UiWaitingToLoad();
        // One wait is not always enough, and giving up let the engine's menu through.
        while (gspIsPresentPending(GFX_TOP)) gspWaitForVBlank();
        uint16_t *p=(uint16_t*)gfxGetFramebuffer(GFX_TOP,GFX_LEFT,NULL,NULL);
        if (!p) return 0;
        memcpy(p,wallpaperPixels,WALL_W*240*sizeof(*p));
        Rect(p,0,WALL_H,WALL_W,240-WALL_H,0);
        Label(p,14,WALL_H+7,350,"Loading",RGB8_to_565(177,177,177));
        WallVersion(p);
        GSPGPU_FlushDataCache(p,WALL_W*240*sizeof(*p));
        gfxScreenSwapBuffers(GFX_TOP,false);
        wallTopPage=-1;
        startShown=UiWaitingToLoad();
        loadingPictureUp=1;
        return 1;
    }
    if (connecting) return 1;
    if (gameplay && loadingPictureUp) FadeLoadingPicture();
    loadingPictureUp=0;
    if (!wallTopEnabled || gameplay) { wallTopPage = -1; return 0; }
    int index = CZCS_Wallpaper();
    static unsigned drawnUpdate;
    static u64 drawnUpdateMotion;
    u64 updateMotion=wallKeyboard ? 0 : UpdateToastMotion();
    int tabHint=!wallKeyboard && ((page==PAGE_MAPS && FrontMapPageCount()>1) ||
        SettingsTabIndex()>=0 || page==PAGE_LANGUAGE || (page==PAGE_WELCOME && !welcomeStep) ||
        (page==PAGE_WALLPAPER && WallpaperShoulderPageCount()>1));
    static unsigned drawnWelcome;
    const unsigned welcomeStamp=WelcomeTopStamp();
    static int drawnTabHint;
    static unsigned drawnNameRevision;
    static int nameToastY=12;
    static double nameToastTime;
    const double now=host.realtime;
    if (nameToastQueued && !wallKeyboard) {
        nameToastQueued=0;
        nameToastUntil=now+4.0;
    }
    const int nameToast=!wallKeyboard && nameToastUntil>now;
    const double fadeElapsed=CZCS_Animations() ? now-namePreviewChanged : 1.0;
    const int previewOpen=NameEditorOpen();
    const int previewAlpha=previewOpen
        ? ToastEase((int)(TOAST_UNIT*bound(0.0,fadeElapsed/0.16,1.0)))
        : (page==PAGE_EXIT_APP || !nameRevision ? 0
            : ToastEase((int)(TOAST_UNIT*bound(0.0,1.0-fadeElapsed/0.16,1.0))));
    static int drawnPreviewAlpha;
    static int drewNameToast;
    if (wallImage==index && wallTopPage==page && drawnNameRevision==nameRevision && drawnPreviewAlpha==previewAlpha &&
        !nameToast && !drewNameToast && drawnTabHint==tabHint && drawnUpdate==updateRevision &&
        drawnUpdateMotion==updateMotion && drawnWelcome==welcomeStamp) return 1;
    if (wallImage != index) LoadTopWallpaper(index);
    if (!wallpaperPixels) return 0;
    /* A pending top flip still owns the back buffer. Retry next frame. */
    if (gspIsPresentPending(GFX_TOP)) return 1;
    uint16_t *p = (uint16_t*)gfxGetFramebuffer(GFX_TOP,GFX_LEFT,NULL,NULL);
    if (!p) return 0;
    // Part of the tour shows a picture of a game in place of the menu, with no black bar.
    const uint16_t *backdrop=WelcomeBackdrop();
    const uint16_t *background=backdrop ? backdrop : wallpaperPixels;
    memcpy(p,background,WALL_W*240*sizeof(*p));
    if (!backdrop) Rect(p,0,WALL_H,WALL_W,240-WALL_H,0);
    const char *updateAction=UpdateToastAction(updateMotion);
    if (backdrop) {
    } else if (wallKeyboard) {
        WallVersion(p);
        Label(p,14,WALL_H+7,350,"Touch keys to type",RGB8_to_565(177,177,177));
        // The keyboard over a match or menu closes with B; the name editor has its own buttons.
        if (!(nameEditing && page==PAGE_PLAYER_NAME)) {
            const WallHintItem hide={HINT_B,"Hide keys"};
            const int width=HintIconWidth(HINT_B)+4+TextWidth(hide.label)-1;
            Rect(p,WALL_W-11-width,WALL_H,width+11,240-WALL_H,0);
            HintIcon(p,WALL_W-8-width,HINT_B);
            Label(p,WALL_W-8-width+HintIconWidth(HINT_B)+4,WALL_H+8,TextWidth(hide.label),hide.label,RGB8_to_565(190,190,190));
        }
    } else {
        WallHintItem hints[HINT_KINDS];
        int count=0;
        if (page != PAGE_WALL_CREDITS) {
            if (!(page==PAGE_WELCOME && WelcomeTouring())) hints[count++]=(WallHintItem){HINT_DPAD,"Move"};
            hints[count++]=(WallHintItem){HINT_A,"Select"};
        }
        if (page != PAGE_MAIN && (page != PAGE_WELCOME || welcomePackOnly || WelcomeCanGoBack())) hints[count++]=(WallHintItem){HINT_B,"Back"};
        if (tabHint) hints[count++]=(WallHintItem){HINT_LR,"Tabs"};
        if (updateAction) hints[count++]=(WallHintItem){HINT_X,updateAction};
        WallHints(p,hints,count);
    }
    drawnTabHint=tabHint;
    if (previewAlpha) {
        Frame(p,18,142,364,55,PANEL,BRASS,BRASS);
        Label(p,31,152,326,"PLAYER NAME",AMBER);
        if (nameDraft[0]) FitVerbatim(p,31,177,326,nameDraft,PAPER);
        else FitLabel(p,31,177,326,"Type your name",PAPER);
        if (previewAlpha<TOAST_UNIT) {
            for (int x=18;x<382;++x) for (int y=142;y<197;++y) {
                int pixel=x*240+239-y;
                p[pixel]=MixToastColor(wallpaperPixels[pixel],p[pixel],previewAlpha);
            }
        }
    }
    drawnPreviewAlpha=previewAlpha;
    DrawUpdateToast(p,background,updateMotion);
    if (WelcomeTouring() && page==PAGE_WELCOME) WelcomeTopBox(p,background);
    drawnWelcome=welcomeStamp;
    if (nameToast) {
        int target=12;
        if (updateMotion) {
            int longest=0;
            int lines=updateExpanded ? UpdateErrorLines(NULL,296,0,&longest) : 0;
            target=60+13*lines;
        }
        if (!drewNameToast || target>nameToastY) nameToastY=target;
        else if (!CZCS_Animations()) nameToastY=target;
        else if (target<nameToastY) {
            int step=(int)((now-nameToastTime)*430.0);
            if (step>0) nameToastY=ToastMax(target,nameToastY-step);
        }
        double remain=nameToastUntil-now;
        double progress=bound(0.0,(4.0-remain)/0.23,1.0);
        double finish=bound(0.0,remain/0.18,1.0);
        int full=ToastMax(206,ToastMax(TextWidth("Name set"),TextWidth("Change it under Settings"))+28);
        if (full>316) full=316;
        int width=CZCS_Animations() ? (int)(full*progress*(2.0-progress)*finish) : full;
        if (width>3) {
            Frame(p,12,nameToastY,width,34,PANEL,BRASS,BRASS);
            int fill=(int)(30*remain/4.0);
            Rect(p,14,nameToastY+32-fill,3,fill,AMBER);
            // Words appear once the notice has room for them, so they are never resized as it moves.
            if (width>=full*5/6) {
                if (TextWidthIn("Name set",full-28)<=width-14)
                    Label(p,24,nameToastY+8,full-28,"Name set",PAPER);
                if (TextWidthIn("Change it under Settings",full-28)<=width-14)
                    Label(p,24,nameToastY+20,full-28,"Change it under Settings",DIM);
            }
        }
    }
    nameToastTime=now;
    drewNameToast=nameToast;
    drawnNameRevision=nameRevision;
    drawnUpdate=updateRevision;
    drawnUpdateMotion=updateMotion;
    GSPGPU_FlushDataCache(p,WALL_W*240*sizeof(*p));
    gfxScreenSwapBuffers(GFX_TOP,false);
    wallTopPage = page;
    return 1;
}

static int WallFilePath(char *out, size_t size, const char *name)
{
    int count = snprintf(out,size,"%s%s%s",wallFolder,
        strcmp(wallFolder,WALL_ROOT) == 0 ? "" : "/",name);
    return count >= 0 && (size_t)count < size;
}

static void ReadWallFolder(void)
{
    wallFileCount = wallFileMore = 0;
    wallError[0] = 0;
    DIR *dir = opendir(wallFolder);
    if (!dir) {
        snprintf(wallError,sizeof(wallError),"Folder could not be opened");
        return;
    }
    int skip = wallFilePage*FILE_ROWS;
    struct dirent *entry;
    while ((entry = readdir(dir))) {
        const char *name = entry->d_name;
        if (name[0] == '.' || strlen(name) >= sizeof(wallFiles[0].name)) continue;
        int folder = entry->d_type == DT_DIR;
        if (entry->d_type == DT_UNKNOWN) {
            struct stat info;
            char path[WALL_PATH];
            if (!WallFilePath(path,sizeof(path),name) || stat(path,&info) != 0) continue;
            folder = S_ISDIR(info.st_mode);
        }
        const char *ext = strrchr(name,'.');
        if (!folder && (!ext || Q_stricmp(ext,".bmp"))) continue;
        if (skip) { --skip; continue; }
        if (wallFileCount == FILE_ROWS) { wallFileMore = 1; break; }
        snprintf(wallFiles[wallFileCount].name,sizeof(wallFiles[0].name),"%s",name);
        wallFiles[wallFileCount++].directory = folder;
    }
    closedir(dir);
}

#include "cz_wallpaper_library.inc"

static int WallpaperShoulderPageCount(void)
{
    int total=libraryCount ? libraryCount : (int)(sizeof(wallPresets)/sizeof(*wallPresets));
    return (total+WALL_PAGE_SIZE-1)/WALL_PAGE_SIZE;
}

static void WallpaperPage(int next)
{
    wallFocus = 0;
    FrontPage(next);
}

static void OpenWallpaperPage(int next)
{
    wallReturn = page;
    if (next == PAGE_WALLPAPER) {
        libraryLoaded = libraryPage = 0;
        libraryMessage[0] = 0;
        ResetWallpaperGrid();
    }
    WallpaperPage(next);
}

static void WallpaperBack(void)
{
    switch (page) {
    case PAGE_WALL_HELP: WallpaperPage(PAGE_WALL_FILES); break;
    case PAGE_WALL_FILES:
        if (strcmp(wallFolder,WALL_ROOT)) {
            char *slash = strrchr(wallFolder,'/');
            if (slash == wallFolder+sizeof(WALL_ROOT)-2) slash[1] = 0;
            else *slash = 0;
            wallFilePage = wallFocus = 0;
            ReadWallFolder();
            dirty=1;
            return;
        }
        /* At the root, return to the library. */
        WallpaperPage(PAGE_WALLPAPER);
        ResetWallpaperGrid();
        break;
    case PAGE_WALL_DETAIL:
        if (wallRemove) { wallRemove=0; wallFocus=0; dirty=1; break; }
        WallpaperPage(PAGE_WALLPAPER);
        break;
    case PAGE_WALL_CREDITS:
        WallpaperPage(PAGE_WALLPAPER);
        ResetWallpaperGrid();
        break;
    default: WallpaperPage(wallReturn); break;
    }
}

enum { WALL_PICK, WALL_FILE, WALL_PREV, WALL_NEXT, WALL_CREDIT, WALL_BACK,
       WALL_BROWSE, WALL_TAB, WALL_TAB_GROUP, WALL_APPLY, WALL_REMOVE, WALL_DELETE, WALL_DISABLED, WALL_INACTIVE, WALL_HELP };
static int WallpaperCards(FrontCard *cards)
{
    int n=0;
#define WALL_CARD(x,y,w,h,action,value,label) cards[n++] = (FrontCard){x,y,w,h,action,value,-1,label}
    if (page==PAGE_WALLPAPER) {
        int current=libraryPage;
        int total=libraryCount ? libraryCount : (int)(sizeof(wallPresets)/sizeof(*wallPresets));
        int start=current*WALL_PAGE_SIZE;
        for (int i=0;i<WALL_PAGE_SIZE;++i) {
            int installed=start+i<total;
            int action=installed ? (libraryLoaded ? WALL_PICK : WALL_DISABLED) : WALL_BROWSE;
            WALL_CARD(12+100*(i%3),40+82*(i/3),96,78,action,start+i,
                installed ? wallTitles[i] : "Add from SD");
        }
        WALL_CARD(12,210,56,24,WALL_CREDIT,0,"Credits");
        /* A full page leaves an empty page available for the next import. */
        int pages=total/WALL_PAGE_SIZE+1;
        int group=(current/WALL_PAGE_TABS)*WALL_PAGE_TABS;
        if (group) WALL_CARD(74,210,20,24,WALL_TAB_GROUP,group-1,"<");
        for (int i=0;i<WALL_PAGE_TABS && group+i<pages;++i)
            WALL_CARD((group ? 98 : 74)+i*23,210,20,24,WALL_TAB,group+i,NULL);
        if (group+WALL_PAGE_TABS<pages)
            WALL_CARD(286,210,22,24,WALL_TAB_GROUP,group+WALL_PAGE_TABS,">");
    } else if (page==PAGE_WALL_FILES) {
        WALL_CARD(210,4,46,24,WALL_HELP,0,"Help");
        for (int i=0;i<wallFileCount;++i)
            WALL_CARD(12,55+23*i,296,21,WALL_FILE,i,wallFiles[i].name);
        WALL_CARD(12,208,146,26,wallFilePage ? WALL_PREV : WALL_INACTIVE,0,"Up");
        WALL_CARD(162,208,146,26,wallFileMore ? WALL_NEXT : WALL_INACTIVE,0,"Down");
    } else if (page==PAGE_WALL_DETAIL) {
        if (wallRemove) {
            WALL_CARD(12,141,144,34,WALL_BACK,0,"Cancel");
            WALL_CARD(164,141,144,34,WALL_DELETE,0,"Remove");
        } else {
            WALL_CARD(12,141,296,34,WALL_APPLY,0,"Use wallpaper");
            if (!IsPresetWallpaper(wallSelected))
                WALL_CARD(12,180,296,34,WALL_REMOVE,0,"Remove from library");
        }
    }
    WALL_CARD(262,4,46,24,WALL_BACK,0,"Back");
#undef WALL_CARD
    return n;
}

static void WrappedWallpaperText(uint16_t *p, int x, int y, int width, const char *text, uint16_t color)
{
    text=CZLang_Text(text);
    while (*text && y < 227) {
        char line[200];
        int n=0;
        while (text[n] && text[n]!='\n' && n<(int)sizeof(line)-1) {
            line[n]=text[n]; line[n+1]=0;
            if (CZText_Measure(line,0)>width) break;
            ++n;
        }
        while (n && (text[n]&0xc0)==0x80) --n;
        line[n]=0;
        CZText_Draw(p,x,y,width,line,color,0);
        text+=n;
        if (*text=='\n') ++text;
        y+=13;
    }
}

static void DrawWallpaperPage(uint16_t *p)
{
    Rect(p,0,0,320,240,INK);
    int grid = page==PAGE_WALLPAPER;
    const char *heading = NULL;
    switch (page) {
    case PAGE_WALLPAPER: heading="WALLPAPER LIBRARY"; break;
    case PAGE_WALL_FILES: heading="ADD FROM SD"; break;
    case PAGE_WALL_HELP: heading="IMPORT HELP"; break;
    case PAGE_WALL_CREDITS: heading="IMAGE CREDITS"; break;
    case PAGE_WALL_DETAIL: heading=wallRemove ? "REMOVE WALLPAPER" : "WALLPAPER"; break;
    }
    if (heading) FrontHeader(p,heading,246);
    if (page==PAGE_WALL_FILES) {
        FitVerbatim(p,12,35,296,wallFolder+sizeof(WALL_ROOT)-2,DIM);
        if (!wallFileCount && !wallError[0]) Label(p,12,70,296,"No folders or BMP images",DIM);
        if (wallError[0]) FitLabel(p,12,195,296,wallError,DIM);
    } else if (page==PAGE_WALL_HELP) {
        Frame(p,12,44,296,82,PANEL,BRASS,BRASS);
        Label(p,22,55,276,"File format",AMBER);
        Label(p,22,73,276,"Uncompressed 24-bit BMP (.bmp)",PAPER);
        Label(p,22,93,276,"Up to 4096 x 4096 pixels",PAPER);
        Label(p,12,144,296,"Copy the BMP to your SD card, then select it.",DIM);
        Label(p,12,163,296,"The library saves a copy cropped to fit.",DIM);
    } else if (page==PAGE_WALL_CREDITS) {
        WrappedWallpaperText(p,12,43,296,wallpaperCredits,PAPER);
    } else if (page==PAGE_WALL_DETAIL) {
        char title[48];
        LibraryTitle(wallSelected,title,sizeof(title));
        FitLabel(p,12,59,296,title,PAPER);
        if (wallRemove) Label(p,12,91,296,"Remove this wallpaper from your library?",DIM);
        else if (libraryMessage[0]) FitLabel(p,12,91,296,libraryMessage,DIM);
    } else if (grid) {
        wallGridDrawn=1;
        if (libraryMessage[0]) FitLabel(p,12,201,296,libraryMessage,DIM);
    }

    FrontCard cards[22];
    int count=WallpaperCards(cards);
    int cell=0;
    for (int i=0;i<count;++i) {
        const FrontCard *c=&cards[i];
        int inactive=c->action==WALL_INACTIVE;
        int focused=frontFocusVisible && i==wallFocus && !inactive;
        uint16_t outline=inactive ? RGB8_to_565(81,81,76) : focused ? AMBER : BRASS;
        int active=c->action==WALL_TAB && c->value==libraryPage;
        uint16_t fill=inactive ? RGB8_to_565(39,39,36) : active ? RGB8_to_565(81,65,35) : PANEL;
        Frame(p,c->x,c->y,c->w,c->h,fill,outline,outline);
        if (c->action==WALL_PICK || c->action==WALL_DISABLED) {
            if (wallThumbMask & (1u<<cell)) {
                for (int x=0;x<THUMB_W;++x)
                    memcpy(p+(c->x+1+x)*240+240-(c->y+1+THUMB_H),wallThumbs[cell]+x*THUMB_H,THUMB_H*sizeof(*p));
            } else {
                const char *status = cell>=wallThumbCursor ?
                    "Loading..." : "No preview";
                FitLabel(p,c->x+9,c->y+27,c->w-18,status,DIM);
            }
            if (c->label && c->label[0]) FitLabel(p,c->x+5,c->y+65,c->w-10,c->label,PAPER);
            if (c->action==WALL_PICK && page==PAGE_WALLPAPER && libraryIds[c->value]==CZCS_Wallpaper())
                Rect(p,c->x+4,c->y+4,6,6,READY);
            ++cell;
            continue;
        }
        if (c->action==WALL_BROWSE) {
            int left=c->x+(c->w-TextWidthIn(c->label,c->w-6))/2;
            if (left<c->x+3) left=c->x+3;
            Label(p,left,c->y+(c->h-8)/2,c->x+c->w-left,c->label,focused ? PAPER : DIM);
            continue;
        }
        char number[8];
        const char *label=c->label;
        if (c->action==WALL_TAB) { snprintf(number,sizeof(number),"%d",c->value+1); label=number; }
        int y=c->y+(c->h-8)/2;
        if (c->action==WALL_FILE && wallFiles[c->value].directory) Label(p,c->x+7,y,19,"DIR",GOLD);
        int left=c->action==WALL_FILE ? 32 : (c->w-TextWidthIn(label,c->w-6))/2;
        if (left<3) left=3;
        uint16_t color=inactive ? DIM : focused || active || c->action==WALL_FILE ? PAPER : GOLD;
        FitLabel(p,c->x+left,y,c->w-left-3,label,color);
    }
}


static void OpenLocalWallpapers(void)
{
    snprintf(wallFolder,sizeof(wallFolder),WALL_ROOT);
    wallFilePage=0;
    ReadWallFolder();
    WallpaperPage(PAGE_WALL_FILES);
}

static int RemoveImportedWallpapers(void)
{
    ScanWallpaperLibrary();
    int ok=1;
    char path[WALL_PATH];
    for (int i=0; i<libraryCount; ++i) {
        int id=libraryIds[i];
        if (id<WALL_FIRST_IMPORT) continue;
        LibraryPath(path,sizeof(path),id,"bmp");
        if (remove(path)!=0 && errno!=ENOENT) { ok=0; continue; }
        LibraryPath(path,sizeof(path),id,"txt");
        if (remove(path)!=0 && errno!=ENOENT) ok=0;
    }
    if (remove(WALL_CUSTOM_PATH)!=0 && errno!=ENOENT) ok=0;
    libraryLoaded=0;
    libraryPage=0;
    ResetWallpaperGrid();
    FreeWallpaper();
    return ok;
}

static void ActivateWallpaper(const FrontCard *card)
{
    char path[WALL_PATH];
    int i=card->value;
    switch (card->action) {
    case WALL_BACK: WallpaperBack(); break;
    case WALL_BROWSE: OpenLocalWallpapers(); break;
    case WALL_HELP: WallpaperPage(PAGE_WALL_HELP); break;
    case WALL_PICK:
        wallSelected=libraryIds[i];
        wallRemove=0;
        libraryMessage[0]=0;
        WallpaperPage(PAGE_WALL_DETAIL);
        break;
    case WALL_APPLY:
        CZCS_SetWallpaper(wallSelected);
        wallImage=wallTopPage=-1;
        WallpaperBack();
        break;
    case WALL_REMOVE: wallRemove=1; wallFocus=0; break;
    case WALL_DELETE:
        if (wallSelected==5) snprintf(path,sizeof(path),WALL_CUSTOM_PATH);
        else LibraryPath(path,sizeof(path),wallSelected,"bmp");
        if (remove(path)!=0) {
            snprintf(libraryMessage,sizeof(libraryMessage),"Could not remove wallpaper");
            break;
        }
        if (wallSelected!=5) {
            LibraryPath(path,sizeof(path),wallSelected,"txt");
            remove(path);
        }
        if (CZCS_Wallpaper()==wallSelected) { CZCS_SetWallpaper(WALL_DEFAULT); wallImage=-1; }
        libraryLoaded=0;
        wallRemove=0;
        WallpaperBack();
        break;
    case WALL_TAB: case WALL_TAB_GROUP:
        libraryPage=i;
        ResetWallpaperGrid();
        break;
    case WALL_CREDIT: WallpaperPage(PAGE_WALL_CREDITS); break;
    case WALL_FILE:
        if (!WallFilePath(path,sizeof(path),wallFiles[i].name)) {
            snprintf(wallError,sizeof(wallError),"Path is too long");
            break;
        }
        if (wallFiles[i].directory) {
            snprintf(wallFolder,sizeof(wallFolder),"%s",path);
            wallFilePage=wallFocus=0;
            ReadWallFolder();
        } else {
            char title[48];
            const char *name=wallFiles[i].name;
            int len=strlen(name)-4;
            snprintf(title,sizeof(title),"%.*s",len,name);
            int imported=SaveLocalWallpaper(path,title);
            if (imported<=0) {
                snprintf(wallError,sizeof(wallError),"%s",imported<0 ?
                    "Choose a valid 24-bit BMP" : "Could not save to the wallpaper library");
                break;
            }
            libraryLoaded=0;
            snprintf(libraryMessage,sizeof(libraryMessage),"Added to wallpaper library");
            WallpaperPage(PAGE_WALLPAPER);
            ResetWallpaperGrid();
        }
        break;
    case WALL_PREV: case WALL_NEXT:
        wallFilePage+=card->action==WALL_NEXT ? 1 : -1;
        wallFocus=0;
        ReadWallFolder();
        break;
    }
    dirty=1;
}

static int WallpaperTouch(int x, int y)
{
    FrontCard cards[22];
    int count=WallpaperCards(cards);
    for (int i=0;i<count;++i) {
        const FrontCard *c=&cards[i];
        if (Hit(x,y,c->x,c->y,c->w,c->h)) {
            if (c->action!=WALL_DISABLED && c->action!=WALL_INACTIVE) {
                wallFocus=i;
                ActivateWallpaper(c);
            }
            break;
        }
    }
    return 1;
}

static unsigned WallpaperKeys(unsigned down)
{
    if (!IsWallpaperPage()) return 0;
    unsigned shoulders=down & (KEY_L|KEY_R);
    if (page==PAGE_WALLPAPER && shoulders) {
        int next=libraryPage+((shoulders==KEY_R)-(shoulders==KEY_L));
        if (next>=0 && next<WallpaperShoulderPageCount() && next!=libraryPage) {
            libraryPage=next;
            frontFocusVisible=1;
            ResetWallpaperGrid();
            dirty=1;
        }
        return shoulders;
    }
    unsigned keys=down & (KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_A|KEY_B);
    if (!keys) return 0;
    frontFocusVisible=1;
    dirty=1;
    FrontCard cards[22];
    int count=WallpaperCards(cards);
    if (wallFocus>=count || (cards[wallFocus].action==WALL_DISABLED || cards[wallFocus].action==WALL_INACTIVE)) {
        wallFocus=0;
        while ((cards[wallFocus].action==WALL_DISABLED || cards[wallFocus].action==WALL_INACTIVE)) ++wallFocus;
    }
    if (keys & KEY_B) WallpaperBack();
    else if (keys & KEY_A) ActivateWallpaper(&cards[wallFocus]);
    else {
        wallFocus=CardStep(cards,count,wallFocus,keys,WALL_DISABLED,WALL_INACTIVE);
    }
    return keys;
}

unsigned CZUI_OptionKeys(unsigned down)
{
    if (closingAt) return down & ~KEY_TOUCH;
    if (NameEditorOpen()) {
        if (down & KEY_B) NameKey(K_ESCAPE);
        return down & (KEY_A|KEY_B|KEY_X|KEY_Y|KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_L|KEY_R);
    }
    if (page==PAGE_WELCOME) return WelcomeKeys(down);
    unsigned updateKeys=UpdateKeys(down);
    if (updateKeys) return updateKeys;
    if (page==PAGE_REMATCH) {
        const unsigned keys=down & (KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_A|KEY_B);
        if (!keys) return 0;
        // The first press only shows the choice: A is also a button of the match.
        if (!frontFocusVisible) frontFocusVisible=1;
        else if (keys & KEY_A) RematchChoose(rematchHost && !rematchFocus);
        else if (keys & (KEY_DLEFT|KEY_DRIGHT)) rematchFocus=!rematchFocus;
        dirty=1;
        return keys;
    }
    if ((down & KEY_A) && CZUI_AutoBuy()) return KEY_A;
    if (page==PAGE_EXIT_APP) return CZUI_FrontKeys(down);
    if (page==PAGE_QUIT) {
        unsigned keys=down & (KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_A|KEY_B);
        if (!keys) return 0;
        frontFocusVisible=1;
        if (keys & KEY_B) CloseQuitDialog();
        else if (keys & KEY_A) CZUI_PanelTouch(160,72+54*quitFocus);
        else if (keys & KEY_DUP) quitFocus=(quitFocus+2)%3;
        else if (keys & KEY_DDOWN) quitFocus=(quitFocus+1)%3;
        dirty=1;
        return keys;
    }
    return IsHandheldSettings() ? SettingsKeys(down) : WallpaperKeys(down);
}
