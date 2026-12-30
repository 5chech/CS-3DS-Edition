/* Display, controls and network share the same card geometry for touch and D-pad. */
static int quickBuy;
static int settingsReturn, settingsFocus, resetReturn, assistHelp, helpReturn, nameReturn, nameEditing;
static unsigned nameRevision;
static double nameToastUntil, namePreviewChanged;
static int nameToastQueued, nameUpper;
static char nameDraft[25];

extern int CZPacks_Ready(void);

static void OpenMatchAssists(void)
{
    settingsReturn=PAGE_SETUP;
    settingsFocus=0;
    FrontPage(PAGE_ASSISTS);
}

static void OpenPlayerName(int origin)
{
    nameReturn=origin;
    nameEditing=0;
    nameDraft[0]=0;
    settingsFocus=0;
    FrontPage(PAGE_PLAYER_NAME);
    ++nameRevision;
}

static int NameEditorOpen(void) { return nameEditing && page==PAGE_PLAYER_NAME; }

static int NameKey(int key)
{
    if (!nameEditing) return 0;
    size_t length=strlen(nameDraft);
    if (key==K_ENTER) {
        while(length && nameDraft[length-1]==' ') nameDraft[--length]=0;
        if (!length) return 1;
        Cvar_Set("name",nameDraft);
        Cvar_SetFloat("cz_name_set",1);
        Host_WriteConfig();
        nameToastQueued=nameReturn!=PAGE_WELCOME;
        nameEditing=0;
        namePreviewChanged=host.realtime;
        FrontPage(nameReturn);
    } else if (key==K_ESCAPE) {
        nameEditing=0;
        namePreviewChanged=host.realtime;
        if (nameReturn==PAGE_WELCOME) FrontPage(PAGE_WELCOME);
        dirty=1;
    } else if (key==K_BACKSPACE) {
        if (length) nameDraft[length-1]=0;
    } else if (length<sizeof(nameDraft)-1 &&
        ((key>='a' && key<='z') || (key>='A' && key<='Z') || (key>='0' && key<='9') ||
            key=='-' || key=='_' || (key==' ' && length))) {
        nameDraft[length]=(char)key;
        nameDraft[length+1]=0;
    }
    ++nameRevision;
    dirty=1;
    return 1;
}
static const char *const nameKeys[]={"1234567890","qwertyuiop","asdfghjkl-","zxcvbnm_"};

static void DrawNameKeyboard(uint16_t *p)
{
    Rect(p,0,0,320,240,INK);
    FrontHeader(p,"PLAYER NAME",248);
    for (int row=0;row<4;++row) {
        int count=strlen(nameKeys[row]), left=(320-count*30)/2;
        for (int col=0;col<count;++col) {
            char label[2]={nameKeys[row][col],0};
            if (nameUpper && label[0]>='a' && label[0]<='z') label[0]-='a'-'A';
            // Letters and numbers in the menus' light colour, apart from the amber keys below.
            Frame(p,left+col*30,36+row*34,27,30,PANEL,BRASS,BRASS);
            Label(p,left+col*30+8,36+row*34+11,14,label,PAPER);
        }
    }
    Button(p,10,173,75,28,"Shift",1,nameUpper);
    Button(p,89,173,142,28,"Space",1,0);
    Button(p,235,173,75,28,"Delete",1,0);
    Button(p,10,205,148,30,"Cancel",1,0);
    GameAction(p,162,205,148,30,"Save name",nameDraft[0]!=0);
}

int CZUI_NameTouch(int x,int y)
{
    if (!NameEditorOpen()) return 0;
    pressArmed=1;
    for (int row=0;row<4;++row) {
        int count=strlen(nameKeys[row]), left=(320-count*30)/2;
        for (int col=0;col<count;++col) {
            if (!Hit(x,y,left+col*30,36+row*34,27,30)) continue;
            int key=nameKeys[row][col];
            if (nameUpper && key>='a' && key<='z') key-='a'-'A';
            NameKey(key);
            return 1;
        }
    }
    if (Hit(x,y,10,173,75,28)) nameUpper=!nameUpper;
    else if (Hit(x,y,89,173,142,28)) NameKey(' ');
    else if (Hit(x,y,235,173,75,28)) NameKey(K_BACKSPACE);
    else if (Hit(x,y,10,205,148,30)) NameKey(K_ESCAPE);
    else if (Hit(x,y,162,205,148,30)) NameKey(K_ENTER);
    pressArmed=0;
    dirty=1;
    return 1;
}

/* The sizes on the UI scale page, and brightness, which is stepped the same way. */
enum { SIZE_HUD, SIZE_RADAR, SIZE_BRIGHTNESS, SIZE_CHAT, SIZE_FEED, SIZE_CROSSHAIR, SIZE_COLOUR };
static const int sizeRows[]={SIZE_HUD,SIZE_RADAR,SIZE_CHAT,SIZE_FEED,SIZE_CROSSHAIR,SIZE_COLOUR};
enum { SIZE_ROWS=sizeof(sizeRows)/sizeof(sizeRows[0]) };
static const char *const threeSizes[]={"Small","Medium","Large"};
static const char *const crosshairSizes[]={"auto","small","medium","large"};
static const char *const crosshairSizeNames[]={"Auto","Small","Medium","Large"};
static const char *const crosshairColours[]={"50 250 50","250 250 50","50 250 250","250 50 50","250 250 250"};
static const char *const crosshairColourNames[]={"Green","Yellow","Cyan","Red","White"};

static int ChoiceOf(const char *key,const char *const *choices,int count)
{
    const char *now=Cvar_VariableString(key);
    for (int i=0;i<count;++i) if (!Q_stricmp(now,choices[i])) return i;
    return 0;
}

