/* Display, controls and network share the same card geometry for touch and D-pad. */
static int settingsReturn, settingsFocus, resetReturn, assistHelp, helpReturn, nameReturn, nameEditing;
static unsigned nameRevision;
static double nameToastUntil, namePreviewChanged;
static int nameToastQueued, nameUpper;
static char nameDraft[25];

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
        nameToastQueued=1;
        nameEditing=0;
        namePreviewChanged=host.realtime;
        FrontPage(nameReturn);
    } else if (key==K_ESCAPE) {
        nameEditing=0;
        namePreviewChanged=host.realtime;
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
            Button(p,left+col*30,36+row*34,27,30,label,1,0);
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
    dirty=1;
    return 1;
}

static void OpenWallpaperPage(int next);
static int RemoveImportedWallpapers(void);
extern int CZAudioCache_RequestReset(void);
static const char *resetStatus;

enum {
    SET_TAB, SET_BACK, SET_FPS, SET_SCALE, SET_PROFILE, SET_BINDING, SET_READONLY,
    SET_WALLPAPER, SET_SENSITIVITY, SET_AUTO_JOIN, SET_PREFILL_IP, SET_REPORTS, SET_AUTO_CHECK, SET_CHECK, SET_SENS_STEP, SET_SENS_RESET, SET_OPEN_RESET, SET_RESET_PREFS, SET_RESET_GAME, SET_ADAPTIVE_BOTS, SET_SHADOW_LIFT, SET_ASSIST_HELP, SET_RESET_NAME, SET_EDIT_NAME, SET_NAME_LATER,
    SET_AUTOBUY_OPEN, SET_AUTOBUY_PRESET, SET_AUTOBUY_WEAPON, SET_AUTOBUY_ITEM, SET_AUTOBUY_ORDER
};

static int SettingsTabIndex(void)
{
    if (page==PAGE_DISPLAY) return 0;
    if (page==PAGE_CONTROLS) return 1;
    if (page==PAGE_NETWORK) return 2;
    if (page==PAGE_ASSISTS) return 3;
    return -1;
}

static int IsHandheldSettings(void)
{
    return SettingsTabIndex()>=0 || page==PAGE_SENSITIVITY || page==PAGE_RESET_SETTINGS || page==PAGE_ASSIST_HELP || page==PAGE_PLAYER_NAME || page==PAGE_AUTOBUY || page==PAGE_AUTOBUY_CUSTOM;
}

static void OpenSettings(int origin)
{
    settingsReturn=origin;
    settingsFocus=0;
    FrontPage(PAGE_DISPLAY);
}

