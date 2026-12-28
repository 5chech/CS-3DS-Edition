#include "cz_update_https.inc"

static int updateState, updateExpanded, updateManual, updateAutoDone, updateFocus, updateReturn, updateShowQR;
static unsigned updateRevision;
static u64 updateMenuSince, updateToastStart, updateToastUntil;
static int updateOwed; // an update was announced and a match cut the notice short
static u64 updateExpandStart, updateTextStart;
static int updateTimerAtExpand, updateFromChecking;
static int updateToastState, updateToastClosing, updateClosingSweep, updateClosingUnfold;
static int updateClosingOpacity;
enum {
    TOAST_ENTER_MS=324, TOAST_EXIT_MS=295, TOAST_EXPAND_MS=319,
    TOAST_RESULT_MS=160, TOAST_REFILL_MS=145,
    TOAST_NOTICE_MS=7000, TOAST_AVAILABLE_MS=9000, TOAST_CURRENT_MS=3000, TOAST_UNIT=256,
    TOAST_FIELD_BITS=9, TOAST_FIELD_MASK=(1<<TOAST_FIELD_BITS)-1, TOAST_TIMER_STEPS=31
};
static char updateError[96], updateLatest[32];
static uint8_t updateQR[qrcodegen_BUFFER_LEN_FOR_VERSION(5)];

static void UpdateChanged(void)
{
    ++updateRevision;
    dirty=1;
}

static void ShowUpdateToast(int state, unsigned duration)
{
    u64 now=osGetTime();
    if (!updateToastState || (updateToastUntil && now>=updateToastUntil))
        updateToastStart=now;
    if (updateToastState!=state) {
        updateFromChecking=updateToastState==UP_CHECKING && !updateToastClosing;
        updateTextStart=now;
    }
    updateToastState=state;
    updateToastClosing=0;
    updateToastUntil=duration ? now+duration+TOAST_EXIT_MS : 0;
    UpdateChanged();
}

static int ToastMin(int a,int b) { return a<b ? a : b; }
static int ToastMax(int a,int b) { return a>b ? a : b; }

static int ToastProgress(u64 elapsed,unsigned duration)
{
    return elapsed>=duration ? TOAST_UNIT : (int)(elapsed*TOAST_UNIT/duration);
}

/* Use the same normalized curve for both axes of Unfold. */
static int ToastEase(int t)
{
    return t*t*(3*TOAST_UNIT-2*t)/(TOAST_UNIT*TOAST_UNIT);
}

static int UpdateUnfold(u64 now)
{
    return updateExpanded ? ToastEase(ToastProgress(now-updateExpandStart,TOAST_EXPAND_MS)) : 0;
}

static int ToastExitRemaining(u64 now)
{
    if (!updateToastUntil) return TOAST_UNIT;
    return ToastProgress(now>=updateToastUntil ? 0 : updateToastUntil-now,TOAST_EXIT_MS);
}

static int ToastExitOpacity(int remaining)
{
    return ToastEase(ToastMin(TOAST_UNIT,remaining*5/2));
}

static void CloseUpdateToast(void)
{
    u64 now=osGetTime();
    int remaining=ToastExitRemaining(now);
    updateClosingSweep=remaining<TOAST_UNIT ? ToastEase(remaining)
        : ToastEase(ToastProgress(now-updateToastStart,TOAST_ENTER_MS));
    updateClosingOpacity=remaining<TOAST_UNIT ? ToastExitOpacity(remaining)
        : ToastEase(ToastMin(TOAST_UNIT,3*updateClosingSweep));
    updateClosingUnfold=UpdateUnfold(now);
    updateToastUntil=now+TOAST_EXIT_MS;
    updateToastClosing=1;
    UpdateChanged();
}

/* Use one cache key for the panel geometry and its opacity. */
static unsigned UpdateCountdown(u64 now)
{
    if (updateToastClosing || !updateToastUntil || now>=updateToastUntil ||
        updateToastUntil-now<=TOAST_EXIT_MS) return 0;
    unsigned duration=updateToastState==UP_CURRENT ? TOAST_CURRENT_MS : (updateToastState==UP_AVAILABLE ? TOAST_AVAILABLE_MS : TOAST_NOTICE_MS);
    u64 left=updateToastUntil-now-TOAST_EXIT_MS;
    return (unsigned)((left*TOAST_TIMER_STEPS+duration-1)/duration);
}

