#include "common.h"
#include "keydefs.h"
#include "client.h"
#include <3ds.h>
#include "platform/ctr/cs3ds_diag.h"
#include "cz_controls.h"
#include "cz_controls_defaults.h"


static convar_t *layout, *binds[CZA_COUNT], *hudSize, *radarSize, *showFPS, *autoJoin, *ipPrefix, *reports, *autoUpdateCheck, *matchSize, *matchLevel;
static convar_t *animations, *stereo;
static int matchUnsaved;
static int switchingModel, switching;
static double switchingUntil;

static float Size(float value)
{
    return bound(0.30f, roundf(value * 40.0f) / 40.0f, 0.625f);
}

static const char *const bindNames[CZA_COUNT]={"cz_bind_moveup","cz_bind_movedown","cz_bind_moveleft",
    "cz_bind_moveright","cz_bind_lookup","cz_bind_lookdown","cz_bind_lookleft","cz_bind_lookright",
    "cz_bind_fire","cz_bind_alt","cz_bind_jump","cz_bind_crouch","cz_bind_reload","cz_bind_use",
    "cz_bind_buy","cz_bind_next","cz_bind_previous","cz_bind_light"};

static convar_t *movementScale, *lookScale, *wallpaper, *language;

void CZCS_RegisterSettings(void)
{
    Cvar_Get("cz_adaptive_bots", "1", CVAR_ARCHIVE, "Adjust bot aim in co-op and offline below Expert");
    Cvar_Get("cz_player_shadow_lift", "1", CVAR_ARCHIVE, "Make player models easier to see in deep shadow");
    Cvar_Get("cz_recent_maps", "", CVAR_ARCHIVE, "Last six played handheld maps");
    animations = Cvar_Get("cz_ui_animations", "1", CVAR_ARCHIVE, "Menu and notice animations");
    language = Cvar_Get("cz_language", "en", CVAR_ARCHIVE, "Language of the handheld menus");
    Cvar_Get("cz_friendly_fire", "0", CVAR_ARCHIVE, "Teammates can be hurt; the host's value counts");
    Cvar_Get("cz_bomb_to_players", "0", CVAR_ARCHIVE, "Give the bomb to a person, not a bot; the host's value counts");
    stereo = Cvar_Get("cz_stereo", "1", CVAR_ARCHIVE, "Stereoscopic 3D in matches");
    Cvar_Get("cz_killfeed_size", "1", CVAR_ARCHIVE, "Size of the names in the kill feed: 0 to 2");
    Cvar_Get("cz_autobuy_preset", "0", CVAR_ARCHIVE, "Handheld auto-buy preset");
    Cvar_Get("cz_autobuy_weapon", "0", CVAR_ARCHIVE, "Custom auto-buy weapon category");
    Cvar_Get("cz_autobuy_items", "3", CVAR_ARCHIVE, "Custom auto-buy supplies");
    Cvar_Get("cz_autobuy_order", "0", CVAR_ARCHIVE, "Custom auto-buy priority order");
    matchSize = Cvar_Get("cz_match_size", "4", CVAR_ARCHIVE, "Last chosen team size");
    matchLevel = Cvar_Get("cz_match_level", "0", CVAR_ARCHIVE, "Last chosen bot difficulty, -1 for no bots");
    Cvar_Get("cz_match_rules", "1", CVAR_ARCHIVE, "0 endless, 1 thirty rounds with a side swap, 2 fifteen rounds");
    Cvar_Get("cz_max_players", "5", CVAR_ARCHIVE, "People who may join a hosted match");
    Cvar_Get("cz_name_set", "0", CVAR_ARCHIVE, "Whether a player name has been chosen");
    Cvar_Get("cz_welcomed", "0", CVAR_ARCHIVE, "Whether the welcome screens have been finished");
    Cvar_Get("cz_language_hint", "0", CVAR_ARCHIVE, "How far the pointer to translating has got");
    Cvar_Get("cz_pack_ask_off", "0", CVAR_ARCHIVE, "Do not ask at the start to pack sounds and models");
    movementScale = Cvar_Get("cz_move_sensitivity", "1", CVAR_ARCHIVE, "Circle Pad movement sensitivity");
    lookScale = Cvar_Get("cz_look_sensitivity", "1", CVAR_ARCHIVE, "C-Stick look sensitivity");
    wallpaper = Cvar_Get("cz_wallpaper", "4", CVAR_ARCHIVE, "Handheld menu wallpaper");
    layout = Cvar_Get("cz_layout", "-1", CVAR_ARCHIVE, "Control layout: -1 by console, 0 with C-Stick, 1 without, 2 custom");
    hudSize = Cvar_Get("cz_hud_size", "0.600", CVAR_ARCHIVE, "Handheld HUD size");
    radarSize = Cvar_Get("cz_radar_size", "0.500", CVAR_ARCHIVE, "Handheld radar size");
    showFPS = Cvar_Get("cz_show_fps", "0", CVAR_ARCHIVE, "Handheld FPS overlay");
    ipPrefix = Cvar_Get("cz_prefill_ip", "1", CVAR_ARCHIVE, "Prefill the private IPv4 prefix in manual join");
    autoJoin = Cvar_Get("cz_auto_join", "0", CVAR_ARCHIVE, "Auto-join compatible hosts while browsing Wi-Fi games");
    reports = Cvar_Get("cz_reports", "0", CVAR_ARCHIVE, "Enable the handheld report shortcut");
    autoUpdateCheck = Cvar_Get("cz_auto_update_check", "1", CVAR_ARCHIVE, "Automatically check for updates when the update service is available");
    for (int i = 0; i < CZA_COUNT; ++i) // custom controls start with nothing on them
        binds[i] = Cvar_Get(bindNames[i], "0", CVAR_ARCHIVE, "Button of the custom handheld controls");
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

static int Custom(void) { return CZCS_Layout()==CZ_LAYOUT_CUSTOM; }
int CZCS_Custom(void) { return Custom(); }
int CZCS_Animations(void) { return !animations || animations->integer!=0; }
void CZCS_ToggleAnimations(void) { Cvar_SetFloat("cz_ui_animations",!CZCS_Animations()); }
const char *CZCS_Language(void) { return language ? language->string : "en"; }
void CZCS_SetLanguage(const char *code) { Cvar_Set("cz_language",code); }
int CZCS_BombToPlayers(void) { return Cvar_VariableInteger("cz_bomb_to_players")!=0; }
void CZCS_ToggleBombToPlayers(void) { Cvar_SetFloat("cz_bomb_to_players",!CZCS_BombToPlayers()); }
int CZCS_Stereo(void) { return stereo && stereo->integer!=0; }
void CZCS_ToggleStereo(void) { Cvar_SetFloat("cz_stereo",!CZCS_Stereo()); }
/* 0 to 1, how far the 3D slider is up. 0 while the setting is off. */
float CZCS_StereoSlider(void)
{
    const float slider = CZCS_Stereo() ? osGet3DSliderState() : 0;
    return slider > 0.03f ? bound(0, slider, 1) : 0;
}
float CZCS_KillFeedScale(void)
{
    static convar_t *size;
    if (!size) size=Cvar_FindVar("cz_killfeed_size");
    return !size || size->integer==1 ? 1.20f : size->integer<1 ? 0.95f : 1.45f;
}
int CZCS_ShowFPS(void) { return !showFPS || showFPS->integer != 0; }
float CZCS_HUDSize(void) { return hudSize ? Size(hudSize->value) : 0.600f; }
float CZCS_RadarScale(void) { return radarSize ? Size(radarSize->value) : 0.500f; }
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

/* The C-Stick, and ZL and ZR with it, are on the New 3DS family only. */
int CZCS_HasCStick(void)
{
    static int has=-1;
    if (has<0) {
        bool newer=false;
        has=R_FAILED(APT_CheckNew3DS(&newer)) || newer;
    }
    return has;
}

int CZCS_Layout(void)
{
    const int chosen=layout ? layout->integer : -1;
    if (chosen>=0 && chosen<CZ_LAYOUTS) return chosen;
    return CZCS_HasCStick() ? CZ_LAYOUT_CSTICK : CZ_LAYOUT_NO_CSTICK;
}

void CZCS_NextLayout(void) { Cvar_SetFloat("cz_layout",(CZCS_Layout()+1)%CZ_LAYOUTS); }

const char *CZCS_LayoutName(int which)
{
    return which==CZ_LAYOUT_CSTICK ? "Standard [With C-Stick]" :
        which==CZ_LAYOUT_NO_CSTICK ? "Standard [Without C-Stick]" : "Custom";
}

/* The two standard layouts. Without a C-Stick A, B, X and Y look, and the D-pad does what they did. */
static int StandardAction(int which, int input)
{
    if (input>=CZI_CPAD_UP && input<=CZI_CPAD_RIGHT) return CZA_MOVE_UP+input-CZI_CPAD_UP;
    switch (input) {
    case CZI_L: return CZA_CROUCH;
    case CZI_R: return CZA_FIRE;
    }
    if (which==CZ_LAYOUT_CSTICK) {
        if (input>=CZI_CSTICK_UP && input<=CZI_CSTICK_RIGHT) return CZA_LOOK_UP+input-CZI_CSTICK_UP;
        switch (input) {
        case CZI_A: return CZA_USE;       case CZI_B: return CZA_BUY;
        case CZI_X: return CZA_JUMP;      case CZI_Y: return CZA_RELOAD;
        case CZI_DUP: return CZA_RELOAD;  case CZI_DDOWN: return CZA_ALT;
        }
    } else {
        switch (input) {
        case CZI_X: return CZA_LOOK_UP;   case CZI_B: return CZA_LOOK_DOWN;
        case CZI_Y: return CZA_LOOK_LEFT; case CZI_A: return CZA_LOOK_RIGHT;
        case CZI_DUP: return CZA_JUMP;    case CZI_DLEFT: return CZA_RELOAD;
        case CZI_DDOWN: return CZA_BUY;   case CZI_DRIGHT: return CZA_USE;
        case CZI_SELECT: return CZA_NEXT; // an old 3DS has no ZL or ZR to change weapons with
        }
        if (!CZCS_HasCStick()) return -1;
    }
    switch (input) {
    case CZI_ZL: return CZA_PREVIOUS;
    case CZI_ZR: return CZA_NEXT;
    }
    return -1;
}

int CZCS_InputAction(int input)
{
    if (input<=CZI_NONE || input>=CZI_COUNT) return -1;
    const int which=CZCS_Layout();
    if (which!=CZ_LAYOUT_CUSTOM) return StandardAction(which,input);
    for (int i=0;i<CZA_COUNT;++i)
        if (binds[i] && binds[i]->integer==input) return i;
    return -1;
}

int CZCS_InputKey(int input)
{
    static const int keys[CZA_COUNT]={
        [CZA_FIRE]=K_MOUSE1, [CZA_ALT]=K_MOUSE2, [CZA_JUMP]=K_SPACE, [CZA_CROUCH]=K_CTRL,
        [CZA_RELOAD]='r', [CZA_USE]=CZ_KEY_USE, [CZA_BUY]='b',
        [CZA_NEXT]=K_MWHEELDOWN, [CZA_PREVIOUS]=K_MWHEELUP, [CZA_LIGHT]='f' };
    // SELECT keeps its usual key where the layout has no other use for it.
    if (input==CZI_SELECT && CZCS_Layout()==CZ_LAYOUT_CSTICK) return CZ_KEY_DEFAULT;
    const int action=CZCS_InputAction(input);
    return action<0 ? CZ_KEY_NONE : keys[action];
}

/* The directions of each thing that can move or look as a whole: up, down, left, right. */
static const unsigned char clusters[4][4]={
    {CZI_CPAD_UP,CZI_CPAD_DOWN,CZI_CPAD_LEFT,CZI_CPAD_RIGHT},
    {CZI_CSTICK_UP,CZI_CSTICK_DOWN,CZI_CSTICK_LEFT,CZI_CSTICK_RIGHT},
    {CZI_DUP,CZI_DDOWN,CZI_DLEFT,CZI_DRIGHT},
    {CZI_X,CZI_B,CZI_Y,CZI_A}};
static const char *const clusterNames[4]={"Circle Pad","C-Stick","D-pad","A B X Y"};
static const char *const inputNames[CZI_SELECT+1]={"Not set","A","B","X","Y","L","R","ZL","ZR",
    "D-pad Up","D-pad Down","D-pad Left","D-pad Right","SELECT"};

const char *CZCS_RowName(int row)
{
    static const char *const names[CZR_COUNT]={"Move up","Move down","Move left","Move right",
        "Look up","Look down","Look left","Look right","Fire","Alt fire","Jump","Crouch","Reload",
        "Use / Scope","Buy","Next weapon","Previous weapon","Flashlight","Move","Look"};
    return row>=0 && row<CZR_COUNT ? names[row] : "";
}

const char *CZCS_RowValue(int row)
{
    if (row>=CZA_COUNT) {
        const int first=row==CZR_MOVE ? CZA_MOVE_UP : CZA_LOOK_UP;
        for (int c=0;c<4;++c) {
            int k=0;
            while (k<4 && CZCS_InputAction(clusters[c][k])==first+k) ++k;
            if (k==4) return clusterNames[c];
        }
        for (int input=CZI_A;input<CZI_COUNT;++input) {
            const int action=CZCS_InputAction(input);
            if (action>=first && action<first+4) return "Mixed";
        }
        return "Not set";
    }
    for (int input=CZI_A;input<CZI_COUNT;++input) {
        if (CZCS_InputAction(input)!=row) continue;
        if (input<=CZI_SELECT) return inputNames[input];
        return clusterNames[input<CZI_CSTICK_UP ? 0 : 1];
    }
    return "Not set";
}

/* Moving and looking take a whole stick or set of four; the rest take one button. */
int CZCS_RowTakes(int row, int input)
{
    if (row<0 || row>=CZR_COUNT || input<=CZI_NONE || input>=CZI_COUNT) return 0;
    if (row<CZA_COUNT) return input<=CZI_SELECT;
    for (int c=0;c<4;++c)
        for (int k=0;k<4;++k)
            if (clusters[c][k]==input) return 1;
    return 0;
}

static void Unbind(int input)
{
    for (int i=0;i<CZA_COUNT;++i)
        if (binds[i]->integer==input) Cvar_SetFloat(bindNames[i],CZI_NONE);
}

/* Puts that button or stick on the row, taking it from whatever had it. None clears the row. */
void CZCS_Bind(int row, int input)
{
    if (!Custom() || (input!=CZI_NONE && !CZCS_RowTakes(row,input))) return;
    if (row<CZA_COUNT) {
        if (input!=CZI_NONE) Unbind(input);
        Cvar_SetFloat(bindNames[row],input);
        return;
    }
    const int first=row==CZR_MOVE ? CZA_MOVE_UP : CZA_LOOK_UP;
    int set=-1;
    for (int c=0;c<4;++c)
        for (int k=0;k<4;++k)
            if (clusters[c][k]==input) set=c;
    for (int k=0;k<4;++k) {
        if (set>=0) Unbind(clusters[set][k]);
        Cvar_SetFloat(bindNames[first+k],CZI_NONE);
    }
    for (int k=0;set>=0 && k<4;++k) Cvar_SetFloat(bindNames[first+k],clusters[set][k]);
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
        "cz_move_sensitivity","cz_look_sensitivity","cz_wallpaper","cz_layout",
        "cz_hud_size","cz_radar_size","cz_show_fps","cz_auto_join","cz_prefill_ip","cz_reports",
        "cz_auto_update_check","cz_adaptive_bots","cz_player_shadow_lift","gamma",
        "cz_autobuy_preset","cz_autobuy_weapon","cz_autobuy_items","cz_autobuy_order",
        "cz_match_size","cz_match_level","cz_match_rules","cz_max_players","cz_ui_animations","cz_stereo",
        "cz_killfeed_size","con_fontsize","cl_crosshair_size","cl_crosshair_color","cz_language","cz_bomb_to_players","cz_pack_ask_off","cz_language_hint","cz_recent_maps","cz_friendly_fire"
    };
    for (unsigned i=0; i<sizeof(names)/sizeof(names[0]); ++i)
        Cvar_Reset(names[i]);
    for (unsigned i=0; i<CZA_COUNT; ++i)
        Cvar_Reset(bindNames[i]);
    Cvar_SetFloat("hud_scale",CZCS_HUDSize());
    Cvar_SetFloat("cl_showfps",CZCS_ShowFPS());
    Host_WriteConfig();
}

int CZCS_MatchSize(void) { return matchSize ? bound(1,matchSize->integer,5) : 4; }
int CZCS_MatchLevel(void) { return matchLevel ? bound(-1,matchLevel->integer,3) : 0; }
void CZCS_SetMatch(int size, int level)
{
    if (size==CZCS_MatchSize() && level==CZCS_MatchLevel()) return;
    Cvar_SetFloat("cz_match_size",size);
    Cvar_SetFloat("cz_match_level",level);
    matchUnsaved=1;
}
int CZCS_MatchUnsaved(void) { const int unsaved=matchUnsaved; matchUnsaved=0; return unsaved; }
int CZCS_MatchRules(void) { return bound(0,Cvar_VariableInteger("cz_match_rules"),2); }
int CZCS_MaxPlayers(void) { return bound(2,Cvar_VariableInteger("cz_max_players"),12); }
void CZCS_SetRules(int rules, int players)
{
    Cvar_SetFloat("cz_match_rules",rules);
    Cvar_SetFloat("cz_max_players",players);
    matchUnsaved=1;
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
