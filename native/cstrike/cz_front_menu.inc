/* Front menu. Drawing and input share the same card geometry. */
enum { FRONT_PLAY, FRONT_HOST, FRONT_JOIN, FRONT_SETTINGS, FRONT_BACK,
       FRONT_CATEGORY, FRONT_MAP, FRONT_RANDOM_MAP, FRONT_NUMBER, FRONT_PICK,
       FRONT_DIFFICULTY, FRONT_TEAM, FRONT_START, FRONT_KEYBOARD, FRONT_POWER, FRONT_CANCEL, FRONT_QUIT, FRONT_INFO, FRONT_LIMIT, FRONT_ASSISTS, FRONT_PLAYERS, FRONT_RULE,
       FRONT_REFRESH, FRONT_ADDRESS, FRONT_PEER, FRONT_DIGIT, FRONT_CONNECT };
enum { GROUP_BOMB, GROUP_HOSTAGE, GROUP_VIP, GROUP_ALL, GROUP_RECENT };
enum { ART_PLAY, ART_HOST, ART_JOIN, ART_BOMB, ART_HOSTAGE, ART_VIP, ART_FALLBACK, ART_COUNT };
enum { MAPS_PER_PAGE = 6, HEADER_Y = 4, ICON_SIZE = 24, MAP_W = 120, MAP_H = 78,
       SETTINGS_X = 228, KEYBOARD_X = 256, POWER_X = 284 };
static const struct { int width, height; } artSize[ART_COUNT] = {
    {296,92}, {144,70}, {144,70}, {96,90}, {96,90}, {96,90}, {116,70}
};

typedef struct {
    int x, y, w, h, action, value, art;
    const char *label;
} FrontCard;

/* Where the D-pad goes from one card, the same way on every page. Up and down take the next row
 * that way, and in it the card most nearly in line; left and right stay in the row. Cards with
 * either skipped action are passed over, and with nowhere to go the highlight stays. */
static int CardStep(const FrontCard *cards,int count,int from,unsigned keys,int skip,int skipToo)
{
    const FrontCard *c=&cards[from];
    const int vertical=(keys & (KEY_DUP|KEY_DDOWN))!=0;
    const int back=(keys & (vertical ? KEY_DUP : KEY_DLEFT))!=0;
    int nearest=10000, best=from, score=1000000;
    // For up and down, first find how far off the next row is.
    for (int pass=vertical ? 0 : 1;pass<2;++pass)
        for (int i=0;i<count;++i) {
            const FrontCard *o=&cards[i];
            if (i==from || o->action==skip || o->action==skipToo) continue;
            const int away=vertical ? (back ? c->y-(o->y+o->h) : o->y-(c->y+c->h))
                : (back ? c->x-(o->x+o->w) : o->x-(c->x+c->w));
            if (away<-2) continue;
            int rank;
            if (vertical) {
                if (!pass) { if (away<nearest) nearest=away; continue; }
                if (away>nearest+6) continue;
                const int apart=o->x>c->x+c->w ? o->x-(c->x+c->w) : c->x>o->x+o->w ? c->x-(o->x+o->w) : 0;
                // Left edges or middles in line, so that a wide card leads to the first of a row.
                int line=abs(o->x-c->x);
                if (abs(2*o->x+o->w-2*c->x-c->w)/2<line) line=abs(2*o->x+o->w-2*c->x-c->w)/2;
                rank=apart*1000+line;
            } else {
                if (o->y>=c->y+c->h || c->y>=o->y+o->h) continue;
                rank=away*1000+abs(2*o->y+o->h-2*c->y-c->h);
            }
            if (rank<score) { score=rank; best=i; }
        }
    return best;
}

static int frontFocus, frontGroup, frontOffset;
static int homeLower = 1, homeHeader = 3;
enum { JOIN_STATUS_Y = 41, JOIN_PEER_Y = 80, JOIN_PEER_STEP = 43,
       JOIN_ACTION_Y = 210, ADDRESS_KEYS_Y = 96, ADDRESS_KEY_STEP = 26 };
static const char addressKeys[] = "123456789.0<";
static int editingMap, savedGroup, savedOffset;
static void OpenSettings(int origin);
static void UpdateCancel(int matchStarted);
static int frontKeyboardToggle;
static int recentMaps[MAPS_PER_PAGE], recentCount;
static int frontSettingsHeld;
static const char *const frontGroups[] = {
    "Bomb Defusal", "Hostage Rescue", "VIP Escort", "All Maps", "Recent"
};
static const char *const frontBotLabels[] = { "Off", "Easy", "Normal", "Hard", "Expert" };
static const char *const frontTeamLabels[] = { "1v1", "2v2", "3v3", "4v4", "5v5" };
static int frontArtTried;
static uint16_t *frontArtwork;
typedef struct { char name[32]; uint16_t pixels[MAP_W*MAP_H]; } MapArt;
static MapArt *mapArtwork;
static int mapArtTried;

static size_t FrontArtworkBytes(void)
{
    size_t bytes = 0;
    for (int i = 0; i < ART_COUNT; ++i)
        bytes += artSize[i].width * artSize[i].height * sizeof(*frontArtwork);
    return bytes;
}

