#include "common.h"
#include "keydefs.h"
#include "client.h"
#include "platform/ctr/cz3ds_diag.h"
#include "cz_controls.h"
#include "cz_controls_defaults.h"


typedef struct {
    const char *button;
    const char *variable;
    int inputIndex;
    int standard;
    convar_t *setting;
} ButtonBinding;

static const struct { const char *label; int key; } actions[] = {
    {"Confirm", K_ENTER}, {"Jump", K_SPACE}, {"Use", 'e'}, {"Light", 'f'},
    {"Fire", K_MOUSE1}, {"Crouch", K_CTRL}, {"Previous", K_MWHEELUP},
    {"Next", K_MWHEELDOWN}, {"Reload", 'r'}, {"Secondary", K_MOUSE2}, {"Buy", 'b'}
};
static ButtonBinding buttons[CZCS_BUTTON_COUNT] = {
    {"A", "cz_key_a", 10, 4}, {"B", "cz_key_b", 11, 10},
    {"X", "cz_key_x", 12, 1}, {"Y", "cz_key_y", 13, 8},
    {"L", "cz_key_l", 6, 5}, {"R", "cz_key_r", 7, 4},
    {"ZL", "cz_key_zl", 8, 6}, {"ZR", "cz_key_zr", 9, 7},
    {"Up", "cz_key_up", 2, 8}, {"Down", "cz_key_down", 4, 9}
};
static convar_t *profile, *hudSize, *radarSize, *showFPS, *autoJoin, *ipPrefix, *reports, *autoUpdateCheck;
static int switchingModel, switching;
static double switchingUntil;

static float Size(float value)
{
    return bound(0.30f, roundf(value * 40.0f) / 40.0f, 0.625f);
}

static convar_t *movementScale, *lookScale, *wallpaper;

void CZCS_RegisterSettings(void)
{
    Cvar_Get("cz_adaptive_bots", "1", CVAR_ARCHIVE, "Adjust bot aim in co-op and offline below Expert");
    Cvar_Get("cz_player_shadow_lift", "1", CVAR_ARCHIVE, "Make player models easier to see in deep shadow");
    Cvar_Get("cz_recent_maps", "", CVAR_ARCHIVE, "Last six played handheld maps");
    Cvar_Get("cz_autobuy_preset", "0", CVAR_ARCHIVE, "Handheld auto-buy preset");
    Cvar_Get("cz_autobuy_weapon", "0", CVAR_ARCHIVE, "Custom auto-buy weapon category");
    Cvar_Get("cz_autobuy_items", "3", CVAR_ARCHIVE, "Custom auto-buy supplies");
    Cvar_Get("cz_autobuy_order", "0", CVAR_ARCHIVE, "Custom auto-buy priority order");
    Cvar_Get("cz_name_set", "0", CVAR_ARCHIVE, "Whether a player name has been chosen");
    movementScale = Cvar_Get("cz_move_sensitivity", "1", CVAR_ARCHIVE, "Circle Pad movement sensitivity");
    lookScale = Cvar_Get("cz_look_sensitivity", "1", CVAR_ARCHIVE, "C-Stick look sensitivity");
    wallpaper = Cvar_Get("cz_wallpaper", "4", CVAR_ARCHIVE, "Handheld menu wallpaper");
    profile = Cvar_Get("cz_custom_controls", "0", CVAR_ARCHIVE, "Use handheld custom bindings");
    hudSize = Cvar_Get("cz_hud_size", "0.600", CVAR_ARCHIVE, "Handheld HUD size");
    radarSize = Cvar_Get("cz_radar_size", "0.500", CVAR_ARCHIVE, "Handheld radar size");
    showFPS = Cvar_Get("cz_show_fps", "1", CVAR_ARCHIVE, "Handheld FPS overlay");
    ipPrefix = Cvar_Get("cz_prefill_ip", "1", CVAR_ARCHIVE, "Prefill the private IPv4 prefix in manual join");
    autoJoin = Cvar_Get("cz_auto_join", "0", CVAR_ARCHIVE, "Auto-join compatible hosts while browsing Wi-Fi games");
    reports = Cvar_Get("cz_reports", "1", CVAR_ARCHIVE, "Enable the handheld report shortcut");
    autoUpdateCheck = Cvar_Get("cz_auto_update_check", "1", CVAR_ARCHIVE, "Automatically check for updates when the update service is available");
    for (int i = 0; i < CZCS_BUTTON_COUNT; ++i) {
        buttons[i].setting = Cvar_Get(buttons[i].variable, va("%d", buttons[i].standard),
            CVAR_ARCHIVE, "Action in the custom handheld profile");
    }
}

float CZCS_Sensitivity(int look)
{
    const convar_t *value = look ? lookScale : movementScale;
    return value ? bound(0.25f, value->value, 2.0f) : 1.0f;
}
void CZCS_SetSensitivity(int look, int steps)
{
    float value = steps ? CZCS_Sensitivity(look) + steps * 0.125f : 1.0f;
    Cvar_SetFloat(look ? "cz_look_sensitivity" : "cz_move_sensitivity", bound(0.25f, value, 2.0f));
}
int CZCS_Wallpaper(void) { return wallpaper ? bound(0, wallpaper->integer, 101) : 4; }
void CZCS_SetWallpaper(int value) { Cvar_SetFloat("cz_wallpaper", value); }

