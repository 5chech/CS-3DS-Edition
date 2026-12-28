/* Short transitions on the lower screen. Actions happen when they are pressed, as before; only the
   picture takes a moment to get there. What changed is worked out from the menu's own state, so
   no page has to ask for an animation. */
#include "cz_ui_blend.h"

/* The mark under the current tab or map page: gold already mixed half and half with the card
   behind it, so that it reads as see-through without anything being blended. */
#define UI_LINE RGB8_to_565(168,125,40)

typedef struct {
    int valid, screen, page, game, loading, mapGroup, mapPage, quickBuy;
    unsigned menu, toggles, choices, focus;
    int faction;                 // the faction menu is showing
    int lineX, lineY, lineW;     // the mark under the current tab or map page, 0 wide for none
    int lineFirst, lineStep, lineCount; // the buttons it may be seen on
} UiState;

static struct {
    int active, kind, dir;
    int travel;                  // the mark under the tabs moves across
    int hold;                    // play it through before anything else is done
    double start, last, loadingSince, startingUntil;
    float seconds;
    UiState shown;
    int lineX, lineY, lineW;     // the mark on the screen being left
} ui;
static uint16_t uiScene[2][320*240];
static int uiSceneNow, uiKeyboard, uiShift;
/* What a mixed frame costs here. A console too slow for them does without. */
static float uiMixCost;
static int uiHistory[12], uiDepth;

/* A match that is already below about 36 frames a second gets no animation there at all. */
static double uiFrameTime=0.016, uiFrameAt;
static int uiSlow;

static void UiMeasure(void)
{
    const double now=Sys_DoubleTime(), took=now-uiFrameAt;
    uiFrameAt=now;
    if (took<=0 || took>0.25) return; // loading and menus are not frames
    // One hitch, such as changing team, is not a slow game: it counts for little.
    uiFrameTime+=((took<0.045 ? took : 0.045)-uiFrameTime)*0.125;
    if (uiFrameTime>0.028) uiSlow=1;
    else if (uiFrameTime<0.023) uiSlow=0;
}

static unsigned UiHash(unsigned hash, unsigned value) { return (hash^value)*16777619u; }

static int UiIsPanel(const UiState *s)
{
    if (s->screen & (1<<10 | 1<<13 | 1<<14)) return 1; // keyboard, update QR, name entry
    switch (s->page) {
    case PAGE_EXIT_APP: case PAGE_QUIT: case PAGE_TEAM: case PAGE_NOTICE: case PAGE_REPORT_PICK:
    case PAGE_REPORT_ACTIVE: case PAGE_REPORT_QR: case PAGE_RESET_SETTINGS: case PAGE_ASSIST_HELP:
    case PAGE_UPDATE: case PAGE_WALL_HELP: case PAGE_WALL_CREDITS: case PAGE_REMATCH: return 1;
    case PAGE_WELCOME: return 0;
    case PAGE_AUTOBUY: return s->quickBuy;
    }
    return 0;
}

static int UiTab(int which)
{
    return which==PAGE_DISPLAY ? 0 : which==PAGE_CONTROLS ? 1 : which==PAGE_NETWORK ? 2 : which==PAGE_ASSISTS ? 3 : -1;
}