enum { BUY_AMMO=1, BUY_ARMOR=2, BUY_FLASH=4, BUY_SMOKE=8, BUY_HE=16, BUY_KIT=32 };
static const char *const buyPresets[]={"Balanced","Rifle","Shotgun","Sniper","Budget","Custom"};
static const char *const buyPresetDetails[][2]={
    {"Rifle or SMG, then ammo","Armor, flashbang and smoke"},
    {"Rifle, then ammo","Armor"},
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
        weapons=preset==1 ? "aug sg552 m4a1 ak47 famas galil" : buyWeaponLists[categories[preset]];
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

enum { SETTINGS_CARD_CAPACITY = CZCS_BUTTON_COUNT + 8 };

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
        SET_CARD(262,4,46,24,SET_TAB,page==PAGE_AUTOBUY ? PAGE_ASSISTS : PAGE_AUTOBUY,"Back");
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
    SET_CARD(12,38,71,24,SET_TAB,PAGE_DISPLAY,"Display");
    SET_CARD(87,38,71,24,SET_TAB,PAGE_CONTROLS,"Controls");
    SET_CARD(162,38,71,24,SET_TAB,PAGE_NETWORK,"Network");
    SET_CARD(237,38,71,24,SET_TAB,PAGE_ASSISTS,"Assists");
    if (settingsReturn==PAGE_MAIN && !gameplay) SET_CARD(204,4,52,24,SET_OPEN_RESET,0,"Reset");
    if (page==PAGE_DISPLAY) {
        SET_CARD(12,70,296,26,SET_FPS,CZCS_ShowFPS(),"Frame counter");
        for (int i=0;i<3;++i) {
            SET_CARD(182,102+i*32,30,26,SET_SCALE,i*2,"-");
            SET_CARD(278,102+i*32,30,26,SET_SCALE,i*2+1,"+");
        }
        SET_CARD(12,206,144,26,SET_WALLPAPER,0,"Wallpaper library");
        SET_CARD(164,206,144,26,SET_READONLY,-1,"Languages");
    } else if (page==PAGE_CONTROLS) {
        SET_CARD(12,70,296,24,SET_PROFILE,0,"Control profile");
        for (int i=0;i<CZCS_BUTTON_COUNT;++i)
            SET_CARD(12+(i%2)*150,100+(i/2)*20,146,18,
                CZCS_Custom() ? SET_BINDING : SET_READONLY,i,CZCS_ButtonLabel(i));
        SET_CARD(12,206,296,26,SET_SENSITIVITY,0,"Sensitivity");
    } else if (page==PAGE_ASSISTS) {
        SET_CARD(12,70,266,26,SET_ADAPTIVE_BOTS,Cvar_VariableInteger("cz_adaptive_bots"),"Adaptive bots");
        SET_CARD(282,70,26,26,SET_ASSIST_HELP,0,"?");
        SET_CARD(12,102,266,26,SET_SHADOW_LIFT,Cvar_VariableInteger("cz_player_shadow_lift"),"Player shadow boost");
        SET_CARD(282,102,26,26,SET_ASSIST_HELP,1,"?");
        SET_CARD(12,134,296,26,SET_AUTOBUY_OPEN,0,"Configure Auto-buy");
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
        page==PAGE_AUTOBUY ? "AUTO-BUY" : page==PAGE_AUTOBUY_CUSTOM ? "CUSTOM AUTO-BUY" : page==PAGE_SENSITIVITY ? "SENSITIVITY" : page==PAGE_ASSIST_HELP ? "SETTING HELP" : page==PAGE_PLAYER_NAME ? "PLAYER NAME" : "SETTINGS",185);
    if (page==PAGE_PLAYER_NAME) {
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
        if (assistHelp>=2) {
            const char *const *lines=network[assistHelp-2];
            for (int i=0;i<3;++i) FitLabel(p,12,56+i*22,296,lines[i],i ? PAPER : AMBER);
        } else {
            const char *const *lines=assistHelp ? shadow : adaptive;
            FitLabel(p,12,52,296,assistHelp ? "Player shadow boost" : "Adaptive bots",AMBER);
            for (int i=0;i<3;++i) FitLabel(p,12,82+i*18,296,lines[i],PAPER);
        }
    } else if (page==PAGE_RESET_SETTINGS) {
        Label(p,12,183,296,"Reset everything also clears the audio cache",DIM);
        Label(p,12,198,296,"and removes imported wallpapers.",DIM);
        if (resetStatus) FitLabel(p,12,219,296,resetStatus,PAPER);
    } else if (page==PAGE_SENSITIVITY) {
        const char *const names[]={"Movement", "Looking"};
        const char *const axes[]={"Circle Pad", "C-Stick"};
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
        const char *const names[]={"HUD scale","Radar scale","Brightness"};
        const float values[]={CZCS_HUDSize(),CZCS_RadarScale(),Cvar_VariableValue("gamma")};
        for (int i=0;i<3;++i) {
            int y=102+i*32;
            Frame(p,12,y,296,26,PANEL,BRASS,BRASS);
            Label(p,20,y+9,149,names[i],PAPER);
            char value[16];
            snprintf(value,sizeof(value),i==2 ? "%.1f" : "%.3f",values[i]);
            Label(p,245-TextWidth(value)/2,y+9,60,value,GOLD);
        }
    } else if (page==PAGE_NETWORK) {
        FitLabel(p,12,169,296,UpdateSettingsStatus(),DIM);
    } else if (page==PAGE_ASSISTS && settingsReturn==PAGE_SETUP) {
        FitLabel(p,12,176,296,wifiHost ? "These assists apply to everyone in this match." :
            "Changes also update your saved settings.",DIM);
    }

    if (page==PAGE_AUTOBUY) {
        const int selected=BuyChoice("cz_autobuy_preset",6);
        const int preview=frontFocusVisible && settingsFocus>=0 && settingsFocus<6 ? settingsFocus : selected;
        FitLabel(p,12,202,296,buyPresetDetails[preview][0],PAPER);
        FitLabel(p,12,218,296,buyPresetDetails[preview][1],DIM);
    }
    FrontCard cards[SETTINGS_CARD_CAPACITY];
    int count=SettingsCards(cards);
    for (int i=0;i<count;++i) {
        const FrontCard *c=&cards[i];
        int readOnly=c->action==SET_READONLY || (c->action==SET_CHECK && UpdateCheckBusy());
        int focused=frontFocusVisible && settingsFocus==i && !readOnly;
        int selected=(c->action==SET_TAB && c->value==page) ||
            (c->action==SET_AUTOBUY_PRESET && c->value==BuyChoice("cz_autobuy_preset",6));
        uint16_t outline=readOnly ? RGB8_to_565(81,81,76) : focused ? AMBER : BRASS;
        uint16_t fill=readOnly ? RGB8_to_565(39,39,36) : selected ? RGB8_to_565(81,65,35) : PANEL;
        Frame(p,c->x,c->y,c->w,c->h,fill,outline,outline);
        uint16_t color=readOnly ? DIM : focused || selected ? PAPER : AMBER;
        int y=c->y+(c->h-8)/2;
        const char *value=NULL;
        if (c->action==SET_AUTOBUY_WEAPON) value=buyWeaponNames[c->value];
        else if (c->action==SET_AUTOBUY_ORDER) value=buyPriorities[c->value];
        else if (c->action==SET_AUTOBUY_ITEM) value=Cvar_VariableInteger("cz_autobuy_items")&(1<<c->value) ? "On" : "Off";
        else if (c->action==SET_PROFILE) value=CZCS_Custom() ? "Custom" : "Standard";
        else if (c->action==SET_BINDING || (c->action==SET_READONLY && c->value>=0)) value=CZCS_ActionLabel(c->value);
        else if (c->action==SET_FPS || c->action==SET_AUTO_JOIN || c->action==SET_PREFILL_IP || c->action==SET_REPORTS ||
            c->action==SET_AUTO_CHECK || c->action==SET_ADAPTIVE_BOTS || c->action==SET_SHADOW_LIFT) value=c->value ? "On" : "Off";
        if (c->action==SET_ASSIST_HELP) {
            LargeLabel(p,c->x+c->w/2-TextWidth("?"),c->y+5,"?",color);
        } else if (value) {
            int right=c->x+c->w-8-TextWidth(value);
            FitLabel(p,c->x+8,y,right-c->x-24,c->label,color);
            Label(p,right,y,c->x+c->w-right-4,value,readOnly || c->value==0 &&
                c->action!=SET_BINDING && c->action!=SET_PROFILE ? DIM : PAPER);
        } else {
            int left=c->x+(c->w-TextWidth(c->label))/2;
            Label(p,left,y,c->x+c->w-left-3,c->label,color);
        }
    }
}

