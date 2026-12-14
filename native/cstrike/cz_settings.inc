/* Display, controls and network share the same card geometry for touch and D-pad. */
static int settingsReturn, settingsFocus;
static void OpenWallpaperPage(int next);
static int RemoveImportedWallpapers(void);
extern int CZAudioCache_RequestReset(void);
static const char *resetStatus;

enum {
    SET_TAB, SET_BACK, SET_FPS, SET_SCALE, SET_PROFILE, SET_BINDING, SET_READONLY,
    SET_WALLPAPER, SET_SENSITIVITY, SET_AUTO_JOIN, SET_REPORTS, SET_AUTO_CHECK, SET_CHECK, SET_SENS_STEP, SET_SENS_RESET, SET_OPEN_RESET, SET_RESET_PREFS, SET_RESET_GAME
};

static int IsHandheldSettings(void)
{
    return page==PAGE_DISPLAY || page==PAGE_CONTROLS || page==PAGE_NETWORK || page==PAGE_SENSITIVITY || page==PAGE_RESET_SETTINGS;
}

static void OpenSettings(int origin)
{
    settingsReturn=origin;
    settingsFocus=0;
    FrontPage(PAGE_DISPLAY);
}

static int SettingsCards(FrontCard *cards)
{
    int n=0;
#define SET_CARD(x,y,w,h,action,value,label) cards[n++]=(FrontCard){x,y,w,h,action,value,-1,label}
    if (page==PAGE_RESET_SETTINGS) {
        SET_CARD(12,93,296,30,SET_RESET_PREFS,0,"Reset settings only");
        SET_CARD(12,131,296,30,SET_RESET_GAME,0,"Reset game to defaults");
        SET_CARD(12,206,296,26,SET_TAB,PAGE_DISPLAY,"Cancel");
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
    SET_CARD(12,38,96,24,SET_TAB,PAGE_DISPLAY,"Display");
    SET_CARD(112,38,96,24,SET_TAB,PAGE_CONTROLS,"Controls");
    SET_CARD(212,38,96,24,SET_TAB,PAGE_NETWORK,"Network");
    if (page==PAGE_DISPLAY) {
        SET_CARD(12,70,296,26,SET_FPS,CZCS_ShowFPS(),"Frame counter");
        for (int i=0;i<3;++i) {
            SET_CARD(182,102+i*32,30,26,SET_SCALE,i*2,"-");
            SET_CARD(278,102+i*32,30,26,SET_SCALE,i*2+1,"+");
        }
        SET_CARD(12,206,144,26,SET_WALLPAPER,0,"Wallpaper library");
        SET_CARD(164,206,144,26,SET_OPEN_RESET,0,"Reset");
    } else if (page==PAGE_CONTROLS) {
        SET_CARD(12,70,296,24,SET_PROFILE,0,"Control profile");
        for (int i=0;i<CZCS_BUTTON_COUNT;++i)
            SET_CARD(12+(i%2)*150,100+(i/2)*20,146,18,
                CZCS_Custom() ? SET_BINDING : SET_READONLY,i,CZCS_ButtonLabel(i));
        SET_CARD(12,206,296,26,SET_SENSITIVITY,0,"Sensitivity");
    } else {
        SET_CARD(12,70,296,26,SET_AUTO_JOIN,CZCS_AutoJoin(),"Auto-join found games");
        SET_CARD(12,102,296,26,SET_REPORTS,CZCS_ReportsEnabled(),"Bug report shortcut");
        SET_CARD(12,134,296,26,SET_AUTO_CHECK,CZCS_AutoUpdateCheck(),"Auto-check for updates");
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
        page==PAGE_SENSITIVITY ? "SENSITIVITY" : "SETTINGS",246);
    if (page==PAGE_RESET_SETTINGS) {
        Label(p,12,48,296,"What would you like to reset?",PAPER);
        Label(p,12,66,296,"A full reset also clears the audio cache",DIM);
        Label(p,12,78,296,"and removes imported wallpapers.",DIM);
        if (resetStatus) FitLabel(p,12,180,296,resetStatus,PAPER);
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
        Label(p,12,185,296,"L + R + Select opens bug reports.",DIM);
    }

    FrontCard cards[16];
    int count=SettingsCards(cards);
    for (int i=0;i<count;++i) {
        const FrontCard *c=&cards[i];
        int readOnly=c->action==SET_READONLY || (c->action==SET_CHECK && UpdateCheckBusy());
        int focused=frontFocusVisible && settingsFocus==i && !readOnly;
        int selected=c->action==SET_TAB && c->value==page;
        uint16_t outline=readOnly ? RGB8_to_565(81,81,76) : focused ? AMBER : BRASS;
        uint16_t fill=readOnly ? RGB8_to_565(39,39,36) : selected ? RGB8_to_565(81,65,35) : PANEL;
        Frame(p,c->x,c->y,c->w,c->h,fill,outline,outline);
        uint16_t color=readOnly ? DIM : focused || selected ? PAPER : AMBER;
        int y=c->y+(c->h-8)/2;
        const char *value=NULL;
        if (c->action==SET_PROFILE) value=CZCS_Custom() ? "Custom" : "Standard";
        else if (c->action==SET_BINDING || c->action==SET_READONLY) value=CZCS_ActionLabel(c->value);
        else if (c->action==SET_FPS || c->action==SET_AUTO_JOIN || c->action==SET_REPORTS ||
            c->action==SET_AUTO_CHECK) value=c->value ? "On" : "Off";
        if (value) {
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
    case SET_BACK: FrontPage(settingsReturn); break;
    case SET_FPS: CZCS_ToggleFPS(); break;
    case SET_SCALE: {
        int axis=c->value/2, step=c->value%2 ? 1 : -1;
        if (axis<2) CZCS_SetSize(axis,step);
        else Cvar_SetFloat("gamma",bound(0.5f,roundf((Cvar_VariableValue("gamma")+step*0.1f)*10.0f)/10.0f,2.3f));
        break;
    }
    case SET_PROFILE: CZCS_ToggleProfile(); break;
    case SET_BINDING: CZCS_NextAction(c->value); break;
    case SET_WALLPAPER: OpenWallpaperPage(PAGE_WALLPAPER); break;
    case SET_SENSITIVITY: settingsFocus=0; FrontPage(PAGE_SENSITIVITY); break;
    case SET_AUTO_JOIN: CZCS_ToggleAutoJoin(); break;
    case SET_REPORTS: CZCS_ToggleReports(); break;
    case SET_AUTO_CHECK:
        CZCS_ToggleAutoUpdateCheck();
        if (!CZCS_AutoUpdateCheck() && !updateManual) UpdateCancel(0);
        break;
    case SET_CHECK: UpdateStart(1); break;
    case SET_OPEN_RESET:
        resetStatus=NULL;
        FrontPage(PAGE_RESET_SETTINGS);
        settingsFocus=2;
        break;
    case SET_RESET_PREFS:
        CZCS_ResetSettings();
        resetStatus="Settings restored.";
        break;
    case SET_RESET_GAME: {
        int cache=CZAudioCache_RequestReset();
        int wallpapers=RemoveImportedWallpapers();
        CZCS_ResetSettings();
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
    FrontCard cards[16];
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

static unsigned SettingsKeys(unsigned down)
{
    unsigned keys=down & (KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_A|KEY_B);
    if (!keys) return 0;
    frontFocusVisible=1;
    dirty=1;
    if (keys & KEY_B) {
        FrontPage(page==PAGE_RESET_SETTINGS ? PAGE_DISPLAY : page==PAGE_SENSITIVITY ? PAGE_CONTROLS : settingsReturn);
        return keys;
    }
    FrontCard cards[16];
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

