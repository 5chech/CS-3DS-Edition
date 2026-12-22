#ifndef CZ_CONTROLS_H
#define CZ_CONTROLS_H
int CZCS_ReportsEnabled(void);
void CZCS_ToggleReports(void);
void CZCS_AdjustHUD(int steps);
void CZCS_ResetSettings(void);
void CZCS_ApplyDefaults(void);
#define CZCS_BUTTON_COUNT 10
void CZCS_RegisterSettings(void);
float CZCS_Sensitivity(int look);
void CZCS_SetSensitivity(int look, int steps);
int CZCS_Wallpaper(void);
void CZCS_SetWallpaper(int value);
float CZCS_RadarScale(void);
float CZCS_HUDSize(void);
int CZCS_ShowFPS(void);
int CZCS_PrefillIP(void);
void CZCS_TogglePrefillIP(void);
int CZCS_AutoJoin(void);
void CZCS_ToggleAutoJoin(void);
int CZCS_AutoUpdateCheck(void);
void CZCS_ToggleAutoUpdateCheck(void);
void CZCS_WeaponSwitch(void);
int CZCS_ViewmodelEvents(void);
int CZCS_Custom(void);
void CZCS_ToggleProfile(void);
void CZCS_ToggleFPS(void);
void CZCS_SetSize(int radar, int steps);
int CZCS_GameKey(int index, int standard);
const char *CZCS_ButtonLabel(int row);
const char *CZCS_ActionLabel(int row);
void CZCS_NextAction(int row);
#endif