static void StepSize(int row,int step)
{
    switch (row) {
    case SIZE_HUD: case SIZE_RADAR: CZCS_SetSize(row==SIZE_RADAR,step); break;
    case SIZE_BRIGHTNESS:
        Cvar_SetFloat("gamma",bound(0.5f,roundf((Cvar_VariableValue("gamma")+step*0.1f)*10.0f)/10.0f,4.0f));
        break;
    case SIZE_CHAT: Cvar_SetFloat("con_fontsize",bound(0,Cvar_VariableInteger("con_fontsize")+step,2)); break;
    case SIZE_FEED: Cvar_SetFloat("cz_killfeed_size",bound(0,Cvar_VariableInteger("cz_killfeed_size")+step,2)); break;
    case SIZE_CROSSHAIR:
        Cvar_Set("cl_crosshair_size",crosshairSizes[bound(0,ChoiceOf("cl_crosshair_size",crosshairSizes,4)+step,3)]);
        break;
    case SIZE_COLOUR:
        Cvar_Set("cl_crosshair_color",crosshairColours[(ChoiceOf("cl_crosshair_color",crosshairColours,5)+step+5)%5]);
        break;
    }
}

static void ResetSizes(void)
{
    CZCS_SetSize(0,(int)roundf((0.600f-CZCS_HUDSize())/0.025f));
    CZCS_SetSize(1,(int)roundf((0.500f-CZCS_RadarScale())/0.025f));
    Cvar_SetFloat("con_fontsize",1);
    Cvar_SetFloat("cz_killfeed_size",1);
    Cvar_Set("cl_crosshair_size",crosshairSizes[0]);
    Cvar_Set("cl_crosshair_color",crosshairColours[0]);
}

static void DrawSizeRow(uint16_t *p,int y,int h,int row)
{
    static const char *const names[]={"HUD scale","Radar scale","Brightness","Chat text","Kill feed names","Crosshair size","Crosshair colour"};
    char number[16];
    const char *value=number;
    Frame(p,12,y,296,h,PANEL,BRASS,BRASS);
    Label(p,20,y+(h-8)/2,160,names[row],AMBER);
    switch (row) {
    case SIZE_HUD: snprintf(number,sizeof(number),"%.3f",CZCS_HUDSize()); break;
    case SIZE_RADAR: snprintf(number,sizeof(number),"%.3f",CZCS_RadarScale()); break;
    case SIZE_BRIGHTNESS: snprintf(number,sizeof(number),"%.1f",Cvar_VariableValue("gamma")); break;
    case SIZE_CHAT: value=threeSizes[bound(0,Cvar_VariableInteger("con_fontsize"),2)]; break;
    case SIZE_FEED: value=threeSizes[bound(0,Cvar_VariableInteger("cz_killfeed_size"),2)]; break;
    case SIZE_CROSSHAIR: value=crosshairSizeNames[ChoiceOf("cl_crosshair_size",crosshairSizes,4)]; break;
    default: value=crosshairColourNames[ChoiceOf("cl_crosshair_color",crosshairColours,5)]; break;
    }
    Label(p,245-TextWidth(value)/2,y+(h-8)/2,60,value,GOLD);
}

static void OpenWallpaperPage(int next);
static int RemoveImportedWallpapers(void);
extern int CZAudioCache_RequestReset(void);
static const char *resetStatus;

enum {
    SET_TAB, SET_BACK, SET_FPS, SET_SCALE, SET_PROFILE, SET_BINDING, SET_READONLY,
    SET_WALLPAPER, SET_SENSITIVITY, SET_AUTO_JOIN, SET_PREFILL_IP, SET_REPORTS, SET_AUTO_CHECK, SET_CHECK, SET_SENS_STEP, SET_SENS_RESET, SET_OPEN_RESET, SET_RESET_PREFS, SET_RESET_GAME, SET_ADAPTIVE_BOTS, SET_SHADOW_LIFT, SET_ASSIST_HELP, SET_RESET_NAME, SET_EDIT_NAME, SET_NAME_LATER,
    SET_FRIENDLY, SET_AUTOBUY_OPEN, SET_AUTOBUY_PRESET, SET_AUTOBUY_WEAPON, SET_AUTOBUY_ITEM, SET_AUTOBUY_ORDER, SET_ANIMATIONS, SET_UI_SCALE, SET_STEREO, SET_SIZES_RESET, SET_LANGUAGES, SET_LANGUAGE, SET_LANGUAGE_PAGE, SET_TRANSLATE, SET_BOMB, SET_PACK, SET_BIND_CLEAR, SET_BIND_CANCEL, SET_BIND_PAGE
};

static int SettingsTabIndex(void)
{
    if (page==PAGE_DISPLAY) return 0;
    if (page==PAGE_CONTROLS) return 1;
    if (page==PAGE_NETWORK) return 2;
    if (page==PAGE_ASSISTS) return 3;
    return -1;
}

static int wallTopPage; // the top screen's drawn page, cz_wallpaper.inc

/* The Controls page lists what each button does, on two pages. In custom controls a row is pressed
 * to choose its button: bindRow is the row waiting for one. */
enum { BIND_ROWS=10 };
static const signed char bindRows[2][BIND_ROWS]={
    {CZR_MOVE,CZR_LOOK,CZA_FIRE,CZA_JUMP,CZA_CROUCH,CZA_RELOAD,CZA_USE,CZA_BUY,CZA_NEXT,CZA_PREVIOUS},
    {CZA_LOOK_UP,CZA_LOOK_DOWN,CZA_LOOK_LEFT,CZA_LOOK_RIGHT,CZA_MOVE_UP,CZA_MOVE_DOWN,CZA_MOVE_LEFT,CZA_MOVE_RIGHT,CZA_ALT,CZA_LIGHT}
};
static int bindPage, bindRow=-1, bindReturn;

static int Binding(void) { return page==PAGE_CONTROLS && bindRow>=0 && CZCS_Custom(); }

static void EndBinding(void)
{
    bindRow=-1;
    settingsFocus=bindReturn;
    dirty=1;
}

/* The first button or stick pressed that this row can take. */
static unsigned BindKeys(unsigned down)
{
    static const uint32_t bits[CZI_COUNT]={0,KEY_A,KEY_B,KEY_X,KEY_Y,KEY_L,KEY_R,KEY_ZL,KEY_ZR,
        KEY_DUP,KEY_DDOWN,KEY_DLEFT,KEY_DRIGHT,KEY_SELECT,KEY_CPAD_UP,KEY_CPAD_DOWN,KEY_CPAD_LEFT,
        KEY_CPAD_RIGHT,KEY_CSTICK_UP,KEY_CSTICK_DOWN,KEY_CSTICK_LEFT,KEY_CSTICK_RIGHT};
    down&=~(KEY_TOUCH|KEY_START);
    for (int input=CZI_A;input<CZI_COUNT;++input)
        if ((down & bits[input]) && CZCS_RowTakes(bindRow,input)) {
            CZCS_Bind(bindRow,input);
            EndBinding();
            break;
        }
    return down;
}

