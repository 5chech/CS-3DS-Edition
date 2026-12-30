/* The screens of a first start: language, a few choices, then a short tour of the menus. They
   show once, and again after "Reset everything". The tour draws the real screens with all but one
   part dimmed, and explains that part on the top screen. Included by cz_touch_ui.c. */
#include <zlib.h>
#include "cz_welcome_art.h" /* written by configure-cstrike.mjs: whether the game pictures are here */

extern int CZPacks_Ready(void);
extern int CZPacks_Make(void);

enum { WEL_LANGUAGE, WEL_HELLO, WEL_PACK, WEL_NAME, WEL_GUIDE,
    WEL_PLAY, WEL_WIFI, WEL_BUTTONS, WEL_INGAME, WEL_CONTROLS, WEL_AUTOBUY, WEL_UPDATES, WEL_DONE };
enum { WEL_ACT_LANGUAGE, WEL_ACT_TAB, WEL_ACT_NEXT, WEL_ACT_YES, WEL_ACT_NOT_NOW, WEL_ACT_NAME,
    WEL_ACT_SHOW, WEL_ACT_NO_THANKS, WEL_ACT_TAP, WEL_ACT_DONT_ASK };
enum { SCENE_NONE, SCENE_TEAM, SCENE_PLAY };

static int welcomeRunning, welcomeStep, welcomeFocus, welcomePicked, welcomeTabFrom;
static int welcomePackOnly, welcomeWantsPack, welcomePacking, welcomeClosing;
static int welcomeReminder, welcomeDontAsk;	// the question alone, at a later start
static double welcomeSince, welcomeTabSince, welcomePickedSince, welcomeClosedSince, welcomeDrawn;
/* The lower screen under the tour, plain and dimmed, drawn once per step. */
static uint16_t *welcomeBase, *welcomeDim;
static int welcomeBaseStep;
/* The top screen: a still game picture, unpacked while it is needed. */
static uint16_t *welcomeScene;
static int welcomeSceneLoaded;

static int WelcomeTouring(void) { return welcomeRunning && welcomeStep>=WEL_PLAY && welcomeStep<WEL_DONE; }
static int WelcomeCanGoBack(void) { return WelcomeTouring() && welcomeStep>WEL_PLAY; }

/* 0 to 1 over this long, fast at first: the small slides of these screens. */
static float WelcomeEase(double since, double seconds)
{
    if (!CZCS_Animations()) return 1;
    const double t=(Sys_DoubleTime()-since)/seconds;
    if (t>=1) return 1;
    const float rest=t>0 ? 1-(float)t : 1;
    return 1-rest*rest*rest;
}

/* The amber outlines breathe, about once in two seconds. */
static int WelcomePulse(void)
{
    if (!CZCS_Animations()) return TOAST_UNIT;
    return (int)(TOAST_UNIT*(0.55+0.45*sin(Sys_DoubleTime()*3.33)));
}

static void WelcomeFree(void)
{
    free(welcomeBase); free(welcomeDim); free(welcomeScene);
    welcomeBase=welcomeDim=welcomeScene=NULL;
    welcomeSceneLoaded=SCENE_NONE;
}

static void WelcomeGo(int step)
{
    welcomeStep=step;
    welcomeSince=Sys_DoubleTime();
    welcomeFocus=0;
    welcomeBaseStep=-1;
    wallTopPage=-1;
    dirty=1;
    // The real notice of the check, without a check: it is what the words are about.
    if (step==WEL_UPDATES) ShowUpdateToast(UP_CHECKING,0);
}

static void WelcomeStart(void)
{
    welcomeRunning=1;
    welcomePicked=welcomePackOnly=welcomeWantsPack=welcomePacking=welcomeClosing=0;
    updateAutoDone=1; // no update check during these screens, nor right after them
    languagePage=0;
    for (int i=0;i<LANGUAGE_PAGES;++i)
        for (int j=0;j<LanguageCount(i);++j)
            if (languagePages[i][j]==czLanguage) languagePage=i;
    welcomeTabFrom=languagePage;
    FrontPage(PAGE_WELCOME);
    WelcomeGo(WEL_LANGUAGE);
}

/* Only the question about packing, asked again from Settings. */
static void WelcomeAskPack(void)
{
    welcomeRunning=1;
    welcomePackOnly=1;
    welcomeWantsPack=welcomePacking=welcomeClosing=0;
    FrontPage(PAGE_WELCOME);
    WelcomeGo(WEL_PACK);
}

/* The same question at a later start, over the main menu, for who put it off. */
static void WelcomeRemindPack(void)
{
    WelcomeAskPack();
    welcomeReminder=1;
    welcomeDontAsk=0;
}

static void WelcomeEndReminder(void)
{
    welcomeReminder=welcomePackOnly=welcomeRunning=0;	// welcomeClosing stays: no second slide into the menu
    welcomeStep=WEL_DONE;
    WelcomeFree();
    wallTopPage=-1;
    frontFocusVisible=0;
    FrontPage(PAGE_MAIN);
}

