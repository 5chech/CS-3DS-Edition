#ifndef CZ_MEMORY_DIAG_H
#define CZ_MEMORY_DIAG_H
#include <stddef.h>
void CZMem_Snapshot(const char *event, const char *model, size_t requested);
void CZMem_GpuFailure(size_t bytes, const char *stage) __attribute__((noreturn));
#endif