// Room for the word in the chosen language.
static int ResetWidth(void)
{
    const int width=TextWidth("Reset")+10;
    return width<52 ? 52 : width>96 ? 96 : width;
}

/* The Language page's tabs, as indexes into czLanguageName: western, northern and central, then
 * the rest. A shorter tab ends with -1. */
enum { LANGUAGE_PAGES=3, LANGUAGE_SLOTS=8 };
static const signed char languagePages[LANGUAGE_PAGES][LANGUAGE_SLOTS]={
    {0,1,2,3,4,5,6,7}, {15,16,17,18,8,11,20,21}, {9,10,19,13,14,12,-1,-1}
};
static int languagePage;

static int LanguageCount(int which)
{
    int n=0;
    while (n<LANGUAGE_SLOTS && languagePages[which][n]>=0) ++n;
    return n;
}

// The button back from the translation help page, wide enough for its word.
static int ContinueWidth(void)
{
    const int width=TextWidth("Continue")+12;
    return width<56 ? 56 : width>110 ? 110 : width;
}

static int IsHandheldSettings(void)
{
    return SettingsTabIndex()>=0 || page==PAGE_SENSITIVITY || page==PAGE_UI_SCALE || page==PAGE_RESET_SETTINGS || page==PAGE_ASSIST_HELP || page==PAGE_PLAYER_NAME || page==PAGE_AUTOBUY || page==PAGE_AUTOBUY_CUSTOM || page==PAGE_LANGUAGE || page==PAGE_TRANSLATE;
}

static void OpenSettings(int origin)
{
    quickBuy=0;
    bindRow=-1;
    bindPage=0;
    settingsReturn=origin;
    settingsFocus=0;
    if (origin==PAGE_MAIN) LanguageHintStep(1);
    FrontPage(PAGE_DISPLAY);
}

enum { BUY_AMMO=1, BUY_ARMOR=2, BUY_FLASH=4, BUY_SMOKE=8, BUY_HE=16, BUY_KIT=32 };
static const char *const buyPresets[]={"Balanced","Rifle","Shotgun","Sniper","Budget","Custom"};
static const char *const buyPresetDetails[][2]={
    {"Rifle first, SMG fallback, then ammo","Armor, flashbang and smoke"},
    {"Rifle only, then ammo","Armor"},
    {"Shotgun, then ammo","Armor and HE grenade"},
    {"AWP or Scout, then ammo","Armor and smoke"},
    {"SMG, then ammo","Smoke"},
    {"Choose a weapon and priority","Set which supplies to buy"}
};
static const char *const buyWeaponNames[]={"Rifle / SMG","Shotgun","AWP / Scout","SMG","Pistol","Keep weapon"};
static const char *const buyWeaponLists[]={
    "aug sg552 m4a1 ak47 famas galil p90 ump45 mp5 mac10 tmp",
    "xm1014 m3", "awp scout", "p90 ump45 mp5 mac10 tmp", "deagle elites fn57 p228 usp glock", ""
};
static const char *const buyPriorities[]={"Weapon > ammo > gear","Weapon > gear > ammo","Gear > weapon > ammo"};
static const char *const buyItemNames[]={"Ammo","Armor","Flashbang","Smoke","HE grenade","Defuse kit"};
static int BuyChoice(const char *key,int count)
{
    return bound(0,Cvar_VariableInteger(key),count-1);
}

static void BuySetting(const char *key,int value)
{
    // Archived settings are saved by normal shutdown, like other controls.
    Cvar_SetFloat(key,value);
}

static void QueueAutoBuy(void)
{
    int preset=BuyChoice("cz_autobuy_preset",6);
    int weapon=BuyChoice("cz_autobuy_weapon",6);
    int items=Cvar_VariableInteger("cz_autobuy_items")&63;
    int order=BuyChoice("cz_autobuy_order",3);
    const char *weapons=buyWeaponLists[weapon];
    if (preset!=5) {
        static const int categories[]={0,0,1,2,3};
        static const int supplies[]={BUY_AMMO|BUY_ARMOR|BUY_FLASH|BUY_SMOKE,
            BUY_AMMO|BUY_ARMOR,BUY_AMMO|BUY_ARMOR|BUY_HE,
            BUY_AMMO|BUY_ARMOR|BUY_SMOKE,BUY_AMMO|BUY_SMOKE};
        items=supplies[preset];
        // Rifle takes the plain rifles first, the CV-47 or the M4A1; Balanced keeps the scoped ones first.
        weapons=preset==1 ? "ak47 m4a1 sg552 aug galil famas" : buyWeaponLists[categories[preset]];
        order=0;
    }
    char gear[80];
    snprintf(gear,sizeof(gear),"%s%s%s%s%s",items&BUY_ARMOR ? "vesthelm vest " : "",
        items&BUY_FLASH ? "flash " : "",items&BUY_SMOKE ? "sgren " : "",
        items&BUY_HE ? "hegren " : "",items&BUY_KIT ? "defuser " : "");
    const int pistolFirst=preset==5 && weapon==4;
    const char *ammo=items&BUY_AMMO ? (pistolFirst ? "secammo primammo" : "primammo secammo") : "";
    const char *reserve=items&BUY_AMMO ? "cz_reserve " : "";
    char command[256];
    snprintf(command,sizeof(command),"slot10;cmd cl_setautobuy %s%s %s %s\n",reserve,
        order==2 ? gear : weapons,order==0 ? ammo : order==1 ? gear : weapons,
        order==0 ? gear : ammo);
    Cbuf_AddText(command);
}

enum { SETTINGS_CARD_CAPACITY = BIND_ROWS + 14 };