static void UiCapture(UiState *s, int keyboard)
{
    const int keys=keyboard || (nameEditing && page==PAGE_PLAYER_NAME);
    memset(s,0,sizeof(*s));
    s->valid=1;
    s->page=page;
    s->game=gameplay;
    s->loading=loading[0]!=0;
    s->quickBuy=quickBuy;
    s->screen=page | (gameplay<<8) | (s->loading<<9) | (keyboard<<10) | (blanked<<11) |
        ((CZNavBatchLabel()!=NULL)<<12) | ((updateShowQR!=0)<<13) | ((keys && !keyboard)<<14);
    if (s->loading || blanked || keys) return;
    if (page==PAGE_WELCOME) {
        s->screen|=welcomeStep<<16;
        if (welcomeStep==WEL_LANGUAGE) { s->mapPage=languagePage; s->choices=UiHash(2166136261u,czLanguage*2+welcomePicked); }
        if (frontFocusVisible) s->focus=UiHash(2166136261u,welcomeFocus);
        return;
    }
    if (gameplay && !page && menuSlots) {
        s->menu=UiHash(2166136261u,menuSlots*2+buyMenu);
        for (const char *c=title;*c;++c) s->menu=UiHash(s->menu,(unsigned char)*c);
        s->faction=!strcmp(title,"Choose your faction");
    }
    if (IsWallpaperPage()) s->focus=UiHash(2166136261u,wallFocus*2+frontFocusVisible);
    else if (frontFocusVisible)
        s->focus=UiHash(UiHash(UiHash(UiHash(2166136261u,frontFocus),settingsFocus),quitFocus),updateFocus);
    if (page==PAGE_MAPS) {
        s->mapGroup=frontGroup;
        s->mapPage=frontOffset/MAPS_PER_PAGE;
        const int pages=FrontMapPageCount();
        if (pages>1) {
            s->lineFirst=249-pages*24; s->lineStep=24; s->lineCount=pages;
            s->lineX=s->lineFirst+s->mapPage*24; s->lineY=25; s->lineW=19;
        }
    }
    if (UiTab(page)>=0 && !Binding()) {
        s->lineFirst=13; s->lineStep=75; s->lineCount=4;
        s->lineX=13+75*UiTab(page); s->lineY=59; s->lineW=69;
    }
    if (page==PAGE_LANGUAGE) {
        s->mapPage=languagePage;
        s->lineFirst=177; s->lineStep=24; s->lineCount=LANGUAGE_PAGES;
        s->lineX=s->lineFirst+languagePage*24; s->lineY=25; s->lineW=19;
    }

    unsigned on=2166136261u, pick=2166136261u;
    on=UiHash(on,CZCS_ShowFPS()); on=UiHash(on,CZCS_AutoJoin()); on=UiHash(on,CZCS_PrefillIP());
    on=UiHash(on,CZCS_ReportsEnabled()); on=UiHash(on,CZCS_AutoUpdateCheck());
    on=UiHash(on,Cvar_VariableInteger("cz_adaptive_bots"));
    on=UiHash(on,CZCS_BombToPlayers()); on=UiHash(on,CZCS_Stereo());
    on=UiHash(on,Cvar_VariableInteger("cz_player_shadow_lift"));
    on=UiHash(on,Cvar_VariableInteger("cz_autobuy_items"));
    if (gameplay) { on=UiHash(on,CZLAN_Ready()); on=UiHash(on,CZLAN_JoiningOpen()); }
    pick=UiHash(pick,difficulty); pick=UiHash(pick,teamSize);
    pick=UiHash(pick,CZCS_MatchRules()*16+CZCS_MaxPlayers()); pick=UiHash(pick,rematchFocus);
    pick=UiHash(pick,BuyChoice("cz_autobuy_preset",6)); pick=UiHash(pick,BuyChoice("cz_autobuy_weapon",6));
    pick=UiHash(pick,BuyChoice("cz_autobuy_order",3)); pick=UiHash(pick,CZCS_Layout()); pick=UiHash(pick,(unsigned)bindRow); pick=UiHash(pick,(unsigned)bindPage);
    pick=UiHash(pick,CZCS_Wallpaper()); pick=UiHash(pick,scorePage);
    for (int i=0;page==PAGE_CONTROLS && i<BIND_ROWS;++i)
        for (const char *c=CZCS_RowValue(bindRows[bindPage][i]);*c;++c) pick=UiHash(pick,(unsigned char)*c);
    s->toggles=on;
    s->choices=pick;
}

/* 1 when this goes back the way we came. */
static int UiWentBack(int from, int to)
{
    for (int i=uiDepth-1;i>=0;--i)
        if (uiHistory[i]==to && (i==uiDepth-1 || to==PAGE_MAIN)) { uiDepth=i; return 1; }
    if (uiDepth==(int)(sizeof(uiHistory)/sizeof(*uiHistory))) memmove(uiHistory,uiHistory+1,--uiDepth*sizeof(*uiHistory));
    uiHistory[uiDepth++]=from;
    return 0;
}

