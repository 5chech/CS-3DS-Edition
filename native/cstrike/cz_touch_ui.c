#include "common.h"
#include <3ds.h>
#include <string.h>
#include <stdio.h>
#include "cz_touch_ui.h"
#include "cz3ds_diag.h"

#define UI_BG RGB8_to_565(17, 25, 35)
#define UI_BUTTON RGB8_to_565(36, 58, 77)
#define UI_TEXT RGB8_to_565(235, 241, 245)
#define UI_MUTED RGB8_to_565(120, 139, 151)

static int dirty = 1;
static int gameplay;
static char loading[96];
static int menuSlots;

void CZUI_SetContext(int context)
{
    int active = context == 1;
    if (gameplay != active) { gameplay = active; dirty = 1; }
    if (context != 2 && loading[0]) { loading[0] = 0; dirty = 1; }
    if (!active) CZUI_ClearMenu();
}
int CZUI_Gameplay(void) { return gameplay; }
void CZUI_Loading(const char *message)
{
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

void CZUI_SetMenu(int slots, const char *text)
{
    char clipped[sizeof(menuText)];
    snprintf(clipped, sizeof(clipped), "%s", text ? text : "");
    slots &= 1023;
    if (menuSlots == slots && !strcmp(menuText, clipped)) return;
    menuSlots = slots;
    memcpy(menuText, clipped, strlen(clipped) + 1);
    ParseMenu();
    dirty = 1;
}

void CZUI_ClearMenu(void)
{
    if (!menuSlots) return;
    menuSlots = 0;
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

static void Text(uint16_t *pixels, int x, int y, const char *text, uint16_t color)
{
    const ConsoleFont *font = &consoleGetDefault()->font;
    while (*text && x <= 312)
    {
        int ch = (unsigned char)*text++ - font->asciiOffset;
        if (ch >= 0 && ch < font->numChars)
            for (int row = 0; row < 8; row++)
                for (int col = 0; col < 8; col++)
                    if (font->gfx[ch * 8 + row] & (0x80 >> col))
                        pixels[(x + col) * 240 + 239 - y - row] = color;
        x += 8;
    }
}

void CZUI_Draw(uint16_t *pixels, int keyboard)
{
    if (!keyboard) Rect(pixels, 0, 0, 320, 240, UI_BG);
    if (!gameplay)
    {
        if (keyboard) Rect(pixels, 0, 0, 320, 42, UI_BG);
        Text(pixels, 16, 16, loading[0] ? "Loading" : "Counter-Strike", UI_TEXT);
        if (!keyboard)
        {
            Text(pixels, 8, 80, loading[0] ? loading : "Use the top-screen menu", UI_TEXT);
            Text(pixels, 8, 112, loading[0] ? "Please wait..." : "A select   B back", UI_MUTED);
        }
    }
    else if (!keyboard && menuSlots)
    {
        Text(pixels, 8, 8, title, UI_TEXT);
        for (int i = 0; i < 10; i++)
        {
            int x = 4 + (i % 2) * 160;
            int y = 28 + (i / 2) * 36;
            char label[20];
            snprintf(label, sizeof(label), "%d %s", (i + 1) % 10,
                options[i][0] ? options[i] : (i == 9 ? "Close" : "Select"));
            Rect(pixels, x, y, 152, 32, UI_BUTTON);
            uint16_t color = menuSlots & (1 << i) ? UI_TEXT : UI_MUTED;
            Text(pixels, x + 4, y + (costs[i][0] ? 5 : 12), label, color);
            if (costs[i][0])
            {
                char price[16];
                snprintf(price, sizeof(price), "$%s", costs[i]);
                Text(pixels, x + 4, y + 20, price, color);
            }
        }
    }
    else
    {
        static const char *labels[] = {"CT", "Terrorist", "Buy", "Quit"};
        for (int i = 0; i < 4; i++)
        {
            Rect(pixels, i * 80 + 2, 2, 76, 38, UI_BUTTON);
            Text(pixels, i * 80 + 4, 17, labels[i], UI_TEXT);
        }
        if (!keyboard)
        {
            Text(pixels, 16, 68, "Choose a team to enter the match", UI_TEXT);
            Text(pixels, 16, 100, "START menu   SELECT console", UI_MUTED);
        }
    }
    Rect(pixels, 108, 214, 104, 26, UI_BUTTON);
    Text(pixels, 128, 224, "Keyboard", UI_TEXT);
    dirty = 0;
}

void CZUI_Touch(int x, int y)
{
    if (!gameplay || !menuSlots || x < 0 || x >= 320 || y < 28 || y >= 208) return;
    int row = (y - 28) / 36;
    if ((y - 28) % 36 >= 32 || x % 160 < 4 || x % 160 >= 156) return;
    int index = row * 2 + x / 160;
    if (!(menuSlots & (1 << index))) return;
    char command[24];
    snprintf(command, sizeof(command), "slot%d\n", index + 1);
    Cbuf_AddText(command);
    CZDiag_Log("phase=bottom_menu_select slot=%d", index + 1);
    CZUI_ClearMenu();
}