/* Answered: keep the tick, then let the question fade into the menu. */
static void WelcomeAnswerReminder(void)
{
    if (welcomeDontAsk) { Cvar_SetFloat("cz_pack_ask_off",1); Host_WriteConfig(); }
    welcomeClosing=1;
    welcomeClosedSince=Sys_DoubleTime();
    dirty=1;
}

static void WelcomeFinish(void)
{
    if (welcomeReminder) { WelcomeEndReminder(); return; }
    welcomeRunning=0;
    welcomeStep=WEL_DONE;
    WelcomeFree();
    Cvar_SetFloat("cz_welcomed",1);
    Host_WriteConfig();
    wallTopPage=-1;
    frontFocusVisible=0;
    FrontPage(PAGE_MAIN);
}

static void WelcomeAfterPack(void)
{
    if (welcomeReminder) { WelcomeAnswerReminder(); return; }
    if (!welcomePackOnly) { WelcomeGo(WEL_NAME); return; }
    welcomePackOnly=welcomeRunning=0;
    settingsFocus=0;
    wallTopPage=-1;
    FrontPage(PAGE_ASSISTS);
}

/* Words that wrap, with {A} standing for the button's picture. Draws nothing where p is null.
   Returns the line after the last. */
static int WelcomeText(uint16_t *p, int x, int y, int width, const char *english, uint16_t color)
{
    const char *s=CZLang_Text(english);
    const int space=CZText_Measure(" ",0);
    int at=0;
    while (*s) {
        char word[96];
        int n=0;
        while (s[n] && s[n]!=' ') ++n;
        const int copied=n<(int)sizeof(word)-1 ? n : (int)sizeof(word)-1;
        memcpy(word,s,copied);
        word[copied]=0;
        const int button=!strncmp(word,"{A}",3);
        const int wide=button ? 14+CZText_Measure(word+3,0) : CZText_Measure(word,0);
        if (at && at+wide-1>width) { at=0; y+=13; }
        if (p) {
            if (button) {
                HintKey(p,x+at,y-3,13,hintKeyA[0]);
                if (word[3]) FitVerbatim(p,x+at+14,y,width-at-14,word+3,color);
            } else FitVerbatim(p,x+at,y,width-at,word,color);
        }
        at+=wide+space;
        s+=n;
        while (*s==' ') ++s;
    }
    return y+13;
}

static void WelcomePackPlaces(uint16_t *p, int *yes, int *later)
{
    int y=WelcomeText(p,12,44,296,"Pack your sounds and models so maps load sooner?",PAPER)+5;
    y=WelcomeText(p,12,y,296,"Saves about 5 to 10 seconds per map.",PAPER)+2;
    y=WelcomeText(p,12,y,296,"Takes about 2 minutes, once.",PAPER)+5;
    y=WelcomeText(p,12,y,296,"You can cancel if you change your mind.",DIM);
    *yes=y+4>150 ? y+4 : 150;
    if (*yes>170) *yes=170;
    *later=*yes+38>192 ? *yes+38 : 192;
}

/* Where the language tabs stand: they move aside when Continue appears. */
static int WelcomeTabX(void)
{
    if (!welcomePicked) return 200;
    const int ready=312-ContinueWidth()-6-80;
    return 200+(int)((ready-200)*WelcomeEase(welcomePickedSince,0.2));
}

/* The tabs move and are marked by themselves, so no fade goes over them: it would leave a faint
   copy of where they stood. Gives the columns of the header to take as drawn. */
static int WelcomeLiveTabs(int *x, int *width)
{
    if (page!=PAGE_WELCOME || welcomeStep!=WEL_LANGUAGE) return 0;
    *x=WelcomeTabX();
    int right=*x+80;
    if (welcomePicked && right>312-ContinueWidth()) right=312-ContinueWidth();
    *width=right-*x;
    return *width>0;
}

