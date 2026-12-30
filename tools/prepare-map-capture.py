"""Set up a disposable Azahar capture build using viewpoints from the installed BSPs."""
import argparse
import math
import re
import struct
from pathlib import Path

GAME = Path("Half-Life/cstrike/maps")


def views(path):
    data = path.read_bytes()
    offset, length = struct.unpack_from("<ii", data, 4)
    entities = [dict(re.findall(r'"([^"]*)"\s*"([^"]*)"', part))
                for part in re.findall(r"\{([^{}]*)\}", data[offset:offset+length].decode("latin1"))]
    entities = [e for e in entities if "origin" in e]
    point = lambda e: tuple(map(float, e["origin"].split()))
    targets = {e["targetname"]: e for e in entities if e.get("targetname")}
    cameras = []
    for e in entities:
        if e.get("classname") != "trigger_camera" or e.get("target") not in targets:
            continue
        origin = point(e)
        x, y, z = (b-a for a, b in zip(origin, point(targets[e["target"]])))
        if x or y or z:
            cameras.append((*origin, -math.degrees(math.atan2(z, math.hypot(x, y))),
                            math.degrees(math.atan2(y, x)), 0))
    spawns = []
    for e in entities:
        if e.get("classname") not in ("info_player_start", "info_player_deathmatch", "info_vip_start"):
            continue
        x, y, z = point(e)
        _, yaw, _ = map(float, e.get("angles", f"0 {e.get('angle','0')} 0").split())
        spawns.append((x, y, z+23, 0, yaw, 0))
    while len(cameras) < 6 and spawns:
        def distance(p):
            return min((sum((a-b)**2 for a,b in zip(p[:3], c[:3])) for c in cameras), default=0)
        best=max(spawns,key=distance)
        cameras.append(best)
        spawns.remove(best)
    return list(dict.fromkeys(cameras))[:6]


def change(path, before, after):
    s = path.read_text()
    if after in s:
        return
    if s.count(before) != 1:
        raise ValueError(f"Capture context not found in {path}")
    path.write_text(s.replace(before, after), newline="\n")


def setup(root):
    root = root.resolve()
    if not root.is_relative_to(Path("build").resolve()) or not (root/"cstrike-preparation.json").is_file():
        raise ValueError("Supply a disposable prepared build under build/")
    plans = {path.stem: views(path) for path in sorted(GAME.glob("*.bsp"))}
    if any(not poses for poses in plans.values()):
        raise ValueError("Map has no capture point")
    rows = []
    for name, poses in plans.items():
        entries = ", ".join("{" + ", ".join(f"{v:.3f}f" for v in pose) + "}" for pose in poses)
        rows.append(f'{{"{name}", {len(poses)}, {{{entries}}}}}')
    generated = """
extern char czCapturePath[96];
static const struct { const char *map; int count; float poses[6][6]; } czCapturePlan[] = {
""" + ",\n".join(rows) + """
};
static int czCaptureEnabled, czCaptureIndex, czCaptureFrame, czCaptureView;
static void CZCaptureView(void)
{
    czCaptureView = 0;
    if (!czCaptureEnabled) czCaptureEnabled = Sys_CheckParm("-czcapture") ? 1 : -1;
    if (czCaptureEnabled < 0 || !cl.video_prepped) return;
    int index;
    for (index=0; index < (int)(sizeof(czCapturePlan)/sizeof(czCapturePlan[0])); ++index)
        if (!Q_stricmp(czCapturePlan[index].map,clgame.mapname)) break;
    if (index == sizeof(czCapturePlan)/sizeof(czCapturePlan[0])) return;
    if (czCaptureIndex != index+1) {
        czCaptureIndex=index+1;
        czCaptureFrame=0;
    }
    czCaptureView=1;
    int shot=czCaptureFrame/5;
    if (shot >= czCapturePlan[index].count) shot=czCapturePlan[index].count-1;
    const float *pose=czCapturePlan[index].poses[shot];
    VectorCopy(pose,cl.refdef.vieworg);
    VectorCopy(pose+3,cl.refdef.viewangles);
    cl.refdef.nextView=0;
    if (++czCaptureFrame % 5 == 0 && czCaptureFrame <= czCapturePlan[index].count*5) {
        snprintf(czCapturePath,sizeof(czCapturePath),"sdmc:/3ds/cs3ds/shots/%s-%d.raw",clgame.mapname,shot+1);
        if (czCaptureFrame == czCapturePlan[index].count*5) {
            const int maps=sizeof(czCapturePlan)/sizeof(czCapturePlan[0]);
            Cbuf_AddText(index+1 < maps ?
                va("endgame;wait;wait;maxplayers 2;latch;map %s\\\\n",czCapturePlan[index+1].map) : "quit\\\\n");
        }
    }
}
""".replace("\\\\n","\\n")
    engine=root/"Xash3DS/engine"
    view=engine/"client/cl_view.c"
    change(view, "void V_CalcRefDef( void )", generated+"\nvoid V_CalcRefDef( void )")
    change(view, "\t\tR_RenderFrame( &cl.refdef, true );",
           "\t\tCZCaptureView();\n\t\tR_RenderFrame( &cl.refdef, true );")
    change(view, "qboolean\tdraw_2d = false;", "qboolean\tdraw_2d = false;\n\tif (czCaptureView && cls.state == ca_active) { R_EndFrame(); return; }")
    launcher=engine/"common/launcher.c"
    change(launcher, '"-noip","-log"', '"-noip","-czcapture","-log"')
    pica=root/"picaGL/source/picaGL.c"
    change(pica,"void pglSwapBuffers()", "char czCapturePath[96];\n\nvoid pglSwapBuffers()")
    # Two files in 3D: the left eye, and the right one with ".right" added.
    change(pica,"\twhile (gspIsPresentPending(pglState->display)) gspWaitForVBlank();\n\n\t_present();\n",
           """\twhile (gspIsPresentPending(pglState->display)) gspWaitForVBlank();

\tuint16_t *eyes[2] = { (uint16_t*)gfxGetFramebuffer(pglState->display, GFX_LEFT, NULL, NULL), (uint16_t*)gfxGetFramebuffer(pglState->display, GFX_RIGHT, NULL, NULL) };
\tconst int pictures = pglState->czStereo > 0 ? 2 : 1;
\t_present();
    if (czCapturePath[0] && pglState->display == GFX_TOP && gfxGetScreenFormat(GFX_TOP) == GSP_RGB565_OES) {
        _queueWaitAndClear();
        for (int i = 0; i < pictures; ++i) {
            GSPGPU_InvalidateDataCache(eyes[i], 400*240*2);
            static uint16_t copy[400*240];
            static char name[120];
            memcpy(copy,eyes[i],sizeof(copy));
            snprintf(name,sizeof(name),"%s%s",czCapturePath,i ? ".right" : "");
            FILE *shot=fopen(name,"wb");
            if (shot) { fwrite(copy,1,sizeof(copy),shot); fclose(shot); }
        }
        czCapturePath[0]=0;
    }
""")
    (root/"capture-maps.txt").write_text("\n".join(plans)+"\n")
    print(f"Prepared {sum(map(len, plans.values()))} viewpoints on {len(plans)} maps.")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prepared",type=Path)
    setup(parser.parse_args().prepared)