static int SettingsCards(FrontCard *cards)
{
    int n=0;
#define SET_CARD(x,y,w,h,action,value,label) do { \
    if (n < SETTINGS_CARD_CAPACITY) cards[n++]=(FrontCard){x,y,w,h,action,value,-1,label}; \
} while (0)
    if (page==PAGE_PLAYER_NAME) {
        SET_CARD(12,132,146,38,SET_EDIT_NAME,0,"Set name");
        SET_CARD(162,132,146,38,SET_NAME_LATER,0,"Choose later");
        if (Cvar_VariableInteger("cz_name_set"))
            SET_CARD(262,4,46,24,SET_TAB,nameReturn,"Back");
        return n;
    }
    if (page==PAGE_ASSIST_HELP) {
        SET_CARD(262,4,46,24,SET_TAB,helpReturn,"Back");
        return n;
    }
    if (page==PAGE_RESET_SETTINGS) {
        SET_CARD(12,50,296,34,SET_RESET_NAME,0,"Reset player name");
        SET_CARD(12,92,296,34,SET_RESET_PREFS,0,"Reset preferences");
        SET_CARD(12,134,296,34,SET_RESET_GAME,0,"Reset everything");
        SET_CARD(262,4,46,24,SET_TAB,resetReturn,"Back");
        return n;
    }
    if (page==PAGE_AUTOBUY || page==PAGE_AUTOBUY_CUSTOM) {
        if (page==PAGE_AUTOBUY) {
            for (int i=0;i<6;++i)
                SET_CARD(12+(i%2)*150,60+(i/2)*46,146,40,SET_AUTOBUY_PRESET,i,buyPresets[i]);
        } else {
            SET_CARD(12,44,296,26,SET_AUTOBUY_WEAPON,BuyChoice("cz_autobuy_weapon",6),"Weapon");
            SET_CARD(12,76,296,26,SET_AUTOBUY_ORDER,BuyChoice("cz_autobuy_order",3),"Priority");
            int items=Cvar_VariableInteger("cz_autobuy_items")&63;
            for (int i=0;i<6;++i)
                SET_CARD(12+(i%2)*150,112+(i/2)*36,146,30,SET_AUTOBUY_ITEM,i,buyItemNames[i]);
        }
        SET_CARD(262,4,46,24,SET_TAB,page==PAGE_AUTOBUY ? (quickBuy ? PAGE_MAIN : PAGE_ASSISTS) : PAGE_AUTOBUY,"Back");
        return n;
    }
    if (page==PAGE_SENSITIVITY) {
        for (int i=0;i<2;++i) {
            SET_CARD(182,58+i*48,30,26,SET_SENS_STEP,i*2,"-");
            SET_CARD(278,58+i*48,30,26,SET_SENS_STEP,i*2+1,"+");
        }
        SET_CARD(12,206,296,26,SET_SENS_RESET,0,"Reset to default");
        SET_CARD(262,4,46,24,SET_TAB,PAGE_CONTROLS,"Back");
        return n;
    }
    if (page==PAGE_LANGUAGE) {
        static const char *const numbers[LANGUAGE_PAGES]={"1","2","3"};
        for (int i=0;i<LanguageCount(languagePage);++i) {
            const int which=languagePages[languagePage][i];
            SET_CARD(12+(i%2)*150,40+(i/2)*38,146,32,SET_LANGUAGE,which,czLanguageName[which]);
        }
        SET_CARD(12,198,296,32,SET_TRANSLATE,0,"Want to help with translations?");
        for (int i=0;i<LANGUAGE_PAGES;++i)
            SET_CARD(176+i*24,4,21,24,SET_LANGUAGE_PAGE,i,numbers[i]);
        SET_CARD(252,4,56,24,SET_TAB,PAGE_DISPLAY,"Back");
        return n;
    }
    if (page==PAGE_TRANSLATE) {
        SET_CARD(308-ContinueWidth(),4,ContinueWidth(),24,SET_TAB,PAGE_LANGUAGE,"Continue");
        return n;
    }
    if (page==PAGE_UI_SCALE) {
        for (int i=0;i<SIZE_ROWS;++i) {
            const int row=sizeRows[i];
            SET_CARD(182,40+i*27,30,24,SET_SCALE,row*2,row==SIZE_COLOUR ? "<" : "-");
            SET_CARD(278,40+i*27,30,24,SET_SCALE,row*2+1,row==SIZE_COLOUR ? ">" : "+");
        }
        SET_CARD(12,206,296,26,SET_SIZES_RESET,0,"Reset to default");
        SET_CARD(262,4,46,24,SET_TAB,PAGE_DISPLAY,"Back");
        return n;
    }
    if (Binding()) {
        SET_CARD(20,166,136,34,SET_BIND_CLEAR,0,"Clear");
        SET_CARD(164,166,136,34,SET_BIND_CANCEL,0,"Cancel");
        return n;
    }
    SET_CARD(12,38,71,24,SET_TAB,PAGE_DISPLAY,"Display");
    SET_CARD(87,38,71,24,SET_TAB,PAGE_CONTROLS,"Controls");
    SET_CARD(162,38,71,24,SET_TAB,PAGE_NETWORK,"Network");
    SET_CARD(237,38,71,24,SET_TAB,PAGE_ASSISTS,"Assists");
    if (settingsReturn==PAGE_MAIN && !gameplay) SET_CARD(256-ResetWidth(),4,ResetWidth(),24,SET_OPEN_RESET,0,"Reset");
    if (page==PAGE_DISPLAY) {
        SET_CARD(12,70,146,26,SET_FPS,CZCS_ShowFPS(),"Frame counter");
        SET_CARD(162,70,146,26,SET_ANIMATIONS,CZCS_Animations(),"Animations");
        SET_CARD(12,102,296,26,SET_UI_SCALE,0,"UI scale");
        SET_CARD(182,134,30,26,SET_SCALE,SIZE_BRIGHTNESS*2,"-");
        SET_CARD(278,134,30,26,SET_SCALE,SIZE_BRIGHTNESS*2+1,"+");
        SET_CARD(12,166,296,26,SET_STEREO,CZCS_Stereo(),"3D support");
        SET_CARD(12,206,196,26,SET_WALLPAPER,0,"Wallpaper library");
        SET_CARD(214,206,94,26,SET_LANGUAGES,0,"Languages");
    } else if (page==PAGE_CONTROLS) {
        SET_CARD(12,68,296,24,SET_PROFILE,0,"Layout");
        for (int i=0;i<BIND_ROWS;++i)
            SET_CARD(12+(i%2)*150,97+(i/2)*21,146,19,
                CZCS_Custom() ? SET_BINDING : SET_READONLY,bindRows[bindPage][i],CZCS_RowName(bindRows[bindPage][i]));
        SET_CARD(12,206,196,26,SET_SENSITIVITY,0,"Sensitivity");
        SET_CARD(214,206,94,26,SET_BIND_PAGE,0,bindPage ? "First page" : "More");
    } else if (page==PAGE_ASSISTS) {
        SET_CARD(12,68,266,25,SET_ADAPTIVE_BOTS,Cvar_VariableInteger("cz_adaptive_bots"),"Adaptive bots");
        SET_CARD(282,68,26,25,SET_ASSIST_HELP,0,"?");
        SET_CARD(12,97,266,25,SET_SHADOW_LIFT,Cvar_VariableInteger("cz_player_shadow_lift"),"Player shadow boost");
        SET_CARD(282,97,26,25,SET_ASSIST_HELP,1,"?");
        SET_CARD(12,126,266,25,SET_BOMB,CZCS_BombToPlayers(),"Always start with bomb");
        SET_CARD(282,126,26,25,SET_ASSIST_HELP,5,"?");
        SET_CARD(12,155,266,25,SET_FRIENDLY,Cvar_VariableInteger("cz_friendly_fire")!=0,"Friendly fire");
        SET_CARD(282,155,26,25,SET_ASSIST_HELP,6,"?");
        SET_CARD(12,184,296,25,SET_AUTOBUY_OPEN,0,"Configure Auto Buy");
        // Still to be packed, if it was not done on the welcome screens.
        if (settingsReturn==PAGE_MAIN && !gameplay && !CZPacks_Ready())
            SET_CARD(12,213,296,25,SET_PACK,0,"Pack sounds and models");
    } else {
        SET_CARD(12,70,266,26,SET_AUTO_JOIN,CZCS_AutoJoin(),"Auto-join found games");
        SET_CARD(282,70,26,26,SET_ASSIST_HELP,2,"?");
        SET_CARD(12,102,266,26,SET_REPORTS,CZCS_ReportsEnabled(),"Bug report shortcut");
        SET_CARD(282,102,26,26,SET_ASSIST_HELP,3,"?");
        SET_CARD(12,134,266,26,SET_AUTO_CHECK,CZCS_AutoUpdateCheck(),"Auto-check for updates");
        SET_CARD(282,134,26,26,SET_ASSIST_HELP,4,"?");
        SET_CARD(12,166,296,26,SET_PREFILL_IP,CZCS_PrefillIP(),"Prefill IP with 192.168.");
        SET_CARD(12,206,296,26,SET_CHECK,0,"Check for updates");
    }
    SET_CARD(262,4,46,24,SET_BACK,0,"Back");
