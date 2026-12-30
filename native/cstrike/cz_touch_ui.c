#include "common.h"
#include "keydefs.h"
#include "mathlib.h"
#include <3ds.h>
#include <curl/curl.h>
#include <string.h>
#include <dirent.h>
#include <errno.h>
#include <sys/stat.h>
#include <stdio.h>
#include "cz_touch_ui.h"
#include "cz_controls.h"
#include "cs3ds_diag.h"
#include "cz_memory_diag.h"
#include "cz_lan.h"
#include "cz_report.h"
#include "qrcodegen.h"
#include "keyboardOverlay_bin.h"

#define STEAM RGB8_to_565(76,88,68)
#define WELL RGB8_to_565(59,67,54)
#define LIGHT RGB8_to_565(132,144,119)
#define SHADE RGB8_to_565(38,45,34)
#define PAPER RGB8_to_565(239,238,219)
#define GOLD RGB8_to_565(226,192,91)
#define INK RGB8_to_565(19,20,18)
#define PANEL RGB8_to_565(34,33,27)
#define BRASS RGB8_to_565(116,86,28)
#define AMBER RGB8_to_565(255,185,45)
#define READY RGB8_to_565(91,210,118)
#define NOT_READY RGB8_to_565(237,102,88)
#define DIM RGB8_to_565(147,145,124)

enum { PAGE_MAIN, PAGE_DISPLAY, PAGE_CONTROLS, PAGE_QUIT, PAGE_JOIN, PAGE_ADDRESS, PAGE_TEAM, PAGE_NOTICE, PAGE_NETWORK, PAGE_REPORT_PICK, PAGE_REPORT_ACTIVE, PAGE_REPORT_QR, PAGE_MODES, PAGE_MAPS, PAGE_SETUP, PAGE_EXIT_APP, PAGE_SENSITIVITY, PAGE_WALLPAPER, PAGE_WALL_FILES, PAGE_WALL_CREDITS, PAGE_WALL_DETAIL, PAGE_WALL_HELP, PAGE_UPDATE, PAGE_RESET_SETTINGS, PAGE_ASSISTS, PAGE_ASSIST_HELP, PAGE_PLAYER_LIMIT, PAGE_PLAYER_NAME, PAGE_AUTOBUY, PAGE_AUTOBUY_CUSTOM, PAGE_UI_SCALE, PAGE_LANGUAGE, PAGE_TRANSLATE, PAGE_WELCOME, PAGE_REMATCH };
static int page;
static char notice[96];
static int optionsDown;
static double optionsSince, debugUntil;

static int dirty = 1;
static int gameplay, canScope, bombOut;
static char loading[96];
static int audioCacheProgress = -1;
static const char *cacheDetail;
static int menuSlots;
static int buyMenu;
static int blanked;
static int backlightOff;
static void OpenPlayerName(int origin);
// The restart question after a decided match.
static int rematchFocus, rematchHost;
static void RematchChoose(int again);
/* A stylus touch that found a button: its hidden D-pad highlight is not faded out. */
static int pressArmed, pressSeen;
static void UiMeasure(void);
static int UiDue(void);
static void UiFinishNow(void);
static int ClosingGame(void);
static void UiStartLoading(const char *map);
static int UiStarting(int context);
static int UiWaitingToLoad(void);
static int keepTop, startShown;
// The screens of a first start, in cz_welcome.inc.
static void WelcomeStart(void);
static int welcomeStep, welcomePackOnly;
static int WelcomeTouring(void);
static int WelcomeCanGoBack(void);
static const char *CZLang_Text(const char *english);
static void WelcomeAskPack(void);
static void WelcomeRemindPack(void);
static void LanguageHintStep(int from);
int CZPacks_Ready(void);
static void WelcomeTick(void);
static int WelcomeLiveTabs(int *x, int *width);
static void DrawWelcome(uint16_t *p);
static int WelcomeTouch(int x, int y);
static unsigned WelcomeKeys(unsigned down);
static const uint16_t *WelcomeBackdrop(void);
static void WelcomeTopBox(uint16_t *p, const uint16_t *background);
static unsigned WelcomeTopStamp(void);
static void DrawFinishLater(uint16_t *p);
static void DrawLoading(uint16_t *p);

