/* The first start without the player's Counter-Strike files: what is needed and where to read how.
   Runs before the engine, so it draws into the framebuffers itself. Holding L, R and Down, or
   entering Up Up Down Down Left Right Left Right B A, opens a debugging page that can try to start
   without the missing files. Included by cz_touch_ui.c. */
#define CZ_SETUP_GUIDE "https://github.com/5chech/CS-3DS-Edition"	// the README

#define CZ_HELP_PAGE "https://github.com/5chech/CS-3DS-Edition/discussions/categories/q-a"

enum { SETUP_MAIN, SETUP_QR, SETUP_HELP, SETUP_DEBUG, SETUP_HELP_QR };

static void DrawSetupBar(uint16_t *p, int view, const char *const *files, const char *const *states, int count)
{
    Rect(p,0,0,WALL_W,240,0);
    if (view==SETUP_DEBUG) {	// what was looked for, and what came of it
        Label(p,12,10,376,"Files looked for on the SD card (3ds/cs3ds/runtime)",PAPER);
        for (int i=0;i<count && i<9;++i) {
            const int y=32+19*i, good=!strncmp(states[i],"found",5);
            FitVerbatim(p,12,y,230,files[i],PAPER);
            FitVerbatim(p,250,y,138,states[i],good ? READY : NOT_READY);
        }
        Label(p,12,200,376,"Also written to 3ds/cs3ds/setup-debug.log",DIM);
    }
    WallHintItem hints[4];
    int n=0;
    if (view==SETUP_MAIN || view==SETUP_DEBUG) hints[n++]=(WallHintItem){HINT_DPAD,"Move"};
    if (view==SETUP_MAIN || view==SETUP_HELP || view==SETUP_DEBUG) hints[n++]=(WallHintItem){HINT_A,"Select"};
    if (view==SETUP_QR || view==SETUP_HELP_QR) hints[n++]=(WallHintItem){HINT_A,"Close QR"};
    if (view==SETUP_MAIN) hints[n++]=(WallHintItem){HINT_X,"Help"};
    if (view==SETUP_HELP || view==SETUP_DEBUG) hints[n++]=(WallHintItem){HINT_B,"Back"};
    // Quit keeps to the right-hand end, whatever else the bar holds; the version stands before it.
    const int width=HintIconWidth(HINT_START)+4+TextWidth("Quit")-1;
    wallVersionRight=WALL_W-8-width-10;
    WallHints(p,hints,n);
    wallVersionRight=WALL_W-6;
    HintIcon(p,WALL_W-8-width,HINT_START);
    Label(p,WALL_W-8-width+HintIconWidth(HINT_START)+4,WALL_H+8,TextWidth("Quit"),"Quit",RGB8_to_565(190,190,190));
}

static void SetupButton(uint16_t *p, int y, const char *text, int focused)
{
    Frame(p,12,y,296,30,PANEL,focused ? AMBER : BRASS,focused ? AMBER : BRASS);
    Label(p,(320-TextWidthIn(text,280))/2,y+11,280,text,PAPER);
}

static void SetupBackButton(uint16_t *p)
{
    Frame(p,252,4,56,24,PANEL,BRASS,BRASS);
    Label(p,252+(56-TextWidthIn("Back",48))/2,12,48,"Back",PAPER);
}

static void DrawSetup(uint16_t *p, const uint8_t *qr, const uint8_t *helpQr, int view, int focus, const char *missing)
{
    Rect(p,0,0,320,240,INK);
    if (view==SETUP_QR || view==SETUP_HELP_QR) {
        if (view==SETUP_HELP_QR) qr=helpQr;
        const int size=qrcodegen_getSize(qr);
        const int scale=196/(size+8), span=(size+8)*scale;
        const int x=(320-span)/2, y=(196-span)/2;
        Rect(p,x,y,span,span,0xffff);
        for (int row=0;row<size;++row)
            for (int col=0;col<size;++col)
                if (qrcodegen_getModule(qr,col,row))
                    Rect(p,x+(col+4)*scale,y+(row+4)*scale,scale,scale,0);
        if (view==SETUP_HELP_QR) {	// the longer address takes two lines; both without https://
            const char *const part[]={"github.com/5chech/CS-3DS-Edition","/discussions/categories/q-a"};
            for (int i=0;i<2;++i) Label(p,(320-TextWidthIn(part[i],308))/2,194+13*i,308,part[i],PAPER);
        } else {
            const char *url=CZ_SETUP_GUIDE+8;
            Label(p,(320-TextWidthIn(url,308))/2,204,308,url,PAPER);
        }
        const char *hint="Tap or press A to close";
        Label(p,(320-TextWidthIn(hint,308))/2,222,308,hint,DIM);
        return;
    }
    if (view==SETUP_HELP) {
        FrontHeader(p,"HELP",230);
        SetupBackButton(p);
        int y=CZText_Wrap(p,12,44,296,"Having problems installing?",PAPER)+6;
        y=CZText_Wrap(p,12,y,296,"First follow each step of the installation guide on the GitHub page, and check its frequently asked questions.",PAPER)+6;
        CZText_Wrap(p,12,y,296,"Tried all of that and still stuck? Ask for help in the project's discussions by scanning the QR code below.",PAPER);
        SetupButton(p,202,"Show QR code",1);
        return;
    }
    if (view==SETUP_DEBUG) {
        FrontHeader(p,"DEBUG",230);
        SetupBackButton(p);
        int y=CZText_Wrap(p,12,44,296,"For debugging only. Starting without these files will most likely crash or break the game.",NOT_READY)+8;
        y=CZText_Wrap(p,12,y,296,"Try to skip the missing files and load anyway? A detailed log is kept for this start.",PAPER)+6;
        if (missing) FitVerbatim(p,12,y,296,missing,NOT_READY);
        SetupButton(p,164,"Go back",focus==0);
        SetupButton(p,202,"Skip and try to load",focus==1);
        return;
    }
    FrontHeader(p,"SETUP",246);
    int y=CZText_Wrap(p,12,44,296,"Counter-Strike requires the original Counter-Strike 1.6 files. You can take them from a Steam copy, which often goes on sale for about \302\2431.60.",PAPER)+6;
    y=CZText_Wrap(p,12,y,296,"A Steam copy is recommended. Files from other sources can be used, but they may not work.",DIM)+6;
    CZText_Wrap(p,12,y,296,"Setup is quick and easy. Open the GitHub page by scanning the QR code below.",PAPER);
    if (missing) FitVerbatim(p,12,184,296,missing,NOT_READY);
    SetupButton(p,202,"Show QR code",1);
}