#undef SET_CARD
    return n;
}

static void DrawSettings(uint16_t *p)
{
    Rect(p,0,0,320,240,INK);
    FrontHeader(p,page==PAGE_RESET_SETTINGS ? "RESET" :
        page==PAGE_AUTOBUY ? "AUTO BUY" : page==PAGE_AUTOBUY_CUSTOM ? "CUSTOM AUTO BUY" : page==PAGE_SENSITIVITY ? "SENSITIVITY" : page==PAGE_UI_SCALE ? "UI SCALE" : page==PAGE_LANGUAGE ? "LANGUAGE" : page==PAGE_TRANSLATE ? "TRANSLATIONS" : page==PAGE_ASSIST_HELP ? "SETTING HELP" : page==PAGE_PLAYER_NAME ? "PLAYER NAME" : "SETTINGS",page==PAGE_LANGUAGE ? 156 : page==PAGE_TRANSLATE ? 286-ContinueWidth() :
            SettingsTabIndex()>=0 && settingsReturn==PAGE_MAIN && !gameplay ? 237-ResetWidth() : 185);
    if (page==PAGE_TRANSLATE) {
        int y=CZText_Wrap(p,12,42,296,"These translations were made automatically with a tool.",DIM)+7;
        y=CZText_Wrap(p,12,y,296,"Would you like to help with better wording, or add a language that is not listed? Please contact the developer:",PAPER)+4;
        Label(p,12,y,296,"languages@5chech.uk",AMBER);
        y=CZText_Wrap(p,12,y+17,296,"Say what you could help with and in which language. If possible, please write in English.",PAPER)+7;
        CZText_Wrap(p,12,y,296,"Any help is appreciated. Thank you!",PAPER);
    } else if (page==PAGE_PLAYER_NAME) {
        FitLabel(p,12,57,296,"Choose your in-game name.",AMBER);
        FitLabel(p,12,80,296,"Other players see it in Wi-Fi matches.",PAPER);
    } else if (page==PAGE_ASSIST_HELP) {
        const char *const adaptive[]={"Bots ease up after two losses.",
            "Three or more wins raise the challenge.",
            "Easy, Normal and Hard in solo or co-op."};
        const char *const shadow[]={"Adds extra light to players in deep shade.",
            "Bright areas and map lighting stay as they are.",
            "Off keeps the standard shadow lift."};
        const char *const network[][3]={
            {"Auto-join found games","Joins a compatible match while searching.","Turn it off to select the host yourself."},
            {"Bug report shortcut","Hold L + R + Select to open bug reports.","Choose a category before recording."},
            {"Auto-check for updates","Checks once after startup.","You can also check manually in Network."}
        };
        if (assistHelp==6) {
            const char *const fire[]={"On: your own team can be hurt, bots too.",
                "Off: teammates take no damage.",
                "In Wi-Fi matches, the host's setting counts."};
            FitLabel(p,12,52,296,"Friendly fire",AMBER);
            for (int i=0;i<3;++i) FitLabel(p,12,82+i*18,296,fire[i],PAPER);
        } else if (assistHelp==5) {
            const char *const bomb[]={"On: a Terrorist player gets it, not a bot.",
                "Several players take turns.",
                "Off: bots can get it too.",
                "In Wi-Fi matches, the host's setting counts."};
            FitLabel(p,12,52,296,"Always start with bomb",AMBER);
            for (int i=0;i<4;++i) FitLabel(p,12,82+i*18,296,bomb[i],PAPER);
        } else if (assistHelp>=2) {
            const char *const *lines=network[assistHelp-2];
            for (int i=0;i<3;++i) FitLabel(p,12,56+i*22,296,lines[i],i ? PAPER : AMBER);
        } else {
            const char *const *lines=assistHelp ? shadow : adaptive;
            FitLabel(p,12,52,296,assistHelp ? "Player shadow boost" : "Adaptive bots",AMBER);
            for (int i=0;i<3;++i) FitLabel(p,12,82+i*18,296,lines[i],PAPER);
        }
    } else if (page==PAGE_RESET_SETTINGS) {
        if (resetStatus) CZText_Wrap(p,12,183,296,resetStatus,PAPER);
        else CZText_Wrap(p,12,178,296,"Reset everything also clears game caches and imported wallpapers, then closes the game. Open it again to set it up.",DIM);
    } else if (Binding()) {
        Frame(p,12,44,296,166,PANEL,BRASS,BRASS);
        LargeLabel(p,24,56,CZCS_RowName(bindRow),AMBER);
        int y=CZText_Wrap(p,24,84,272,bindRow==CZR_MOVE || bindRow==CZR_LOOK ?
            "Move a stick, or press the D-pad or A, B, X or Y." : "Press the button to use for this.",PAPER)+10;
        FitLabel(p,24,y,272,CZCS_RowValue(bindRow),GOLD);
    } else if (page==PAGE_SENSITIVITY) {
        const char *const names[]={"Movement", "Looking"};
        const char *const axes[]={CZCS_RowValue(CZR_MOVE), CZCS_RowValue(CZR_LOOK)};
        for (int i=0;i<2;++i) {
            int y=58+i*48;
            Frame(p,12,y,296,26,PANEL,BRASS,BRASS);
            Label(p,20,y+4,150,names[i],AMBER);
            Label(p,20,y+15,150,axes[i],DIM);
            char value[16];
            snprintf(value,sizeof(value),"%.2fx",CZCS_Sensitivity(i));
            Label(p,245-TextWidth(value)/2,y+9,60,value,PAPER);
        }
    } else if (page==PAGE_DISPLAY) {
        DrawSizeRow(p,134,26,SIZE_BRIGHTNESS);
    } else if (page==PAGE_UI_SCALE) {
        for (int i=0;i<SIZE_ROWS;++i) DrawSizeRow(p,40+i*27,24,sizeRows[i]);
    } else if (page==PAGE_NETWORK) {
        FitLabel(p,12,169,296,UpdateSettingsStatus(),DIM);
    } else if (page==PAGE_ASSISTS && settingsReturn==PAGE_SETUP) {
        FitLabel(p,12,176,296,wifiHost ? "These assists apply to everyone in this match." :
            "Changes also update your saved settings.",DIM);
    }

    if (page==PAGE_AUTOBUY) {
        const int selected=BuyChoice("cz_autobuy_preset",6);
        const int preview=frontFocusVisible && settingsFocus>=0 && settingsFocus<6 ? settingsFocus : selected;
        const int saved=preview==5 && gameplay;
        FitLabel(p,12,202,296,saved ? "Your saved weapon and supplies" : buyPresetDetails[preview][0],PAPER);
        FitLabel(p,12,218,296,saved ? "Change them from the main menu" : buyPresetDetails[preview][1],DIM);
    }
    FrontCard cards[SETTINGS_CARD_CAPACITY];
    int count=SettingsCards(cards);
    for (int i=0;i<count;++i) {
        const FrontCard *c=&cards[i];
        int readOnly=c->action==SET_READONLY || (c->action==SET_CHECK && UpdateCheckBusy());
        int focused=frontFocusVisible && settingsFocus==i && !readOnly;
        int selected=(c->action==SET_TAB && c->value==page) ||
            (c->action==SET_AUTOBUY_PRESET && c->value==BuyChoice("cz_autobuy_preset",6)) ||
            (c->action==SET_LANGUAGE && c->value==czLanguage) ||
            (c->action==SET_LANGUAGE_PAGE && c->value==languagePage);
        uint16_t outline=readOnly ? RGB8_to_565(81,81,76) : focused ? AMBER : BRASS;
        uint16_t fill=readOnly ? RGB8_to_565(39,39,36) : selected ? RGB8_to_565(81,65,35) : PANEL;
        Frame(p,c->x,c->y,c->w,c->h,fill,outline,outline);
        uint16_t color=readOnly ? DIM : focused || selected ? PAPER : AMBER;
        int y=c->y+(c->h-8)/2;
        const char *value=NULL;
        if (c->action==SET_AUTOBUY_WEAPON) value=buyWeaponNames[c->value];
        else if (c->action==SET_AUTOBUY_ORDER) value=buyPriorities[c->value];
        else if (c->action==SET_AUTOBUY_ITEM) value=Cvar_VariableInteger("cz_autobuy_items")&(1<<c->value) ? "On" : "Off";
        else if (c->action==SET_PROFILE) value=CZCS_LayoutName(CZCS_Layout());
        else if (c->action==SET_BINDING || (c->action==SET_READONLY && c->value>=0)) value=CZCS_RowValue(c->value);
        else if (c->action==SET_FPS || c->action==SET_AUTO_JOIN || c->action==SET_PREFILL_IP || c->action==SET_REPORTS ||
            c->action==SET_AUTO_CHECK || c->action==SET_ADAPTIVE_BOTS || c->action==SET_SHADOW_LIFT ||
            c->action==SET_ANIMATIONS || c->action==SET_STEREO || c->action==SET_BOMB || c->action==SET_FRIENDLY) value=c->value ? "On" : "Off";
        if (c->action==SET_LANGUAGES && LanguageHint()==2) HintDot(p,c->x+c->w-2,c->y+2);
        if (c->action==SET_TRANSLATE && translateOutline)	// the tour's outline, colour and breathing
            for (int out=2;out<=3;++out)
                WelcomeOutline(p,c->x-out,c->y-out,c->w+2*out,c->h+2*out,WelcomePulse());
        if (c->action==SET_TRANSLATE) {
            // In the language under the D-pad, or else the chosen one, so its speakers can read it.
            const int under=frontFocusVisible && settingsFocus<LanguageCount(languagePage) ?
                languagePages[languagePage][settingsFocus] : czLanguage;
            const char *ask=CZLang_In(c->label,under);
            int width=CZText_Measure(ask,0);
            if (width>c->w-8) width=CZText_Measure(ask,1);
            FitVerbatim(p,width<c->w-8 ? c->x+(c->w-width)/2 : c->x+4,y,c->w-8,ask,color);
        } else if (c->action==SET_ASSIST_HELP) {
            LargeLabel(p,c->x+c->w/2-TextWidth("?"),c->y+5,"?",color);
        } else if (value) {
            // The value takes narrow letters when the two do not fit side by side.
            int valueWidth=TextWidth(value);
            if (TextWidth(c->label)+valueWidth>c->w-20) valueWidth=CZText_Measure(CZLang_Text(value),1);
            int right=c->x+c->w-6-valueWidth;
            FitLabel(p,c->x+6,y,right-c->x-12,c->label,color);
            int off=c->action!=SET_BINDING && c->action!=SET_PROFILE && c->value==0;
            if (c->action==SET_BINDING) off=!strcmp(value,"Not set");
            Label(p,right,y,valueWidth,value,readOnly || off ? DIM : PAPER);
        } else {
            int left=c->action==SET_UI_SCALE ? c->x+8 : c->x+(c->w-TextWidthIn(c->label,c->w-6))/2;
            if (left<c->x+3) left=c->x+3;
            Label(p,left,y,c->x+c->w-left-3,c->label,color);
        }
    }
}