static unsigned UpdateRefill(u64 now)
{
    int progress=ToastEase(ToastProgress(now-updateExpandStart,TOAST_REFILL_MS));
    return updateTimerAtExpand+(TOAST_TIMER_STEPS-updateTimerAtExpand)*progress/TOAST_UNIT;
}

static u64 UpdateToastMotion(void)
{
    if (!updateToastState || gameplay || loading[0]) return 0;
    u64 now=osGetTime();
    int remaining=ToastExitRemaining(now);
    if (!remaining) return 0;

    int sweep=ToastEase(ToastProgress(now-updateToastStart,TOAST_ENTER_MS));
    int unfold=UpdateUnfold(now);
    int opacity=ToastEase(ToastMin(TOAST_UNIT,3*sweep));
    if (updateToastClosing) {
        sweep=updateClosingSweep*ToastEase(remaining)/TOAST_UNIT;
        unfold=updateClosingUnfold;
        opacity=updateClosingOpacity*ToastExitOpacity(remaining)/TOAST_UNIT;
    } else if (remaining<TOAST_UNIT) {
        sweep=ToastEase(remaining);
        opacity=ToastExitOpacity(remaining);
    }
    const int still=!CZCS_Animations();
    if (still) { // there or not there
        if (updateToastClosing || remaining<TOAST_UNIT) return 0;
        sweep=opacity=TOAST_UNIT;
        unfold=updateExpanded ? TOAST_UNIT : 0;
    }
    if (!sweep || !opacity) return 0;
    unsigned timer=!updateExpanded ? UpdateCountdown(now) : still ? TOAST_TIMER_STEPS : UpdateRefill(now);
    int result=updateFromChecking && !still ? ToastProgress(now-updateTextStart,TOAST_RESULT_MS) : TOAST_UNIT;
    return (u64)result<<32 | (u64)timer<<(3*TOAST_FIELD_BITS)
        | (u64)opacity<<(2*TOAST_FIELD_BITS) | (u64)unfold<<TOAST_FIELD_BITS | (unsigned)sweep;
}

/* 1 while the notice is arriving, leaving or changing, rather than standing with its bar. */
static int UpdateToastSliding(void)
{
    const u64 now=osGetTime();
    if (!CZCS_Animations()) return 0;
    return updateToastClosing || now-updateToastStart<=TOAST_ENTER_MS || now-updateTextStart<=TOAST_RESULT_MS
        || (updateToastUntil && now+TOAST_EXIT_MS>=updateToastUntil)
        || (updateExpanded && now-updateExpandStart<=TOAST_EXPAND_MS);
}

static void UpdateFailure(const char *message)
{
    snprintf(updateError,sizeof(updateError),"%s",message);
    updateState=UP_FAILED;
    ShowUpdateToast(UP_FAILED,TOAST_NOTICE_MS);
}

static void UpdateCancel(int matchStarted)
{
    // A match must not cost the player the news: what it cuts short comes back with the menu.
    if (matchStarted) {
        if (updateRequest.thread && !UpdateAborted(NULL,0,0,0,0)) updateAutoDone=0;
        else if (updateState==UP_AVAILABLE && updateToastState && !updateToastClosing) updateOwed=1;
    } else updateOwed=0;
    updateMenuSince=0;
    if (updateRequest.thread) __atomic_store_n(&updateRequest.canceled,1,__ATOMIC_RELAXED);
    if (updateState!=UP_IDLE || updateToastState) {
        updateState=UP_IDLE;
        updateToastState=0;
        updateExpanded=0;
        UpdateChanged();
    }
}

static int UpdateCheckBusy(void)
{
    return updateRequest.thread || (updateToastState && (!updateToastUntil || osGetTime()<updateToastUntil));
}

static void UpdateStart(int manual)
{
    if (gameplay) {
        if (manual) { updateState=UP_IN_MATCH; UpdateChanged(); }
        return;
    }
    if (loading[0] || UpdateCheckBusy()) return;
    updateAutoDone=1;
    updateOwed=0;
    updateManual=manual;
    updateExpanded=0;
    if (!NET_CZEnsureSockets()) {
        CZDiag_Log("phase=update_check_start result=%d",UP_SOCKET);
        UpdateFailure("Could not start Wi-Fi on this 3DS.");
        return;
    }
    updateRequest.code=0;
    updateRequest.http=0;
    updateRequest.length=0;
    __atomic_store_n(&updateRequest.canceled,0,__ATOMIC_RELAXED);
    updateRequest.thread=threadCreate(DownloadUpdateVersion,NULL,64*1024,0x36,0,false);
    if (!updateRequest.thread) {
        CZDiag_Log("phase=update_check_start result=%d",UP_THREAD);
        UpdateFailure("Could not start the check. Try again.");
        return;
    }
    updateState=UP_CHECKING;
    ShowUpdateToast(UP_CHECKING,0);
}

