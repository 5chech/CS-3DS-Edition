#include "common.h"
#include "client.h"
#include "server.h"
#include <3ds.h>
#include <malloc.h>
#include "cz3ds_diag.h"
#include "cz_memory_diag.h"
extern u32 __ctru_heap_size;
extern char *fake_heap_start, *fake_heap_end;
void CZMem_Snapshot(const char *event, const char *model, size_t requested)
{
    struct mallinfo info=mallinfo();
    // mallinfo free chunks excludes heap space that newlib has not requested yet.
    // None of these counters establishes the largest contiguous allocation.
    size_t usable=(size_t)(fake_heap_end-fake_heap_start);
    CZDiag_Log("phase=memory event=%s model=%s request=%lu heap_budget=%lu arena=%lu inuse=%lu free_chunks=%lu unclaimed_budget=%lu linear_free=%lu usable_heap=%lu unclaimed_usable=%lu free_blocks=%lu top_free=%lu",
        event,model?model:"-",(unsigned long)requested,(unsigned long)__ctru_heap_size,
        (unsigned long)info.arena,(unsigned long)info.uordblks,(unsigned long)info.fordblks,
        (unsigned long)(__ctru_heap_size>info.arena?__ctru_heap_size-info.arena:0),(unsigned long)linearSpaceFree(),
        (unsigned long)usable,(unsigned long)(usable>info.arena?usable-info.arena:0),
        (unsigned long)info.ordblks,(unsigned long)info.keepcost);
}
/* Heap bytes still obtainable, counting both freed blocks and unclaimed space. */
static unsigned long CZMem_HeapFree(void)
{
    struct mallinfo info=mallinfo();
    size_t usable=(size_t)(fake_heap_end-fake_heap_start);
    return (unsigned long)(usable>info.uordblks?usable-info.uordblks:0);
}
void CZMem_LogMap(const char *map)
{
    CZDiag_Log("phase=map_memory map=%s heap_free=%lu linear_free=%lu",
        map,CZMem_HeapFree(),(unsigned long)linearSpaceFree());
}
/* SD card time, from linker wrappers around newlib's calls plus folder listings.
 * Only the main thread is counted. One line reports each map load, and the
 * ten-second match report shows any card use during play. */
int __real__open_r(struct _reent *r, const char *path, int flags, int mode);
_ssize_t __real__read_r(struct _reent *r, int fd, void *buffer, size_t bytes);
int __real__close_r(struct _reent *r, int fd);
typedef struct {
    unsigned opens, missing, reads, closes, lists;
    u64 openTicks, readTicks, closeTicks, listTicks, bytes;
} CZIOCount;
static CZIOCount io, loadBase;
static int loadActive, loadMapSeen;
static u64 loadStart, menuTicks;
int __wrap__open_r(struct _reent *r, const char *path, int flags, int mode)
{
#ifdef CZ_PGO_GENERATE
    // The recorder joins its names with backslashes. One flat file each; tools/pgo/train.py
    // puts them back into folders.
    char flat[320];
    const char *mark = strstr(path, "/pgo");
    if (mark && strstr(mark, ".gcda") && strlen(path) < sizeof(flat)) {
        strcpy(flat, path);
        char *c = flat + (mark - path) + 4;
        if (*c) for (*c++ = '/'; *c; ++c) if (*c == '\\' || *c == '/') *c = '#';
        path = flat;
    }
#endif
    if (threadGetCurrent()) return __real__open_r(r,path,flags,mode);
    const u64 start=svcGetSystemTick();
    const int fd=__real__open_r(r,path,flags,mode);
    io.openTicks+=svcGetSystemTick()-start;
    io.opens++;
    if (fd<0) io.missing++;
    return fd;
}
_ssize_t __wrap__read_r(struct _reent *r, int fd, void *buffer, size_t bytes)
{
    if (threadGetCurrent()) return __real__read_r(r,fd,buffer,bytes);
    const u64 start=svcGetSystemTick();
    const _ssize_t got=__real__read_r(r,fd,buffer,bytes);
    io.readTicks+=svcGetSystemTick()-start;
    io.reads++;
    if (got>0) io.bytes+=got;
    return got;
}
int __wrap__close_r(struct _reent *r, int fd)
{
    if (threadGetCurrent()) return __real__close_r(r,fd);
    const u64 start=svcGetSystemTick();
    const int result=__real__close_r(r,fd);
    io.closeTicks+=svcGetSystemTick()-start;
    io.closes++;
    return result;
}
unsigned long long CZIO_Now(void)
{
    return svcGetSystemTick();
}
void CZIO_Listed(unsigned long long started)
{
    if (threadGetCurrent()) return;
    io.listTicks+=svcGetSystemTick()-started;
    io.lists++;
}
static unsigned long CZIO_Ms(u64 ticks)
{
    return (unsigned long)(ticks/(u64)CPU_TICKS_PER_MSEC);
}
static u64 CZIO_Ticks(const CZIOCount *c)
{
    return c->openTicks+c->readTicks+c->closeTicks+c->listTicks;
}
/* The player pressed Start: the load is timed from here. */
void CZIO_Start(void)
{
    loadBase=io;
    loadStart=svcGetSystemTick();
    menuTicks=0;
    loadMapSeen=0;
    loadActive=1;
}
/* The server began loading a map (also reached without the menu). */
void CZIO_Begin(void)
{
    if (!loadActive || loadMapSeen) CZIO_Start();
    else menuTicks=svcGetSystemTick()-loadStart;
    loadMapSeen=1;
}
void CZIO_Report(void)
{
    if (!loadActive || !loadMapSeen) return;
    const u64 total=svcGetSystemTick()-loadStart;
    loadActive=0;
    CZDiag_Log("phase=load_io total_ms=%lu before_map_ms=%lu opens=%u missing=%u open_ms=%lu reads=%u read_kb=%lu read_ms=%lu closes=%u close_ms=%lu lists=%u list_ms=%lu",
        CZIO_Ms(total),CZIO_Ms(menuTicks),io.opens-loadBase.opens,io.missing-loadBase.missing,
        CZIO_Ms(io.openTicks-loadBase.openTicks),io.reads-loadBase.reads,
        (unsigned long)((io.bytes-loadBase.bytes)/1024),CZIO_Ms(io.readTicks-loadBase.readTicks),
        io.closes-loadBase.closes,CZIO_Ms(io.closeTicks-loadBase.closeTicks),
        io.lists-loadBase.lists,CZIO_Ms(io.listTicks-loadBase.listTicks));
}
void CZMem_GpuFailure(size_t bytes, const char *stage)
{
    CZMem_Snapshot(stage,"-",bytes);
    Sys_Error("PICA texture allocation failed: %lu bytes at %s\n",(unsigned long)bytes,stage);
    // Sys_Error normally exits after START. Keep failure nonreturning even on reentry.
    exit(1);
}