static void ActivateSettings(const FrontCard *c)
{
    switch (c->action) {
    case SET_TAB: FrontPage(c->value); break;
    case SET_PACK: WelcomeAskPack(); break;
    case SET_AUTOBUY_OPEN: quickBuy=0; settingsFocus=0; FrontPage(PAGE_AUTOBUY); break;
    case SET_AUTOBUY_PRESET:
        BuySetting("cz_autobuy_preset",c->value);
        // In a match Custom is only picked; it is set up from the menus.
        if (c->value==5 && !gameplay) { settingsFocus=0; FrontPage(PAGE_AUTOBUY_CUSTOM); }
        else if (quickBuy) FrontPage(PAGE_MAIN);
        break;
    case SET_AUTOBUY_WEAPON: BuySetting("cz_autobuy_weapon",(c->value+1)%6); break;
    case SET_AUTOBUY_ORDER: BuySetting("cz_autobuy_order",(c->value+1)%3); break;
    case SET_AUTOBUY_ITEM:
        BuySetting("cz_autobuy_items",Cvar_VariableInteger("cz_autobuy_items")^(1<<c->value));
        break;
    case SET_BACK: FrontPage(settingsReturn); break;
    case SET_FPS: CZCS_ToggleFPS(); break;
    case SET_ANIMATIONS: CZCS_ToggleAnimations(); break;
    case SET_STEREO: CZCS_ToggleStereo(); break;
    case SET_UI_SCALE: settingsFocus=0; FrontPage(PAGE_UI_SCALE); break;
    case SET_SIZES_RESET: ResetSizes(); break;
    case SET_LANGUAGES:
        if (LanguageHint()==2) { LanguageHintStep(2); translateOutline=1; }
        for (int i=0;i<LANGUAGE_PAGES;++i)
            for (int j=0;j<LanguageCount(i);++j)
                if (languagePages[i][j]==czLanguage) { languagePage=i; settingsFocus=j; }
        FrontPage(PAGE_LANGUAGE);
        break;
    case SET_LANGUAGE_PAGE: languagePage=c->value; settingsFocus=0; FrontPage(PAGE_LANGUAGE); break;
    case SET_TRANSLATE: settingsFocus=0; FrontPage(PAGE_TRANSLATE); break;
    case SET_LANGUAGE:
        CZCS_SetLanguage(czLanguageCode[c->value]);
        CZLang_Set(czLanguageCode[c->value]);
        wallTopPage=-1;
        Host_WriteConfig();
        break;
    case SET_ADAPTIVE_BOTS: Cvar_SetFloat("cz_adaptive_bots",!Cvar_VariableInteger("cz_adaptive_bots")); break;
    case SET_ASSIST_HELP: helpReturn=page; assistHelp=c->value; settingsFocus=0; FrontPage(PAGE_ASSIST_HELP); break;
    case SET_BOMB: CZCS_ToggleBombToPlayers(); break;
    case SET_FRIENDLY: Cvar_SetFloat("cz_friendly_fire",!Cvar_VariableInteger("cz_friendly_fire")); break;
    case SET_SHADOW_LIFT: Cvar_SetFloat("cz_player_shadow_lift",!Cvar_VariableInteger("cz_player_shadow_lift")); break;
    case SET_SCALE: {
        StepSize(c->value/2,c->value%2 ? 1 : -1);
        break;
    }
    case SET_PROFILE: CZCS_NextLayout(); break;
    case SET_BINDING: bindRow=c->value; bindReturn=settingsFocus; settingsFocus=1; break;
    case SET_BIND_CLEAR: CZCS_Bind(bindRow,CZI_NONE); EndBinding(); break;
    case SET_BIND_CANCEL: EndBinding(); break;
    case SET_BIND_PAGE: bindPage^=1; break;
    case SET_WALLPAPER: OpenWallpaperPage(PAGE_WALLPAPER); break;
    case SET_SENSITIVITY: settingsFocus=0; FrontPage(PAGE_SENSITIVITY); break;
    case SET_AUTO_JOIN: CZCS_ToggleAutoJoin(); break;
    case SET_PREFILL_IP: CZCS_TogglePrefillIP(); joinAddress[0]=0; break;
    case SET_REPORTS: CZCS_ToggleReports(); break;
    case SET_AUTO_CHECK:
        CZCS_ToggleAutoUpdateCheck();
        if (!CZCS_AutoUpdateCheck() && !updateManual) UpdateCancel(0);
        break;
    case SET_CHECK: UpdateStart(1); break;
    case SET_OPEN_RESET:
        resetReturn=page;
        resetStatus=NULL;
        FrontPage(PAGE_RESET_SETTINGS);
        settingsFocus=2;
        break;
    case SET_RESET_NAME:
        Cvar_Set("name","Player");
        Cvar_SetFloat("cz_name_set",0);
        Host_WriteConfig();
        OpenPlayerName(PAGE_DISPLAY);
        break;
    case SET_EDIT_NAME: nameEditing=1; nameUpper=0; namePreviewChanged=host.realtime; ++nameRevision; break;
    case SET_NAME_LATER:
        UiFinishNow();
        Cbuf_AddText("quit\n");
        break;
    case SET_RESET_PREFS:
        CZCS_ResetSettings();
        resetStatus="Settings restored.";
        break;
    case SET_RESET_GAME: {
        int cache=CZAudioCache_RequestReset();
        int wallpapers=RemoveImportedWallpapers();
        CZCS_ResetSettings();
        Cvar_Set("name","Player");
        Cvar_SetFloat("cz_name_set",0);
        Cvar_SetFloat("cz_welcomed",0); // the welcome screens come with the next start
        Host_WriteConfig();
        resetStatus=cache && wallpapers ? "Reset done. Open the game again to set it up."
            : "Settings reset. Some files could not be cleared.";
        CloseGameAfter(cache && wallpapers ? 1.8 : 4.0);
        break;
    }
    case SET_SENS_STEP: CZCS_SetSensitivity(c->value/2,c->value%2 ? 1 : -1); break;
    case SET_SENS_RESET: CZCS_SetSensitivity(0,0); CZCS_SetSensitivity(1,0); break;
    }
    dirty=1;
}

