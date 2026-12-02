#include "common.h"
#include <3ds.h>
#include <string.h>
#include <stdio.h>
#include "cz_touch_ui.h"
#include "cz_controls.h"
#include "cz3ds_diag.h"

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
#define DIM RGB8_to_565(147,145,124)

enum { PAGE_MAIN, PAGE_DISPLAY, PAGE_CONTROLS, PAGE_QUIT };
static int page;

static int dirty = 1;
static int gameplay;
static char loading[96];
static int menuSlots;
static int buyMenu;
static int blanked;
static int backlightOff;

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
    if (gameplay != active) { CZUI_Wake(); gameplay = active; page = PAGE_MAIN; dirty = 1; }
    if (context != 2 && loading[0]) { loading[0] = 0; dirty = 1; }
    if (!active) CZUI_ClearMenu();
}
int CZUI_Gameplay(void) { return gameplay; }
void CZUI_Loading(const char *message)
{
    CZUI_Wake();
    page = PAGE_MAIN;
    gameplay = 0;
    CZUI_ClearMenu();
    snprintf(loading, sizeof(loading), "%s", message ? message : "Loading map");
    dirty = 1;
    uint16_t *pixels = (uint16_t *)gfxGetFramebuffer(GFX_BOTTOM, GFX_LEFT, NULL, NULL);
    if (pixels) { CZUI_Draw(pixels, 0); gfxFlushBuffers(); }
}
static char menuText[1024];
static char title[40];
static char options[10][19];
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

int CZUI_HasMenu(void) { return gameplay && menuSlots != 0; }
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

static void Button(uint16_t *p, int x, int y, int w, int h, const char *s, int game, int selected)
{
    Frame(p, x,y,w,h, game ? PANEL : selected ? WELL : STEAM,
        game ? BRASS : selected ? SHADE : LIGHT, game ? BRASS : selected ? LIGHT : SHADE);
    Label(p, x+8, y+(h-8)/2, w-13, s, game ? AMBER : selected ? GOLD : PAPER);
}

static void Heading(uint16_t *p, const char *name, int game)
{
    Rect(p, 0,0,320,26, game ? INK : STEAM);
    // Four sight ticks at native resolution, shared by the settings and match headers.
    uint16_t line = game ? AMBER : GOLD;
    Rect(p, 8,12,5,2,line); Rect(p, 17,12,5,2,line);
    Rect(p, 14,6,2,5,line); Rect(p, 14,15,2,5,line);
    Label(p, 28,9,282,name,game ? AMBER : PAPER);
    Rect(p, 0,25,320,1,game ? BRASS : SHADE);
}

