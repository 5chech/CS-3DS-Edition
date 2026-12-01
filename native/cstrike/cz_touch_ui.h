#ifndef CZ_TOUCH_UI_H
#define CZ_TOUCH_UI_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
void CZUI_SetMenu(int slots, const char *text);
void CZUI_ClearMenu(void);
int CZUI_HasMenu(void);
int CZUI_Dirty(void);
void CZUI_Draw(uint16_t *pixels, int keyboard);
void CZUI_Touch(int x, int y);
#ifdef __cplusplus
}
#endif
#endif
