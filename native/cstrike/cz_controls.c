#include "common.h"
#include "keydefs.h"
#include "platform/ctr/cz3ds_diag.h"
#include "cz_controls.h"
#include "cz_controls_defaults.h"

void CZCS_ApplyDefaults(void)
{
    // Apply the CS diagnostic preset after inherited startup scripts finish.
    Cbuf_AddText(CZ_CS_DEFAULTS);
    Cbuf_Execute();
    CZDiag_Log("phase=cs_controls_ready t1=%s t2=%s t3=%s t4=%s",
        Key_GetBinding(K_AUX17), Key_GetBinding(K_AUX18),
        Key_GetBinding(K_AUX19), Key_GetBinding(K_AUX20));
}