static void FreeFrontArtwork(void)
{
    free(frontArtwork);
    free(mapArtwork);
    frontArtwork = NULL;
    mapArtwork = NULL;
    frontArtTried = mapArtTried = 0;
}

static void OpenMatchAssists(void);

static int IsFrontPage(void)
{
    return !gameplay && !loading[0] &&
        (page == PAGE_MAIN || page == PAGE_MODES || page == PAGE_MAPS ||
         page == PAGE_SETUP || page == PAGE_EXIT_APP || page == PAGE_PLAYER_LIMIT);
}

/* A red dot that points to translating: on Settings from the second start after a first match,
   then on Languages, then the tour's outline once around the button that asks for help.
   cz_language_hint: 0 not yet, 1 on Settings, 2 on Languages, 3 done. */
static int translateOutline;	// this visit to the Language page only
static int WelcomePulse(void);
static uint16_t MixToastColor(uint16_t from, uint16_t to, unsigned amount);
static void WelcomeOutline(uint16_t *p, int x, int y, int w, int h, int alpha);

static int LanguageHint(void) { return Cvar_VariableInteger("cz_language_hint"); }

static void LanguageHintStep(int from)
{
    if (LanguageHint()!=from) return;
    Cvar_SetFloat("cz_language_hint",from+1);
    Host_WriteConfig();
}

static void HintDot(uint16_t *p, int cx, int cy)
{
    const uint16_t red=MixToastColor(RGB8_to_565(150,30,26),RGB8_to_565(255,66,54),WelcomePulse());
    for (int y=-5;y<=5;++y) for (int x=-5;x<=5;++x) {
        const int d=x*x+y*y;
        if (d<=18) Rect(p,cx+x,cy+y,1,1,red);
        else if (d<=30) Rect(p,cx+x,cy+y,1,1,INK);
    }
}

static void FrontPage(int next)
{
    if (next!=PAGE_LANGUAGE) translateOutline=0;
    page = next;
    frontFocus = 0;
    dirty = 1;
}

static int quitReturn, quitReturnFocus, quitFocus;

static int DismissUpdateQR(void);

void CZUI_OpenQuitDialog(void)
{
    if (DismissUpdateQR()) return;
    if (loading[0] || page==PAGE_QUIT || page==PAGE_EXIT_APP) return;
    CZUI_Wake();
    quitReturn=page;
    quitReturnFocus=frontFocus;
    quitFocus=2;
    FrontPage(gameplay ? PAGE_QUIT : PAGE_EXIT_APP);
    if (!gameplay) frontFocus=0;
}

static void CloseQuitDialog(void)
{
    FrontPage(quitReturn);
    frontFocus=quitReturnFocus;
}

static void LoadRecentMaps(void)
{
    const char *cursor=Cvar_VariableString("cz_recent_maps");
    recentCount=0;
    while (*cursor && recentCount<MAPS_PER_PAGE) {
        const char *end=strchr(cursor,',');
        size_t length=end ? (size_t)(end-cursor) : strlen(cursor);
        for (int map=0;map<CZLAN_MapCount();++map) {
            const char *name=CZLAN_MapName(map);
            if (strlen(name)!=length || strncmp(name,cursor,length)) continue;
            int i=0;
            while (i<recentCount && recentMaps[i]!=map) ++i;
            if (i==recentCount) recentMaps[recentCount++]=map;
            break;
        }
        if (!end) break;
        cursor=end+1;
    }
}

void CZUI_RecordMap(const char *name)
{
    if (!name || !Cvar_FindVar("cz_recent_maps")) return;
    int map=0;
    while (map<CZLAN_MapCount() && strcmp(CZLAN_MapName(map),name)) ++map;
    if (map==CZLAN_MapCount()) return;
    LoadRecentMaps();
    if (recentCount && recentMaps[0]==map) return;
    int old = 0;
    while (old < recentCount && recentMaps[old] != map) ++old;
    if (old == recentCount && recentCount < (int)(sizeof(recentMaps) / sizeof(recentMaps[0])))
        ++recentCount;
    if (old >= recentCount) old = recentCount - 1;
    for (int i = old; i > 0; --i) recentMaps[i] = recentMaps[i - 1];
    recentMaps[0] = map;
    char list[6*32];
    size_t used=0;
    for (int i=0;i<recentCount;++i) {
        int size=snprintf(list+used,sizeof(list)-used,"%s%s",i ? "," : "",CZLAN_MapName(recentMaps[i]));
        if (size<0 || (size_t)size>=sizeof(list)-used) return;
        used+=(size_t)size;
    }
    Cvar_Set("cz_recent_maps",list);
    Host_WriteConfig();
}

static int FrontMaps(int *output)
{
    int count = 0;
    if (frontGroup == GROUP_RECENT) {
        LoadRecentMaps();
        for (int i = 0; i < recentCount; ++i) output[count++] = recentMaps[i];
        return count;
    }
    const char *prefixes[] = { "de_", "cs_", "as_" };
    for (int i = 0; i < CZLAN_MapCount(); ++i)
        if (frontGroup == GROUP_ALL || !strncmp(CZLAN_MapName(i), prefixes[frontGroup], 3))
            output[count++] = i;
    return count;
}

