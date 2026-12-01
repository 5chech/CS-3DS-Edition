#include "common.h"
#include <3ds.h>
#include <malloc.h>
#include "cz3ds_diag.h"
#include "cz_memory_diag.h"
extern u32 __ctru_heap_size;
void CZMem_Snapshot(const char *event, const char *model, size_t requested)
{
    struct mallinfo info=mallinfo();
    // mallinfo free chunks excludes heap space that newlib has not requested yet.
    // None of these counters establishes the largest contiguous allocation.
    CZDiag_Log("phase=memory event=%s model=%s request=%lu heap_budget=%lu arena=%lu inuse=%lu free_chunks=%lu unclaimed_budget=%lu linear_free=%lu",
        event,model?model:"-",(unsigned long)requested,(unsigned long)__ctru_heap_size,
        (unsigned long)info.arena,(unsigned long)info.uordblks,(unsigned long)info.fordblks,
        (unsigned long)(__ctru_heap_size>info.arena?__ctru_heap_size-info.arena:0),(unsigned long)linearSpaceFree());
}
void CZMem_GpuFailure(size_t bytes, const char *stage)
{
    CZMem_Snapshot(stage,"-",bytes);
    Sys_Error("PICA texture allocation failed: %lu bytes at %s\n",(unsigned long)bytes,stage);
    // Sys_Error normally exits after START. Keep failure nonreturning even on reentry.
    exit(1);
}