static int WelcomeCards(FrontCard *cards)
{
    int n=0;
#define WEL_CARD(x,y,w,h,action,value,label) cards[n++]=(FrontCard){x,y,w,h,action,value,-1,label}
    static const char *const numbers[LANGUAGE_PAGES]={"1","2","3"};
    const int cw=ContinueWidth();
    switch (welcomeStep) {
    case WEL_LANGUAGE: {
        for (int i=0;i<LanguageCount(languagePage);++i) {
            const int which=languagePages[languagePage][i];
            WEL_CARD(12+(i%2)*150,40+(i/2)*38,146,32,WEL_ACT_LANGUAGE,which,czLanguageName[which]);
        }
        const int tabs=WelcomeTabX();
        for (int i=0;i<LANGUAGE_PAGES;++i) WEL_CARD(tabs+i*28,5,24,22,WEL_ACT_TAB,i,numbers[i]);
        if (welcomePicked) WEL_CARD(312-cw,5,cw,22,WEL_ACT_NEXT,0,"Continue");
        break;
    }
    case WEL_HELLO:
        WEL_CARD(312-cw,5,cw,22,WEL_ACT_NEXT,0,"Continue");
        break;
    case WEL_PACK: {
        int yes, later;
        WelcomePackPlaces(NULL,&yes,&later);
        if (welcomeReminder) {
            WEL_CARD(12,120,144,36,WEL_ACT_YES,0,"Yes");
            WEL_CARD(164,120,144,36,WEL_ACT_NOT_NOW,0,"Maybe later");
            WEL_CARD(70,188,180,24,WEL_ACT_DONT_ASK,0,"Don't show again");
            break;
        }
        WEL_CARD(12,yes,296,34,WEL_ACT_YES,0,"Yes, do it now");
        WEL_CARD(12,later,296,28,WEL_ACT_NOT_NOW,0,"Not now");
        break;
    }
    case WEL_NAME:
        WEL_CARD(12,76,296,36,WEL_ACT_NAME,0,NULL);
        if (Cvar_VariableInteger("cz_name_set")) WEL_CARD(312-cw,5,cw,22,WEL_ACT_NEXT,0,"Continue");
        break;
    case WEL_GUIDE:
        WEL_CARD(12,92,296,40,WEL_ACT_SHOW,0,"Show me");
        WEL_CARD(90,146,140,24,WEL_ACT_NO_THANKS,0,"No thanks");
        break;
    case WEL_CONTROLS:
        // A list to read: only its button moves on.
        WEL_CARD(200,150,108,24,WEL_ACT_TAP,0,"Next");
        break;
    default:
        if (WelcomeTouring()) WEL_CARD(0,0,320,240,WEL_ACT_TAP,0,NULL);
    }
#undef WEL_CARD
    return n;
}

static void WelcomeActivate(const FrontCard *c)
{
    if (welcomeReminder && welcomeClosing) return;	// answered, and fading away
    switch (c->action) {
    case WEL_ACT_DONT_ASK: welcomeDontAsk=!welcomeDontAsk; break;
    case WEL_ACT_LANGUAGE:
        CZCS_SetLanguage(czLanguageCode[c->value]);
        CZLang_Set(czLanguageCode[c->value]);
        Host_WriteConfig();
        if (!welcomePicked) { welcomePicked=1; welcomePickedSince=Sys_DoubleTime(); }
        wallTopPage=-1;
        break;
    case WEL_ACT_TAB:
        if (c->value==languagePage) break;
        welcomeTabFrom=languagePage;
        languagePage=c->value;
        welcomeTabSince=Sys_DoubleTime();
        break;
    case WEL_ACT_NEXT:
        if (welcomeStep==WEL_LANGUAGE) WelcomeGo(WEL_HELLO);
        else if (welcomeStep==WEL_HELLO) WelcomeGo(CZPacks_Ready() ? WEL_NAME : WEL_PACK);
        else if (welcomeStep==WEL_NAME) WelcomeGo(WEL_GUIDE);
        break;
    case WEL_ACT_YES: welcomeWantsPack=1; break; // started between frames, not inside this press
    case WEL_ACT_NOT_NOW: WelcomeAfterPack(); break;
    case WEL_ACT_NAME:
        if (Cvar_VariableInteger("cz_name_set"))
            snprintf(nameDraft,sizeof(nameDraft),"%.24s",Cvar_VariableString("name"));
        else nameDraft[0]=0;
        nameReturn=PAGE_WELCOME;
        nameEditing=1; nameUpper=0;
        namePreviewChanged=host.realtime; ++nameRevision;
        FrontPage(PAGE_PLAYER_NAME);
        break;
    case WEL_ACT_SHOW: WelcomeGo(WEL_PLAY); break;
    case WEL_ACT_NO_THANKS: WelcomeFinish(); break;
    case WEL_ACT_TAP:
        if (welcomeStep<WEL_UPDATES) WelcomeGo(welcomeStep+1);
        else if (!welcomeClosing) {
            welcomeClosing=1;
            welcomeClosedSince=Sys_DoubleTime();
            CloseUpdateToast();
        }
        break;
    }
    dirty=1;
}

static int WelcomeTouch(int x, int y)
{
    FrontCard cards[16];
    const int count=WelcomeCards(cards);
    for (int i=0;i<count;++i) {
        if (!Hit(x,y,cards[i].x,cards[i].y,cards[i].w,cards[i].h)) continue;
        welcomeFocus=i;
        WelcomeActivate(&cards[i]);
        break;
    }
    return 1;
}

