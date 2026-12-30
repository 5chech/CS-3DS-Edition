#ifndef CS3DS_DIAG_H
#define CS3DS_DIAG_H
#define CZ_RUNTIME_ROOT "sdmc:/3ds/cs3ds/runtime"
int CZDiag_Begin(void);
void CZDiag_Log(const char *format, ...) __attribute__((format(printf,1,2)));
void CZDiag_GraphicsReady(void);
void CZDiag_PicaReady(void);
void CZDiag_Tick(unsigned frame);
const char *CZDiag_ConsolePath(void);
void CZDiag_End(int failed);
#endif