static int teamSize = 4, difficulty, wifiHost, selectedMap = -1;
static char joinAddress[16];
void CZUI_Refresh(void) { dirty=1; }
int CZUI_CanPrepareNavigation(void)
{
    return page == PAGE_MAIN && !gameplay && !loading[0];
}
static const char *reportTypes[]={"Network","Graphics","Performance","Bots","Audio"};
int CZUI_ReportChord(unsigned down, unsigned held)
{
    const unsigned chord=KEY_L|KEY_R|KEY_SELECT;
    if((held&chord)!=chord || !CZCS_ReportsEnabled())return 0;
    if(down&chord){
        CZUI_Wake();
        if(CZReport_Active())page=(page==PAGE_REPORT_ACTIVE ? PAGE_MAIN : PAGE_REPORT_ACTIVE);
        else if(page==PAGE_REPORT_PICK || page==PAGE_REPORT_QR)page=PAGE_MAIN;
        else page=PAGE_REPORT_PICK;
        dirty=1;
    }
    return 1;
}
int CZUI_ReportActive(void) { return CZReport_Active(); }
static int MapIndex(void) {
 if(selectedMap<0) { selectedMap=0; for(int i=0;i<CZLAN_MapCount();++i) if(!strcmp(CZLAN_MapName(i),"de_dust2"))selectedMap=i; }
 return selectedMap;
}
typedef struct { char name[33]; int kills, deaths, ping, team, index, dead, local, health; } Score;
static Score scores[32], pending[32];
static int scoreCount, pendingCount, scorePage;
void CZUI_ScoreBegin(void) { pendingCount = 0; }
void CZUI_ScoreRow(int index, const char *name, int kills, int deaths, int ping, int team, int dead, int local, int health)
{
    if (!name || !name[0] || pendingCount >= 32) return;
    Score *s = &pending[pendingCount++];
    memset(s, 0, sizeof(*s));
    snprintf(s->name, sizeof(s->name), "%.32s", name);
    s->index=index; s->kills = kills; s->deaths = deaths; s->ping = ping; s->team = team; s->dead = dead; s->local = local; s->health = health;
}
void CZUI_ScoreEnd(void)
{
    if (scoreCount != pendingCount || memcmp(scores, pending, pendingCount * sizeof(Score))) {
        memcpy(scores, pending, pendingCount * sizeof(Score));
        scoreCount = pendingCount;
        if(scorePage*10>=scoreCount)scorePage=0;
        dirty = 1;
    }
}

int CZUI_Wake(void)
{
    if (!blanked && !backlightOff) return 0;
    if (backlightOff && R_SUCCEEDED(GSPLCD_PowerOnBacklight(GSPLCD_SCREEN_BOTTOM))) {
        gspLcdExit();
        backlightOff = 0;
    }
    blanked = 0;
    dirty = 1;
    return 1;
}

static void Blank(void)
{
    if (!backlightOff && R_SUCCEEDED(gspLcdInit())) {
        backlightOff = R_SUCCEEDED(GSPLCD_PowerOffBacklight(GSPLCD_SCREEN_BOTTOM));
        if (!backlightOff) gspLcdExit();
    }
    blanked = 1;
    dirty = 1;
}

void CZUI_SetContext(int context)
{
    int active = context == 1;
    if (gameplay != active) { CZUI_Wake(); gameplay = active; page = notice[0] ? PAGE_NOTICE : PAGE_MAIN; dirty = 1; }
    if (loading[0] && !UiStarting(context) && context != 2) {
        CZDiag_Log("phase=ui_ready context=%d",context);
        if (context == 1) CZIO_Report();
        loading[0] = 0;
        dirty = 1;
    }
    if (!active) { canScope=0; bombOut=0; CZUI_ClearMenu(); }
    static int welcomeChecked;
    if (!welcomeChecked && context==0 && page==PAGE_MAIN && !loading[0] &&
        Cvar_FindVar("cz_welcomed") && !FS_FileExists("cz-test-mode.flag",true)) {
        welcomeChecked=1; // once a start: after a reset they come with the next one
        if (!Cvar_VariableInteger("cz_welcomed")) WelcomeStart();
        else {
            // A map in Recent means a match has been played, in an earlier run.
            if (Cvar_VariableString("cz_recent_maps")[0]) LanguageHintStep(0);
            if (!CZPacks_Ready() && !Cvar_VariableInteger("cz_pack_ask_off")) WelcomeRemindPack();
        }
    }
}
int CZUI_Gameplay(void) { return gameplay; }
void CZUI_Notice(const char *message) {
 CZUI_Wake(); snprintf(notice,sizeof(notice),"%s",message);loading[0]=0;page=PAGE_NOTICE;dirty=1;
}
static void FreeFrontArtwork(void);
static void FreeWallpaper(void);
static void UpdateCancel(int matchStarted);
int CZUI_TopFrame(void);

static void CacheProgress(const char *detail,const char *message,unsigned percent)
{
    cacheDetail=detail;
    audioCacheProgress=message ? (int)percent : -1;
    if (message) {
        char label[64];
        snprintf(label,sizeof(label),"%s %u%%",CZLang_Text("Loading"),percent);
        if (page!=PAGE_WELCOME) { CZUI_Loading(label); return; }
        // Asked for on the welcome screens: the menu stays as it is underneath.
        snprintf(loading,sizeof(loading),"%s",label);
        dirty=1;
        CZUI_Present(0,0);
    }
}

/* The two one-time setup steps share one screen; only the middle line differs. */
void CZUI_AudioCacheProgress(const char *message,unsigned percent)
{
    CacheProgress("Packing audio",message,percent);
}

void CZUI_ModelCacheProgress(const char *message,unsigned percent)
{
    CacheProgress("Packing models",message,percent);
}

void CZUI_Loading(const char *message)
{
    UpdateCancel(1);
    FreeFrontArtwork();
    snprintf(loading,sizeof(loading),"%s",message ? message : "Loading map");
    CZUI_TopFrame();
    if (!keepTop) {
        FreeWallpaper();
        // Closing the connection holds the game up: here the picture is still anyway.
        NET_CZReleaseIdleSockets();
    }
 notice[0]=0;optionsDown=0;
    CZUI_Wake();
    page = PAGE_MAIN;
    gameplay = 0;
    CZUI_ClearMenu();
    dirty = 1;
    CZUI_Present(0,0);
}
static char menuText[1024];
static char title[40];
static char options[10][40];
static char costs[10][12];