static unsigned WelcomeKeys(unsigned down)
{
    const unsigned shoulders=down & (KEY_L|KEY_R);
    if (welcomeStep==WEL_LANGUAGE && shoulders) {
        const int next=languagePage+((shoulders==KEY_R)-(shoulders==KEY_L));
        if (next>=0 && next<LANGUAGE_PAGES && next!=languagePage) {
            const FrontCard tab={0,0,0,0,WEL_ACT_TAB,next,-1,NULL};
            welcomeFocus=0;
            WelcomeActivate(&tab);
        }
        return down;
    }
    if ((down & KEY_B) && welcomePackOnly) { WelcomeAfterPack(); return down; }
    // B goes back a step of the tour; on its first there is nowhere to go.
    if ((down & KEY_B) && WelcomeTouring()) {
        if (WelcomeCanGoBack() && !welcomeClosing) {
            if (welcomeStep==WEL_UPDATES) CloseUpdateToast();
            WelcomeGo(welcomeStep-1);
        }
        return down;
    }
    const unsigned keys=down & (KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_A);
    if (!keys) return down;
    FrontCard cards[16];
    const int count=WelcomeCards(cards);
    if (!count) return down;
    if (welcomeFocus>=count) welcomeFocus=0;
    dirty=1;
    if ((keys & KEY_A) && WelcomeTouring()) { WelcomeActivate(&cards[0]); return down; }
    // The first press only shows where the highlight is, so nothing is chosen unseen.
    if (!frontFocusVisible) { frontFocusVisible=1; return down; }
    if (keys & KEY_A) { WelcomeActivate(&cards[welcomeFocus]); return down; }
    welcomeFocus=CardStep(cards,count,welcomeFocus,keys,-1,-1);
    return down;
}

static void WelcomeButton(uint16_t *p, const FrontCard *c, int focused, int selected)
{
    const uint16_t border=focused || selected ? AMBER : BRASS;
    Frame(p,c->x,c->y,c->w,c->h,selected ? RGB8_to_565(81,65,35) : PANEL,border,border);
    const uint16_t color=focused || selected ? PAPER : AMBER;
    int width=TextWidthIn(c->label,c->w-6);
    const int left=c->x+(c->w-width)/2;
    FitLabel(p,left<c->x+3 ? c->x+3 : left,c->y+(c->h-8)/2,c->w-6,c->label,color);
}

/* A border laid over what is there, this strongly. */
static void WelcomeOutline(uint16_t *p, int x, int y, int w, int h, int alpha)
{
    for (int col=x;col<x+w;++col)
        for (int row=y;row<y+h;++row) {
            if (col>x && col<x+w-1 && row>y && row<y+h-1) { row=y+h-2; continue; }
            if (col<0 || row<0 || row>=240) continue;
            const int at=col*240+239-row;
            p[at]=MixToastColor(p[at],AMBER,alpha);
        }
}

/* The bottom screen the tour is about, drawn by the same code that draws it in use. */
static void WelcomeUnder(uint16_t *p)
{
    if (welcomeStep==WEL_INGAME) {
        static const char *const factions[]={"Seal Team 6","GSG-9","SAS","GIGN","Auto-select"};
        Rect(p,0,0,320,240,INK);
        Heading(p,"Choose your faction",1);
        for (int i=0;i<5;++i) {
            Frame(p,4,28+i*31,312,27,PANEL,BRASS,BRASS);
            char number[2]={(char)('1'+i),0};
            Label(p,10,38+i*31,10,number,AMBER);
            Rect(p,22,33+i*31,1,17,BRASS);
            FitLabel(p,27,38+i*31,280,factions[i],AMBER);
        }
        DrawMatchButtons(p);
    } else if (welcomeStep==WEL_CONTROLS) {
        // A made-up match, so the health column has something to show.
        static const Score sample[]={{"",0,0,0,2,1,0,1,100},{"Tom",1,0,0,2,2,0,0,100},
            {"Sam",0,0,0,2,3,0,0,62},{"Owen",0,1,0,2,4,1,0,0},{"Dean",0,0,0,1,5,0,0,100},
            {"Dan",0,1,0,1,6,1,0,0},{"Hugh",1,0,0,1,7,0,0,88},{"Chris",0,0,0,1,8,0,0,100}};
        static Score kept[32];
        const int keptCount=scoreCount, keptPage=scorePage;
        memcpy(kept,scores,sizeof(scores));
        scoreCount=sizeof(sample)/sizeof(sample[0]);
        scorePage=0;
        memcpy(scores,sample,sizeof(sample));
        snprintf(scores[0].name,sizeof(scores[0].name),"%.32s",Cvar_VariableString("name"));
        Rect(p,0,0,320,240,INK);
        DrawScoreboard(p);
        DrawMatchButtons(p);
        memcpy(scores,kept,sizeof(scores));
        scoreCount=keptCount;
        scorePage=keptPage;
    } else if (welcomeStep==WEL_AUTOBUY) {
        static const char *const items[]={"Pistols","Shotguns","SMGs","Rifles","Machine guns","Primary ammo","Equipment"};
        Rect(p,0,0,320,240,INK);
        Heading(p,"Buy menu",1);
        Button(p,213,2,103,21,"A Auto Buy",1,0);
        for (int i=0;i<7;++i) {
            const int x=4+(i%2)*160, y=28+(i/2)*39;
            Frame(p,x,y,152,35,PANEL,BRASS,BRASS);
            char number[2]={(char)('1'+i),0};
            Label(p,x+6,y+14,10,number,AMBER);
            Rect(p,x+18,y+5,1,25,BRASS);
            FitLabel(p,x+23,y+14,125,items[i],AMBER);
        }
        DrawMatchButtons(p);
    } else {
        const int kept=page, focus=frontFocusVisible;
        page=PAGE_MAIN;
        frontFocusVisible=0;
        DrawFront(p);
        page=kept;
        frontFocusVisible=focus;
    }
}

