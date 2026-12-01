#pragma once
// Shared libc in a single ARM11 executable; no Vita module heap or I/O shims.
#include <stdlib.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <sys/stat.h>
#include "dll_ctr.h"
#define _snprintf snprintf
#define _sprintf sprintf

#ifdef __cplusplus
extern "C" {
#endif
void CZDiag_Log(const char *format, ...) __attribute__((format(printf,1,2)));
#ifdef __cplusplus
}
#endif