static void ActivateSettings(const FrontCard *c)
{
    switch (c->action) {
    case SET_TAB: FrontPage(c->value); break;
    case SET_AUTOBUY_OPEN: settingsFocus=0; FrontPage(PAGE_AUTOBUY); break;
    case SET_AUTOBUY_PRESET:
        BuySetting("cz_autobuy_preset",c->value);
        if (c->value==5) { settingsFocus=0; FrontPage(PAGE_AUTOBUY_CUSTOM); }
        break;
    case SET_AUTOBUY_WEAPON: BuySetting("cz_autobuy_weapon",(c->value+1)%6); break;
    case SET_AUTOBUY_ORDER: BuySetting("cz_autobuy_order",(c->value+1)%3); break;
    case SET_AUTOBUY_ITEM:
        BuySetting("cz_autobuy_items",Cvar_VariableInteger("cz_autobuy_items")^(1<<c->value));
        break;
    case SET_BACK: FrontPage(settingsReturn); break;
    case SET_FPS: CZCS_ToggleFPS(); break;
    case SET_ADAPTIVE_BOTS: Cvar_SetFloat("cz_adaptive_bots",!Cvar_VariableInteger("cz_adaptive_bots")); break;
    case SET_ASSIST_HELP: helpReturn=page; assistHelp=c->value; settingsFocus=0; FrontPage(PAGE_ASSIST_HELP); break;
    case SET_SHADOW_LIFT: Cvar_SetFloat("cz_player_shadow_lift",!Cvar_VariableInteger("cz_player_shadow_lift")); break;
    case SET_SCALE: {
        int axis=c->value/2, step=c->value%2 ? 1 : -1;
        if (axis<2) CZCS_SetSize(axis,step);
        else Cvar_SetFloat("gamma",bound(0.5f,roundf((Cvar_VariableValue("gamma")+step*0.1f)*10.0f)/10.0f,3.0f));
        break;
    }
    case SET_PROFILE: CZCS_ToggleProfile(); break;
    case SET_BINDING: CZCS_NextAction(c->value); break;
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
        Host_WriteConfig();
        OpenPlayerName(PAGE_DISPLAY);
        resetStatus=cache && wallpapers ? "Reset done. Audio rebuilds next launch."
            : "Settings reset. Some files could not be cleared.";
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
    unsigned keys=down & (KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_A|KEY_B);
    if (!keys) return 0;
    frontFocusVisible=1;
    dirty=1;
    if (keys & KEY_B) {
        if (page==PAGE_PLAYER_NAME && !Cvar_VariableInteger("cz_name_set")) return keys;
        FrontPage(page==PAGE_AUTOBUY_CUSTOM ? PAGE_AUTOBUY : page==PAGE_AUTOBUY ? PAGE_ASSISTS : page==PAGE_RESET_SETTINGS ? resetReturn : page==PAGE_SENSITIVITY ? PAGE_CONTROLS : page==PAGE_ASSIST_HELP ? helpReturn : page==PAGE_PLAYER_NAME ? nameReturn : settingsReturn);
        return keys;
    }
    FrontCard cards[SETTINGS_CARD_CAPACITY];
    int count=SettingsCards(cards);
    if (settingsFocus>=count || cards[settingsFocus].action==SET_READONLY) settingsFocus=0;
    const FrontCard *c=&cards[settingsFocus];
    if (keys & KEY_A) { ActivateSettings(c); return keys; }
    int best=settingsFocus, score=10000;
    int horizontal=(keys & (KEY_DLEFT|KEY_DRIGHT))!=0;
    int sign=keys & (KEY_DLEFT|KEY_DUP) ? -1 : 1;
    for (int i=0;i<count;++i) {
        if (cards[i].action==SET_READONLY) continue;
        int dx=(2*cards[i].x+cards[i].w)-(2*c->x+c->w);
        int dy=(2*cards[i].y+cards[i].h)-(2*c->y+c->h);
        int main=sign*(horizontal ? dx : dy);
        int distance=main+3*abs(horizontal ? dy : dx);
        if (main>0 && distance<score) { best=i; score=distance; }
    }
    settingsFocus=best;
    return keys;
}

