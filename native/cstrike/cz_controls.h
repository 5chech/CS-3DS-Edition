#ifndef CZ_CONTROLS_H
#define CZ_CONTROLS_H
int CZCS_ReportsEnabled(void);
void CZCS_ToggleReports(void);
void CZCS_ResetSettings(void);
void CZCS_ApplyDefaults(void);

/* The three control layouts. Which of the first two is used follows the console until one is chosen. */
enum { CZ_LAYOUT_CSTICK, CZ_LAYOUT_NO_CSTICK, CZ_LAYOUT_CUSTOM, CZ_LAYOUTS };
/* What a button, or one direction of a stick, does in a match. The first eight move and look. */
enum { CZA_MOVE_UP, CZA_MOVE_DOWN, CZA_MOVE_LEFT, CZA_MOVE_RIGHT,
    CZA_LOOK_UP, CZA_LOOK_DOWN, CZA_LOOK_LEFT, CZA_LOOK_RIGHT,
    CZA_FIRE, CZA_ALT, CZA_JUMP, CZA_CROUCH, CZA_RELOAD, CZA_USE, CZA_BUY,
    CZA_NEXT, CZA_PREVIOUS, CZA_LIGHT, CZA_COUNT };
/* Rows of the Controls page are those, and all of moving or all of looking at once. */
enum { CZR_MOVE=CZA_COUNT, CZR_LOOK, CZR_COUNT };
/* The buttons and stick directions. Custom controls are saved as these numbers: add at the end. */
enum { CZI_NONE, CZI_A, CZI_B, CZI_X, CZI_Y, CZI_L, CZI_R, CZI_ZL, CZI_ZR,
    CZI_DUP, CZI_DDOWN, CZI_DLEFT, CZI_DRIGHT, CZI_SELECT,
    CZI_CPAD_UP, CZI_CPAD_DOWN, CZI_CPAD_LEFT, CZI_CPAD_RIGHT,
    CZI_CSTICK_UP, CZI_CSTICK_DOWN, CZI_CSTICK_LEFT, CZI_CSTICK_RIGHT, CZI_COUNT };
/* What CZCS_InputKey gives besides a key. */
enum { CZ_KEY_DEFAULT=-2, CZ_KEY_USE=-1, CZ_KEY_NONE=0 };
int CZCS_HasCStick(void);
int CZCS_Layout(void);
void CZCS_NextLayout(void);
const char *CZCS_LayoutName(int layout);
int CZCS_InputAction(int input);
int CZCS_InputKey(int input);
const char *CZCS_RowName(int row);
const char *CZCS_RowValue(int row);
int CZCS_RowTakes(int row, int input);
void CZCS_Bind(int row, int input);
void CZCS_RegisterSettings(void);
float CZCS_Sensitivity(int look);
void CZCS_SetSensitivity(int look, int steps);
int CZCS_Wallpaper(void);
void CZCS_SetWallpaper(int value);
float CZCS_RadarScale(void);
float CZCS_HUDSize(void);
int CZCS_Animations(void);
const char *CZCS_Language(void);
void CZCS_SetLanguage(const char *code);
int CZCS_BombToPlayers(void);
void CZCS_ToggleBombToPlayers(void);
void CZCS_ToggleAnimations(void);
int CZCS_Stereo(void);
void CZCS_ToggleStereo(void);
float CZCS_StereoSlider(void);
int CZCS_ShowFPS(void);
int CZCS_MatchSize(void);
int CZCS_MatchLevel(void);
void CZCS_SetMatch(int size, int level);
int CZCS_MatchUnsaved(void);
int CZCS_MatchRules(void);
int CZCS_MaxPlayers(void);
void CZCS_SetRules(int rules, int players);
int CZCS_PrefillIP(void);
void CZCS_TogglePrefillIP(void);
int CZCS_AutoJoin(void);
void CZCS_ToggleAutoJoin(void);
int CZCS_AutoUpdateCheck(void);
void CZCS_ToggleAutoUpdateCheck(void);
void CZCS_WeaponSwitch(void);
int CZCS_ViewmodelEvents(void);
int CZCS_Custom(void);
void CZCS_ToggleFPS(void);
void CZCS_SetSize(int radar, int steps);
#endif
