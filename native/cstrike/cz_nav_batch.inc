/* Run one local listen server at a time and let each map save its own NAV. */
static int navBatchChecked, navBatchRunning, navBatchMap = -1;
static int navBatchTotal, navBatchDone, navBatchFailures, navBatchBotQueued;
static double navBatchDeadline, navBatchNextCheck;
static char navBatchLabel[80];
static int navBatchStage, navBatchProgress;

const char *CZNavBatchLabel(void)
{
    return navBatchRunning ? navBatchLabel : NULL;
}

const char *CZNavBatchStage(void)
{
    static char status[64];
    switch (navBatchStage) {
    case 1: return "Connecting walkable areas";
    case 2:
        snprintf(status,sizeof(status),"Analyzing routes and cover   %d%%",navBatchProgress);
        return status;
    case 3:
        snprintf(status,sizeof(status),"Analyzing encounters   %d%%",navBatchProgress);
        return status;
    case 4: return "Saving navigation";
    default: return navBatchBotQueued ? "Sampling walkable areas" : "Loading map";
    }
}

static void CZNavBatchEnd(int cancelled)
{
    navBatchRunning = 0;
    Cbuf_AddText("set cz_nav_batch 0;endgame;wait;fs_rescan;wait;menu_main\n");
    if (!cancelled && navBatchFailures)
        CZUI_Notice("Some maps could not prepare bots.");
    CZUI_Refresh();
}

void CZNavBatchCancel(void)
{
    if (navBatchRunning) CZNavBatchEnd(1);
}

static int CZNavBatchNeedsMap(int map)
{
    const char *name = CZLAN_MapName(map);
    if (!FS_FileExists(va("maps/%s.bsp", name), true)) return 0;
    // Keep any supplied NAV file. The normal menu checks BSP compatibility.
    return !FS_FileExists(va("maps/%s.nav", name), true);
}

static void CZNavBatchAdvance(void)
{
    do { ++navBatchMap; }
    while (navBatchMap < CZLAN_MapCount() && !CZNavBatchNeedsMap(navBatchMap));
    if (navBatchMap == CZLAN_MapCount()) {
        CZNavBatchEnd(0);
        return;
    }

    ++navBatchDone;
    navBatchBotQueued = 0;
    navBatchStage = navBatchProgress = 0;
    // The PC generator can allow more time for unusually large offline maps.
    int seconds = Cvar_VariableInteger("cz_nav_pc_timeout");
    if (seconds < 900) seconds = 900;
    if (seconds > 14400) seconds = 14400;
    navBatchDeadline = host.realtime + seconds;
    navBatchNextCheck = host.realtime + 1;
    snprintf(navBatchLabel,sizeof(navBatchLabel),"%d / %d   %s",
        navBatchDone,navBatchTotal,CZLAN_MapName(navBatchMap));
    CZDiag_Log("phase=bot_batch_map index=%d total=%d map=%s",
        navBatchDone,navBatchTotal,CZLAN_MapName(navBatchMap));
    Cbuf_AddText("set cz_nav_batch 1;set cz_nav_batch_saved 0;set cz_nav_batch_stage 0;set cz_nav_batch_progress 0\n");
    CZLAN_Start(navBatchMap,1,-1,0,5);
    CZUI_Refresh();
}

static int CZNavBatchSavedFile(int map)
{
    if (CZLAN_MapBots(map)) return 1;

    // The active map can leave too little heap to rescan mounted WADs.
    // Check the newly renamed loose file directly until the batch ends.
    char filename[96];
    const char *name = CZLAN_MapName(map);
    snprintf(filename,sizeof(filename),"cstrike/maps/%s.nav",name);
    FILE *file = fopen(filename,"rb");
    if (!file) return 0;
    unsigned header[3];
    int valid = fread(header,sizeof(header),1,file) == 1;
    fclose(file);
    return valid && header[0] == 0xFEEDFACE && header[1] >= 4 && header[1] <= 5 &&
        FS_FileSize(va("maps/%s.bsp",name),false) == header[2];
}

static int CZNavBatchTick(void)
{
    if (!navBatchChecked) {
        if (!CZUI_CanPrepareNavigation() || cls.state != ca_disconnected || SV_Active()) return 0;
        navBatchChecked = 1;
        if (FS_FileExists("cz-bots.pak", true) ||
            FS_FileExists("cz-test-mode.flag", true)) return 0;
        for (int map=0; map<CZLAN_MapCount(); ++map)
            navBatchTotal += CZNavBatchNeedsMap(map);
        if (!navBatchTotal) return 0;
        navBatchRunning = 1;
        CZNavBatchAdvance();
        return 1;
    }
    if (!navBatchRunning) return 0;
    if (host.realtime >= navBatchDeadline) {
        ++navBatchFailures;
        CZDiag_Log("phase=bot_batch_timeout map=%s",CZLAN_MapName(navBatchMap));
        CZNavBatchAdvance();
    } else if (cls.state == ca_active && SV_Active() && !navBatchBotQueued &&
               !strcmp(sv.name,CZLAN_MapName(navBatchMap))) {
        navBatchBotQueued = 1;
        Cbuf_AddText("bot_add_t\n");
        CZUI_Refresh();
    } else if (navBatchBotQueued && host.realtime >= navBatchNextCheck) {
        navBatchNextCheck = host.realtime + 1;
        int stage = Cvar_VariableInteger("cz_nav_batch_stage");
        int progress = Cvar_VariableInteger("cz_nav_batch_progress");
        if (stage != navBatchStage || progress != navBatchProgress) {
            navBatchStage = stage;
            navBatchProgress = progress;
            CZUI_Refresh();
        }
        int result = Cvar_VariableInteger("cz_nav_batch_saved");
        if (result < 0) {
            ++navBatchFailures;
            CZDiag_Log("phase=bot_batch_save_failed map=%s",CZLAN_MapName(navBatchMap));
            CZNavBatchAdvance();
        } else if (result > 0 && CZNavBatchSavedFile(navBatchMap)) {
            CZNavBatchAdvance();
        }
    }
    return 1;
}