static void ParseMenu(void)
{
    const char *input = menuText;
    title[0] = 0;
    memset(options, 0, sizeof(options));
    memset(costs, 0, sizeof(costs));
    while (*input)
    {
        char line[128], cost[16];
        unsigned used = 0, costUsed = 0;
        int rightColumn = 0;
        while (*input && *input != '\n')
        {
            if (*input == '\\' && input[1])
            {
                if (input[1] == 'R') rightColumn = 1;
                input += 2; // GoldSrc menu color/alignment escape.
            }
            else
            {
                unsigned char ch = *input++;
                if (ch >= 32)
                {
                    if (rightColumn)
                    {
                        if (costUsed < sizeof(cost) - 1) cost[costUsed++] = ch;
                    }
                    else if (used < sizeof(line) - 1)
                        line[used++] = ch <= 126 ? ch : '?';
                }
            }
        }
        if (*input) input++;
        line[used] = 0;
        cost[costUsed] = 0;
        char *start = line;
        while (*start == ' ') start++;
        if (*start >= '0' && *start <= '9' &&
            (start[1] == '.' || start[1] == ')' || start[1] == ' '))
        {
            int slot = *start == '0' ? 9 : *start - '1';
            start++;
            while (*start == '.' || *start == ')' || *start == ' ') start++;
            snprintf(options[slot], sizeof(options[slot]), "%s", start);
            snprintf(costs[slot], sizeof(costs[slot]), "%s", cost);
        }
        else if (*start && !title[0])
            snprintf(title, sizeof(title), "%s", start);
    }
    if (!strcmp(title, "Select your appearance"))
        snprintf(title, sizeof(title), "Choose your faction");
    if (!title[0]) snprintf(title, sizeof(title), "Game menu");
}

void CZUI_SetMenu(int slots, const char *text, int isBuy)
{
    char clipped[sizeof(menuText)];
    snprintf(clipped, sizeof(clipped), "%s", text ? text : "");
    slots &= 1023;
    if (menuSlots == slots && buyMenu == isBuy && !strcmp(menuText, clipped)) return;
    menuSlots = slots;
    memcpy(menuText, clipped, strlen(clipped) + 1);
    ParseMenu();
    if (!strcmp(title, "Choose your faction"))
        CZDiag_Log("phase=bottom_faction_menu slots=%d", slots);
    buyMenu = isBuy;
    CZUI_Wake();
    dirty = 1;
}

void CZUI_ClearMenu(void)
{
    if (!menuSlots) return;
    menuSlots = 0;
    buyMenu = 0;
    menuText[0] = 0;
    dirty = 1;
}

int CZUI_HasMenu(void) { return gameplay && page==PAGE_MAIN && menuSlots != 0; }
static void RematchTick(void);
int CZUI_Dirty(void) { if (gameplay) UiMeasure(); WelcomeTick(); RematchTick(); return dirty || UiDue(); }

static void Rect(uint16_t *pixels, int x, int y, int width, int height, uint16_t color)
{
    for (int col = x; col < x + width; col++)
        for (int row = y; row < y + height; row++)
            pixels[col * 240 + 239 - row] = color;
}

static void Frame(uint16_t *p, int x, int y, int w, int h, uint16_t face,
                  uint16_t top, uint16_t bottom)
{
    Rect(p, x, y, w, h, face);
    Rect(p, x, y, w, 1, top);
    Rect(p, x, y, 1, h, top);
    Rect(p, x, y + h - 1, w, 1, bottom);
    Rect(p, x + w - 1, y, 1, h, bottom);
}

#include "cz_lang.inc"

static void Button(uint16_t *p, int x, int y, int w, int h, const char *s, int game, int selected)
{
    Frame(p, x,y,w,h, game ? PANEL : selected ? WELL : STEAM,
        game ? BRASS : selected ? SHADE : LIGHT, game ? BRASS : selected ? LIGHT : SHADE);
    Label(p, x+8, y+(h-8)/2, w-13, s, game ? AMBER : selected ? GOLD : PAPER);
}

static void GameAction(uint16_t *p,int x,int y,int w,int h,const char *text,int enabled) {
 Frame(p,x,y,w,h,PANEL,BRASS,BRASS);
 Label(p,x+8,y+(h-8)/2,w-13,text,enabled ? AMBER : DIM);
}

static void Heading(uint16_t *p, const char *name, int game)
{
    Rect(p, 0,0,320,26, (game || page == PAGE_QUIT || page == PAGE_TEAM || page == PAGE_NOTICE || page == PAGE_REMATCH) ? INK : STEAM);
    // Four sight ticks at native resolution, shared by the settings and match headers.
    uint16_t line = game ? AMBER : GOLD;
    Rect(p, 8,12,5,2,line); Rect(p, 17,12,5,2,line);
    Rect(p, 14,6,2,5,line); Rect(p, 14,15,2,5,line);
    Label(p, 28,9,(game && buyMenu && !page) ? 177 : 282,name,game ? AMBER : PAPER);
    Rect(p, 0,25,320,1,game ? BRASS : SHADE);
}

static int frontFocusVisible;

static int MenuSlotAt(int index)
{
    for (int slot = 0; slot < 10; ++slot) {
        if (!(menuSlots & (1 << slot)) && !options[slot][0]) continue;
        if (index-- == 0) return slot;
    }
    return -1;
}