static void UpdateConnectionError(int code,long status)
{
    char detail[64];
    if (code==UP_WIFI || code==UP_OFFLINE)
        UpdateFailure("Could not connect to the network.\nCheck the 3DS Wi-Fi settings.");
    else if (status && status!=200) {
        snprintf(detail,sizeof(detail),"Update server returned HTTP %ld.",status);
        UpdateFailure(detail);
    } else if (code) {
        if (code==CURLE_PEER_FAILED_VERIFICATION)
            UpdateFailure("Certificate check failed.\nCheck date and time. (60)");
        else if (code==CURLE_COULDNT_RESOLVE_HOST)
            UpdateFailure("Could not find the update server. (6)");
        else if (code==CURLE_OPERATION_TIMEDOUT)
            UpdateFailure("The update server timed out. (28)");
        else {
            snprintf(detail,sizeof(detail),"Update connection failed (curl %d).",code);
            UpdateFailure(detail);
        }
    }
}

static void UpdateFinish(void)
{
    if (!updateRequest.thread || threadJoin(updateRequest.thread,0)!=0) return;
    threadFree(updateRequest.thread);
    updateRequest.thread=NULL;
    // The connection stays until a map loads: closing it here froze the notice. A canceled
    // check ends with a match under way, where the loading screen has been and gone.
    if (UpdateAborted(NULL,0,0,0,0)) {
        NET_CZReleaseIdleSockets();
        CZDiag_Log("phase=update_check_canceled");
        return;
    }
    int code=updateRequest.code;
    long status=updateRequest.http;
    CZDiag_Log("phase=update_check_done curl=%d http=%ld bytes=%lu",code,status,(unsigned long)updateRequest.length);
    if (code || (status && status!=200)) {
        UpdateConnectionError(code,status);
    } else {
        char *start=updateRequest.body;
        char *end=start+updateRequest.length;
        if (memchr(start,0,updateRequest.length)) {
            UpdateFailure("The server returned an invalid version.");
            return;
        }
        while (end>start && strchr(" \t\r\n",end[-1])) --end;
        while (start<end && strchr(" \t\r\n",*start)) ++start;
        *end=0;
        int compare=CompareUpdateVersions(start,CZ_RELEASE_VERSION);
        if (status!=200 || end-start>=(int)sizeof(updateLatest) || compare==-2) {
            UpdateFailure("The server returned an invalid version.");
            return;
        }
        snprintf(updateLatest,sizeof(updateLatest),"%s",start);
        updateState=compare>0 ? UP_AVAILABLE : UP_CURRENT;
        ShowUpdateToast(updateState,compare>0 ? TOAST_AVAILABLE_MS : TOAST_CURRENT_MS);
    }
}

/* Reset everything ends with the game closing: a notice slides in, stays long enough to be read,
 * and the game then quits. Nothing else is taken meanwhile. */
static double closingAt;
static int ClosingGame(void) { return closingAt!=0; }

static void CloseGameAfter(double seconds)
{
    UpdateCancel(0);
    updateAutoDone=1;
    updateOwed=0;
    ShowUpdateToast(UP_CLOSING,0);
    closingAt=host.realtime+seconds;
}

static void UpdateFrame(int menuVisible)
{
    if (closingAt) {
        if (closingAt>0 && host.realtime>=closingAt) {
            closingAt=-1; // asked once; input stays shut until the game has gone
            UiFinishNow();
            Cbuf_AddText("quit\n");
        }
        return;
    }
    if (gameplay && (updateRequest.thread || updateState==UP_AVAILABLE)) {
        if (!updateRequest.thread || !UpdateAborted(NULL,0,0,0,0)) UpdateCancel(1);
    }
    UpdateFinish();
    if (updateToastState && updateToastUntil && osGetTime()>=updateToastUntil) {
        updateToastState=0;
        UpdateChanged();
    }
    if (updateOwed && menuVisible && page==PAGE_MAIN && !loading[0] && !gameplay) {
        updateOwed=0;
        updateState=UP_AVAILABLE;
        ShowUpdateToast(UP_AVAILABLE,TOAST_AVAILABLE_MS);
    }
    if (updateAutoDone || !CZCS_AutoUpdateCheck() || !menuVisible || page!=PAGE_MAIN || loading[0]) {
        updateMenuSince=0;
        return;
    }
    u64 now=osGetTime();
    if (!updateMenuSince) updateMenuSince=now;
    // As soon as the menu is there and still: long enough for a fade back to it to finish.
    else if (now-updateMenuSince>=400) UpdateStart(0);
}