static int FrontCards(FrontCard *cards)
{
    int n = 0;
#define CARD(x,y,w,h,action,value,art,label) cards[n++] = (FrontCard){x,y,w,h,action,value,art,label}
    if (page == PAGE_MAIN) {
        CARD(12,40,296,112,FRONT_PLAY,0,ART_PLAY,"Play offline");
        CARD(12,160,144,68,FRONT_HOST,0,ART_HOST,"Host Wi-Fi");
        CARD(164,160,144,68,FRONT_JOIN,0,ART_JOIN,"Join Wi-Fi");
        CARD(SETTINGS_X,HEADER_Y,ICON_SIZE,ICON_SIZE,FRONT_SETTINGS,0,-1,"Settings");
        CARD(KEYBOARD_X,HEADER_Y,ICON_SIZE,ICON_SIZE,FRONT_KEYBOARD,0,-1,"Keyboard");
        CARD(POWER_X,HEADER_Y,ICON_SIZE,ICON_SIZE,FRONT_POWER,0,-1,"Power");
    } else if (page == PAGE_MODES) {
        for (int i = 0; i < 3; ++i)
            CARD(12+100*i,40,96,128,FRONT_CATEGORY,i,ART_BOMB+i,frontGroups[i]);
        CARD(12,172,196,56,FRONT_CATEGORY,GROUP_ALL,ART_PLAY,frontGroups[GROUP_ALL]);
        CARD(212,172,96,56,FRONT_CATEGORY,GROUP_RECENT,ART_FALLBACK,frontGroups[GROUP_RECENT]);
        CARD(252,4,56,24,FRONT_BACK,0,-1,"Back");
    } else if (page == PAGE_MAPS) {
        int maps[CZLAN_MapCount()+1];
        int count = FrontMaps(maps);
        // Recent holds one page of played maps and nothing else.
        int tiles = count + (count > 1 && frontGroup != GROUP_RECENT);
        for (int i = 0; i < MAPS_PER_PAGE && frontOffset+i < tiles; ++i) {
            int slot = frontOffset+i;
            if (slot == count) {
                CARD(12+100*(i%3),40+96*(i/3),96,88,FRONT_RANDOM_MAP,0,-1,"Random map");
            } else {
                int map = maps[slot];
                CARD(12+100*(i%3),40+96*(i/3),96,88,FRONT_MAP,map,ART_FALLBACK,CZLAN_MapName(map));
            }
        }
        int pages = (tiles+MAPS_PER_PAGE-1)/MAPS_PER_PAGE;
        for (int i = 0; pages > 1 && i < pages; ++i)
            CARD(248-pages*24+i*24,4,21,24,FRONT_NUMBER,i,-1,NULL);
        CARD(252,4,56,24,FRONT_BACK,0,-1,"Back");
    } else if (page == PAGE_JOIN) {
        CARD(12,JOIN_ACTION_Y,144,27,FRONT_REFRESH,0,-1,"Refresh");
        CARD(164,JOIN_ACTION_Y,144,27,FRONT_ADDRESS,0,-1,"Enter IP manually");
        for (int i=0;i<CZLAN_PeerCount();++i)
            CARD(12,JOIN_PEER_Y+i*JOIN_PEER_STEP,296,38,FRONT_PEER,i,-1,NULL);
        CARD(252,4,56,24,FRONT_BACK,0,-1,"Back");
    } else if (page == PAGE_ADDRESS) {
        for (int i=0;i<12;++i)
            CARD(12+(i%3)*100,ADDRESS_KEYS_Y+(i/3)*ADDRESS_KEY_STEP,96,23,FRONT_DIGIT,i,-1,NULL);
        CARD(12,JOIN_ACTION_Y,296,27,FRONT_CONNECT,0,-1,"Check and join");
        CARD(252,4,56,24,FRONT_BACK,0,-1,"Back");
    } else if (page == PAGE_EXIT_APP) {
        CARD(12,112,144,34,FRONT_CANCEL,0,-1,"Cancel");
        CARD(164,112,144,34,FRONT_QUIT,0,-1,"Close game");
    } else if (page == PAGE_PLAYER_LIMIT) {
        for (int i=0;i<11;++i) CARD(12+i*27,51,26,24,FRONT_PLAYERS,i+2,-1,NULL);
        for (int i=0;i<3;++i) CARD(12+i*100,96,96,134,FRONT_RULE,i,-1,NULL);
        CARD(252,4,56,24,FRONT_BACK,0,-1,"Back");
    } else {
        CARD(12,204,296,32,FRONT_START,0,-1,wifiHost ? "Host Wi-Fi match" : "Start game");
        CARD(12,37,296,62,FRONT_PICK,0,ART_FALLBACK,CZLAN_MapName(MapIndex()));
        CARD(12,103,146,28,FRONT_LIMIT,0,-1,"Game options");
        CARD(162,103,146,28,FRONT_ASSISTS,0,-1,"Change assists");
        if (CZLAN_MapBots(MapIndex())) {
            for (int i = 0; i < 5; ++i)
                CARD(12+i*60,135,56,28,FRONT_DIFFICULTY,i-1,-1,frontBotLabels[i]);
        } else CARD(12,135,296,28,FRONT_INFO,0,-1,"Bot navigation unavailable");
        for (int i = 0; i < 5; ++i)
            CARD(12+i*60,167,56,28,FRONT_TEAM,i+1,-1,frontTeamLabels[i]);
        CARD(252,4,56,24,FRONT_BACK,0,-1,"Back");
    }
#undef CARD
    return n;
}