/* The part of that screen the words are about; no width for none. */
static const short welcomeHole[WEL_DONE-WEL_PLAY][4]={
    {10,39,300,114},{10,159,300,71},{225,2,87,24},{4,28,312,151},{0,0,0,0},{213,2,103,21},{0,0,0,0}};

static void WelcomeTourScreen(uint16_t *p)
{
    if (!welcomeBase) welcomeBase=malloc(320*240*sizeof(*p));
    if (!welcomeDim) welcomeDim=malloc(320*240*sizeof(*p));
    if (!welcomeBase || !welcomeDim) { WelcomeUnder(p); return; }
    if (welcomeBaseStep!=welcomeStep) {
        welcomeBaseStep=welcomeStep;
        WelcomeUnder(welcomeBase);
        for (int i=0;i<320*240;++i) welcomeDim[i]=(welcomeBase[i]>>2)&0x39e7; // a quarter as bright
    }
    // The list of controls has its screen to show as it is; the rest is dimmed around one part.
    memcpy(p,welcomeStep==WEL_CONTROLS ? welcomeBase : welcomeDim,320*240*sizeof(*p));
    const short *hole=welcomeHole[welcomeStep-WEL_PLAY];
    if (hole[2]) {
        for (int x=hole[0];x<hole[0]+hole[2];++x) {
            const int at=x*240+240-hole[1]-hole[3];
            memcpy(p+at,welcomeBase+at,hole[3]*sizeof(*p));
        }
        WelcomeOutline(p,hole[0]-1,hole[1]-1,hole[2]+2,hole[3]+2,WelcomePulse());
    }
    if (welcomeStep==WEL_CONTROLS) {
        FrontCard cards[16];
        WelcomeCards(cards);
        WelcomeButton(p,&cards[0],frontFocusVisible,1);
        const FrontCard *next=&cards[0]; // the one thing to press here
        for (int out=2;out<=3;++out)
            WelcomeOutline(p,next->x-out,next->y-out,next->w+2*out,next->h+2*out,WelcomePulse());
    }
    if (welcomeClosing) { // everything over the menu fades away
        const int alpha=(int)(TOAST_UNIT*WelcomeEase(welcomeClosedSince,0.35));
        for (int i=0;i<320*240;++i) p[i]=MixToastColor(p[i],welcomeBase[i],alpha);
    }
}