static int SettingsTouch(int x,int y)
{
    FrontCard cards[SETTINGS_CARD_CAPACITY];
    int count=SettingsCards(cards);
    for (int i=0;i<count;++i) {
        const FrontCard *c=&cards[i];
        if (!Hit(x,y,c->x,c->y,c->w,c->h)) continue;
        if (c->action!=SET_READONLY) {
            settingsFocus=i;
            ActivateSettings(c);
        }
        break;
    }
    return 1;
}

void CZUI_SettingsHold(int x,int y,unsigned held,unsigned down)
{
    static int lastPage=-1, lastCard=-1;
    static double next;
    int touch=(held & KEY_TOUCH)!=0;
    if (!IsHandheldSettings() || !(held & (KEY_TOUCH|KEY_A))) {
        lastPage=lastCard=-1;
        return;
    }
    FrontCard cards[SETTINGS_CARD_CAPACITY];
    int count=SettingsCards(cards);
    int index=touch ? -1 : settingsFocus;
    if (touch) {
        for (int i=0;i<count;++i) {
            if (Hit(x,y,cards[i].x,cards[i].y,cards[i].w,cards[i].h)) {
                index=i;
                break;
            }
        }
    }
    if (index<0 || index>=count || (cards[index].action!=SET_SCALE && cards[index].action!=SET_SENS_STEP)) {
        lastPage=lastCard=-1;
        return;
    }
    if (lastPage!=page || lastCard!=index || (down & (touch ? KEY_TOUCH : KEY_A))) {
        lastPage=page;
        lastCard=index;
        next=host.realtime+0.35;
    } else if (host.realtime>=next) {
        ActivateSettings(&cards[index]);
        next=host.realtime+0.10;
    }
}