static void LoadFrontArtwork(void)
{
    if (frontArtTried) return;
    frontArtTried = 1;
    FILE *file = fopen("sdmc:/3ds/cs3ds/cs-menu-art.bin", "rb");
    if (!file) return;
    char magic[8];
    if (fread(magic, 1, sizeof(magic), file) == sizeof(magic) &&
        (!memcmp(magic, "CZMENU02", sizeof(magic)) || !memcmp(magic, "CZMENU03", sizeof(magic)) || !memcmp(magic, "CZMENU04", sizeof(magic)))) {
        size_t bytes = FrontArtworkBytes();
        frontArtwork = malloc(bytes);
        if (frontArtwork && (fread(frontArtwork, 1, bytes, file) != bytes)) {
            free(frontArtwork);
            frontArtwork = NULL;
        }
    }
    fclose(file);
    CZDiag_Log("phase=front_art ready=%d", frontArtwork != NULL);
}

static void LoadMapArtwork(int scenes)
{
    int bank = scenes ? 2 : 1;
    if (mapArtTried == bank) return;
    mapArtTried = bank;
    FILE *file = fopen("sdmc:/3ds/cs3ds/cs-menu-art.bin", "rb");
    if (file) {
        char magic[8];
        size_t count = CZLAN_MapCount();
        size_t size = count * sizeof(*mapArtwork);
        if (fread(magic, 1, sizeof(magic), file) == sizeof(magic) &&
            (!memcmp(magic,"CZMENU04",sizeof(magic)) ||
             (!scenes && !memcmp(magic,"CZMENU03",sizeof(magic)))) &&
            fseek(file, (long)(FrontArtworkBytes()+(scenes ? size : 0)), SEEK_CUR) == 0) {
            if (!mapArtwork) mapArtwork = malloc(size);
            if (mapArtwork && fread(mapArtwork,sizeof(*mapArtwork),count,file) == count) {
                fclose(file);
                CZDiag_Log("phase=map_art ready=1 scenes=%d",scenes);
                return;
            }
        }
        fclose(file);
    }
    free(mapArtwork);
    mapArtwork = NULL;
    CZDiag_Log("phase=map_art ready=0 scenes=%d",scenes);
}

static void ScaledLabel(uint16_t *p, int x, int y, const char *label, uint16_t color,
                        int numerator, int denominator)
{
    uint16_t columns[8];
    int advance = 0;
    label = CZLang_Text(label);
    while (*label) {
        const int n = CZText_Columns(CZText_Next(&label),0,columns);
        if (n < 0) continue;
        if (!n) { advance += 4; continue; }
        for (int col = 0; col < n; ++col) {
            int x0 = (advance+col)*numerator/denominator;
            int x1 = (advance+col+1)*numerator/denominator;
            for (int row = -2; row < 9; ++row) {
                int y0 = (row+2)*numerator/denominator-2*numerator/denominator;
                int y1 = (row+3)*numerator/denominator-2*numerator/denominator;
                if ((columns[col] & (1u << (row+2))) && y+y0 >= 0) Rect(p,x+x0,y+y0,x1-x0,y1-y0,color);
            }
        }
        advance += n+1;
    }
}
static void LargeLabel(uint16_t *p, int x, int y, const char *label, uint16_t color)
{
    ScaledLabel(p,x,y,label,color,2,1);
}

static void CardImage(uint16_t *p, const FrontCard *card, int w, int height)
{
    const uint16_t *tile = NULL;
    int sourceW = artSize[card->art].width, sourceH = artSize[card->art].height;
    int map = card->action == FRONT_MAP ? card->value : card->action == FRONT_PICK ? MapIndex() : -1;
    if (mapArtwork && map >= 0 && map < CZLAN_MapCount() &&
        !strncmp(mapArtwork[map].name,CZLAN_MapName(map),sizeof(mapArtwork[map].name))) {
        tile = mapArtwork[map].pixels;
        sourceW = MAP_W;
        sourceH = MAP_H;
    } else if (frontArtwork) {
        tile = frontArtwork;
        for (int i = 0; i < card->art; ++i) tile += artSize[i].width * artSize[i].height;
    }
    if (tile) {
        int dw = w, dh = height;
        int cropW = sourceW, cropH = sourceH;
        if (card->action == FRONT_PICK) {
            if (w*sourceH > height*sourceW) dw = height*sourceW/sourceH;
            else dh = w*sourceH/sourceW;
        } else if (w*sourceH > height*sourceW) cropH = sourceW*height/w;
        else cropW = sourceH*w/height;
        int left = (sourceW-cropW)/2, top = (sourceH-cropH)/2;
        int x0 = card->x+2+(w-dw)/2, y0 = card->y+2+(height-dh)/2;
        if (card->action == FRONT_PICK) Rect(p,card->x+2,card->y+2,w,height,RGB8_to_565(25,28,28));
        for (int x = 0; x < dw; ++x)
            for (int y = 0; y < dh; ++y)
                p[(x0+x)*240+239-y0-y] =
                    tile[(top+y*cropH/dh)*sourceW+left+x*cropW/dw];
    } else {
        for (int y = 0; y < height; ++y) {
            int shade = 23 + (height-y)*25/height;
            Rect(p,card->x+2,card->y+y+2,w,1,RGB8_to_565(shade+10,shade+4,shade));
        }
    }
}

