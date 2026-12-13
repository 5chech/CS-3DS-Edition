#include "common.h"
#include "mathlib.h"
#include <3ds.h>
#include <string.h>
#include <stdio.h>
#include "cz_touch_ui.h"
#include "cz_controls.h"
#include "cz3ds_diag.h"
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

enum { PAGE_MAIN, PAGE_DISPLAY, PAGE_CONTROLS, PAGE_QUIT, PAGE_JOIN, PAGE_ADDRESS, PAGE_TEAM, PAGE_NOTICE, PAGE_NETWORK, PAGE_REPORT_PICK, PAGE_REPORT_ACTIVE, PAGE_REPORT_QR, PAGE_MODES, PAGE_MAPS, PAGE_SETUP, PAGE_EXIT_APP };
static int page;
static char notice[96];
static int optionsDown;
static double optionsSince, debugUntil;

static int dirty = 1;
static int gameplay;
static char loading[96];
static int menuSlots;
static int buyMenu;
static int blanked;
static int backlightOff;
static int teamSize = 1, difficulty, wifiHost, selectedMap = -1;
static char joinAddress[16];
void CZUI_Refresh(void) { dirty=1; }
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
typedef struct { char name[33]; int kills, deaths, ping, team, index; } Score;
static Score scores[32], pending[32];
static int scoreCount, pendingCount, scorePage;
void CZUI_ScoreBegin(void) { pendingCount = 0; }
void CZUI_ScoreRow(int index, const char *name, int kills, int deaths, int ping, int team)
{
    if (!name || !name[0] || pendingCount >= 32) return;
    Score *s = &pending[pendingCount++];
    memset(s, 0, sizeof(*s));
    snprintf(s->name, sizeof(s->name), "%.32s", name);
    s->index=index; s->kills = kills; s->deaths = deaths; s->ping = ping; s->team = team;
}
void CZUI_ScoreEnd(void)
{
    if (scoreCount != pendingCount || memcmp(scores, pending, pendingCount * sizeof(Score))) {
        memcpy(scores, pending, pendingCount * sizeof(Score));
        scoreCount = pendingCount;
        if(scorePage*6>=scoreCount)scorePage=0;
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
    if (context != 2 && loading[0]) { loading[0] = 0; dirty = 1; }
    if (!active) CZUI_ClearMenu();
}
int CZUI_Gameplay(void) { return gameplay; }
void CZUI_Notice(const char *message) {
 CZUI_Wake(); snprintf(notice,sizeof(notice),"%s",message);loading[0]=0;page=PAGE_NOTICE;dirty=1;
}
static void FreeFrontArtwork(void);

void CZUI_Loading(const char *message)
{
    FreeFrontArtwork();
 notice[0]=0;optionsDown=0;
    CZUI_Wake();
    page = PAGE_MAIN;
    gameplay = 0;
    CZUI_ClearMenu();
    snprintf(loading, sizeof(loading), "%s", message ? message : "Loading map");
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
int CZUI_Dirty(void) { return dirty; }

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

// Proportional advance keeps stock menu titles and prices readable on 320 pixels.
static int Label(uint16_t *p, int x, int y, int width, const char *s, uint16_t color)
{
    const ConsoleFont *font = &consoleGetDefault()->font;
    int end = x + width;
    while (*s) {
        int code = (unsigned char)*s++ - font->asciiOffset;
        if (code < 0 || code >= font->numChars) continue;
        const uint8_t *glyph = font->gfx + code * 8;
        int mask = 0;
        for (int r = 0; r < 8; ++r) mask |= glyph[r];
        if (!mask) { x += 4; continue; }
        int left = 0, right = 7;
        while (!(mask & (0x80 >> left))) ++left;
        while (!(mask & (0x80 >> right))) --right;
        if (x + right - left >= end) break;
        for (int c = left; c <= right; ++c)
            for (int r = 0; r < 8; ++r)
                if (glyph[r] & (0x80 >> c)) p[(x + c - left) * 240 + 239 - y - r] = color;
        x += right - left + 2;
    }
    return x;
}

static int TextWidth(const char *s)
{
    const ConsoleFont *font = &consoleGetDefault()->font;
    int width = 0;
    while (*s) {
        int code = (unsigned char)*s++ - font->asciiOffset;
        if (code < 0 || code >= font->numChars) continue;
        const uint8_t *glyph = font->gfx + code * 8;
        int mask = 0;
        for (int r=0; r<8; ++r) mask |= glyph[r];
        if (!mask) { width += 4; continue; }
        int left=0, right=7;
        while (!(mask & (0x80 >> left))) ++left;
        while (!(mask & (0x80 >> right))) --right;
        width += right-left+2;
    }
    return width;
}
static void FitLabel(uint16_t *p, int x, int y, int width, const char *s, uint16_t color)
{
    char fitted[64];
    snprintf(fitted,sizeof(fitted),"%.60s",s);
    if (TextWidth(fitted) > width) {
        int count = strlen(fitted);
        while (count && TextWidth(fitted) + TextWidth("...") > width) fitted[--count] = 0;
        strcat(fitted,"...");
    }
    Label(p,x,y,width,fitted,color);
}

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
    Rect(p, 0,0,320,26, (game || page == PAGE_QUIT || page == PAGE_TEAM || page == PAGE_NOTICE) ? INK : STEAM);
    // Four sight ticks at native resolution, shared by the settings and match headers.
    uint16_t line = game ? AMBER : GOLD;
    Rect(p, 8,12,5,2,line); Rect(p, 17,12,5,2,line);
    Rect(p, 14,6,2,5,line); Rect(p, 14,15,2,5,line);
    Label(p, 28,9,(game && buyMenu && !page) ? 177 : 282,name,game ? AMBER : PAPER);
    Rect(p, 0,25,320,1,game ? BRASS : SHADE);
}

static void DrawSettings(uint16_t *p)
{
    char text[50];
    Heading(p, "Handheld options", 0);
    Button(p,8,30,96,22,"Display",0,page==PAGE_DISPLAY);
    Button(p,110,30,96,22,"Controls",0,page==PAGE_CONTROLS);
    Button(p,212,30,100,22,"Network",0,page==PAGE_NETWORK);
    Frame(p,7,51,306,158,STEAM,LIGHT,SHADE);
    if (page == PAGE_DISPLAY) {
        const char *names[] = {"Frame counter","HUD scale","Radar scale","Brightness"};
        for (int i=0; i<4; ++i) {
            int y=60+i*36;
            Label(p,19,y+10,110,names[i],PAPER);
            if (!i) Button(p,158,y,138,30,CZCS_ShowFPS() ? "[x]  Show FPS" : "[ ]  Show FPS",0,0);
            else {
                snprintf(text,sizeof(text),i==3 ? "%.1f" : "%.3f", i==1 ? CZCS_HUDSize() : i==2 ? CZCS_RadarScale() : Cvar_VariableValue("gamma"));
                Button(p,158,y,34,30,"-",0,0);
                Label(p,204,y+11,53,text,GOLD);
                Button(p,262,y,34,30,"+",0,0);
            }
        }
    } else if(page==PAGE_NETWORK) {
        Button(p,15,65,289,34,CZCS_AutoJoin() ? "[x] Auto-join found games" : "[ ] Auto-join found games",0,0);
        Button(p,15,106,289,34,CZCS_ReportsEnabled() ? "[x] Bug report shortcut" : "[ ] Bug report shortcut",0,0);
        Label(p,19,159,280,"L + R + Select opens reports",PAPER);
        Label(p,19,180,280,"Auto-join only while browsing",PAPER);
    } else {
        Button(p,15,57,289,24,CZCS_Custom() ? "Profile     Custom" : "Profile     Standard",0,1);
        for (int i=0; i<CZCS_BUTTON_COUNT; ++i) {
            int x=15+(i%2)*146, y=85+(i/2)*24;
            snprintf(text,sizeof(text),"%s   %s",CZCS_ButtonLabel(i),CZCS_ActionLabel(i));
            if (CZCS_Custom()) Button(p,x,y,143,22,text,0,0);
            else Label(p,x+7,y+7,130,text,PAPER);
        }
    }
    Button(p,224,214,80,25,"Done",0,0);
}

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
            Label(p,x+(96-TextWidth(key))/2,y+8,20,key,GOLD);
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
            FitLabel(p,21,y+6,180,CZLAN_PeerMap(i),PAPER);
            FitLabel(p,21,y+22,200,CZLAN_PeerAddress(i),DIM);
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
    int game = gameplay && !page;
    if (keyboard) {
        Rect(p,0,0,320,59,INK);
        if (!gameplay && page == PAGE_MAIN) {
            LargeLabel(p,12,8,"TOUCH KEYBOARD",GOLD);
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
    if (!keyboard) Rect(p,0,0,320,240,(game || page == PAGE_QUIT || page == PAGE_TEAM || page == PAGE_NOTICE) ? INK : STEAM);
    if(page==PAGE_NOTICE) {
        Heading(p,"Match ended",1);FitLabel(p,20,90,280,notice,PAPER);Button(p,12,159,296,42,"Return to main menu",1,0);
    } else if(page==PAGE_TEAM) {
        Heading(p,"Change team",1);
        Button(p,12,40,296,36,"CT forces",1,0);Button(p,12,84,296,36,"T forces",1,0);
        Button(p,12,128,296,36,"Spectator",1,0);Button(p,12,172,296,36,"Back",1,0);
    } else if (page==PAGE_JOIN || page==PAGE_ADDRESS) { DrawJoin(p);
    } else if (!keyboard && page == PAGE_QUIT) {
        Heading(p,"Leave match",1);
        Button(p,12,51,296,42,"Return to main menu",1,0);
        Button(p,12,105,296,42,"Exit to Homebrew Launcher",1,0);
        Button(p,12,159,296,42,"Cancel",1,0);
    } else if (!keyboard && page) {
        DrawSettings(p);
    } else if (game && (!menuSlots || keyboard)) {
        int waiting=CZLAN_Waiting(), height=waiting ? 142 : 177;
        Frame(p,4,2,312,height,PANEL,BRASS,BRASS);
        FitLabel(p,12,10,scoreCount>6 ? 120 : 212,CZLAN_HostAddress()[0] ? CZLAN_HostAddress() : "SCOREBOARD",AMBER);
        Label(p,235,10,18,"K",DIM);Label(p,260,10,18,"D",DIM);Label(p,283,10,29,"PING",DIM);
        if(scoreCount>6){char pages[24];snprintf(pages,sizeof(pages),"%d / %d >",scorePage+1,(scoreCount+5)/6);Button(p,136,4,84,20,pages,1,0);}
        if(waiting) {
            char text[64];
            if(!CZLAN_CanReady())snprintf(text,sizeof(text),"Choose a team and faction");
            else if(CZLAN_Humans()<2)snprintf(text,sizeof(text),"Waiting for another player");
            else snprintf(text,sizeof(text),"Ready: %d / %d",CZLAN_Readies(),CZLAN_Humans());
            Label(p,12,28,296,text,AMBER);
        }
        Rect(p,10,waiting ? 44 : 26,300,1,BRASS);
        int row=0, seen=0;
        for(int team=2;team>=0;--team)for(int i=0;i<scoreCount && row<6;++i) {
            const Score *s=&scores[i];if((s->team==1 || s->team==2 ? s->team : 0)!=team)continue;
            if(seen++<scorePage*6)continue;
            int y=(waiting ? 53 : 37)+row++*(waiting ? 14 : 22);
            char value[16];int ready=CZLAN_PlayerReady(s->index);
            Label(p,12,y,18,team==2 ? "CT" : team==1 ? "T" : "-",team==2 ? PAPER : team==1 ? AMBER : DIM);
            if(team && ready>=0)Rect(p,35,y+1,4,6,ready ? READY : NOT_READY);
            FitLabel(p,44,y,181,s->name,PAPER);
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
    } else if (game) {
        Heading(p,title,1);
        if (buyMenu) Button(p,213,2,103,21,"Auto-buy",1,0);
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
    } else {
        FrontHeader(p,"LOADING",296);
        Frame(p,12,204,296,24,PANEL,BRASS,BRASS);
        Rect(p,12,204,3,24,AMBER);
        FitLabel(p,27,212,264,loading,PAPER);
    }

    if ((!page || keyboard) && !loading[0]) {
        Button(p,game ? 4 : 12,214,game ? 100 : 200,25,"Options",game,0);
        Button(p,game ? 109 : 220,214,game ? 101 : 88,25,"Keyboard",game,0);
        if (game) {
            Button(p,215,214,101,25,"Backlight",1,0);
            Button(p,4,184,100,25,"Change team",1,0);
            GameAction(p,109,184,101,25,CZLAN_InMatch() ? CZLAN_JoiningOpen() ? "Joining: On" : "Joining: Off" : "Offline",CZLAN_IsHost());
            Button(p,215,184,101,25,"Quit",1,0);
        }
    }
    dirty=0;
}

static int Hit(int x,int y,int left,int top,int w,int h)
{
    return x>=left && x<left+w && y>=top && y<top+h;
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
         else { settingsReturn=PAGE_MAIN; FrontPage(PAGE_DISPLAY); }
     }
     return;
 }
 if(!optionsDown)return;optionsDown=0;
 settingsReturn=PAGE_MAIN;
 if(!gameplay && !page && host.realtime-optionsSince>=0.8) {debugUntil=host.realtime+5;dirty=1;return;}
 page=PAGE_DISPLAY;dirty=1;
}

int CZUI_KeyboardHit(int x, int y, int keyboard)
{
    if (keyboard && frontFocusVisible) { frontFocusVisible=0; dirty=1; }
    if (loading[0] || page) return 0;
    if (!gameplay) return Hit(x,y,KEYBOARD_X,HEADER_Y,ICON_SIZE,ICON_SIZE);
    return Hit(x,y,keyboard ? 220 : 109,214,keyboard ? 88 : 101,25);
}

int CZUI_PanelTouch(int x, int y)
{
    if (frontFocusVisible) { frontFocusVisible=0; dirty=1; }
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
    if(page==PAGE_NOTICE) { if(Hit(x,y,12,159,296,42)) {notice[0]=0;page=PAGE_MAIN;dirty=1;}return 1; }
    if(page==PAGE_TEAM) {
        if(Hit(x,y,12,40,296,36))Cbuf_AddText("jointeam 2\n");
        else if(Hit(x,y,12,84,296,36))Cbuf_AddText("jointeam 1\n");
        else if(Hit(x,y,12,128,296,36))Cbuf_AddText("jointeam 6\n");
        else if(!Hit(x,y,12,172,296,36))return 1;
        page=PAGE_MAIN;dirty=1;return 1;
    }
    if (page == PAGE_QUIT) {
        if (Hit(x,y,12,51,296,42)) {CZLAN_Leaving();Cbuf_AddText("endgame;wait;menu_main\n");}
        else if (Hit(x,y,12,105,296,42)) {CZLAN_Leaving();Cbuf_AddText("quit\n");}
        else if (!Hit(x,y,12,159,296,42)) return 1;
        page = PAGE_MAIN;
        dirty = 1;
        return 1;
    }
    if (!page) {
        if(gameplay && scoreCount>6 && !menuSlots && Hit(x,y,136,4,84,20)){scorePage=(scorePage+1)%((scoreCount+5)/6);dirty=1;return 1;}
        if (gameplay && Hit(x,y,215,214,101,25)) { Blank(); return 1; }
        if (gameplay && buyMenu && Hit(x,y,213,2,103,21)) {
            Cbuf_AddText("slot10;autobuy\n");
            CZUI_ClearMenu();
            return 1;
        }
        if(gameplay && Hit(x,y,4,184,100,25)) {CZUI_ClearMenu();page=PAGE_TEAM;dirty=1;return 1;}
        if(gameplay && Hit(x,y,109,184,101,25)){CZLAN_JoiningToggle();return 1;}
        if(gameplay && !menuSlots && CZLAN_Waiting() && Hit(x,y,4,148,CZLAN_IsHost()?152:312,30)){CZLAN_ReadyToggle();return 1;}
        if(gameplay && !menuSlots && CZLAN_Waiting() && CZLAN_IsHost() && Hit(x,y,164,148,152,30)){CZLAN_StartReady();return 1;}
        if (gameplay && Hit(x,y,215,184,101,25)) {
            page = PAGE_QUIT;
            dirty = 1;
            return 1;
        }
        if (Hit(x,y,gameplay ? 4 : 12,214,gameplay ? 100 : 200,25)) { optionsDown=1;optionsSince=host.realtime;return 1; }
        return 0;
    }
    if (Hit(x,y,224,214,80,25)) FrontPage(settingsReturn);
    else if (Hit(x,y,8,30,96,22)) page=PAGE_DISPLAY;
    else if (Hit(x,y,110,30,96,22)) page=PAGE_CONTROLS;
    else if(Hit(x,y,212,30,100,22)) page=PAGE_NETWORK;
    else if(page==PAGE_NETWORK){if(Hit(x,y,15,65,289,34))CZCS_ToggleAutoJoin();else if(Hit(x,y,15,106,289,34))CZCS_ToggleReports();}
    else if (page==PAGE_DISPLAY) {
        if (Hit(x,y,158,60,138,30)) CZCS_ToggleFPS();
        for (int i=0;i<3;i++) {
            int top=96+i*36;
            if (Hit(x,y,158,top,34,30) || Hit(x,y,262,top,34,30)) {
                int step=x<200 ? -1 : 1;
                if(i<2)CZCS_SetSize(i==1,step);
                else Cvar_SetFloat("gamma",bound(0.5f,roundf((Cvar_VariableValue("gamma")+step*0.1f)*10.0f)/10.0f,2.3f));
            }
        }
    } else {
        if (Hit(x,y,15,57,289,24)) CZCS_ToggleProfile();
        for (int i=0;i<CZCS_BUTTON_COUNT;i++)
            if (Hit(x,y,15+(i%2)*146,85+(i/2)*24,143,22)) CZCS_NextAction(i);
    }
    dirty=1;
    return 1;
}

void CZUI_Touch(int x, int y)
{
    if (!gameplay || !menuSlots || x < 0 || x >= 320 || y < 28 || y >= 180) return;
    int index = -1;
    for (int i=0; i<10 && MenuSlotAt(i)>=0; ++i) {
        int bx,by,bw,bh;
        MenuGeometry(i,&bx,&by,&bw,&bh);
        if (Hit(x,y,bx,by,bw,bh)) { index = MenuSlotAt(i); break; }
    }
    if (index < 0 || !(menuSlots & (1 << index))) return;
    char command[24];
    snprintf(command, sizeof(command), "slot%d\n", index + 1);
    Cbuf_AddText(command);
    CZDiag_Log("phase=bottom_menu_select slot=%d", index + 1);
    CZUI_ClearMenu();
}


void CZUI_Intermission(int active) {
 static int wasActive;
 if(active && !wasActive)CZUI_Wake();
 wasActive=active;
}
void CZUI_Present(int keyboard,int shift) {
 while(gspIsPresentPending(GFX_BOTTOM))gspWaitForVBlank();
 uint16_t *pixels=(uint16_t*)gfxGetFramebuffer(GFX_BOTTOM,GFX_LEFT,NULL,NULL);
 if(!pixels)return;
 if(keyboard)memcpy(pixels,keyboardOverlay_bin,320*240*2);
 CZUI_Draw(pixels,keyboard);
 if(keyboard && shift)Rect(pixels,20,152,3,3,READY);
 GSPGPU_FlushDataCache(pixels,320*240*2);
 gfxScreenSwapBuffers(GFX_BOTTOM,false);
 // A later redraw waits only if this queued flip has not completed.
}