/* What the change from one state to the next should look like. */
static int UiChoose(const UiState *old, const UiState *new, double now, int *dir, float *seconds)
{
    *dir=1;
    if (!old->valid || (new->screen & 1<<11) || (old->screen & 1<<11)) return UI_NONE;
    if (new->loading) {
        // Played through before the load begins; a load draws no frames of its own.
        if (old->loading) return UI_NONE;
        ui.loadingSince=now;
        ui.hold=1;
        *seconds=0.24f;
        return UI_DARK;
    }
    if (old->loading) {
        uiDepth=0;
        uiFrameTime=0.016;
        uiSlow=0;
        *seconds=0.24f;
        return now-ui.loadingSince<0.6 ? UI_NONE : UI_DARK;
    }
    const int changed=old->screen!=new->screen || old->menu!=new->menu ||
        old->toggles!=new->toggles || old->choices!=new->choices || old->mapPage!=new->mapPage ||
        old->focus!=new->focus;
    if (old->game && !new->game) {
        // Leaving a match: the work is done by now, and nothing else starts until this is shown.
        uiDepth=0;
        ui.hold=1;
        *seconds=0.24f;
        return UI_DARK;
    }
    if (old->game || new->game) {
        uiDepth=0;
        if (!changed || uiSlow) return UI_NONE;
        // In a match: a quick fade, or the panel movement for anything opening or closing.
        *seconds=0.2f;
        if (old->faction || new->faction) return UI_FADE;
        *seconds=0.14f;
        if (!old->menu != !new->menu) return new->menu ? UI_OPEN : UI_CLOSE;
        if (old->screen!=new->screen && (UiIsPanel(new) || UiIsPanel(old)))
            return UiIsPanel(new) ? UI_OPEN : UI_CLOSE;
        *seconds=0.1f;
        return UI_FADE;
    }
    if (new->page==PAGE_WELCOME && old->page==PAGE_WELCOME && old->screen!=new->screen) {
        // The tour changes what is lit, so it fades; a new page comes up as Auto Buy does.
        if ((new->screen>>16)>=WEL_PLAY && (old->screen>>16)>=WEL_PLAY) { *seconds=0.2f; return UI_FADE; }
        *seconds=0.16f;
        return UI_OPEN;
    }
    // The last step has already faded to the menu by itself.
    if (old->page==PAGE_WELCOME && new->page==PAGE_MAIN && welcomeClosing) return UI_NONE;
    if (old->screen!=new->screen) {
        if (UiTab(old->page)>=0 && UiTab(new->page)>=0) {
            *dir=UiTab(new->page)>UiTab(old->page) ? 1 : -1;
            *seconds=0.24f;
            return UI_TAB;
        }
        const int back=UiWentBack(old->page,new->page);
        *dir=back ? -1 : 1;
        // Match setup reads its picture as it opens, and a slide showed the wait.
        if ((old->page==PAGE_MAPS && new->page==PAGE_SETUP) || (old->page==PAGE_SETUP && new->page==PAGE_MAPS)) {
            *seconds=0.2f;
            return UI_FADE;
        }
        if (UiIsPanel(new) || UiIsPanel(old)) {
            *seconds=0.14f;
            return UiIsPanel(new) && !(UiIsPanel(old) && back) ? UI_OPEN : UI_CLOSE;
        }
        *seconds=back ? 0.24f : 0.19f;
        return UI_SLIDE;
    }
    // The language lists fade, as sliding their buttons alone looked wrong. The tab mark still travels.
    if (old->mapPage!=new->mapPage && (new->page==PAGE_LANGUAGE || new->page==PAGE_WELCOME)) { *seconds=0.23f; return UI_FADE; }
    if (old->mapPage!=new->mapPage && old->mapGroup==new->mapGroup) {
        *dir=new->mapPage>old->mapPage ? 1 : -1;
        *seconds=0.23f;
        return UI_WIPE;
    }
    if (old->toggles!=new->toggles) { *seconds=0.12f; return UI_FADE; }
    if (old->choices!=new->choices) { *seconds=0.26f; return UI_FADE; }
    // The D-pad highlight moving. A touch only hides it.
    if (old->focus!=new->focus && !pressSeen) { *seconds=0.16f; return UI_FADE; }
    return UI_NONE;
}

static float UiEased(int kind, double p)
{
    if (kind==UI_NONE || p>=1) return 1;
    const float t=p>0 ? (float)p : 0, rest=1-t;
    // A whole page starts and lands gently; small movements leave at once.
    return kind==UI_DARK || kind==UI_SLIDE ? t*t*(3-2*t) : 1-rest*rest*rest;
}

