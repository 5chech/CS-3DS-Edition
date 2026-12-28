"""Adds map-view and eight-player captures to a throwaway benchmark tree."""
import sys,subprocess,pathlib
for p in map(pathlib.Path,sys.argv[1:]):
    subprocess.run([sys.executable,'tools/prepare-map-capture.py',str(p)],check=True)
    v=p/'Xash3DS/engine/client/cl_view.c'; s=v.read_text()
    a='Sys_CheckParm("-czcapture") ? 1 : -1'; assert s.count(a)==1
    s=s.replace(a,'fopen("sdmc:/3ds/cz3ds/shots/views.on","rb") ? 1 : -1')
    # pair.on: every picture also shows the same moment with one setting off (its name in the file, r_gpuskin if empty) (name ends in .cpu).
    a='\t\tR_RenderFrame( &cl.refdef, true );\n'; assert s.count(a)==1
    s=s.replace(a,'''\t\t{
\t\t\tstatic int pair = -1; static char cvar[32];
\t\t\tif( pair < 0 ) { FILE *f = fopen( "sdmc:/3ds/cz3ds/shots/pair.on", "rb" ); pair = f != NULL; if( f && fscanf( f, "%31s", cvar ) != 1 ) strcpy( cvar, "r_gpuskin" ); if( f ) fclose( f ); }
\t\t\tif( pair && czCapturePath[0] )
\t\t\t{
\t\t\t\tchar name[96];
\t\t\t\tQ_strncpy( name, czCapturePath, sizeof( name ));
\t\t\t\tQ_strncat( czCapturePath, ".cpu", sizeof( czCapturePath ));
\t\t\t\tCvar_SetFloat( cvar, 0 );
\t\t\t\tR_RenderFrame( &cl.refdef, true );
\t\t\t\tR_EndFrame();
\t\t\t\tCvar_SetFloat( cvar, 1 );
\t\t\t\tQ_strncpy( czCapturePath, name, sizeof( czCapturePath ));
\t\t\t\tR_Set2DMode( false );
\t\t\t\tczCaptureView = 1;
\t\t\t}
\t\t}
'''+a+'''\t\t{
\t\t\tstatic int ab = -1, frame, side, count[2];
\t\t\tstatic char name[32];
\t\t\tstatic double sum[2], worst[2], gpu[2], whole[2], gpuAt, wholeAt; extern double pglGpuSeconds( void );
\t\t\textern double cz_abStart; extern void CZDiag_Log( const char *format, ... );
\t\t\tif( ab < 0 ) { FILE *f = fopen( "sdmc:/3ds/cz3ds/shots/ab.on", "rb" ); ab = f && fscanf( f, "%31s", name ) == 1; if( f ) fclose( f ); }
\t\t\tif( ab )
\t\t\t{
\t\t\t\tconst double now = Sys_DoubleTime(), spent = now - cz_abStart, gpuNow = pglGpuSeconds();
\t\t\t\tif(( frame & 7 ) > 2 ) { gpu[side] += gpuNow - gpuAt; whole[side] += now - wholeAt; }
\t\t\t\tgpuAt = gpuNow; wholeAt = now;
\t\t\t\tif( frame & 7 ) { sum[side] += spent; count[side]++; worst[side] = max( worst[side], spent ); }
\t\t\t\tif( !( ++frame & 7 )) { side ^= 1; Cvar_SetFloat( name, side ); }
\t\t\t\tif( count[1] == 200 )
\t\t\t\t{
\t\t\t\t\tCZDiag_Log( "phase=ab %s off_ms=%.2f on_ms=%.2f gpu_off=%.2f gpu_on=%.2f frame_off=%.1f frame_on=%.1f off_worst=%.1f on_worst=%.1f frames=%d", name, sum[0] * 1000 / count[0], sum[1] * 1000 / count[1], gpu[0] * 1400 / count[0], gpu[1] * 1400 / count[1], whole[0] * 1400 / count[0], whole[1] * 1400 / count[1], worst[0] * 1000, worst[1] * 1000, count[0] );
\t\t\t\t\tsum[0] = sum[1] = worst[0] = worst[1] = gpu[0] = gpu[1] = whole[0] = whole[1] = 0; count[0] = count[1] = 0;
\t\t\t\t}
\t\t\t}
\t\t}
''')
    # scan.on: the average drawing time of each view, entity time and object counts (see CZScan in fight-hook.cpp).
    a='\t\t{\n\t\t\tstatic int ab = -1,'; assert s.count(a)==1
    s=s.replace(a,'''\t\t{
\t\t\tstatic int scan = -1, count; static vec3_t at; static float yaw; static double sum, ents;
\t\t\textern double cz_abStart, cz_entTime; extern void CZDiag_Log( const char *format, ... );
\t\t\tif( scan < 0 ) { FILE *f = fopen( "sdmc:/3ds/cz3ds/shots/scan.on", "rb" ); scan = f != NULL; if( f ) fclose( f ); }
\t\t\tif( scan )
\t\t\t{
\t\t\t\tif( !VectorCompare( at, cl.refdef.simorg ) || yaw != cl.refdef.cl_viewangles[1] )
\t\t\t\t{
\t\t\t\t\tif( count > 4 ) CZDiag_Log( "phase=scan at=%.0f,%.0f,%.0f yaw=%.0f frames=%d draw_ms=%.2f entities_ms=%.2f solid=%d trans=%d", at[0], at[1], at[2], yaw, count - 2, sum * 1000 / ( count - 2 ), ents * 1000 / ( count - 2 ), tr.num_solid_entities, tr.num_trans_entities );
\t\t\t\t\tVectorCopy( cl.refdef.simorg, at ); yaw = cl.refdef.cl_viewangles[1]; sum = ents = 0; count = 0;
\t\t\t\t}
\t\t\t\telse if( ++count > 2 ) { sum += Sys_DoubleTime() - cz_abStart; ents += cz_entTime; }
\t\t\t}
\t\t}
'''+a)
    # ab.on holds the name of a setting: it is switched every eight frames and the drawing time of both sides is logged.
    s=s.replace('void V_RenderView( void )\n{\n','extern void CZDiag_Log( const char *format, ... );\ndouble cz_abStart, cz_entTime;\nvoid V_RenderView( void )\n{\n\tcz_abStart = Sys_DoubleTime();\n',1); assert 'cz_abStart = Sys' in s
    v.write_text(s,newline='\n')
    r=p/'Xash3DS/engine/client/gl_rmain.c'; t=r.read_text(encoding='latin1'); a='\t\tCZPerf_Draw( 1, Sys_DoubleTime() - start );\n'; assert t.count(a)==1
    t=t.replace(a,'\t\t{ extern double cz_entTime; cz_entTime = Sys_DoubleTime() - start; }\n'+a); r.write_text(t,encoding='latin1',newline='\n')
    b=p/'regamelite/dlls/multiplay_gamerules.cpp'; s=b.read_text(encoding='latin1')
    a='\tUTIL_SetOrigin(me->pev,eye); me->pev->velocity=g_vecZero;\n'; assert s.count(a)==1
    s=s.replace(a,'\t{ static int shot; static float next; if (!next) next=gpGlobals->time+3; if (shot<4 && gpGlobals->time>=next) { next=gpGlobals->time+1.5f; ++shot; extern char czCapturePath[96]; sprintf(czCapturePath,"sdmc:/3ds/cz3ds/shots/bench_%s-%d.raw",STRING(gpGlobals->mapname),shot); } }\n'+a)
    s=s.replace('extern "C" void CZDiag_Log(const char *format, ...);\n','extern "C" void CZDiag_Log(const char *format, ...);\nextern "C" { extern char czCapturePath[96]; }\n',1)
    s=s.replace(' extern char czCapturePath[96]; sprintf',' sprintf'); b.write_text(s,encoding='latin1',newline='\n')
