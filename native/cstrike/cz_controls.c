#include "common.h"
#include "keydefs.h"
#include "client.h"
#include "platform/ctr/cz3ds_diag.h"
#include "cz_controls.h"
#include "cz_controls_defaults.h"

void CZCS_AdjustHUD(int steps)
{
    if (cls.state != ca_active || cls.key_dest != key_game) return;
    float scale = bound(0.30f, roundf((Cvar_VariableValue("hud_scale") + steps * 0.025f) * 40.0f) / 40.0f, 0.625f);
    Cvar_SetFloat("hud_scale", scale);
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
    CZDiag_Log("phase=cs_controls_ready t1=%s t2=%s t3=%s t4=%s",
        Key_GetBinding(K_AUX17), Key_GetBinding(K_AUX18),
        Key_GetBinding(K_AUX19), Key_GetBinding(K_AUX20));
}