/* A new change arrived while one was still moving. What is on screen now becomes its start, so
   nothing jumps; the faction menu following the team menu is the usual case. */
static void UiFreeze(double now)
{
    uint16_t *from=uiScene[uiSceneNow^1];
    const uint16_t *to=uiScene[uiSceneNow];
    const double elapsed=now-ui.start;
    const float u=UiEased(ui.kind,ui.seconds>0 ? elapsed/ui.seconds : 1);
    if (u<1) {
        UiCompose(from,from,to,ui.kind,ui.dir,u);
        if (ui.travel)
            ui.shown.lineX+=UiRound((ui.lineX-ui.shown.lineX)*(1-u));
    } else memcpy(from,to,320*240*2);
}

/* Draws the new screen if anything changed, then writes this moment of it to the framebuffer. */
static void UiPresent(uint16_t *out, int keyboard, int shift)
{
    double now=Sys_DoubleTime();
    uiKeyboard=keyboard;
    uiShift=shift;
    // A hitch in the middle of an animation holds it where it was instead of jumping to the end.
    // A page slide never jumps: a late frame holds it rather than skipping ahead.
    const double longest=ui.kind==UI_SLIDE ? 0.034 : 0.1;
    if (ui.active && now-ui.last>longest) ui.start+=now-ui.last-(ui.kind==UI_SLIDE ? longest : 0.033);
    if (dirty) {
        UiState state;
        UiCapture(&state,keyboard);
        int dir;
        float seconds=0;
        int kind=UiChoose(&ui.shown,&state,now,&dir,&seconds);
        if (kind>UI_SLIDE && !ui.hold && uiMixCost>0.025f) { uiMixCost*=0.95f; kind=UI_NONE; }
        const int still=!CZCS_Animations();
        if (still) kind=UI_NONE;
        const int moved=ui.shown.screen!=state.screen || ui.shown.menu!=state.menu;
        if (kind!=UI_NONE) {
            if (ui.active) UiFreeze(now);
            else uiSceneNow^=1;     // what was there stays as the start
            ui.lineX=ui.shown.lineX;
            ui.lineY=ui.shown.lineY;
            ui.lineW=ui.shown.lineW;
            ui.travel=kind==UI_TAB || kind==UI_WIPE ||
                (state.page==PAGE_LANGUAGE && ui.shown.page==PAGE_LANGUAGE && ui.shown.mapPage!=state.mapPage);
        }
        uint16_t *scene=uiScene[uiSceneNow];
        if (keyboard && !NameEditorOpen()) memcpy(scene,keyboardOverlay_bin,320*240*2);
        CZUI_Draw(scene,keyboard);
        if (keyboard && shift && !NameEditorOpen()) Rect(scene,20,152,3,3,READY);
        now=Sys_DoubleTime(); // drawing may have read the card: the animation starts after it
        if (kind!=UI_NONE) {
            ui.active=1;
            ui.kind=kind;
            ui.dir=dir;
            ui.seconds=seconds;
            // one frame in, so the first picture already moves
            ui.start=now-0.016;
        } else if (still || moved || (state.game && uiSlow)) ui.active=0;
        ui.shown=state;
        pressSeen=0;
    }
    const uint16_t *to=uiScene[uiSceneNow], *from=uiScene[uiSceneNow^1];
    float u=1;
    int drawn=0;
    if (ui.active) {
        const double elapsed=now-ui.start;
        u=UiEased(ui.kind,ui.kind!=UI_NONE ? elapsed/ui.seconds : 1);
        if (u<1) {
            const double began=Sys_DoubleTime();
            UiCompose(out,from,to,ui.kind,ui.dir,u);
            if (ui.kind>UI_SLIDE) {
                const float cost=(float)(Sys_DoubleTime()-began);
                uiMixCost+=((cost<0.03f ? cost : 0.03f)-uiMixCost)*0.125f;
            }
            int tabs, wide;
            if (ui.kind==UI_FADE && WelcomeLiveTabs(&tabs,&wide))
                for (int col=tabs;col<tabs+wide;++col)
                    memcpy(out+col*240+209,to+col*240+209,27*sizeof(*out));     // rows 4 to 30
            drawn=1;
        } else ui.active=0;
    }
    if (!drawn) memcpy(out,to,320*240*2);
    // The mark is drawn on top, so that it can travel between the old place and the new.
    const UiState *s=&ui.shown;
    if (s->lineW) {
        int left=s->lineX, right=s->lineX+s->lineW;
        int inButtons=0;
        if (ui.active && ui.travel && ui.lineW) {
            const int shift=UiRound((ui.lineX-s->lineX)*(1-u));
            left+=shift; right+=shift;
            inButtons=1;
        }
        if (ui.active && ui.kind==UI_SLIDE) {
            // drawn below, with the page it belongs to
        } else if (!inButtons) {
            if (right>left) Rect(out,left,s->lineY,right-left,2,UI_LINE);
        } else // travelling: seen on the buttons only, not on the space between them
            for (int i=0;i<s->lineCount;++i) {
                const int x=s->lineFirst+i*s->lineStep;
                const int a=left>x ? left : x, b=right<x+s->lineW ? right : x+s->lineW;
                if (b>a) Rect(out,a,s->lineY,b-a,2,UI_LINE);
            }
    }
    // While pages slide, each mark stays with its page, and the page on top covers the other's.
    if (ui.active && ui.kind==UI_SLIDE) {
        const int edge=UiRound(320*(ui.dir>0 ? 1-u : u)), forward=ui.dir>0;
        const int topX=forward ? s->lineX : ui.lineX, topY=forward ? s->lineY : ui.lineY,
                  topW=forward ? s->lineW : ui.lineW;
        const int underX=forward ? ui.lineX : s->lineX, underY=forward ? ui.lineY : s->lineY,
                  underW=forward ? ui.lineW : s->lineW;
        if (topW && topX+edge<320)
            Rect(out,topX+edge,topY,topX+edge+topW>320 ? 320-topX-edge : topW,2,UI_LINE);
        if (underW && underX<edge)
            Rect(out,underX,underY,underX+underW>edge ? edge-underX : underW,2,UI_LINE);
    }
    ui.last=now;
}