static void FitTitle(uint16_t *p, const char *title, int titleWidth);

static void FrontHeader(uint16_t *p, const char *title, int titleWidth)
{
    Rect(p,0,0,320,240,INK);
    Rect(p,0,32,320,1,BRASS);
    FitTitle(p,title,titleWidth);
}

/* A page's title, as large as its room allows. */
static void FitTitle(uint16_t *p, const char *title, int titleWidth)
{
    const int width=TextWidth(title);
    if (2*width <= titleWidth) LargeLabel(p,12,8,title,GOLD);
    else if (5*width/3 <= titleWidth) ScaledLabel(p,12,10,title,GOLD,5,3);
    else if (3*width/2 <= titleWidth) ScaledLabel(p,12,10,title,GOLD,3,2);
    else FitLabel(p,12,12,titleWidth,title,GOLD);
}

static void HeaderIcon(uint16_t *p, int x, int y, int action, uint16_t color)
{
    // 16x16 masks kept crisp at the panel's native resolution.
    static const uint16_t gear[] = {
        0x0180,0x0180,0x318c,0x3ffc,0x1ff8,0x1e78,0x3c3c,0xf81f,
        0xf81f,0x3c3c,0x1e78,0x1ff8,0x3ffc,0x318c,0x0180,0x0180
    };
    static const uint16_t keyboard[] = {
        0,0,0,0x7ffe,0x4002,0x5bda,0x4002,0x5bda,
        0x4002,0x47e2,0x4002,0x7ffe,0,0,0,0
    };
    static const uint16_t power[] = {
        0,0x0180,0x0180,0x1998,0x318c,0x6186,0x6186,0x6186,
        0x6006,0x6006,0x6006,0x300c,0x1818,0x0ff0,0x03c0,0
    };
    const uint16_t *mask = action == FRONT_SETTINGS ? gear :
        action == FRONT_KEYBOARD ? keyboard : power;
    for (int row = 0; row < 16; ++row)
        for (int col = 0; col < 16; ++col)
            if (mask[row] & (0x8000u >> col)) Rect(p,x+4+col,y+4+row,1,1,color);
}

static void DrawFocus(uint16_t *p, const FrontCard *card)
{
    Rect(p,card->x+1,card->y+1,card->w-2,1,AMBER);
    Rect(p,card->x+1,card->y+card->h-2,card->w-2,1,AMBER);
    Rect(p,card->x+1,card->y+1,1,card->h-2,AMBER);
    Rect(p,card->x+card->w-2,card->y+1,1,card->h-2,AMBER);
}

static void Centred(uint16_t *p, const FrontCard *card, int y, const char *text, uint16_t color)
{
    const int left=(card->w-TextWidthIn(text,card->w-6))/2;
    FitLabel(p,card->x+(left > 3 ? left : 3),y,card->w-6,text,color);
}

/* One of the three sets of match rules: name, how many rounds, and how it ends. */
static void RuleCard(uint16_t *p, const FrontCard *card, uint16_t color, int lit)
{
    static const char *const names[] = { "Endless", "Full match", "Short match" };
    static const char *const facts[3][4] = {
        { "Play as long", "as you like", "", "No winner" },
        { "First to 16", "", "Swap sides", "after 15" },
        { "First to 8", "", "Stay on", "your side" } };
    const int v=card->value, mid=card->x+card->w/2;
    Centred(p,card,card->y+9,names[v],color);
    if (v) {
        const char *number=v == 1 ? "30" : "15";
        ScaledLabel(p,mid-3*TextWidth(number)/2,card->y+24,number,color,3,1);
    } else {
        // two rings joined: no letter of ours has this
        for (int y=-9;y<=9;++y) for (int x=-24;x<=24;++x) {
            const int dx=x < 0 ? x+11 : x-11, d=dx*dx+y*y*5/3;
            if (d <= 169 && d >= 64) Rect(p,mid+x,card->y+37+y,1,1,color);
        }
    }
    Centred(p,card,card->y+54,"rounds",lit ? color : DIM);
    Rect(p,card->x+6,card->y+70,card->w-12,1,BRASS);
    for (int i=0;i<4;++i)
        if (facts[v][i][0]) Centred(p,card,card->y+78+i*14-(i == 3 && !v ? 0 : 0),facts[v][i],color);
}