static void MenuGeometry(int index, int *x, int *y, int *w, int *h)
{
    int count = 0;
    while (count < 10 && MenuSlotAt(count) >= 0) ++count;
    int columns = count > 5 ? 2 : 1;
    int rows = (count + columns - 1) / columns;
    if (!rows) rows = 1;
    *h = (152 - (rows - 1) * 4) / rows;
    *x = 4 + (index % columns) * 160;
    *y = 28 + (index / columns) * (*h + 4);
    *w = columns == 1 || (index == count - 1 && count % 2) ? 312 : 152;
}

static int Hit(int x,int y,int left,int top,int w,int h);
#include "cz_front_menu.inc"
#include "cz_update.inc"
#include "cz_settings.inc"
static int CZUI_AutoBuy(void);
#include "cz_wallpaper.inc"
static void DrawScoreboard(uint16_t *p);
static void DrawMatchButtons(uint16_t *p);
#include "cz_welcome.inc"

static void DrawScoreboard(uint16_t *p)
{
    int waiting=CZLAN_Waiting(), height=waiting ? 142 : 177;
    Frame(p,4,2,312,height,PANEL,BRASS,BRASS);
    FitLabel(p,12,10,scoreCount>10 ? 120 : 212,CZLAN_HostAddress()[0] ? CZLAN_HostAddress() : "SCOREBOARD",AMBER);
    Label(p,209,10,18,"H",DIM);Label(p,235,10,18,"K",DIM);Label(p,260,10,18,"D",DIM);Label(p,283,10,29,"PING",DIM);
    if(scoreCount>10){char pages[24];snprintf(pages,sizeof(pages),"%d / %d >",scorePage+1,(scoreCount+9)/10);Button(p,136,4,84,20,pages,1,0);}
    if(waiting) {
        char text[64];
        if(!CZLAN_CanReady())snprintf(text,sizeof(text),"Choose a team and faction");
        else if(CZLAN_Humans()<2)snprintf(text,sizeof(text),"Waiting for another player");
        else snprintf(text,sizeof(text),"Ready: %d / %d",CZLAN_Readies(),CZLAN_Humans());
        Label(p,12,28,296,text,AMBER);
    }
    Rect(p,10,waiting ? 44 : 26,300,1,BRASS);
    int row=0, seen=0;
    for(int team=2;team>=0;--team)for(int i=0;i<scoreCount && row<10;++i) {
        const Score *s=&scores[i];if((s->team==1 || s->team==2 ? s->team : 0)!=team)continue;
        if(seen++<scorePage*10)continue;
        int y=(waiting ? 48 : 32)+row++*(waiting ? 9 : 14);
        char value[16];int ready=CZLAN_PlayerReady(s->index);
        Label(p,12,y,18,team==2 ? "CT" : team==1 ? "T" : "-",team==2 ? PAPER : team==1 ? AMBER : DIM);
        if(team && ready>=0)Rect(p,35,y+1,4,6,ready ? READY : NOT_READY);
        FitVerbatim(p,44,y,157,s->name,s->local ? GOLD : s->dead ? DIM : PAPER);
        snprintf(value,sizeof(value),"%d",s->health);FitLabel(p,205,y,24,value,s->dead ? DIM : PAPER);
        snprintf(value,sizeof(value),"%d",s->kills);FitLabel(p,235,y,21,value,PAPER);
        snprintf(value,sizeof(value),"%d",s->deaths);FitLabel(p,260,y,18,value,PAPER);
        snprintf(value,sizeof(value),"%d",s->ping);FitLabel(p,283,y,29,value,DIM);
    }
    if(!scoreCount)Label(p,12,waiting ? 60 : 50,290,"Waiting for player scores",DIM);
    if(waiting) {
        int host=CZLAN_IsHost();
        GameAction(p,4,148,host ? 152 : 312,30,CZLAN_CanReady() ? CZLAN_Ready() ? "Ready" : "Not ready" : "Choose team first",CZLAN_CanReady());
        if(CZLAN_CanReady()){int w=host?152:312;uint16_t color=CZLAN_Ready()?READY:NOT_READY;Frame(p,4,148,w,30,PANEL,color,color);Label(p,13,159,w-18,CZLAN_Ready()?"Ready":"Not ready",color);}
        if(host)GameAction(p,164,148,152,30,"Start match",CZLAN_CanStart());
    }
}

/* A decided match: the host chooses whether to play it again. */
static void RematchTick(void)
{
    const float over=gameplay ? CZScore_MatchOver() : -1.0f;
    // A moment for the top screen first, and so that a button still in use chooses nothing.
    if (page==PAGE_MAIN && over >= 1.5f) {
        CZUI_Wake();
        CZUI_ClearMenu();
        page=PAGE_REMATCH;
        rematchFocus=0;
        rematchHost=CZScore_IsHost();
        frontFocusVisible=0;
        dirty=1;
    } else if (page==PAGE_REMATCH && over < 0.0f) {
        page=PAGE_MAIN;
        dirty=1;
    }
}

static void RematchChoose(int again)
{
    if (again) Cbuf_AddText("cmd cz_restart\n");
    else { UiFinishNow(); CZLAN_Leaving(); Cbuf_AddText("endgame;wait;menu_main\n"); }
}