static void DrawSettings(uint16_t *p)
{
    char text[50];
    Heading(p, "Handheld options", 0);
    Button(p,8,30,83,22,"Display",0,page==PAGE_DISPLAY);
    Button(p,92,30,96,22,"Controls",0,page==PAGE_CONTROLS);
    Frame(p,7,51,306,158,STEAM,LIGHT,SHADE);
    if (page == PAGE_DISPLAY) {
        const char *names[] = {"Frame counter","HUD scale","Radar scale"};
        for (int i=0; i<3; ++i) {
            int y=60+i*46;
            Label(p,19,y+10,110,names[i],PAPER);
            if (!i) Button(p,158,y,138,30,CZCS_ShowFPS() ? "[x]  Show FPS" : "[ ]  Show FPS",0,0);
            else {
                snprintf(text,sizeof(text),"%.3f", i==1 ? CZCS_HUDSize() : CZCS_RadarScale());
                Button(p,158,y,34,30,"-",0,0);
                Label(p,204,y+11,53,text,GOLD);
                Button(p,262,y,34,30,"+",0,0);
            }
        }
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

void CZUI_Draw(uint16_t *p, int keyboard)
{
    if (blanked) {
        Rect(p,0,0,320,240,0);
        dirty = 0;
        return;
    }
    int game = gameplay && !page;
    if (!keyboard) Rect(p,0,0,320,240,game ? INK : STEAM);
    if (!keyboard && page == PAGE_QUIT) {
        Heading(p,"Leave match",1);
        Button(p,12,51,296,42,"Return to main menu",1,0);
        Button(p,12,105,296,42,"Exit to Homebrew Launcher",1,0);
        Button(p,12,159,296,42,"Cancel",1,0);
    } else if (!keyboard && page) {
        DrawSettings(p);
    } else if (game && (!menuSlots || keyboard)) {
        Button(p,4,2,100,38,"CT forces",1,0);
        Button(p,110,2,100,38,"T forces",1,0);
        Button(p,216,2,100,38,"Quit",1,0);
        if (!keyboard) {
            Label(p,12,61,295,"MATCH CONTROLS",AMBER);
            Rect(p,12,76,296,1,BRASS);
            if (!CZCS_Custom()) {
                Label(p,16,94,285,"ZL / ZR    Cycle equipment",PAPER);
                Label(p,16,119,285,"R Fire     L Crouch     X Jump",PAPER);
                Label(p,16,142,285,"B Buy      Y Reload     A Use",PAPER);
            } else {
                Label(p,16,94,285,"Custom controls",PAPER);
            }
            Label(p,16,163,290,"START   Game menu",DIM);
            Label(p,16,183,290,"SELECT   Console",DIM);
        }
    } else if (game) {
        Heading(p,title,1);
        if (buyMenu) Button(p,213,2,103,21,"Auto-buy",1,0);
        for (int index=0;index<10;index++) {
            int i = MenuSlotAt(index);
            if (i < 0) break;
            int x=4+(index%2)*160, y=28+(index/2)*36;
            int active = menuSlots & (1<<i);
            if (!active && !options[i][0]) continue;
            Frame(p,x,y,152,32,PANEL,active ? BRASS : PANEL,active ? BRASS : PANEL);
            char number[3] = {(char)('0'+(i+1)%10),0};
            Label(p,x+6,y+12,10,number,active ? AMBER : DIM);
            Rect(p,x+18,y+5,1,22,BRASS);
            Label(p,x+23,y+(costs[i][0]?5:12),126,
                options[i][0] ? options[i] : (i==9 ? "Close" : "Select"),active ? AMBER : DIM);
            if (costs[i][0]) {
                char price[18];
                snprintf(price,sizeof(price),"%s%s", costs[i][0]=='$' ? "" : "$",costs[i]);
                Label(p,x+23,y+19,124,price,active ? PAPER : DIM);
            }
        }
    } else {
        Heading(p, loading[0] ? "Counter-Strike   /   Loading" : "Counter-Strike",0);
        if (!keyboard) {
            Frame(p,8,38,304,166,WELL,SHADE,LIGHT);
            Label(p,21,54,273,loading[0] ? "Loading" : "Play locally",GOLD);
            Rect(p,20,73,280,1,SHADE);
            if (loading[0]) Label(p,21,94,276,loading,PAPER);
            else {
                Button(p,20,85,280,38,"Create game",0,0);
                Button(p,20,130,280,33,"Handheld options",0,0);
                if (FS_FileExists("maps/de_dust2.nav", true))
                    Button(p,20,168,280,32,"Dust II vs. one bot",0,0);
            }
        }
    }
    if (!page || keyboard) {
        if (!keyboard && game) Button(p,3,214,100,25,"Options",1,0);
        Button(p,109,214,103,25,keyboard ? "Hide keys" : "Keyboard",game,0);
        if (!keyboard) Button(p,217,214,100,25,"Backlight",game,0);
    }
    dirty=0;
}

static int Hit(int x,int y,int left,int top,int w,int h)
{
    return x>=left && x<left+w && y>=top && y<top+h;
}

int CZUI_PanelTouch(int x, int y)
{
    if (loading[0]) return 0;
    if (page == PAGE_QUIT) {
        if (Hit(x,y,12,51,296,42)) Cbuf_AddText("endgame;wait;menu_main\n");
        else if (Hit(x,y,12,105,296,42)) Cbuf_AddText("quit\n");
        else if (!Hit(x,y,12,159,296,42)) return 1;
        page = PAGE_MAIN;
        dirty = 1;
        return 1;
    }
    if (!page) {
        if (Hit(x,y,217,214,100,25)) { Blank(); return 1; }
        if (gameplay && buyMenu && Hit(x,y,213,2,103,21)) {
            Cbuf_AddText("slot10;autobuy\n");
            CZUI_ClearMenu();
            return 1;
        }
        if (gameplay && !menuSlots && Hit(x,y,216,2,100,38)) {
            page = PAGE_QUIT;
            dirty = 1;
            return 1;
        }
        if (!gameplay && Hit(x,y,20,168,280,32) &&
            FS_FileExists("maps/de_dust2.nav", true)) {
            Cbuf_AddText("endgame;menu_connectionprogress localserver;wait;wait;wait;"
                "deathmatch 1;coop 0;sv_lan 1;maxplayers 2;set cz_bot_match 1;"
                "latch;map de_dust2\n");
            return 1;
        }
        if (!gameplay && Hit(x,y,20,85,280,38)) { Cbuf_AddText("menu_creategame\n"); return 1; }
        if ((!gameplay && Hit(x,y,20,130,280,33)) || (gameplay && Hit(x,y,3,214,100,25))) {
            page=PAGE_DISPLAY; dirty=1; return 1;
        }
        return 0;
    }
    if (Hit(x,y,224,214,80,25)) page=PAGE_MAIN;
    else if (Hit(x,y,8,30,83,22)) page=PAGE_DISPLAY;
    else if (Hit(x,y,92,30,96,22)) page=PAGE_CONTROLS;
    else if (page==PAGE_DISPLAY) {
        if (Hit(x,y,158,60,138,30)) CZCS_ToggleFPS();
        for (int i=0;i<2;i++) {
            int top=106+i*46;
            if (Hit(x,y,158,top,34,30)) CZCS_SetSize(i,-1);
            if (Hit(x,y,262,top,34,30)) CZCS_SetSize(i,1);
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
    if (!gameplay || !menuSlots || x < 0 || x >= 320 || y < 28 || y >= 208) return;
    int row = (y - 28) / 36;
    if ((y - 28) % 36 >= 32 || x % 160 < 4 || x % 160 >= 156) return;
    int index = MenuSlotAt(row * 2 + x / 160);
    if (index < 0 || !(menuSlots & (1 << index))) return;
    char command[24];
    snprintf(command, sizeof(command), "slot%d\n", index + 1);
    Cbuf_AddText(command);
    CZDiag_Log("phase=bottom_menu_select slot=%d", index + 1);
    CZUI_ClearMenu();
}
