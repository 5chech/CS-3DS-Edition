#ifndef CZ_MEMORY_DIAG_H
#define CZ_MEMORY_DIAG_H
#include <stddef.h>
void CZMem_Snapshot(const char *event, const char *model, size_t requested);
void CZMem_GpuFailure(size_t bytes, const char *stage) __attribute__((noreturn));
void *CZMem_AllocIndexed(unsigned char *pool, size_t size, const char *file, int line);
void *CZMem_AllocModelInput(unsigned char *pool, size_t size, const char *file, int line);
void *CZMem_AllocFileInput(unsigned char *pool, size_t size, const char *file, int line);
void CZMem_EndFileInput(void);
void CZMem_EndIndexed(void);
void CZPerf_Record(int audio, const char *name, double seconds);
void CZPerf_Report(void);
void CZPerf_Frame(double begin, double client, double end);
#endif

void CZMem_WorldPool(unsigned char *pool);
void CZMem_EndWorld(void);
void CZMem_SoundPool(unsigned char *pool);
void CZMem_EndSound(void);
void CZMem_LogMap(const char *map);
void CZIO_Start(void);
void CZIO_Begin(void);
void CZIO_Report(void);
void *CZSV_Buffer(int slot, size_t bytes);
void CZSV_ReleaseBuffers(void);