static void DrawFront(uint16_t *p)
{
    FrontCard cards[CZLAN_MapCount()+16];
    int count = FrontCards(cards);
    if (frontFocus >= count) frontFocus = 0;
    if (page != PAGE_EXIT_APP) LoadFrontArtwork();
    const char *heading = page == PAGE_MAIN ? "COUNTER STRIKE" :
        page == PAGE_MODES ? "CHOOSE GAME" : page == PAGE_MAPS ? "CHOOSE MAP" :
        page == PAGE_EXIT_APP ? "CLOSE GAME" : page == PAGE_PLAYER_LIMIT ? "GAME OPTIONS" : "MATCH SETUP";
    int titleWidth = 212;
    for (int i = 0; i < count; ++i)
        if (cards[i].y == HEADER_Y && cards[i].x-18 < titleWidth)
            titleWidth = cards[i].x-18;
    FrontHeader(p,heading,titleWidth);
    if (page==PAGE_PLAYER_LIMIT) {
        Label(p,12,39,296,"Maximum players over Wi-Fi",DIM);
        Label(p,12,84,296,"Game rules",DIM);
    }
    if (page == PAGE_MAPS || page == PAGE_SETUP) LoadMapArtwork(page == PAGE_MAPS);

    for (int i = 0; i < count; ++i) {
        const FrontCard *card = &cards[i];
        int focus = frontFocusVisible && frontFocus == i && card->action != FRONT_INFO;
        int chosen = (card->action == FRONT_DIFFICULTY && difficulty == card->value)
            || (card->action == FRONT_TEAM && teamSize == card->value)
            || (card->action == FRONT_PLAYERS && CZCS_MaxPlayers() == card->value)
            || (card->action == FRONT_RULE && CZCS_MatchRules() == card->value)
            || (card->action == FRONT_NUMBER && frontOffset/MAPS_PER_PAGE == card->value);
        uint16_t fill = card->action == FRONT_START ? RGB8_to_565(81,60,25) :
            chosen ? RGB8_to_565(81,65,35) : PANEL;
        uint16_t border = card->action == FRONT_INFO ? RGB8_to_565(81,81,76) :
            focus ? AMBER : BRASS;
        if (card->action == FRONT_INFO) fill = RGB8_to_565(39,39,36);
        Frame(p,card->x,card->y,card->w,card->h,fill,border,border);
        int labelTop = card->y + (card->h-8)/2;
        if (card->action == FRONT_PICK) {
            CardImage(p,card,card->w-112,card->h-4);
        } else if (card->art >= 0) {
            int strip = card->action == FRONT_PLAY ? 31 :
                card->action == FRONT_CATEGORY && card->value < GROUP_ALL ? 34 : 21;
            CardImage(p,card,card->w-4,card->h-strip-2);
            labelTop = card->y + card->h - (strip+8)/2;
        }
        uint16_t color = card->action == FRONT_INFO ? DIM :
            focus || chosen || card->action == FRONT_START ? PAPER : GOLD;
        if (card->action == FRONT_SETTINGS || card->action == FRONT_KEYBOARD || card->action == FRONT_POWER) {
            HeaderIcon(p,card->x,card->y,card->action,color);
        } else if (card->action == FRONT_PICK) {
            int x = card->x+card->w-102;
            FitLabel(p,x,card->y+19,94,card->label,color);
            Label(p,x,card->y+35,94,"Change map",DIM);
        } else if (card->action == FRONT_RANDOM_MAP) {
            LargeLabel(p,card->x+card->w/2-TextWidth("?"),card->y+25,"?",color);
            Label(p,card->x+(card->w-TextWidthIn(card->label,card->w-10))/2,card->y+card->h-15,card->w-10,card->label,color);
        } else if (card->action == FRONT_RULE) {
            RuleCard(p,card,color,chosen || focus);
        } else if (card->action == FRONT_PLAYERS) {
            char number[4];
            snprintf(number,sizeof(number),"%d",card->value);
            Label(p,card->x+(card->w-TextWidth(number))/2,labelTop,card->w-2,number,color);
        } else if (card->action == FRONT_NUMBER) {
            char number[6];
            snprintf(number,sizeof(number),"%d",card->value+(card->action == FRONT_NUMBER));
            Label(p,card->x+(card->w-TextWidth(number))/2,labelTop,card->w-4,number,color);
        } else if (card->action == FRONT_CATEGORY && card->value < GROUP_ALL) {
            const char *const lines[][2] = { {"Bomb","Defusal"}, {"Hostage","Rescue"}, {"VIP","Assassination"} };
            for (int row = 0; row < 2; ++row) {
                const char *line = lines[card->value][row];
                Label(p,card->x+(card->w-TextWidthIn(line,card->w-10))/2,labelTop-6+row*11,card->w-10,line,color);
            }
        } else if (card->action == FRONT_PLAY || card->action == FRONT_START) {
            if (2*TextWidth(card->label) <= card->w-8)
                LargeLabel(p,card->x+(card->w-2*TextWidth(card->label))/2,labelTop-4,card->label,color);
            else if (3*TextWidth(card->label)/2 <= card->w-8)
                ScaledLabel(p,card->x+(card->w-3*TextWidth(card->label)/2)/2,labelTop-2,card->label,color,3,2);
            else FitLabel(p,card->x+5,labelTop,card->w-10,card->label,color);
        } else {
            int center = (card->w-TextWidthIn(card->label,card->w-10))/2;
            FitLabel(p,card->x+(center > 5 ? center : 5),labelTop,card->w-10,card->label,color);
        }
        if (focus) DrawFocus(p,card);
        if (card->action == FRONT_SETTINGS && LanguageHint()==1) HintDot(p,card->x+card->w-2,card->y+3);
    }
    if (page == PAGE_EXIT_APP) {
        Label(p,12,66,296,"Are you sure you want to close the game?",PAPER);
    } else if (page == PAGE_MAPS && count == 1) {
        Label(p,18,88,284,"No recent maps yet",PAPER);
        Label(p,18,105,284,"Start a match to add a map.",DIM);
    } else if (page == PAGE_SETUP && difficulty == -2 && CZLAN_MapBots(MapIndex())) {
        Label(p,13,113,294,"Neutral debug",DIM);
    }
}

