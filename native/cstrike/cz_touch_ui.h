#ifndef CZ_TOUCH_UI_H
#define CZ_TOUCH_UI_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
int CZUI_SetupScreen(const char *missing, const char *const *files, const char *const *states, int count);
void CZUI_ScoreBegin(void);
void CZUI_ScoreRow(int index, const char *name, int kills, int deaths, int ping, int team, int dead, int local, int health);
int CZUI_WelcomeFrame(void);
int CZUI_FinishLaterHit(int x, int y);
void CZUI_ScoreEnd(void);
void CZUI_Refresh(void);
void CZUI_Notice(const char *message);
void CZUI_PanelHold(int x,int y);
void CZUI_PanelRelease(void);
int CZLAN_LobbyMessage(const char *name,int size,void *data);
/* The score display, in cz_score.inc. */
int CZMatch_Message(const char *name,int size,void *data);
int CZScore_Expanded(void);
int CZScore_IsHost(void);
float CZScore_MatchOver(void);
void CZUI_SetContext(int context);
int CZUI_NameTouch(int x,int y);
int CZUI_Gameplay(void);
int CZUI_KeyboardHit(int x, int y, int keyboard);
void CZUI_Loading(const char *message);
void CZUI_Quitting(void);
void CZUI_RecordMap(const char *name);
void CZUI_SetScopeWeapon(int capable);
void CZUI_ScopeTap(void);
void CZUI_SetBombWeapon(int active);
int CZUI_PlantReady(void);
void CZUI_ModelCacheProgress(const char *message,unsigned percent);
void CZUI_AudioCacheProgress(const char *message,unsigned percent);
void CZUI_SetMenu(int slots, const char *text, int isBuy);
void CZUI_ClearMenu(void);
int CZUI_HasMenu(void);
int CZUI_Dirty(void);
int CZUI_Moving(void);
int CZUI_ReportChord(unsigned down, unsigned held);
int CZUI_ReportActive(void);
int CZUI_Wake(void);
void CZUI_Draw(uint16_t *pixels, int keyboard);
void CZUI_Present(int keyboard, int shift);
void CZUI_Intermission(int active);
void CZCS_WeaponSwitch(void);
unsigned CZUI_FrontKeys(unsigned down);
unsigned CZUI_OptionKeys(unsigned down);
void CZUI_SettingsHold(int x,int y,unsigned held,unsigned down);
void CZUI_TopMenu(int active);
void CZUI_WallpaperFrame(void);
void CZUI_OpenQuitDialog(void);
int CZUI_UpdateNetworkBusy(void);
int CZUI_TakeKeyboardToggle(void);
int CZUI_PanelTouch(int x, int y);
void CZUI_Touch(int x, int y);
#ifdef __cplusplus
}
#endif
#endif