static unsigned SettingsKeys(unsigned down)
{
    static const int tabs[]={PAGE_DISPLAY,PAGE_CONTROLS,PAGE_NETWORK,PAGE_ASSISTS};
    if (Binding()) return BindKeys(down);
    int tab=SettingsTabIndex();
    unsigned shoulders=down & (KEY_L|KEY_R);
    if (tab>=0 && shoulders) {
        int next=tab+((shoulders==KEY_R)-(shoulders==KEY_L));
        if (next>=0 && next<(int)(sizeof(tabs)/sizeof(*tabs)) && next!=tab) {
            settingsFocus=next;
            frontFocusVisible=1;
            FrontPage(tabs[next]);
        }
        return shoulders;
    }
    if (page==PAGE_LANGUAGE && shoulders) {
        const int next=languagePage+((shoulders==KEY_R)-(shoulders==KEY_L));
        if (next>=0 && next<LANGUAGE_PAGES && next!=languagePage) {
            languagePage=next;
            settingsFocus=0;
            frontFocusVisible=1;
            FrontPage(PAGE_LANGUAGE);
        }
        return shoulders;
    }
    unsigned keys=down & (KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_A|KEY_B);
    if (!keys) return 0;
    frontFocusVisible=1;
    dirty=1;
    if (keys & KEY_B) {
        if (page==PAGE_PLAYER_NAME && !Cvar_VariableInteger("cz_name_set")) return keys;
        FrontPage(page==PAGE_AUTOBUY_CUSTOM ? PAGE_AUTOBUY : page==PAGE_AUTOBUY ? (quickBuy ? PAGE_MAIN : PAGE_ASSISTS) : page==PAGE_RESET_SETTINGS ? resetReturn : page==PAGE_SENSITIVITY ? PAGE_CONTROLS : page==PAGE_UI_SCALE || page==PAGE_LANGUAGE ? PAGE_DISPLAY : page==PAGE_TRANSLATE ? PAGE_LANGUAGE : page==PAGE_ASSIST_HELP ? helpReturn : page==PAGE_PLAYER_NAME ? nameReturn : settingsReturn);
        return keys;
    }
    FrontCard cards[SETTINGS_CARD_CAPACITY];
    int count=SettingsCards(cards);
    if (settingsFocus>=count || cards[settingsFocus].action==SET_READONLY) settingsFocus=0;
    const FrontCard *c=&cards[settingsFocus];
    if (keys & KEY_A) { ActivateSettings(c); return keys; }
    settingsFocus=CardStep(cards,count,settingsFocus,keys,SET_READONLY,SET_READONLY);
    return keys;
}