static void FrontBack(void)
{
    if (page==PAGE_PLAYER_LIMIT) FrontPage(PAGE_SETUP);
    else if (page == PAGE_JOIN) { CZLAN_Cancel(); FrontPage(PAGE_MAIN); }
    else if (page == PAGE_ADDRESS) { FrontPage(PAGE_JOIN); CZLAN_Scan(); }
    else if (page == PAGE_MODES && editingMap) {
        editingMap = 0;
        frontGroup = savedGroup;
        frontOffset = savedOffset;
        FrontPage(PAGE_SETUP);
    } else if (page == PAGE_EXIT_APP) CloseQuitDialog();
    else if (page == PAGE_MODES) FrontPage(PAGE_MAIN);
    else if (page == PAGE_MAPS) FrontPage(PAGE_MODES);
    else if (page == PAGE_SETUP) FrontPage(PAGE_MAPS);
}

static void ActivateFront(const FrontCard *card)
{
    switch (card->action) {
    case FRONT_PLAY: case FRONT_HOST:
        wifiHost = card->action == FRONT_HOST;
        teamSize = CZCS_MatchSize();
        difficulty = CZCS_MatchLevel();
        editingMap = 0;
        FrontPage(PAGE_MODES);
        break;
    case FRONT_JOIN: FrontPage(PAGE_JOIN); CZLAN_Scan(); break;
    case FRONT_SETTINGS:
        OpenSettings(page);
        break;
    case FRONT_BACK: FrontBack(); break;
    case FRONT_INFO: break;
    case FRONT_REFRESH: CZLAN_Scan(); break;
    case FRONT_ADDRESS:
        CZLAN_Cancel();
        if (!joinAddress[0] && CZCS_PrefillIP()) snprintf(joinAddress,sizeof(joinAddress),"192.168.");
        FrontPage(PAGE_ADDRESS);
        break;
    case FRONT_PEER: CZLAN_Join(card->value); break;
    case FRONT_CONNECT: {
        netadr_t address;
        CZLAN_JoinAddress(joinAddress);
        if (CZLAN_ParseAddress(joinAddress,&address)) FrontPage(PAGE_JOIN);
        break;
    }
    case FRONT_DIGIT: {
        char digit=addressKeys[card->value];
        size_t n=strlen(joinAddress);
        if (digit=='<') { if(n)joinAddress[n-1]=0; }
        else if(n<sizeof(joinAddress)-1) { joinAddress[n]=digit; joinAddress[n+1]=0; }
        break;
    }
    case FRONT_CATEGORY:
        frontGroup = card->value;
        frontOffset = 0;
        FrontPage(PAGE_MAPS);
        break;
    case FRONT_RANDOM_MAP: {
        int maps[CZLAN_MapCount()+1];
        int count=FrontMaps(maps);
        if (count<2) break;
        // Filter before drawing so each alternative has equal probability.
        const int current=MapIndex();
        int choices=0;
        for (int i=0;i<count;++i)
            if (maps[i]!=current) maps[choices++]=maps[i];
        if (!choices) break;
        selectedMap=maps[Com_RandomLong(0,choices-1)];
        editingMap=0;
        FrontPage(PAGE_SETUP);
        break;
    }
    case FRONT_MAP:
        selectedMap = card->value;
        editingMap = 0;
        FrontPage(PAGE_SETUP);
        break;
    case FRONT_NUMBER: frontOffset = card->value*MAPS_PER_PAGE; FrontPage(PAGE_MAPS); break;
    case FRONT_PICK:
        savedGroup = frontGroup;
        savedOffset = frontOffset;
        editingMap = 1;
        FrontPage(PAGE_MODES);
        break;
    case FRONT_KEYBOARD: frontKeyboardToggle = 1; break;
    case FRONT_POWER: CZUI_OpenQuitDialog(); break;
    case FRONT_CANCEL: CloseQuitDialog(); break;
    case FRONT_QUIT: dirty=1; UiFinishNow(); Cbuf_AddText("quit\n"); break;
    case FRONT_TEAM:
        teamSize = card->value;
        CZCS_SetMatch(teamSize,CZCS_MatchLevel());
        break;
    case FRONT_LIMIT: FrontPage(PAGE_PLAYER_LIMIT); break;
    case FRONT_PLAYERS: CZCS_SetRules(CZCS_MatchRules(),card->value); break;
    case FRONT_RULE: CZCS_SetRules(card->value,CZCS_MaxPlayers()); break;
    case FRONT_ASSISTS: OpenMatchAssists(); break;
    case FRONT_DIFFICULTY:
        if (card->value == -1 && difficulty == 0 && host.realtime < debugUntil) {
            difficulty = -2;
            debugUntil = 0;
        } else {
            difficulty = card->value;
            CZCS_SetMatch(teamSize,difficulty);
        }
        break;
    case FRONT_START:
        // Saved here too, so the choice survives the console being switched off mid-match.
        if (CZCS_MatchUnsaved()) Host_WriteConfig();
        if (CZLAN_Start(MapIndex(),teamSize,difficulty,wifiHost,CZCS_MaxPlayers())) {
            UpdateCancel(1);
            UiStartLoading(CZLAN_MapName(MapIndex()));
        } else FrontPage(PAGE_JOIN);
        break;
    }
    dirty = 1;
}