static void DrawRematch(uint16_t *p)
{
    Heading(p,"Match over",1);
    Frame(p,12,44,296,62,PANEL,BRASS,BRASS);
    const char *question=rematchHost ? "Restart the match?" : "Waiting for the host";
    LargeLabel(p,160-TextWidth(question) < 18 ? 18 : 160-TextWidth(question),59,question,AMBER);
    const char *note=rematchHost ? "No returns to the main menu." : "The host can restart the match.";
    Label(p,160-TextWidth(note)/2,87,280,note,DIM);
    if (rematchHost) {
        GameAction(p,12,128,144,52,"",1);
        GameAction(p,164,128,144,52,"",1);
        LargeLabel(p,84-TextWidth("Yes"),146,"Yes",PAPER);
        LargeLabel(p,236-TextWidth("No"),146,"No",PAPER);
    } else {
        GameAction(p,12,128,296,52,"",1);
        LargeLabel(p,160-TextWidth("Leave match"),146,"Leave match",PAPER);
    }
    if (frontFocusVisible) {
        const FrontCard chosen={ rematchHost && rematchFocus ? 164 : 12, 128, rematchHost ? 144 : 296, 52 };
        DrawFocus(p,&chosen);
    }
}

static void DrawMatchButtons(uint16_t *p)
{
    Button(p,4,214,100,25,"Options",1,0);
    Button(p,109,214,101,25,"Keyboard",1,0);
    Button(p,215,214,101,25,"Auto Buy",1,0);
    Button(p,4,184,100,25,"Change team",1,0);
    GameAction(p,109,184,101,25,CZLAN_InMatch() ? CZLAN_JoiningOpen() ? "Joining: On" : "Joining: Off" : "Offline",CZLAN_IsHost());
    Button(p,215,184,101,25,"Quit",1,0);
}

static void DrawLoading(uint16_t *p)
{
    FrontHeader(p,"LOADING",audioCacheProgress>=0 ? czFinishX-18 : 296);
    Frame(p,12,204,296,24,PANEL,BRASS,BRASS);
    Rect(p,12,204,3,24,AMBER);
    FitLabel(p,27,212,264,loading,PAPER);
    if (audioCacheProgress>=0) {
        Label(p,12,44,296,"One-time setup on this 3DS.",PAPER);
        Label(p,12,58,296,cacheDetail,DIM);
        DrawFinishLater(p);
    }
}

static void DrawJoin(uint16_t *p)
{
    FrontHeader(p,page==PAGE_ADDRESS ? "ENTER HOST IP" : "JOIN WI-FI",232);
    Button(p,252,4,56,24,"Back",1,0);
    if(page==PAGE_ADDRESS) {
        Frame(p,12,41,296,32,PANEL,BRASS,BRASS);
        Label(p,23,53,274,joinAddress[0] ? joinAddress : "e.g. 192.168.1.10",joinAddress[0] ? PAPER : DIM);

        for(int i=0;i<12;++i) {
            char key[2]={addressKeys[i],0};
            int x=12+(i%3)*100, y=ADDRESS_KEYS_Y+(i/3)*ADDRESS_KEY_STEP;
            Frame(p,x,y,96,23,PANEL,BRASS,BRASS);
            Label(p,x+(96-TextWidthIn(key,90))/2,y+8,90,key,GOLD);
        }
        FitLabel(p,13,80,294,CZLAN_Status(),GOLD);
        Button(p,12,JOIN_ACTION_Y,296,27,"Check and join",1,1);
    } else {
        Frame(p,12,JOIN_STATUS_Y,296,29,PANEL,BRASS,BRASS);
        Rect(p,21,52,5,5,AMBER);
        FitLabel(p,33,51,263,CZLAN_Status(),PAPER);
        for(int i=0;i<CZLAN_PeerCount();++i) {
            int y=JOIN_PEER_Y+i*JOIN_PEER_STEP;
            Frame(p,12,y,296,38,PANEL,BRASS,BRASS);
            FitVerbatim(p,21,y+6,180,CZLAN_PeerMap(i),PAPER);
            FitVerbatim(p,21,y+22,200,CZLAN_PeerAddress(i),DIM);
            Label(p,220,y+22,80,CZLAN_PeerCompatible(i) ? CZLAN_PeerOpen(i) ? "Join" : "Closed" : "Update",CZLAN_PeerCompatible(i) ? GOLD : DIM);
        }
        Button(p,12,JOIN_ACTION_Y,144,27,"Refresh",1,0);
        Button(p,164,JOIN_ACTION_Y,144,27,"Enter IP manually",1,0);
    }
    if (frontFocusVisible) {
        FrontCard cards[16];
        int count = FrontCards(cards);
        if (frontFocus >= count) frontFocus=0;
        DrawFocus(p,&cards[frontFocus]);
    }
}