/* Another picture of a running animation is due, at no more than 30 a second. */
static int UiDue(void)
{
    if (!ui.active) return 0;
    const double now=Sys_DoubleTime();
    // A sliding page covers much ground, so it is drawn every frame: at 30 it was seen to step.
    return now-ui.last>=(ui.kind==UI_SLIDE ? 0.012 : 0.031);
}

/* Shows what is on screen now and plays its animation to the end, before work that would
   otherwise cut it into pieces. */
static void UiFinishNow(void)
{
    CZUI_Present(uiKeyboard,uiShift);
    for (int i=0;i<60 && ui.active;++i) {
        gspWaitForVBlank();
        CZUI_Present(uiKeyboard,uiShift);
    }
}

/* Start was pressed. The loading screen comes up now, and stays while the queued commands get
   as far as loading the map. */
static void UiStartLoading(const char *map)
{
    char message[64];
    snprintf(message,sizeof(message),"Loading map %.48s",map);
    ui.startingUntil=Sys_DoubleTime()+10;
    keepTop=1; // the wallpaper stays up until the load itself begins
    startShown=0;
    CZUI_Loading(message);
    keepTop=0;
}

static int UiWaitingToLoad(void) { return ui.startingUntil && Sys_DoubleTime()<ui.startingUntil; }

/* 1 while the menu is still waiting for that load to begin. */
static int UiStarting(int context)
{
    if (context) ui.startingUntil=0;
    return ui.startingUntil && Sys_DoubleTime()<ui.startingUntil;
}

/* What background loading has to leave alone. 3: something is sliding or fading. 2: the update
   check is under way, with its notice up. 1: a notice stands with its bar running. 0: all still. */
int CZUI_Moving(void)
{
    if (loading[0] || ui.active) return 3;
    if (namePreviewChanged && host.realtime-namePreviewChanged<0.2) return 3;
    int level=0;
    if (UpdateToastMotion()) { // the top screen
        if (UpdateToastSliding()) return 3;
        level=updateToastState==UP_CHECKING ? 2 : updateToastUntil!=0;
    }
    const double name=nameToastUntil-host.realtime; // four seconds, with its way in and out
    if (name>0) {
        if (name>3.75 || name<0.2) return 3;
        if (!level) level=1;
    }
    return level;
}