int CZCS_Custom(void) { return profile && profile->integer != 0; }
int CZCS_ShowFPS(void) { return !showFPS || showFPS->integer != 0; }
float CZCS_HUDSize(void) { return hudSize ? Size(hudSize->value) : 0.600f; }
float CZCS_RadarScale(void) { return radarSize ? Size(radarSize->value) : 0.500f; }
void CZCS_ToggleProfile(void) { Cvar_SetFloat("cz_custom_controls", !CZCS_Custom()); }
void CZCS_ToggleFPS(void) {
    Cvar_SetFloat("cz_show_fps", !CZCS_ShowFPS());
    Cvar_SetFloat("cl_showfps", CZCS_ShowFPS());
}
void CZCS_SetSize(int radar, int steps)
{
    float value = Size((radar ? CZCS_RadarScale() : CZCS_HUDSize()) + steps * 0.025f);
    Cvar_SetFloat(radar ? "cz_radar_size" : "cz_hud_size", value);
    if (!radar) Cvar_SetFloat("hud_scale", value);
}

static int Action(int row)
{
    int choice = buttons[row].standard;
    if (CZCS_Custom() && buttons[row].setting)
        choice = buttons[row].setting->integer;
    return choice >= 0 && choice < (int)(sizeof(actions) / sizeof(actions[0])) ? choice : buttons[row].standard;
}
const char *CZCS_ButtonLabel(int row) { return buttons[row].button; }
const char *CZCS_ActionLabel(int row) { return actions[Action(row)].label; }
void CZCS_NextAction(int row)
{
    if (row < 0 || row >= CZCS_BUTTON_COUNT || !CZCS_Custom()) return;
    Cvar_SetFloat(buttons[row].variable, (Action(row) + 1) % (sizeof(actions) / sizeof(actions[0])));
}
int CZCS_GameKey(int index, int standard)
{
    if (CZCS_Custom())
        for (int i = 0; i < CZCS_BUTTON_COUNT; ++i)
            if (buttons[i].inputIndex == index) return actions[Action(i)].key;
    return standard;
}

void CZCS_AdjustHUD(int steps)
{
    if (cls.state != ca_active || cls.key_dest != key_game) return;
    float scale = bound(0.30f, roundf((Cvar_VariableValue("hud_scale") + steps * 0.025f) * 40.0f) / 40.0f, 0.625f);
    Cvar_SetFloat("hud_scale", scale);
    if (hudSize) Cvar_SetFloat("cz_hud_size", scale);
    char message[64];
    Q_snprintf(message, sizeof(message), "HUD scale %.3f", scale);
    CL_CenterPrint(message, 0.45f);
    CZDiag_Log("phase=hud_scale value=%.3f", scale);
}

void CZCS_ApplyDefaults(void)
{
    // Apply the CS diagnostic preset after inherited startup scripts finish.
    Cbuf_AddText(CZ_CS_DEFAULTS);
    Cbuf_Execute();
    if (hudSize) {
        Cvar_SetFloat("hud_scale", CZCS_HUDSize());
        Cvar_SetFloat("cl_showfps", CZCS_ShowFPS());
    }
    // Xash's inherited default is the flat fast-sky path. Draw the map's
    // six supplied sky images on 3DS instead of the solid grey fallback.
    Cvar_SetFloat("r_fastsky", 0);
    CZDiag_Log("phase=cs_controls_ready t1=%s t2=%s t3=%s t4=%s",
        Key_GetBinding(K_AUX17), Key_GetBinding(K_AUX18),
        Key_GetBinding(K_AUX19), Key_GetBinding(K_AUX20));
}

void CZCS_ResetSettings(void)
{
    static const char *const names[]={
        "cz_move_sensitivity","cz_look_sensitivity","cz_wallpaper","cz_custom_controls",
        "cz_hud_size","cz_radar_size","cz_show_fps","cz_auto_join","cz_prefill_ip","cz_reports",
        "cz_auto_update_check","cz_adaptive_bots","cz_player_shadow_lift","gamma",
        "cz_autobuy_preset","cz_autobuy_weapon","cz_autobuy_items","cz_autobuy_order"
    };
    for (unsigned i=0; i<sizeof(names)/sizeof(names[0]); ++i)
        Cvar_Reset(names[i]);
    for (unsigned i=0; i<CZCS_BUTTON_COUNT; ++i)
        Cvar_Reset(buttons[i].variable);
    Cvar_SetFloat("hud_scale",CZCS_HUDSize());
    Cvar_SetFloat("cl_showfps",CZCS_ShowFPS());
    Host_WriteConfig();
}

int CZCS_PrefillIP(void) { return ipPrefix && ipPrefix->integer != 0; }
void CZCS_TogglePrefillIP(void) { Cvar_SetFloat("cz_prefill_ip", !CZCS_PrefillIP()); }
int CZCS_AutoJoin(void) { return autoJoin && autoJoin->integer!=0; }
void CZCS_ToggleAutoJoin(void) { Cvar_SetFloat("cz_auto_join",!CZCS_AutoJoin()); }
int CZCS_AutoUpdateCheck(void) { return !autoUpdateCheck || autoUpdateCheck->integer!=0; }
void CZCS_ToggleAutoUpdateCheck(void) { Cvar_SetFloat("cz_auto_update_check",!CZCS_AutoUpdateCheck()); }
int CZCS_ReportsEnabled(void) { return !reports || reports->integer!=0; }
void CZCS_ToggleReports(void) { Cvar_SetFloat("cz_reports",!CZCS_ReportsEnabled()); }
void CZCS_WeaponSwitch(void) {
 switchingModel=clgame.viewent.curstate.modelindex;switching=1;switchingUntil=host.realtime+0.75;
 clgame.viewent.curstate.effects &= ~EF_MUZZLEFLASH;
}
int CZCS_ViewmodelEvents(void) {
 if(!switching)return 1;
 if(host.realtime<switchingUntil && switchingModel==clgame.viewent.curstate.modelindex)return 0;
 switching=0;return 1;
}