static void DrawWelcome(uint16_t *p)
{
    welcomeDrawn=Sys_DoubleTime();
    if (WelcomeTouring()) { WelcomeTourScreen(p); return; }
    FrontCard cards[16];
    const int count=WelcomeCards(cards);
    const int cw=ContinueWidth();
    const int next=count && cards[count-1].action==WEL_ACT_NEXT;
    Rect(p,0,0,320,240,INK);
    if (welcomeStep==WEL_LANGUAGE) {
        const int tabs=WelcomeTabX();
        Rect(p,0,32,320,1,BRASS);
        FitTitle(p,"LANGUAGE",tabs-18);
        const float moved=WelcomeEase(welcomeTabSince,0.18);
        Rect(p,tabs+(int)(28*(welcomeTabFrom+(languagePage-welcomeTabFrom)*moved)),28,24,2,AMBER);
    } else FrontHeader(p,welcomeStep==WEL_HELLO ? "WELCOME" : welcomeStep==WEL_PACK ? "FASTER LOADING" :
        welcomeStep==WEL_NAME ? "YOUR NAME" : "QUICK GUIDE",next ? 294-cw : 296);
    if (welcomeStep==WEL_HELLO) {
        LargeLabel(p,12,54,"Hi there.",PAPER);
        const int y=WelcomeText(p,12,90,296,"A few quick choices before you play.",PAPER)+6;
        WelcomeText(p,12,y,296,"You can change them later in Settings.",DIM);
    } else if (welcomeStep==WEL_PACK && welcomeReminder) {
        const int y=WelcomeText(p,12,52,296,"Pack your sounds and models?",PAPER)+4;
        WelcomeText(p,12,y,296,"Saves about 5 to 10 seconds per map.",DIM);
    } else if (welcomeStep==WEL_PACK) {
        int yes, later;
        WelcomePackPlaces(p,&yes,&later);
    } else if (welcomeStep==WEL_NAME) {
        WelcomeText(p,12,52,296,"What should others call you?",PAPER);
    } else if (welcomeStep==WEL_GUIDE) {
        const int y=WelcomeText(p,12,46,296,"See how everything works?",PAPER)+2;
        WelcomeText(p,12,y,296,"It takes under a minute.",DIM);
    }
    for (int i=0;i<count;++i) {
        const FrontCard *c=&cards[i];
        const int focused=frontFocusVisible && welcomeFocus==i;
        if (c->action==WEL_ACT_NAME) {
            const int named=Cvar_VariableInteger("cz_name_set");
            const uint16_t border=focused || named ? AMBER : BRASS;
            Frame(p,c->x,c->y,c->w,c->h,PANEL,border,border);
            const char *name=named ? Cvar_VariableString("name") : CZLang_Text("Tap to type a name");
            int width=CZText_Measure(name,0);
            if (width>c->w-8) width=c->w-8;
            FitVerbatim(p,c->x+(c->w-width)/2,c->y+14,c->w-8,name,named ? AMBER : DIM);
        } else if (c->action==WEL_ACT_SHOW) {
            Frame(p,c->x,c->y,c->w,c->h,focused ? RGB8_to_565(81,65,35) : PANEL,BRASS,BRASS);
            const int width=2*TextWidth(c->label);
            if (width<=c->w-8) LargeLabel(p,c->x+(c->w-width)/2,c->y+12,c->label,AMBER);
            else WelcomeButton(p,c,focused,0);
            WelcomeOutline(p,c->x-2,c->y-2,c->w+4,c->h+4,WelcomePulse());
        } else if (c->action==WEL_ACT_DONT_ASK) {	// a small box to tick, and its words
            const int width=18+TextWidthIn(c->label,c->w-24);
            const int left=c->x+(c->w-width)/2;
            const uint16_t edge=focused ? AMBER : BRASS;
            Frame(p,left,c->y+6,12,12,PANEL,edge,edge);
            if (welcomeDontAsk) Rect(p,left+3,c->y+9,6,6,AMBER);
            FitLabel(p,left+18,c->y+8,c->w-24,c->label,focused ? PAPER : DIM);
        } else if (c->action==WEL_ACT_NO_THANKS) {
            const int width=TextWidthIn(c->label,c->w);
            FitLabel(p,c->x+(c->w-width)/2,c->y+8,c->w,c->label,focused ? PAPER : DIM);
        } else WelcomeButton(p,c,focused,(c->action==WEL_ACT_TAB && c->value==languagePage) ||
            (c->action==WEL_ACT_LANGUAGE && welcomePicked && c->value==czLanguage));
    }
    if (welcomeReminder && welcomeClosing) {
        if (!welcomeBase) welcomeBase=malloc(320*240*sizeof(*p));
        if (welcomeBase) {
            page=PAGE_MAIN;
            DrawFront(welcomeBase);
            page=PAGE_WELCOME;
            const int alpha=(int)(TOAST_UNIT*WelcomeEase(welcomeClosedSince,0.35));
            for (int i=0;i<320*240;++i) p[i]=MixToastColor(p[i],welcomeBase[i],alpha);
        }
    }
}

/* The one-time setup on the loading screen: its words, and the button that stops it for now. */
static int czFinishX=214;
int CZUI_FinishLaterHit(int x, int y) { return x>=czFinishX && x<310 && y>=3 && y<29; }

static void DrawFinishLater(uint16_t *p)
{
    int width=TextWidthIn(welcomePackOnly ? "Back" : "Finish later",150)+14;
    if (width<(welcomePackOnly ? 56 : 96)) width=welcomePackOnly ? 56 : 96;
    czFinishX=310-width;
    // Asked from Settings or at a start, there is somewhere to go back to.
    const char *label=welcomePackOnly ? "Back" : "Finish later";
    Frame(p,czFinishX,5,width,22,PANEL,BRASS,BRASS);
    FitLabel(p,czFinishX+(width-TextWidthIn(label,width-6))/2,12,width-6,label,AMBER);
}

/* ---- The top screen during the tour ---- */

static void WelcomeLoadScene(int scene)
{
    if (scene==SCENE_NONE || scene==welcomeSceneLoaded) return;
#if CZ_WELCOME_ART
    const uint8_t *packed=scene==SCENE_TEAM ? cz_welcome_team_bin : cz_welcome_play_bin;
    const uLong length=scene==SCENE_TEAM ? cz_welcome_team_bin_size : cz_welcome_play_bin_size;
    if (!welcomeScene) welcomeScene=malloc(400*240*sizeof(*welcomeScene));
    uLongf room=400*240*sizeof(*welcomeScene);
    if (welcomeScene && uncompress((Bytef*)welcomeScene,&room,packed,length)==Z_OK &&
        room==400*240*sizeof(*welcomeScene)) welcomeSceneLoaded=scene;
#endif
}