static int FrontTouch(int x, int y)
{
    FrontCard cards[CZLAN_MapCount()+12];
    int count = FrontCards(cards);
    for (int i = 0; i < count; ++i) {
        const FrontCard *card = &cards[i];
        if (!Hit(x,y,card->x,card->y,card->w,card->h)) continue;
        if (card->action == FRONT_INFO) return 1;
        frontFocus = i;
        if (card->action == FRONT_KEYBOARD) return 0;
        if (card->action == FRONT_SETTINGS) {
            frontSettingsHeld = 1;
            optionsSince = host.realtime;
            dirty = 1;
        } else ActivateFront(card);
        return 1;
    }
    return 0;
}

static int FrontMapPageCount(void)
{
    int maps[CZLAN_MapCount()+1];
    int count=FrontMaps(maps);
    return (count+(count>1 && frontGroup!=GROUP_RECENT)+MAPS_PER_PAGE-1)/MAPS_PER_PAGE;
}

static unsigned WallpaperKeys(unsigned down);

unsigned CZUI_FrontKeys(unsigned down)
{
    unsigned optionKeys = WallpaperKeys(down);
    if (optionKeys) return optionKeys;
    if (!IsFrontPage() && page != PAGE_JOIN && page != PAGE_ADDRESS) return 0;
    unsigned shoulders=down & (KEY_L|KEY_R);
    if (page==PAGE_MAPS && shoulders) {
        int next=frontOffset/MAPS_PER_PAGE+((shoulders==KEY_R)-(shoulders==KEY_L));
        if (next>=0 && next<FrontMapPageCount() && next!=frontOffset/MAPS_PER_PAGE) {
            frontOffset=next*MAPS_PER_PAGE;
            frontFocusVisible=1;
            FrontPage(PAGE_MAPS);
        }
        return shoulders;
    }
    unsigned keys = down & (KEY_DUP | KEY_DDOWN | KEY_DLEFT | KEY_DRIGHT | KEY_A | KEY_B);
    if (!keys) return 0;
    frontFocusVisible = 1;
    dirty = 1;
    FrontCard cards[CZLAN_MapCount()+12];
    int count = FrontCards(cards);
    if (frontFocus >= count) frontFocus = 0;
    if (keys & KEY_B) FrontBack();
    else if (keys & KEY_A) ActivateFront(&cards[frontFocus]);
    else if (page == PAGE_MAIN) {
        int next = frontFocus;
        if (keys & KEY_DUP) {
            if (frontFocus == 1 || frontFocus == 2) next = 0;
            else if (frontFocus == 0) next = homeHeader;
        } else if (keys & KEY_DDOWN) {
            if (frontFocus >= 3) next = 0;
            else if (frontFocus == 0) next = homeLower;
        } else if (keys & KEY_DRIGHT) {
            if (frontFocus == 1) next = 2;
            else if (frontFocus == 2 || frontFocus == 0) next = 3;
            else if (frontFocus < 5) next = frontFocus+1;
        } else if (keys & KEY_DLEFT) {
            if (frontFocus == 2 || frontFocus == 0) next = 1;
            else if (frontFocus > 3) next = frontFocus-1;
            else if (frontFocus == 3) next = 0;
        }
        if (next == 1 || next == 2) homeLower = next;
        if (next >= 3) homeHeader = next;
        frontFocus = next;
    } else {
        frontFocus = CardStep(cards,count,frontFocus,keys,FRONT_INFO,FRONT_INFO);
        dirty = 1;
    }
    return keys;
}

int CZUI_TakeKeyboardToggle(void)
{
    int requested = frontKeyboardToggle;
    frontKeyboardToggle = 0;
    return requested;
}