static const char *UpdateSettingsStatus(void)
{
    switch (updateState) {
    case UP_CHECKING: return "Checking for updates...";
    case UP_CURRENT: return "You have the latest version.";
    case UP_AVAILABLE: return "Update available.";
    case UP_FAILED: return "Could not check for updates.";
    case UP_IN_MATCH: return "Return to the main menu to check.";
    default: return "Auto-join applies while browsing Wi-Fi games.";
    }
}

static uint16_t MixToastColor(uint16_t back,uint16_t fore,unsigned amount)
{
    if (amount>=TOAST_UNIT) return fore;
    unsigned rest=TOAST_UNIT-amount;
    unsigned r=((fore>>11)*amount+(back>>11)*rest+128)>>8;
    unsigned g=(((fore>>5)&63)*amount+((back>>5)&63)*rest+128)>>8;
    unsigned b=((fore&31)*amount+(back&31)*rest+128)>>8;
    return (r<<11)|(g<<5)|b;
}

/* Measure and draw the same word-wrapped lines so no detail is truncated. */
static int UpdateErrorLines(uint16_t *p,int width,uint16_t color,int *longest)
{
    const char *text=CZLang_Text(updateError);
    int lines=0;
    while (*text) {
        char line[256];
        int fit=0, breakAt=0;
        while (text[fit] && text[fit]!='\n' && fit<(int)sizeof(line)-2) {
            line[fit]=text[fit];
            line[fit+1]=0;
            if (CZText_Measure(line,0)>width) break;
            if (text[fit]==' ') breakAt=fit;
            ++fit;
        }
        if (text[fit] && text[fit]!=' ' && text[fit]!='\n' && breakAt) fit=breakAt;
        while (fit && (text[fit]&0xc0)==0x80) --fit;
        line[fit]=0;
        if (longest) *longest=ToastMax(*longest,CZText_Measure(line,0));
        if (p) CZText_Draw(p,24,36+lines*13,width,line,color,0);
        ++lines;
        text+=fit;
        while (*text==' ' || *text=='\n') ++text;
    }
    return lines;
}

static const char *UpdateToastAction(u64 motion)
{
    if (!motion || updateToastClosing) return NULL;
    if (updateToastState==UP_AVAILABLE) return "Open update";
    if (updateToastState==UP_FAILED) return updateExpanded ? "Close notice" : "Error details";
    return NULL;
}