typedef struct
{
    char name[80];
    double seconds;
} CZPerfSample;
static CZPerfSample eventPeak, audioPeak;
static int perfDirty;
static unsigned perfReports;
static double stagePeak[3], serverParts[4], worstParts[4];
/* Where a slow ten seconds went: drawing, waiting for the GPU, bots and rules,
 * card use, and the slowest server message handled. */
extern double pglGpuSeconds(void);
extern int CZStereo_Active(void);
static double gpuBegin; static unsigned stereoFrames;
static double screenTotal, swapTotal, rulesTotal, messagePeak, drawTotal[2];
void CZPerf_Draw(int part, double seconds) { drawTotal[part] += seconds; }
static char messageName[32];
void CZPerf_Swap(double seconds)
{
    swapTotal+=seconds;
}
void CZPerf_Message(int command, double seconds)
{
    if (cls.state != ca_active || seconds <= messagePeak) return;
    messagePeak=seconds;
    snprintf(messageName,sizeof(messageName),"svc_%d",command);
    for (int i=0;i<MAX_USER_MESSAGES;++i)
        if (clgame.msg[i].name[0] && clgame.msg[i].number==command) {
            Q_strncpy(messageName,clgame.msg[i].name,sizeof(messageName));
            break;
        }
}
void CZPerf_ServerParts(double input, double rules, double world, double send)
{
    serverParts[0]=input; serverParts[1]=rules;
    serverParts[2]=world; serverParts[3]=send;
}
void CZPerf_Stage(int stage, double seconds)
{
    if (seconds > stagePeak[stage]) stagePeak[stage] = seconds;
    if (stage == 1) screenTotal += seconds;
}
void CZPerf_Record(int audio, const char *name, double seconds)
{
    CZPerfSample *sample = audio ? &audioPeak : &eventPeak;
    if (seconds <= 0.010 || seconds <= sample->seconds) return;
    sample->seconds = seconds;
    Q_strncpy(sample->name, name, sizeof(sample->name));
    perfDirty = 1;
}
void CZPerf_Report(void)
{
    if (!perfDirty || perfReports >= 8) return;
    perfDirty = 0;
    perfReports++;
    CZDiag_Log("phase=weapon_timing event=%s event_ms=%.2f sound=%s sound_ms=%.2f",
        eventPeak.name, eventPeak.seconds * 1000.0, audioPeak.name, audioPeak.seconds * 1000.0);
}