/* Until START is pressed or the console closes the program. True to start without the files. */
int CZUI_SetupScreen(const char *missing, const char *const *files, const char *const *states, int count)
{
    static uint8_t helpQr[qrcodegen_BUFFER_LEN_FOR_VERSION(6)], qr[qrcodegen_BUFFER_LEN_FOR_VERSION(6)], temp[qrcodegen_BUFFER_LEN_FOR_VERSION(6)];
    static const u32 code[]={KEY_UP,KEY_UP,KEY_DOWN,KEY_DOWN,KEY_LEFT,KEY_RIGHT,KEY_LEFT,KEY_RIGHT,KEY_B,KEY_A};
    if (!qrcodegen_encodeText(CZ_SETUP_GUIDE,temp,qr,qrcodegen_Ecc_MEDIUM,1,6,qrcodegen_Mask_AUTO,true)) return 0;
    if (!qrcodegen_encodeText(CZ_HELP_PAGE,temp,helpQr,qrcodegen_Ecc_MEDIUM,1,6,qrcodegen_Mask_AUTO,true)) return 0;
    gfxInit(GSP_RGB565_OES,GSP_RGB565_OES,false);
    int view=SETUP_MAIN, focus=0, draws=2, entered=0, skip=0;
    while (aptMainLoop() && !skip) {
        hidScanInput();
        u32 down=hidKeysDown();
        const u32 held=hidKeysHeld();
        if (down&KEY_START) break;
        int open=0;
        if (down) {
            if (down&code[entered]) ++entered;
            else entered=(down&KEY_UP) ? (entered==2 ? 2 : 1) : 0;
            if (entered==sizeof(code)/sizeof(code[0])) { entered=0; open=1; down=0; }
        }
        if ((held&(KEY_L|KEY_R|KEY_DOWN))==(KEY_L|KEY_R|KEY_DOWN) && view!=SETUP_DEBUG) { open=1; down=0; }
        touchPosition touch={0};
        if (down&KEY_TOUCH) hidTouchRead(&touch);
        const int tapped=(down&KEY_TOUCH)!=0;
        int next=view;
        if (open) { next=SETUP_DEBUG; focus=0; }
        else if (view==SETUP_MAIN) {
            if (down&KEY_X) next=SETUP_HELP;
            else if ((down&KEY_A) || (tapped && Hit(touch.px,touch.py,12,202,296,30))) next=SETUP_QR;
        } else if (view==SETUP_QR) {
            if (down&(KEY_A|KEY_B|KEY_TOUCH)) next=SETUP_MAIN;
        } else if (view==SETUP_HELP_QR) {
            if (down&(KEY_A|KEY_B|KEY_TOUCH)) next=SETUP_HELP;
        } else {
            if ((down&KEY_B) || (tapped && Hit(touch.px,touch.py,252,4,56,24))) next=SETUP_MAIN;
            else if (view==SETUP_HELP && ((down&KEY_A) || (tapped && Hit(touch.px,touch.py,12,202,296,30)))) next=SETUP_HELP_QR;
            else if (view==SETUP_DEBUG) {
                if (down&(KEY_UP|KEY_DOWN)) { focus=!focus; draws=2; }
                const int back=tapped && Hit(touch.px,touch.py,12,164,296,30);
                const int load=tapped && Hit(touch.px,touch.py,12,202,296,30);
                if (back || ((down&KEY_A) && focus==0)) next=SETUP_MAIN;
                else if (load || ((down&KEY_A) && focus==1)) skip=1;
            }
        }
        if (next!=view) { view=next; draws=2; }
        if (draws) {	// once into each of the two buffers
            --draws;
            DrawSetupBar((uint16_t *)gfxGetFramebuffer(GFX_TOP,GFX_LEFT,NULL,NULL),view,files,states,count);
            DrawSetup((uint16_t *)gfxGetFramebuffer(GFX_BOTTOM,GFX_LEFT,NULL,NULL),qr,helpQr,view,focus,missing);
            gfxFlushBuffers();
            gfxSwapBuffers();
        }
        gspWaitForVBlank();
    }
    gfxExit();
    return skip;
}