void CZUI_Draw(uint16_t *p, int keyboard)
{
    if (!ClosingGame()) CZLang_Set(CZCS_Language()); // a reset on the way out keeps the words
    const char *navigation = CZNavBatchLabel();
    if (navigation) {
        Rect(p,0,0,320,240,INK);
        Heading(p,"Preparing bots",0);
        Label(p,14,75,292,navigation,PAPER);
        Label(p,14,106,292,CZNavBatchStage(),AMBER);
        Label(p,14,140,292,"Completed maps are saved.",DIM);
        Button(p,12,190,296,36,"Continue later",1,0);
        dirty=0;
        return;
    }
    const int showingKeys=keyboard || (nameEditing && page==PAGE_PLAYER_NAME);
    if (wallKeyboard != showingKeys) { wallKeyboard = showingKeys; wallTopPage = -1; }
    if (blanked) {
        Rect(p,0,0,320,240,0);
        dirty = 0;
        return;
    }
    if(page==PAGE_REPORT_QR){
        Rect(p,0,0,320,240,PAPER);
        const uint8_t *code=CZReport_QR();
        int size=code?qrcodegen_getSize(code):0;
        if(size){int scale=(size+8)*4<=212 ? 4 : 3, left=(320-(size+8)*scale)/2, top=(220-(size+8)*scale)/2;
            for(int y=0;y<size;++y)for(int x=0;x<size;++x)
                if(qrcodegen_getModule(code,x,y))Rect(p,left+(x+4)*scale,top+(y+4)*scale,scale,scale,INK);
        }
        Label(p,8,226,304,"Tap to close report",INK);
        dirty=0;return;
    }
    if(page==PAGE_REPORT_PICK || page==PAGE_REPORT_ACTIVE){
        Rect(p,0,0,320,240,INK);
        Heading(p,"Bug report",1);
        if(page==PAGE_REPORT_PICK){
            Label(p,14,30,294,"Choose what to capture",PAPER);
            for(int i=0;i<5;++i)Button(p,12,49+i*30,296,27,reportTypes[i],1,0);
            Button(p,12,208,296,27,"Cancel",1,0);
        }else{
            char text[56];
            snprintf(text,sizeof(text),"Recording: %s",reportTypes[CZReport_Category()]);
            Label(p,14,48,290,text,AMBER);
            snprintf(text,sizeof(text),"Events captured: %d",CZReport_Count());
            Label(p,14,75,290,text,PAPER);
            Label(p,14,101,290,"Play, then reopen this menu",PAPER);
            Button(p,12,119,296,34,"Resume game",1,0);
            Button(p,12,159,296,34,"Stop and show QR",1,0);
            Button(p,12,199,296,34,"Cancel report",1,0);
        }
        dirty=0;return;
    }
    if (!keyboard && page==PAGE_UPDATE) { DrawUpdatePage(p); dirty=0; return; }
    if (!keyboard && IsWallpaperPage()) { DrawWallpaperPage(p); dirty = 0; return; }
    int game = gameplay && !page;
    if (nameEditing && page==PAGE_PLAYER_NAME) { DrawNameKeyboard(p); dirty=0; return; }
    if (keyboard) {
        Rect(p,0,0,320,59,INK);
        if (!gameplay && page == PAGE_MAIN) {
            FitTitle(p,"TOUCH KEYBOARD",KEYBOARD_X-20);
            Frame(p,KEYBOARD_X,HEADER_Y,ICON_SIZE,ICON_SIZE,PANEL,AMBER,AMBER);
            HeaderIcon(p,KEYBOARD_X,HEADER_Y,FRONT_KEYBOARD,PAPER);
            Rect(p,0,32,320,1,BRASS);
            Rect(p,0,213,320,27,INK);
            dirty=0;
            return;
        }
        Heading(p,"Touch keyboard",gameplay);
        Rect(p,0,213,320,27,gameplay ? INK : STEAM);
        Label(p,12,223,196,"Hide keys to return",gameplay ? DIM : PAPER);
        Button(p,220,214,88,25,"Hide keys",gameplay,0);
        dirty=0;
        return;
    }
    if (IsFrontPage()) { DrawFront(p); dirty=0; return; }
    if (!keyboard) Rect(p,0,0,320,240,(game || page == PAGE_QUIT || page == PAGE_TEAM || page == PAGE_NOTICE || page == PAGE_REMATCH) ? INK : STEAM);
    if(page==PAGE_REMATCH) {
        DrawRematch(p);
    } else if(page==PAGE_NOTICE) {
        Heading(p,"Match ended",1);FitLabel(p,20,90,280,notice,PAPER);Button(p,12,159,296,42,"Return to main menu",1,0);
    } else if(page==PAGE_TEAM) {
        Heading(p,"Change team",1);
        Button(p,12,40,296,36,"CT forces",1,0);Button(p,12,84,296,36,"T forces",1,0);
        Button(p,12,128,296,36,"Spectator",1,0);Button(p,12,172,296,36,"Back",1,0);
    } else if (page==PAGE_JOIN || page==PAGE_ADDRESS) { DrawJoin(p);
    } else if (!keyboard && page == PAGE_QUIT) {
        Heading(p,"Leave match",1);
        Button(p,12,51,296,42,"Return to main menu",1,frontFocusVisible && quitFocus==0);
        Button(p,12,105,296,42,"Exit game",1,frontFocusVisible && quitFocus==1);
        Button(p,12,159,296,42,"Cancel",1,frontFocusVisible && quitFocus==2);
    } else if (!keyboard && page==PAGE_WELCOME) {
        if (loading[0]) DrawLoading(p); // the one-time setup, started from here
        else DrawWelcome(p);
    } else if (!keyboard && page) {
        DrawSettings(p);
    } else if (game && (!menuSlots || keyboard)) {
        DrawScoreboard(p);
    } else if (game) {
        Heading(p,title,1);
        if (buyMenu) Button(p,213,2,103,21,"A Auto Buy",1,0);
        for (int index=0;index<10;index++) {
            int i = MenuSlotAt(index);
            if (i < 0) break;
            int x,y,w,h;
            MenuGeometry(index,&x,&y,&w,&h);
            int active = menuSlots & (1<<i);
            if (!active && !options[i][0]) continue;
            Frame(p,x,y,w,h,PANEL,active ? BRASS : PANEL,active ? BRASS : PANEL);
            char number[3] = {(char)('0'+(i+1)%10),0};
            Label(p,x+6,y+(h-8)/2,10,number,active ? AMBER : DIM);
            Rect(p,x+18,y+5,1,h-10,BRASS);
            FitLabel(p,x+23,y+(h-(costs[i][0]?22:8))/2,w-27,
                options[i][0] ? options[i] : (i==9 ? "Close" : "Select"),active ? AMBER : DIM);
            if (costs[i][0]) {
                char price[18];
                snprintf(price,sizeof(price),"%s%s", costs[i][0]=='$' ? "" : "$",costs[i]);
                Label(p,x+23,y+(h-22)/2+14,w-27,price,active ? PAPER : DIM);
            }
        }
    } else DrawLoading(p);

    if ((!page || keyboard) && !loading[0]) {
        if (game) DrawMatchButtons(p);
        else {
            Button(p,12,214,200,25,"Options",0,0);
            Button(p,220,214,88,25,"Keyboard",0,0);
        }
    }
    dirty=0;
}

