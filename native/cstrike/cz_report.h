#ifndef CZ_REPORT_H
#define CZ_REPORT_H
#include <stdint.h>
void CZReport_Start(int category);
void CZReport_Stop(void);
void CZReport_Cancel(void);
void CZReport_Event(const char *line);
void CZReport_Frame(void);
int CZReport_Active(void);
int CZReport_Count(void);
int CZReport_Category(void);
const uint8_t *CZReport_QR(void);
const char *CZReport_Payload(void);
#endif