static void DrawUpdateToast(uint16_t *p,const uint16_t *background,u64 motion)
{
    if (!motion) return;
    enum { LEFT=12, TOP=12, COMPACT_WIDTH=206, DETAIL_WIDTH=316 };
    int unfold=(motion>>TOAST_FIELD_BITS)&TOAST_FIELD_MASK;
    int sweep=motion&TOAST_FIELD_MASK;
    int fade=(motion>>(2*TOAST_FIELD_BITS))&TOAST_FIELD_MASK;
    int timer=(motion>>(3*TOAST_FIELD_BITS))&TOAST_TIMER_STEPS;
    int result=motion>>32;
    int action=updateToastState==UP_FAILED || updateToastState==UP_AVAILABLE;
    int compactHeight=31+(action ? 11*ToastEase(result)/TOAST_UNIT : 0);
    int longest=0;
    int lines=updateExpanded ? UpdateErrorLines(NULL,DETAIL_WIDTH-20,0,&longest) : 0;
    // Other languages need more room than English for the same headings.
    int compact=COMPACT_WIDTH;
    compact=ToastMax(compact,TextWidthIn(updateToastState==UP_CHECKING ? "Checking for updates..."
        : updateToastState==UP_CURRENT ? "You are on the latest version"
        : updateToastState==UP_CLOSING ? "Closing game"
        : updateToastState==UP_AVAILABLE ? "Update available" : "Could not check for updates",DETAIL_WIDTH-40)+32);
    compact=ToastMin(compact,DETAIL_WIDTH-20);
    int width=compact+(DETAIL_WIDTH-compact)*unfold/TOAST_UNIT;
    int height=compactHeight+13*lines*unfold/TOAST_UNIT;
    int edge=width*sweep;
    int visible=(edge+TOAST_UNIT-1)/TOAST_UNIT;

    Frame(p,LEFT,TOP,visible,height,PANEL,BRASS,BRASS);
    if (visible>2) {
        int stripe=ToastMin(4,visible-2);
        int track=height-2;
        int timed=updateExpanded || (updateToastUntil && !updateToastClosing && updateToastState!=UP_CHECKING);
        int fill=timed ? (track*timer+TOAST_TIMER_STEPS-1)/TOAST_TIMER_STEPS : track;
        Rect(p,LEFT+1,TOP+1,stripe,track,BRASS);
        Rect(p,LEFT+1,TOP+height-1-fill,stripe,fill,AMBER);
    }

    /* Fade and taper the moving stripe as it merges into the border. */
    int tail=ToastEase(ToastMin(TOAST_UNIT,6*(TOAST_UNIT-sweep)));
    for (int col=ToastMax(6,visible-4);col<visible && tail; ++col) {
        int coverage=ToastMax(0,ToastMin(TOAST_UNIT,3*tail+TOAST_UNIT-(edge-col*TOAST_UNIT)));
        uint16_t under=col==visible-1 ? BRASS : PANEL;
        Rect(p,LEFT+col,TOP+1,1,height-2,MixToastColor(under,AMBER,tail*coverage/TOAST_UNIT));
    }

    const char *heading=updateToastState==UP_CHECKING ? "Checking for updates..."
        : updateToastState==UP_CURRENT ? "You are on the latest version"
        : updateToastState==UP_CLOSING ? "Closing game"
        : updateToastState==UP_AVAILABLE ? "Update available" : "Could not check for updates";
    int textWidth=visible-20;
    int changed=ToastEase(ToastMax(0,ToastMin(TOAST_UNIT,2*result-TOAST_UNIT/2)));
    if (result<TOAST_UNIT/2) {
        const char *checking="Checking for updates...";
        if (textWidth>=TextWidthIn(checking,DETAIL_WIDTH-40))
            Label(p,24,23,textWidth,checking,MixToastColor(PANEL,PAPER,TOAST_UNIT-2*result));
    }
    int headingWidth=TextWidthIn(heading,DETAIL_WIDTH-40);
    if (textWidth>=headingWidth && changed) {
        int fadeWidth=ToastMax(1,ToastMin(12,width-20-headingWidth));
        int reveal=ToastEase(ToastMin(TOAST_UNIT,(textWidth-headingWidth)*TOAST_UNIT/fadeWidth));
        Label(p,24,23,textWidth,heading,MixToastColor(PANEL,PAPER,reveal*changed/TOAST_UNIT));
    }
    if (action) {
        const char *hint=updateToastState==UP_AVAILABLE ? "Press X to open" : "Press X for details";
        int hintWidth=TextWidthIn(hint,DETAIL_WIDTH-40);
        int hintAlpha=TOAST_UNIT-ToastMin(TOAST_UNIT,3*unfold);
        int room=ToastEase(ToastMax(0,ToastMin(TOAST_UNIT,(textWidth-hintWidth)*TOAST_UNIT/12)));
        hintAlpha=hintAlpha*room/TOAST_UNIT*changed/TOAST_UNIT;
        if (hintAlpha && height>=35)
            Label(p,24,38,textWidth,hint,MixToastColor(PANEL,DIM,hintAlpha));

        /* Start revealing the complete wrapped block only once it fits. */
        const char *closeHint="Press X to close";
        int detailRows=38+lines*13+8-TOP;
        int reveal=ToastEase(ToastMax(0,ToastMin(TOAST_UNIT,(height-detailRows)*TOAST_UNIT/8)));
        if (updateExpanded && reveal && textWidth>=ToastMax(longest,TextWidthIn(closeHint,DETAIL_WIDTH-40))) {
            UpdateErrorLines(p,DETAIL_WIDTH-20,MixToastColor(PANEL,PAPER,reveal),NULL);
            Label(p,24,38+lines*13,textWidth,closeHint,MixToastColor(PANEL,DIM,reveal));
        }
    }

    /* A fractional last column removes the one-pixel jump at the end. */
    if (fade==TOAST_UNIT && edge==visible*TOAST_UNIT) return;
    for (int col=0;col<visible;++col) {
        int amount=fade*ToastMin(TOAST_UNIT,edge-col*TOAST_UNIT)/TOAST_UNIT;
        if (amount==TOAST_UNIT) continue;
        for (int row=0;row<height;++row) {
            int i=(LEFT+col)*240+239-(TOP+row);
            p[i]=MixToastColor(background[i],p[i],amount);
        }
    }
}

