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
void CZPerf_Frame(double begin, double client, double end)
{
    static double last, elapsed, serverTotal, clientTotal, worst;
    static unsigned frames, slow, reports;
    static int spawn = -1;
    if (!SV_Active() || cls.state != ca_active || !cl.video_prepped || !cl.audio_prepped) {
        last = 0;
        return;
    }
    if (spawn != svs.spawncount) {
        spawn = svs.spawncount;
        last = elapsed = serverTotal = clientTotal = worst = 0;
        frames = slow = reports = 0;
    }
    const double delta = last ? begin - last : 0;
    last = begin;
    // Drop map loads, app suspension and debugger pauses from gameplay windows.
    if (delta <= 0 || delta > 1.0 || reports >= 18) return;
    ++frames;
    slow += delta > 0.040;
    elapsed += delta;
    serverTotal += client - begin;
    clientTotal += end - client;
    if (delta > worst) worst = delta;
    if (elapsed < 10.0) return;
    CZDiag_Log("phase=match_frame_budget slots=%d wifi=%d fps=%.1f over_40ms=%u/%u worst_ms=%.1f server_ms=%.1f client_ms=%.1f",
        svgame.globals->maxClients, Cvar_VariableInteger("cz_lan_match"), frames / elapsed,
        slow, frames, worst * 1000.0, serverTotal * 1000.0 / frames, clientTotal * 1000.0 / frames);
    elapsed = serverTotal = clientTotal = worst = 0;
    frames = slow = 0;
    ++reports;
}