/* The game picture behind this step, or null where the wallpaper shows. */
static const uint16_t *WelcomeBackdrop(void)
{
    if (!WelcomeTouring()) return NULL;
    const int scene=welcomeStep==WEL_INGAME ? SCENE_TEAM :
        welcomeStep==WEL_CONTROLS || welcomeStep==WEL_AUTOBUY ? SCENE_PLAY : SCENE_NONE;
    WelcomeLoadScene(scene);
    return scene && welcomeSceneLoaded==scene ? welcomeScene : NULL;
}

/* Changes whenever the top screen has to be drawn again. */
static unsigned WelcomeTopStamp(void)
{
    if (!WelcomeTouring()) return 0;
    const double age=Sys_DoubleTime()-welcomeSince;
    unsigned moving=0;
    if (welcomeClosing || welcomeStep==WEL_UPDATES) moving=(unsigned)(Sys_DoubleTime()*30);
    else if (age<0.3) moving=(unsigned)(age*60)+1;
    else moving=100;
    return (unsigned)welcomeStep<<24 | (moving&0xffffff);
}

/* A button or stick in the Controls box: its picture where there is one, else its name. Returns
   how wide it came out. */
static int WelcomeKeyName(uint16_t *p, int x, int y, const char *name)
{
    static const char *const keys[]={"A","B","X","Y","L","R","ZL","ZR"};
    static const char *const pictures[]={hintKeyA[0],hintKeyB[0],hintKeyX[0],hintKeyY[0],
        hintKeyL[0],hintKeyR[0],hintKeyZL[0],hintKeyZR[0]};
    static const char iw[]={13,13,13,13,11,11,17,17}, ih[]={13,13,13,13,11,11,11,11};
    for (int i=0;i<8;++i)
        if (!strcmp(name,keys[i])) {
            HintKeyWide(p,x,y+4-(ih[i]+1)/2,iw[i],ih[i],pictures[i]);
            return iw[i];
        }
    if (!strcmp(name,"A B X Y")) {
        for (int i=0;i<4;++i) HintKeyWide(p,x+i*14,y-3,13,13,pictures[i]);
        return 55;
    }
    FitLabel(p,x,y,90,name,GOLD);
    const int width=TextWidthIn(name,90);
    return width<90 ? width : 90;
}

/* What does this in the layout the console has, and the word for it. */
static void WelcomeRich(uint16_t *p, int x, int y, int width, int row, const char *word)
{
    const int used=WelcomeKeyName(p,x,y,CZCS_RowValue(row))+5;
    FitLabel(p,x+used,y,width-used,word,PAPER);
}