/* Summarize whole play intervals, with no writes from the frame timer itself. */
extern int cz_cpuTicks, cz_slowCpu;
void CZPerf_Frame(double begin, double client, double end)
{
    static double last, elapsed, serverTotal, clientTotal, worst;
    static unsigned frames, slow, reports, earlyFrames;
    static double earlyTime, earlyServer, earlyClient, peakServer, peakClient;
    static int spawn = -1;
    static CZIOCount windowIO;
    static u64 lastIOTicks, worstFrameIO;
    const u64 frameIO = CZIO_Ticks(&io) - lastIOTicks;
    lastIOTicks += frameIO;
    if (!SV_Active() || cls.state != ca_active || !cl.video_prepped || !cl.audio_prepped) {
        last = 0;
        return;
    }
    if (spawn != svs.spawncount) {
        spawn = svs.spawncount;
        memset(stagePeak,0,sizeof(stagePeak));
        eventPeak=(CZPerfSample){0}; audioPeak=(CZPerfSample){0};
        perfReports=perfDirty=0;
        last = elapsed = serverTotal = clientTotal = worst = 0;
        frames = slow = reports = 0;
        earlyFrames = 0;
        earlyTime = earlyServer = earlyClient = peakServer = peakClient = 0;
    }
    if (!last) {
        screenTotal = swapTotal = rulesTotal = messagePeak = drawTotal[0] = drawTotal[1] = 0;
        messageName[0] = 0;
        gpuBegin = pglGpuSeconds(); stereoFrames = 0;
        windowIO = io;
        worstFrameIO = 0;
    }
    const double delta = last ? begin - last : 0;
    last = begin;
    // Drop map loads, app suspension and debugger pauses from gameplay windows.
    if (delta <= 0 || delta > 1.0 || reports >= 18) return;
    if (reports == 0 && earlyTime < 3.0) {
        ++earlyFrames;
        earlyTime += delta;
        earlyServer += client - begin;
        earlyClient += end - client;
    }
    if (client - begin > peakServer) {
        peakServer = client - begin;
        memcpy(worstParts,serverParts,sizeof(worstParts));
    }
    if (end - client > peakClient) peakClient = end - client;
    ++frames;
    slow += delta > 0.040;
    stereoFrames += CZStereo_Active();
    rulesTotal += serverParts[1];
    if (frameIO > worstFrameIO) worstFrameIO = frameIO;
    elapsed += delta;
    serverTotal += client - begin;
    clientTotal += end - client;
    if (delta > worst) worst = delta;
    if (elapsed < 10.0) return;
    CZDiag_Log("phase=match_frame_budget slots=%d wifi=%d fps=%.1f over_40ms=%u/%u worst_ms=%.1f server_ms=%.1f client_ms=%.1f peak_server_ms=%.1f peak_client_ms=%.1f first3_fps=%.1f first3_server_ms=%.1f first3_client_ms=%.1f packet_peak=%.1f screen_peak=%.1f mix_peak=%.1f server_peak_parts_ms=%.1f/%.1f/%.1f/%.1f heap_free=%lu linear_free=%lu",
        svgame.globals->maxClients, Cvar_VariableInteger("cz_lan_match"), frames / elapsed,
        slow, frames, worst * 1000.0, serverTotal * 1000.0 / frames, clientTotal * 1000.0 / frames,
        peakServer * 1000.0, peakClient * 1000.0, earlyFrames / earlyTime,
        earlyServer * 1000.0 / earlyFrames, earlyClient * 1000.0 / earlyFrames,
        stagePeak[0]*1000, stagePeak[1]*1000, stagePeak[2]*1000,
        worstParts[0]*1000,worstParts[1]*1000,worstParts[2]*1000,worstParts[3]*1000,
        CZMem_HeapFree(),(unsigned long)linearSpaceFree());
    CZDiag_Log("phase=match_detail screen_ms=%.1f map_ms=%.1f entities_ms=%.1f swap_ms=%.1f gpu_ms=%.1f stereo_frames=%u rules_ms=%.1f io_opens=%u io_lists=%u io_ms=%lu worst_frame_io_ms=%lu message=%s message_ms=%.1f cpu_ticks=%d slow_cpu=%d",
        screenTotal*1000.0/frames, drawTotal[0]*1000.0/frames, drawTotal[1]*1000.0/frames, swapTotal*1000.0/frames, (pglGpuSeconds()-gpuBegin)*1000.0/frames, stereoFrames, rulesTotal*1000.0/frames,
        io.opens-windowIO.opens, io.lists-windowIO.lists,
        CZIO_Ms(CZIO_Ticks(&io)-CZIO_Ticks(&windowIO)), CZIO_Ms(worstFrameIO),
        messageName[0] ? messageName : "-", messagePeak*1000.0, cz_cpuTicks, cz_slowCpu);
#ifdef CZ_PGO_GENERATE
    // Write the recording after every window, so a run that is simply stopped still counts.
    extern void __gcov_dump(void), __gcov_reset(void);
    __gcov_dump();
    __gcov_reset();
    CZDiag_Log("phase=pgo_written");
#endif
    screenTotal = swapTotal = rulesTotal = messagePeak = drawTotal[0] = drawTotal[1] = 0;
    messageName[0] = 0;
    gpuBegin = pglGpuSeconds(); stereoFrames = 0;
    windowIO = io;
    worstFrameIO = 0;
    memset(stagePeak,0,sizeof(stagePeak));
    peakServer = peakClient = 0;
    elapsed = serverTotal = clientTotal = worst = 0;
    frames = slow = 0;
    ++reports;
}
