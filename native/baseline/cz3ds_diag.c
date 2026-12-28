#include <3ds.h>
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <GL/picaGL.h>
#include "cz3ds_diag.h"
#include "cz_build_id.h"
static FILE *phase_log;
static char console_path[160] = "sdmc:/3ds/cz3ds/engine-console.log";
static int graphics_ready, pica_ready;
static u64 last_tick;
extern u32 __ctru_heap_size, __ctru_linear_heap_size;
void CZDiag_Log(const char *format, ...)
{
    if (!phase_log) return;
    fprintf(phase_log, "time_ms=%llu ", (unsigned long long)osGetTime());
    va_list args;
    va_start(args, format);
    vfprintf(phase_log, format, args);
    va_end(args);
    fputc('\n', phase_log);
    fflush(phase_log);
}
static int make_dir(const char *name)
{
    struct stat info;
    if (mkdir(name,0777)==0) return 1;
    return errno==EEXIST && stat(name,&info)==0 && S_ISDIR(info.st_mode);
}
static int readable(const char *path)
{
    FILE *file=fopen(path,"rb");
    if (!file) return 0;
    fclose(file);
    return 1;
}
static int stop_before_engine(const char *message)
{
    CZDiag_Log("phase=preflight_failed message=%s", message);
    gfxInitDefault();
    consoleInit(GFX_TOP,NULL);
    printf("CZ3DS engine baseline\n%s\n\n%s\n\n",CZ_ENGINE_BUILD_ID,message);
    printf("Game data location:\n/3ds/cz3ds/runtime/valve/\n\n");
    printf("Phase logs: /3ds/cz3ds/engine-*.log\n\nSTART: exit\n");
    while (aptMainLoop()) {
        hidScanInput();
        if (hidKeysDown()&KEY_START) break;
        gfxFlushBuffers(); gfxSwapBuffers(); gspWaitForVBlank();
    }
    gfxExit();
    CZDiag_Log("phase=preflight_exit");
    if (phase_log) { fclose(phase_log); phase_log=NULL; }
    return 0;
}
int CZDiag_Begin(void)
{
    if (!make_dir("sdmc:/3ds") || !make_dir("sdmc:/3ds/cz3ds"))
        return stop_before_engine("Cannot create SD log directory.");
    if (!phase_log) for (unsigned i=0;i<100;i++) {
        char file[160]; struct stat info;
        unsigned long long stamp=(unsigned long long)osGetTime();
        snprintf(file,sizeof(file),"sdmc:/3ds/cz3ds/engine-%llu-%u.log",stamp,i);
        if (stat(file,&info)==0) continue;
        if (errno!=ENOENT) break;
        phase_log=fopen(file,"w");
        snprintf(console_path,sizeof(console_path),"sdmc:/3ds/cz3ds/engine-%llu-%u-console.log",stamp,i);
        break;
    }
    CZDiag_Log("phase=main_enter build=%s data_root=%s",CZ_ENGINE_BUILD_ID,CZ_RUNTIME_ROOT);
    CZDiag_Log("heap_bytes=%lu linear_heap_bytes=%lu linear_free=%lu",(unsigned long)__ctru_heap_size,(unsigned long)__ctru_linear_heap_size,(unsigned long)linearSpaceFree());
    bool new3ds=false;
    Result result=APT_CheckNew3DS(&new3ds);
    CZDiag_Log("phase=model result=0x%08lx new3ds=%d",(unsigned long)(u32)result,new3ds);
    if (R_FAILED(result)||!new3ds) return stop_before_engine("New Nintendo 3DS required.");
    if (!phase_log) return stop_before_engine("Cannot open SD diagnostic log.");
    if (!make_dir(CZ_RUNTIME_ROOT) || !make_dir(CZ_RUNTIME_ROOT "/valve") || !make_dir(CZ_RUNTIME_ROOT "/valve/save"))
        return stop_before_engine("Cannot create game-data/save directory.");
    const char *required[]={"liblist.gam","pak0.pak","extras.pak","halflife.wad","gfx.wad"};
    for (unsigned i=0;i<sizeof(required)/sizeof(required[0]);i++) {
        char file[256]; snprintf(file,sizeof(file),CZ_RUNTIME_ROOT "/valve/%s",required[i]);
        if (!readable(file)) { CZDiag_Log("missing_file=%s",file); return stop_before_engine("Game data missing. See phase log for filename."); }
    }
    {
        const char *pak=CZ_RUNTIME_ROOT "/valve/pak0.pak";
        unsigned int header[3]; struct stat info;
        FILE *file=fopen(pak,"rb");
        int valid=file && fread(header,1,12,file)==12 && memcmp(header,"PACK",4)==0 && stat(pak,&info)==0;
        if (file) fclose(file);
        if (!valid || header[1]<12 || header[2]%64 || header[2]/64>65536 || (unsigned long long)header[1]+header[2]!=(unsigned long long)info.st_size)
            return stop_before_engine("Game PAK incomplete or invalid. Finish its upload.");
        CZDiag_Log("phase=pak_preflight bytes=%llu files=%u",(unsigned long long)info.st_size,header[2]/64);
    }
    if (setenv("XASH3D_BASEDIR",CZ_RUNTIME_ROOT,1)!=0) return stop_before_engine("Cannot configure engine data path.");
    CZDiag_Log("phase=preflight_pass");
    return 1;
}
void CZDiag_GraphicsReady(void) { graphics_ready=1; CZDiag_Log("phase=graphics_ready linear_free=%lu",(unsigned long)linearSpaceFree()); }
void CZDiag_PicaReady(void) { pica_ready=1; CZDiag_Log("phase=pica_ready linear_free=%lu",(unsigned long)linearSpaceFree()); }
const char *CZDiag_ConsolePath(void) { return console_path; }
void CZDiag_Tick(unsigned frame)
{
    u64 now=osGetTime();
    if (now-last_tick<5000) return;
    last_tick=now;
    CZDiag_Log("phase=heartbeat engine_frame=%u app_region_free=%lu linear_free=%lu",frame,(unsigned long)osGetMemRegionFree(MEMREGION_APPLICATION),(unsigned long)linearSpaceFree());
}
void CZDiag_End(int failed)
{
    CZDiag_Log("phase=platform_shutdown_begin failed=%d",failed);
#ifdef CZ_PGO_GENERATE
    // A recording build (native/cstrike/build.sh): write what ran to the card.
    extern void __gcov_dump(void);
    __gcov_dump();
    CZDiag_Log("phase=pgo_written");
#endif
    if (pica_ready) { pglExit(); pica_ready=0; }
    if (graphics_ready) { gfxExit(); graphics_ready=0; }
    CZDiag_Log("phase=process_exit failed=%d",failed);
    if (phase_log) { fclose(phase_log); phase_log=NULL; }
}
