import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(process.argv[2]??'');
if(!root.startsWith(path.resolve('build')+path.sep)||!fs.existsSync(path.join(root,'preparation.json')))throw new Error('Pass an isolated prepared baseline under build/');
// Restore only the known configuration targets from pinned sources before applying edits.
const targets=["Xash3DS/engine/client/cl_parse.c","Xash3DS/engine/client/joyinput.c","Xash3DS/engine/common/launcher.c","picaGL/Makefile","Xash3DS/Makefile","Xash3DS/engine/common/host.c","Xash3DS/engine/common/network.c","Xash3DS/engine/common/system.c","Xash3DS/engine/common/soundlib/snd_mp3.c","Xash3DS/engine/common/soundlib/libmpg/libmpg.h","Xash3DS/engine/common/soundlib/libmpg/reader.c","Xash3DS/engine/client/gl_rmain.c","Xash3DS/engine/client/input.c","Xash3DS/engine/platform/ctr/in_ctr.c","Xash3DS/engine/platform/ctr/vid_ctr.c","Xash3DS/engine/client/cl_menu.c","Xash3DS/engine/client/gl_static.h","Xash3DS/engine/common/sys_con.c","Xash3DS/engine/server/sv_init.c","Xash3DS/engine/platform/ctr/snd_ctr.c"];
for(const file of targets){let original=fs.readFileSync(path.join('source',file),'utf8').replaceAll('\r\n','\n');if(file==='Xash3DS/engine/server/sv_init.c')original=original.replace('teamplay->modified','sv_teamplay->modified');fs.writeFileSync(path.join(root,file),original);}
function edit(file,changes){const full=path.join(root,file);let s=fs.readFileSync(full,'utf8').replaceAll('\r\n','\n');for(const [before,after]of changes){if(after&&s.includes(after))continue;if(s.includes(before)){if(s.split(before).length!==2)throw new Error('Ambiguous edit '+file+' context='+JSON.stringify(before));s=s.replace(before,after);}else if(!s.includes(after))throw new Error('Expected context missing '+file);}fs.writeFileSync(full,s);}
edit('picaGL/Makefile',[['-DARM11 -D_3DS','-D__3DS__']]);
edit('Xash3DS/Makefile',[[',--allow-multiple-definition','']]);
edit('Xash3DS/engine/common/host.c',[['#include <3ds.h>','#include <3ds.h>\n#include <GL/gl.h>\n#include <GL/picaGL.h>\n#include "platform/ctr/in_ctr.h"']]);
edit('Xash3DS/engine/common/network.c',[
 ['#include <3ds.h>','#include <3ds.h>\n#include <malloc.h>'],
 ['NET_SockadrToNetadr( &addr, from );','NET_SockadrToNetadr( (struct sockaddr *)&addr, from );'],
 ['va( "%s:%d", server->host, server->port ), &addr, true','va( "%s:%d", server->host, server->port ), (struct sockaddr *)&addr, true'],
 ['pConnect( curfile->socket, &addr, sizeof( struct sockaddr_in ) )','pConnect( curfile->socket, (struct sockaddr *)&addr, sizeof( struct sockaddr_in ) )'],
 ['free(SOC_buffer);\n\t\treturn -1;','free(SOC_buffer);\n\t\tSOC_buffer = NULL;\n\t\tSys_Error("socInit failed (0x%08x)\\n", (unsigned)res);\n\t\treturn;']
]);
edit('Xash3DS/engine/common/system.c',[[ '#include "common.h"', '#include "common.h"\n#ifdef _3DS\n#include "platform/ctr/dll_ctr.h"\n#endif' ]]);
{
 const p=path.join(root,'Xash3DS/engine/common/network.c');let s=fs.readFileSync(p,'utf8');
 s=s.replaceAll('struct sockaddr s;','struct sockaddr_in s = {0};');
 s=s.replace('struct sockaddr\taddr;','struct sockaddr_in\taddr = {0};');
 s=s.replaceAll('NET_StringToSockaddr( string, &s,','NET_StringToSockaddr( string, (struct sockaddr *)&s,');
 s=s.replaceAll('NET_SockadrToNetadr( &s, adr )','NET_SockadrToNetadr( (struct sockaddr *)&s, adr )');
 s=s.replace('NET_NetadrToSockadr( &to, &addr )','NET_NetadrToSockadr( &to, (struct sockaddr *)&addr )');
 s=s.replace('data, length, 0, &addr, sizeof(struct sockaddr_in)','data, length, 0, (struct sockaddr *)&addr, sizeof(struct sockaddr_in)');
 s=s.replace('Q_memset( &addr, 0, sizeof( struct sockaddr ) )','Q_memset( &addr, 0, sizeof( addr ) )');
 s=s.replace('Q_memset( s, 0, sizeof( *s ))','Q_memset( s, 0, sizeof( struct sockaddr_in ))');
 s=s.replace('Q_memset( sadr, 0, sizeof( *sadr ))','Q_memset( sadr, 0, sizeof( struct sockaddr_in ))');
 fs.writeFileSync(p,s);
}
fs.copyFileSync('native/baseline/mp3_callbacks.h',path.join(root,'Xash3DS/engine/common/soundlib/cz_mp3_callbacks.h'));
edit('Xash3DS/engine/common/soundlib/snd_mp3.c',[
 ['#include "libmpg/libmpg.h"','#include "libmpg/libmpg.h"\n#include "cz_mp3_callbacks.h"'],
 ['open_mpeg_stream( mpeg, file, FS_Read, FS_Seek, &sc )','open_mpeg_stream( mpeg, file, CZ_MpegRead, CZ_MpegSeek, &sc )']
]);
edit('Xash3DS/engine/common/soundlib/libmpg/libmpg.h',[
 ['#define LIBMPG_H','#define LIBMPG_H\n#include <sys/types.h>'],
 ['typedef long (*pfread)','typedef ssize_t (*pfread)']
]);
fs.copyFileSync('native/baseline/mp3_default_seek.h',path.join(root,'Xash3DS/engine/common/soundlib/libmpg/cz_mp3_default_seek.h'));
edit('Xash3DS/engine/common/soundlib/libmpg/reader.c',[
 ['#define READER_STREAM','#include "cz_mp3_default_seek.h"\n\n#define READER_STREAM'],
 ['fr->rdat.r_lseek : lseek','fr->rdat.r_lseek : CZ_MpegDefaultSeek']
]);
edit('Xash3DS/engine/client/gl_rmain.c',[[ '#include "common.h"', '#include "common.h"\n#include <GL/picaGL.h>' ]]);
edit('Xash3DS/engine/client/input.c',[[ '#include "common.h"', '#include "common.h"\n#include "platform/ctr/in_ctr.h"' ]]);
edit('Xash3DS/engine/platform/ctr/in_ctr.c',[
 ['#include <3ds.h>','#include <3ds.h>\n#include <math.h>'],
 ['uint16_t* overlay;','const uint8_t* overlay;']
]);
edit('Xash3DS/engine/platform/ctr/vid_ctr.c',[[ 'u8 isN3DS;', 'bool isN3DS = false;' ]]);
edit('Xash3DS/engine/client/cl_menu.c',[
 ['qboolean\t\tredraw = false;','qboolean\t\tredraw = false;\n\tlong logo_width = 0, logo_height = 0;'],
 ['&menu.logo_xres, &menu.logo_yres, &menu.logo_length','&logo_width, &logo_height, &menu.logo_length'],
 ['\t\tcin_time = 0.0f;\n\t\tlast_frame = -1;\n\t}', '\t\tmenu.logo_xres = (int)logo_width;\n\t\tmenu.logo_yres = (int)logo_height;\n\t\tcin_time = 0.0f;\n\t\tlast_frame = -1;\n\t}']
]);
{
 const p=path.join(root,'Xash3DS/engine/client/gl_rsurf.c');let s=fs.readFileSync(p,'utf8');
 s=s.replace(/(?<!\(const void \*\))offsetof\( vbovertex_t, (lm_tc|gl_tc|pos) \)/g,'(const void *)offsetof( vbovertex_t, $1 )');
 fs.writeFileSync(p,s);
}
edit('Xash3DS/engine/client/gl_static.h',[
 ['glGetCompressedTexImage( GLenum target, GLint lod, const GLvoid* data )','glGetCompressedTexImage( GLenum target, GLint lod, GLvoid* data )']
]);
for(const file of ['cs3ds_diag.c','cs3ds_diag.h'])fs.copyFileSync('native/baseline/'+file,path.join(root,'Xash3DS/engine/platform/ctr',file));
fs.writeFileSync(path.join(root,'Xash3DS/engine/platform/ctr/cz_build_id.h'),'#define CZ_ENGINE_BUILD_ID "baseline-0002"\n');
edit('Xash3DS/engine/common/host.c',[
 ['#include <GL/picaGL.h>','#include <GL/picaGL.h>\n#include "platform/ctr/cs3ds_diag.h"'],
 ['u32 __ctru_linear_heap_size = 12 * 1024 * 1024;','u32 __ctru_linear_heap_size = 0; // use SDK automatic heap split on New 3DS'],
 ['\tosSetSpeedupEnable(true);','\tif (!CZDiag_Begin()) return 1;\n\tCZDiag_Log("phase=graphics_begin");\n\tosSetSpeedupEnable(true);'],
 ['\tgfxSwapBuffersGpu();','\tgfxSwapBuffersGpu();\n\tCZDiag_GraphicsReady();'],
 ['\tromfsInit();','\tCZDiag_Log("phase=assets_on_sd");'],
 ['\tpglInit();','\tCZDiag_Log("phase=pica_begin");\n\tpglInit();\n\tCZDiag_PicaReady();'],
 ['\tctr_installdll_mainui( );','\tCZDiag_Log("register=menu result=%d", ctr_installdll_mainui());'],
 ['\tctr_installdll_server( );','\tCZDiag_Log("register=server result=%d", ctr_installdll_server());'],
 ['\tctr_installdll_client( );','\tCZDiag_Log("register=client result=%d", ctr_installdll_client());'],
 ['Q_strncpy( host.rodir, "romfs:/", sizeof( host.rodir ) );','host.rodir[0] = 0; // this baseline uses only isolated SD assets'],
 ['\tHost_InitCommon( argc, argv, progname, bChangeGame );','\tCZDiag_Log("phase=common_begin");\n\tHost_InitCommon( argc, argv, progname, bChangeGame );\n\tCZDiag_Log("phase=common_ready");'],
 ['\tNET_Init();','\tCZDiag_Log("phase=network_begin");\n\tNET_Init();\n\tCZDiag_Log("phase=network_ready");'],
 ['\tSV_Init();\n\tCL_Init();','\tCZDiag_Log("phase=server_begin");\n\tSV_Init();\n\tCZDiag_Log("phase=client_begin");\n\tCL_Init();\n\tCZDiag_Log("phase=client_ready");'],
 ['\tHost_FrameLoop();\n\n\t// never reached','\tCZDiag_Log("phase=frame_loop_begin");\n\tHost_FrameLoop();\n\n\t// never reached'],
 ['\taptMainLoop();','\tif (!aptMainLoop()) Sys_Quit();'],
 ['\tHost_Frame( newtime - oldtime );','\tHost_Frame( newtime - oldtime );\n#ifdef _3DS\n\tCZDiag_Tick(host.framecount);\n#endif'],
 ['"fps_max", "60"','"fps_max", "30"']
]);
edit('Xash3DS/engine/common/system.c',[
 ['#include "platform/ctr/dll_ctr.h"','#include "platform/ctr/dll_ctr.h"\n#include "platform/ctr/cs3ds_diag.h"'],
 ['\tSV_SysError( text );','\tCZDiag_Log("phase=fatal_error text=%s",text);\n\tSV_SysError( text );'],
 ['\tHost_Shutdown();','\tCZDiag_Log("phase=shutdown_begin");\n\tHost_Shutdown();\n\tCZDiag_End(error_on_exit || host.crashed);']
]);
edit('Xash3DS/engine/common/sys_con.c',[
 ['#include "common.h"','#include "common.h"\n#include "platform/ctr/cs3ds_diag.h"'],
 ['Q_strncpy( s_ld.log_path, "engine.log", sizeof( s_ld.log_path ));','Q_strncpy( s_ld.log_path, CZDiag_ConsolePath(), sizeof( s_ld.log_path ));']
]);
edit('Xash3DS/engine/server/sv_init.c',[
 ['#include "common.h"','#include "common.h"\n#include "platform/ctr/cs3ds_diag.h"'],
 ['\tint\ti, current_skill;','\tCZDiag_Log("phase=map_begin map=%s",mapname);\n\tint\ti, current_skill;']
]);
edit('Xash3DS/engine/platform/ctr/snd_ctr.c',[
 ['#include "sound.h"','#include "sound.h"\n#include "cs3ds_diag.h"'],
 ['  \tif(ndspInit() != 0)\n    \treturn false;','\tResult result=ndspInit();\n\tCZDiag_Log("phase=audio_init result=0x%08lx",(unsigned long)(u32)result);\n\tif(R_FAILED(result)) return false;'],
 ['    audio_buffer = linearAlloc(BUFFER_SIZE);','    audio_buffer = linearAlloc(BUFFER_SIZE);\n    if (!audio_buffer) { CZDiag_Log("phase=audio_alloc_failed"); ndspExit(); return false; }\n    memset(audio_buffer,0,BUFFER_SIZE);']
]);
edit('Xash3DS/engine/common/launcher.c',[
 ['\tchar gamedir_buf[32] = "";','\t#ifdef _3DS\n\tchar *baseline_args[] = {"cs3ds","-log","-dev","2","+map","c1a0",NULL};\n\targc = sizeof(baseline_args)/sizeof(baseline_args[0])-1;\n\targv = baseline_args;\n\t#endif\n\tchar gamedir_buf[32] = "";']
]);
edit('Xash3DS/engine/client/joyinput.c',[[ 'i < sizeof(bind)', 'i < MAX_AXES' ]]);
edit('Xash3DS/engine/client/input.c',[
 ['Joy_FinalizeMove( &forward, &side, &dyaw, &dpitch )','Joy_FinalizeMove( &forward, &side, &dpitch, &dyaw )'],
 ['Joy_FinalizeMove( &forward, &side, &yaw, &pitch )','Joy_FinalizeMove( &forward, &side, &pitch, &yaw )']
]);
if(!fs.existsSync(path.join(root,'hlsdk_server')))fs.cpSync(path.join(root,'hlsdk_3ds'),path.join(root,'hlsdk_server'),{recursive:true,filter:p=>! /\.(o|a|d)$/.test(p)});
const maps=JSON.parse(fs.readFileSync('native/baseline/symbol-renames.json','utf8'));
fs.mkdirSync(path.join(root,'symbol-maps'),{recursive:true});
for(const [lib,names]of Object.entries(maps))fs.writeFileSync(path.join(root,'symbol-maps',lib+'.txt'),names.map(n=>n+' cz_'+lib+'_'+n).join('\n')+'\n');
edit('Xash3DS/engine/client/cl_parse.c',[[
 'if( !ent )\n\t\tHost_Error( "CL_ParseBaseline: got invalid entity");',
 'if( !ent )\n\t{\n\t\tHost_Error( "CL_ParseBaseline: got invalid entity");\n\t\treturn;\n\t}'
]]);
console.log('Applied verified declarations/socket casts and strict linking to '+root);

{const p=path.join(root,'Xash3DS/engine/common/host.c');fs.writeFileSync(p,fs.readFileSync(p,'utf8').replaceAll('sdmc:/xash3d','sdmc:/3ds/cs3ds/runtime'));}