static int Hit(int x,int y,int left,int top,int w,int h)
{
    const int in=x>=left && x<left+w && y>=top && y<top+h;
    if (in && pressArmed) {
        pressArmed=0; pressSeen=1; dirty=1;
    }
    return in;
}

void CZUI_PanelHold(int x,int y) {
 if(frontSettingsHeld && !Hit(x,y,SETTINGS_X,HEADER_Y,ICON_SIZE,ICON_SIZE))frontSettingsHeld=0;
 if(optionsDown && !Hit(x,y,gameplay ? 4 : 12,214,gameplay ? 100 : 200,25))optionsDown=0;
}
void CZUI_PanelRelease(void) {
 if (frontSettingsHeld) {
     frontSettingsHeld = 0;
     if (page == PAGE_MAIN && !gameplay) {
         if (host.realtime-optionsSince>=0.8) debugUntil=host.realtime+10;
         else { OpenSettings(PAGE_MAIN); }
     }
     return;
 }
 if(!optionsDown)return;optionsDown=0;
 if(!gameplay && !page && host.realtime-optionsSince>=0.8) {debugUntil=host.realtime+5;dirty=1;return;}
 OpenSettings(PAGE_MAIN);
}

int CZUI_KeyboardHit(int x, int y, int keyboard)
{
    if (keyboard && frontFocusVisible) { frontFocusVisible=0; dirty=1; }
    if (loading[0] || page) return 0;
    if (!gameplay) return Hit(x,y,KEYBOARD_X,HEADER_Y,ICON_SIZE,ICON_SIZE);
    return Hit(x,y,keyboard ? 220 : 109,214,keyboard ? 88 : 101,25);
}

void CZUI_SetScopeWeapon(int capable)
{
    canScope=capable;
}

/* With the bomb out, A is the fire button, so holding it plants. */
void CZUI_SetBombWeapon(int active)
{
    bombOut=active;
}

int CZUI_PlantReady(void)
{
    return gameplay && page==PAGE_MAIN && !menuSlots && bombOut;
}

void CZUI_ScopeTap(void)
{
    if (gameplay && page==PAGE_MAIN && !menuSlots && canScope)
        Cbuf_AddText("+attack2 300;wait;-attack2 300\n");
}

static int CZUI_AutoBuy(void)
{
    if (!gameplay || page!=PAGE_MAIN || !buyMenu) return 0;
    QueueAutoBuy();
    CZUI_ClearMenu();
    return 1;
}

static int PanelTouch(int x, int y);
int CZUI_PanelTouch(int x, int y)
{
    if (ClosingGame()) return 1;
    pressArmed=1;
    const int used=PanelTouch(x,y);
    pressArmed=0;
    return used;
}