b=p/'regamelite/dlls/bot/cs_bot.cpp'; s=b.read_text(encoding='latin1'); a='\t\t\tPrimaryAttack();\n'; assert s.count(a)==1
s=s.replace(a,'\t\t\tczWallShot[entindex()]=1;\n'+a).replace('void CCSBot::BotTouch(','int czWallShot[33];\nvoid CCSBot::BotTouch(',1); b.write_text(s,encoding='latin1',newline='\n')
# sight.on: every sight test is also answered the long way; "phase=sight" logs how often the two differ.
b=p/'regamelite/dlls/bot/cs_bot_vision.cpp'; s=b.read_text(encoding='latin1')
a='\tif (!CZ_WorldLineClear(&GetEyePosition().x, &pos->x))\n\t\treturn false;\n'; assert s.count(a)==1
s=s.replace(a,'''\tstatic int check=-1, tests, blocked, differ; static float next; if (check<0) { FILE *f=fopen("sdmc:/3ds/cz3ds/shots/sight.on","rb"); check=f!=NULL; if (f) fclose(f); }
\tif (check) { TraceResult full; UTIL_TraceLine(GetEyePosition(), *pos, ignore_monsters, ignore_glass, ENT(pev), &full); const bool open=CZ_WorldLineClear(&GetEyePosition().x, &pos->x); ++tests; if (!open) { ++blocked; if (full.flFraction==1.0f) ++differ; }
\t\tif (gpGlobals->time>next || gpGlobals->time<next-20) { next=gpGlobals->time+10; CZDiag_Log("phase=sight tests=%d blocked=%d differ=%d",tests,blocked,differ); } }
'''+a)
s=s.replace('extern "C" int CZ_WorldLineClear(','extern "C" void CZDiag_Log(const char *format, ...);\nextern "C" int CZ_WorldLineClear(',1); b.write_text(s,encoding='latin1',newline='\n')