/* The box of words over the top picture, and the notice's outline on the last step. */
static void WelcomeTopBox(uint16_t *p, const uint16_t *background)
{
    static const struct { const char *title, *body, *more; } words[WEL_DONE-WEL_PLAY]={
        {"Starting a game","Play offline games against bots.",NULL},
        {"Wi-Fi games","Host a Wi-Fi match, or join one hosted by a nearby 3DS.",NULL},
        {"Menu buttons","Settings, keyboard and quit.","Use Settings to set the game up your way."},
        {"In game","Before the game starts, choose your faction and team here.",NULL},
        {"Controls",NULL,NULL},
        {"Using Auto Buy","Buy your kit in one go: press {A} in the buy menu, or tap Auto Buy.",
            "Change what it buys anytime in Settings."},
        {"Stay up to date","Connect to Wi-Fi now and then.",
            "Updates can bring performance upgrades and new features."}};
    enum { LEFT=60, WIDTH=280, TEXT=74, ROOM=254 };
    const int at=welcomeStep-WEL_PLAY;
    const double age=Sys_DoubleTime()-welcomeSince;
    int alpha=CZCS_Animations() ? (int)(TOAST_UNIT*bound(0.0,age/0.24,1.0)) : TOAST_UNIT;
    if (welcomeClosing) alpha=TOAST_UNIT-(int)(TOAST_UNIT*WelcomeEase(welcomeClosedSince,0.35));
    int body=6*17;
    if (words[at].body) {
        body=WelcomeText(NULL,TEXT,0,ROOM,words[at].body,PAPER);
        if (words[at].more) body=WelcomeText(NULL,TEXT,body+2,ROOM,words[at].more,PAPER);
    }
    const int h=54+body;
    int y=welcomeStep==WEL_UPDATES ? 108 : welcomeStep==WEL_CONTROLS || welcomeStep==WEL_AUTOBUY ? 22 : 96;
    if (y+h>WALL_H-4) y=WALL_H-4-h;
    Frame(p,LEFT,y,WIDTH,h,INK,AMBER,AMBER);
    Rect(p,LEFT,y,3,h,AMBER);
    FitLabel(p,TEXT,y+10,ROOM,words[at].title,GOLD);
    Rect(p,TEXT,y+22,ROOM,1,BRASS);
    int line=y+31;
    if (welcomeStep==WEL_CONTROLS) {
        WelcomeRich(p,TEXT,line,122,CZR_MOVE,"Move");
        WelcomeRich(p,TEXT+128,line,ROOM-128,CZR_LOOK,"Look");
        WelcomeRich(p,TEXT,line+17,122,CZA_FIRE,"Shoot");
        WelcomeRich(p,TEXT+128,line+17,ROOM-128,CZA_CROUCH,"Crouch");
        WelcomeRich(p,TEXT,line+34,ROOM,CZA_USE,"Plant, defuse and scope");
        WelcomeRich(p,TEXT,line+51,122,CZA_RELOAD,"Reload");
        WelcomeRich(p,TEXT+128,line+51,ROOM-128,CZA_JUMP,"Jump");
        // Both ways through the weapons where there are two buttons for it.
        int after=0;
        const char *previous=CZCS_RowValue(CZA_PREVIOUS);
        if (strcmp(previous,"Not set")) after=WelcomeKeyName(p,TEXT,line+68,previous)+4;
        WelcomeRich(p,TEXT+after,line+68,ROOM-after,CZA_NEXT,"Change weapon or item");
        WelcomeRich(p,TEXT,line+85,ROOM,CZA_BUY,"Buy, inside a buy zone");
    } else {
        line=WelcomeText(p,TEXT,line,ROOM,words[at].body,PAPER);
        if (words[at].more) WelcomeText(p,TEXT,line+2,ROOM,words[at].more,PAPER);
    }
    const char *prompt=welcomeStep==WEL_UPDATES ? "Tap to close" :
        welcomeStep==WEL_CONTROLS ? "Press Next" : "Tap to continue";
    const int width=TextWidthIn(prompt,ROOM);
    FitLabel(p,LEFT+WIDTH-12-width,y+h-13,width,prompt,DIM);
    if (WelcomeCanGoBack()) {
        HintKeyWide(p,TEXT,y+h-16,13,13,hintKeyB[0]);
        FitLabel(p,TEXT+17,y+h-13,80,"Back",DIM);
    }
    if (alpha<TOAST_UNIT)
        for (int col=LEFT;col<LEFT+WIDTH;++col)
            for (int row=y;row<y+h;++row) {
                const int pixel=col*240+239-row;
                p[pixel]=MixToastColor(background[pixel],p[pixel],alpha);
            }
    if (welcomeStep==WEL_UPDATES) {
        int notice=TextWidthIn("Checking for updates...",276)+32;
        if (notice<206) notice=206;
        if (notice>296) notice=296;
        WelcomeOutline(p,10,10,notice+4,35,WelcomePulse()*alpha/TOAST_UNIT);
    }
}

/* Called between frames while these screens run. Redraws what moves and ends what has faded. */
static void WelcomeTick(void)
{
    if (!welcomeRunning || page!=PAGE_WELCOME || loading[0]) return;
    const double now=Sys_DoubleTime();
    if (welcomeClosing && now-welcomeClosedSince>=(CZCS_Animations() ? 0.35 : 0.0)) {
        WelcomeFinish();
        return;
    }
    const int sliding=welcomeClosing || (welcomeStep==WEL_LANGUAGE &&
        (now-welcomeTabSince<0.22 || (welcomePicked && now-welcomePickedSince<0.24)));
    const int pulsing=welcomeStep==WEL_GUIDE || welcomeStep==WEL_CONTROLS ||
        (WelcomeTouring() && welcomeHole[welcomeStep-WEL_PLAY][2]);
    if ((sliding && now-welcomeDrawn>=0.015) || (pulsing && CZCS_Animations() && now-welcomeDrawn>=0.031))
        dirty=1;
}

static double hintDrawn;

/* Once a frame: keeps the dot or the outline breathing while one is on screen. */
static void LanguageHintTick(void)
{
    if (!CZCS_Animations() || loading[0] || gameplay) return;
    const int hint=LanguageHint();
    if (!((page==PAGE_MAIN && hint==1) || (page==PAGE_DISPLAY && hint==2) ||
          (page==PAGE_LANGUAGE && translateOutline))) return;
    const double now=Sys_DoubleTime();
    if (now-hintDrawn>=0.031) { hintDrawn=now; dirty=1; }
}

/* Once a frame of the menu. Returns 1 while loading ahead should wait: before the tour starts. */
int CZUI_WelcomeFrame(void)
{
    LanguageHintTick();
    if (!welcomeRunning) return 0;
    if (welcomeWantsPack) {
        welcomeWantsPack=0;
        welcomePacking=1;
        UiFinishNow();
        CZPacks_Make(); // the loading screen shows from inside until it ends or is put off
        welcomePacking=0;
        loading[0]=0;
        audioCacheProgress=-1;
        dirty=1;
        WelcomeAfterPack();
    }
    return welcomeRunning && welcomeStep<WEL_PLAY;
}