static int PanelTouch(int x, int y)
{
    if (CZNavBatchLabel()) {
        if (Hit(x,y,12,190,296,36)) CZNavBatchCancel();
        return 1;
    }
    if (frontFocusVisible) { frontFocusVisible=0; dirty=1; }
    if (page==PAGE_WELCOME) return loading[0] ? 1 : WelcomeTouch(x,y);
    if (page==PAGE_UPDATE) return UpdateTouch(x,y);
    if (IsWallpaperPage()) return WallpaperTouch(x,y);
    if (IsHandheldSettings()) return SettingsTouch(x,y);
    if (IsFrontPage() || page==PAGE_JOIN || page==PAGE_ADDRESS) return FrontTouch(x,y);
    if (loading[0] && !gameplay) return 1;
    if(page==PAGE_REPORT_QR){page=PAGE_MAIN;dirty=1;return 1;}
    if(page==PAGE_REPORT_PICK){
        for(int i=0;i<5;++i)if(Hit(x,y,12,49+i*30,296,27)){
            CZReport_Start(i);page=PAGE_MAIN;dirty=1;return 1;
        }
        if(Hit(x,y,12,208,296,27)){page=PAGE_MAIN;dirty=1;}
        return 1;
    }
    if(page==PAGE_REPORT_ACTIVE){
        if(Hit(x,y,12,119,296,34)){page=PAGE_MAIN;dirty=1;}
        else if(Hit(x,y,12,159,296,34)){CZReport_Stop();page=PAGE_REPORT_QR;dirty=1;}
        else if(Hit(x,y,12,199,296,34)){CZReport_Cancel();page=PAGE_MAIN;dirty=1;}
        return 1;
    }
    if (loading[0]) return 1;
    if(page==PAGE_REMATCH) {
        if (rematchHost && Hit(x,y,12,128,144,52)) RematchChoose(1);
        else if (rematchHost ? Hit(x,y,164,128,144,52) : Hit(x,y,12,128,296,52)) RematchChoose(0);
        return 1;
    }
    if(page==PAGE_NOTICE) { if(Hit(x,y,12,159,296,42)) {notice[0]=0;page=PAGE_MAIN;dirty=1;}return 1; }
    if(page==PAGE_TEAM) {
        if(Hit(x,y,12,40,296,36))Cbuf_AddText("jointeam 2\n");
        else if(Hit(x,y,12,84,296,36))Cbuf_AddText("jointeam 1\n");
        else if(Hit(x,y,12,128,296,36))Cbuf_AddText("jointeam 6\n");
        else if(!Hit(x,y,12,172,296,36))return 1;
        page=PAGE_MAIN;dirty=1;return 1;
    }
    if (page == PAGE_QUIT) {
        // The dialog stays up; the menu fades in when the match has been closed.
        if (Hit(x,y,12,51,296,42)) {UiFinishNow();CZLAN_Leaving();Cbuf_AddText("endgame;wait;menu_main\n");return 1;}
        else if (Hit(x,y,12,105,296,42)) {UiFinishNow();CZLAN_Leaving();Cbuf_AddText("quit\n");return 1;}
        else if (Hit(x,y,12,159,296,42)) { CloseQuitDialog(); return 1; }
        else return 1;
        page = PAGE_MAIN;
        dirty = 1;
        return 1;
    }
    if (!page) {
        if(gameplay && scoreCount>10 && !menuSlots && Hit(x,y,136,4,84,20)){scorePage=(scorePage+1)%((scoreCount+9)/10);dirty=1;return 1;}
        if (gameplay && Hit(x,y,215,214,101,25)) {
            quickBuy=1;
            settingsReturn=PAGE_MAIN;
            settingsFocus=BuyChoice("cz_autobuy_preset",6);
            FrontPage(PAGE_AUTOBUY);
            return 1;
        }
        if (gameplay && buyMenu && Hit(x,y,213,2,103,21)) {
            return CZUI_AutoBuy();
        }
        if(gameplay && Hit(x,y,4,184,100,25)) {CZUI_ClearMenu();page=PAGE_TEAM;dirty=1;return 1;}
        if(gameplay && Hit(x,y,109,184,101,25)){CZLAN_JoiningToggle();return 1;}
        if(gameplay && !menuSlots && CZLAN_Waiting() && Hit(x,y,4,148,CZLAN_IsHost()?152:312,30)){CZLAN_ReadyToggle();return 1;}
        if(gameplay && !menuSlots && CZLAN_Waiting() && CZLAN_IsHost() && Hit(x,y,164,148,152,30)){CZLAN_StartReady();return 1;}
        if (gameplay && Hit(x,y,215,184,101,25)) {
            CZUI_OpenQuitDialog();
            return 1;
        }
        if (Hit(x,y,gameplay ? 4 : 12,214,gameplay ? 100 : 200,25)) { optionsDown=1;optionsSince=host.realtime;return 1; }
        return 0;
    }
    return 0;
}

void CZUI_Touch(int x, int y)
{
    if (!gameplay || !menuSlots || x < 0 || x >= 320 || y < 28 || y >= 180) return;
    int index = -1;
    for (int i=0; i<10 && MenuSlotAt(i)>=0; ++i) {
        int bx,by,bw,bh;
        MenuGeometry(i,&bx,&by,&bw,&bh);
        pressArmed=1;
        if (Hit(x,y,bx,by,bw,bh)) { index = MenuSlotAt(i); break; }
    }
    pressArmed=0;
    if (index < 0 || !(menuSlots & (1 << index))) return;
    char command[24];
    const char *select = !strcmp(title, "Choose your faction") ? "joinclass " : "slot";
    snprintf(command, sizeof(command), "%s%d\n", select, index + 1);
    Cbuf_AddText(command);
    CZDiag_Log("phase=bottom_menu_select slot=%d", index + 1);
    CZUI_ClearMenu();
}


void CZUI_Intermission(int active) {
 static int wasActive;
 if(active && !wasActive)CZUI_Wake();
 wasActive=active;
}
#include "cz_setup_screen.inc"
#include "cz_ui_anim.inc"

void CZUI_Present(int keyboard,int shift) {
 // An animation waits for no flip: the game's frame matters more than the picture's.
 if(!dirty && gspIsPresentPending(GFX_BOTTOM))return;
 while(gspIsPresentPending(GFX_BOTTOM))gspWaitForVBlank();
 uint16_t *pixels=(uint16_t*)gfxGetFramebuffer(GFX_BOTTOM,GFX_LEFT,NULL,NULL);
 if(!pixels)return;
 UiPresent(pixels,keyboard,shift);
 GSPGPU_FlushDataCache(pixels,320*240*2);
 gfxScreenSwapBuffers(GFX_BOTTOM,false);
 if(ui.hold){ui.hold=0;UiFinishNow();}
 // A later redraw waits only if this queued flip has not completed.
}