static int DismissUpdateQR(void)
{
    if (page!=PAGE_UPDATE || !updateShowQR) return 0;
    updateShowQR=0;
    dirty=1;
    return 1;
}

static void UpdateSelect(void)
{
    if (updateFocus==1) { FrontPage(updateReturn); return; }
    updateShowQR=!updateShowQR;
    if (updateShowQR && !updateQR[0]) {
        uint8_t temp[qrcodegen_BUFFER_LEN_FOR_VERSION(5)];
        qrcodegen_encodeText(UPDATE_RELEASES,temp,updateQR,qrcodegen_Ecc_MEDIUM,1,5,qrcodegen_Mask_AUTO,true);
    }
    dirty=1;
}

static unsigned UpdateKeys(unsigned down)
{
    if (page==PAGE_UPDATE) {
        if ((down & ~KEY_TOUCH) && DismissUpdateQR()) return down;
        unsigned keys=down & (KEY_A|KEY_B|KEY_DUP|KEY_DDOWN|KEY_DLEFT|KEY_DRIGHT|KEY_X);
        if (!keys) return 0;
        frontFocusVisible=1;
        if (keys & KEY_B) FrontPage(updateReturn);
        else if (keys & KEY_A) UpdateSelect();
        else if (keys & KEY_X) { updateFocus=0; UpdateSelect(); }
        else { updateFocus=!updateFocus; dirty=1; }
        return keys;
    }
    if (!(down & KEY_X) || !UpdateToastMotion() || updateToastClosing ||
        (updateState!=UP_FAILED && updateState!=UP_AVAILABLE)) return 0;
    if (updateState==UP_FAILED) {
        if (updateExpanded) CloseUpdateToast();
        else {
            updateExpandStart=osGetTime();
            updateTimerAtExpand=UpdateCountdown(updateExpandStart);
            updateExpanded=1;
            ShowUpdateToast(UP_FAILED,0);
        }
    } else {
        CloseUpdateToast();
        updateReturn=page;
        updateFocus=updateShowQR=0;
        FrontPage(PAGE_UPDATE);
    }
    return KEY_X;
}

static int UpdateTouch(int x,int y)
{
    if (DismissUpdateQR()) return 1;
    if (Hit(x,y,12,202,144,30)) { updateFocus=0; UpdateSelect(); }
    else if (Hit(x,y,164,202,144,30)) { updateFocus=1; UpdateSelect(); }
    return 1;
}

static void DrawUpdatePage(uint16_t *p)
{
    Rect(p,0,0,320,240,INK);
    if (updateShowQR) {
        int size=updateQR[0] ? qrcodegen_getSize(updateQR) : 0;
        if (size) {
            int scale=220/(size+8), span=(size+8)*scale;
            int x=(320-span)/2, y=(220-span)/2;
            Rect(p,x,y,span,span,0xffff);
            for (int row=0;row<size;++row)
                for (int col=0;col<size;++col)
                    if (qrcodegen_getModule(updateQR,col,row))
                        Rect(p,x+(col+4)*scale,y+(row+4)*scale,scale,scale,0);
        } else Label(p,12,114,296,"Visit GitHub Releases to update.",PAPER);
        const char *hint="Tap or press any button to close";
        Label(p,(320-TextWidthIn(hint,316))/2,226,316,hint,DIM);
        return;
    }
    FrontHeader(p,"UPDATE AVAILABLE",246);
    Frame(p,12,42,296,54,PANEL,BRASS,BRASS);
    Label(p,22,54,132,"Installed",DIM);
    Label(p,22,75,132,"Available",AMBER);
    Label(p,164,54,134,CZ_RELEASE_VERSION,PAPER);
    FitVerbatim(p,164,75,134,updateLatest,PAPER);
    Label(p,12,117,296,"Get the new version from GitHub Releases.",PAPER);
    Label(p,12,140,296,"Scan the QR code with your phone.",DIM);
    for (int i=0;i<2;++i) {
        int x=12+i*152;
        const char *text=i ? "Back" : "Show QR code";
        uint16_t border=frontFocusVisible && updateFocus==i ? AMBER : BRASS;
        Frame(p,x,202,144,30,PANEL,border,border);
        Label(p,x+(144-TextWidthIn(text,132))/2,213,132,text,PAPER);
    }
}

