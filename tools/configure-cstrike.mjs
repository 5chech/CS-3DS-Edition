import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(process.argv[2]??'');
if(!root.startsWith(path.resolve('build')+path.sep)||!fs.existsSync(path.join(root,'cstrike-preparation.json')))throw Error('Prepared CS candidate required');
const {restoreLan} = await import('./configure-lan.mjs'); restoreLan(root);
const inputConfigured = fs.readFileSync(path.join(root,"Xash3DS/engine/platform/ctr/in_ctr.c"),"utf8").includes("cz_input.inc");
// An edit that only removes text leaves a result that was already there, so the old text decides.
function edit(p,before,after){if(p==="Xash3DS/engine/platform/ctr/in_ctr.c" && inputConfigured)return;const file=path.join(root,p);let s=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');if(s.includes(after)&&!(before.includes(after)&&s.includes(before)))return;if(s.split(before).length!==2)throw Error('Unexpected source context '+p);fs.writeFileSync(file,s.replace(before,after));}
// The update checker uses the devkitPro curl and Mbed TLS ports.
edit('Xash3DS/Makefile','-lclient -lserver -lctru','-lclient -lserver -lcurl -lmbedtls -lmbedx509 -lmbedcrypto -lz -lctru');
edit('Xash3DS/Makefile','$(CTRULIB) $(DEVKITPRO)/portlibs/3ds','$(CTRULIB) $(CZ_HTTPS_PORTLIBS) $(DEVKITPRO)/portlibs/3ds');
// Count file time during map loads (cz_memory_diag.c).
edit('Xash3DS/Makefile','-specs=3dsx.specs -g $(ARCH)','-specs=3dsx.specs -g $(ARCH) -Wl,--wrap=_open_r,--wrap=_read_r,--wrap=_close_r');
// Engine pfnGetPlayerInfo clears sizeof(engine hud_player_info_t) even on a missing player.
edit('csclient/engine/cdll_int.h','short bottomcolor;','short bottomcolor;\n\tuint64_t m_nSteamID;');
edit('csclient/common/entity_state.h','weapondata[ 32 ]','weapondata[ 64 ]');
// Use the already verified newer-GCC client-only beam accessors, matching effects.h.
edit('csclient/cl_dll/cs_wpn/cs_weapons.cpp','#include "monsters.h"','#include "monsters.h"\n#include "effects.h"\nconst Vector &CBeam::GetStartPos(void) { return pev->origin; }\nconst Vector &CBeam::GetEndPos(void) { return pev->angles; }');
// GoldSrc/Xash C callback passes two float pointers, not C++ Vector values.
for(const file of ['engine/eiface.h','dlls/client.h','dlls/client.cpp'])
 edit('regamelite/'+file,'Vector player_mins, Vector player_maxs','float *player_mins, float *player_maxs');
edit('regamelite/dlls/client.cpp','baseline->mins = player_mins;','baseline->mins = Vector(player_mins);');
edit('regamelite/dlls/client.cpp','baseline->maxs = player_maxs;','baseline->maxs = Vector(player_maxs);');
console.log('Configured reviewed CS ABI corrections');

edit('Xash3DS/engine/common/launcher.c','{"cs3ds","-log","-dev","2","+map","c1a0",NULL}','{"cs3ds","-game","cstrike","-noip","-log","-dev","2","+_vgui_menus","0","+deathmatch","1","+coop","0","+maxplayers","2","+menu_main",NULL}');
edit('Xash3DS/engine/platform/ctr/cz_build_id.h','baseline-0002','cs-0026');
// Steam supplies loose files. Keep packed installs and validate the base PAK when present.
const startupDiag = 'Xash3DS/engine/platform/ctr/cs3ds_diag.c';
const baselineRequired = 'const char *required[]={"liblist.gam","pak0.pak","extras.pak","halflife.wad","gfx.wad"};';
const oldCsRequired = 'const char *required[]={"../cstrike/liblist.gam","../cstrike/pak0.pak","../cstrike/cs3ds.cfg","liblist.gam","pak0.pak","extras.pak","halflife.wad","gfx.wad"};';
const steamRequired = `bool cstrikePacked=readable(CZ_RUNTIME_ROOT "/cstrike/pak0.pak");
    bool valvePacked=readable(CZ_RUNTIME_ROOT "/valve/pak0.pak");
    const char *required[]={"../cstrike/liblist.gam","liblist.gam","halflife.wad","gfx.wad",
        cstrikePacked ? "../cstrike/pak0.pak" : "../cstrike/delta.lst",
        cstrikePacked ? "../cstrike/liblist.gam" : "../cstrike/models/v_knife.mdl",
        valvePacked ? "pak0.pak" : "models/player.mdl"};`;
if (fs.readFileSync(path.join(root,startupDiag),'utf8').includes(oldCsRequired))
    edit(startupDiag,oldCsRequired,steamRequired);
else
    edit(startupDiag,baselineRequired,steamRequired);
edit(startupDiag,'    {\n        const char *pak=CZ_RUNTIME_ROOT "/valve/pak0.pak";',
    '    if (valvePacked) {\n        const char *pak=CZ_RUNTIME_ROOT "/valve/pak0.pak";');
edit(startupDiag,'static FILE *phase_log;', 'static bool looseSteamData;\nint CZDiag_UsesLooseSteamData(void) { return looseSteamData; }\nstatic FILE *phase_log;');
edit(startupDiag,'    CZDiag_Log("phase=preflight_pass");',
    '    looseSteamData=!cstrikePacked || !valvePacked;\n    CZDiag_Log("phase=preflight_pass loose_steam_data=%d",looseSteamData);');
edit('Xash3DS/mainui_3ds/BaseMenu.cpp','void UI_Precache( void )\n{',
    'extern "C" int CZDiag_UsesLooseSteamData(void);\n\nvoid UI_Precache( void )\n{\n\t// Steam installs may lack legacy artwork. Resolve it only when needed.\n\tif( CZDiag_UsesLooseSteamData() ) return;');

// Filter absent loose files before asking the 3DS SD service to open them.
const gameFilesystem = 'Xash3DS/engine/common/filesystem.c';
fs.copyFileSync('native/cstrike/cz_loose_lookup.inc',path.join(root,'Xash3DS/engine/platform/ctr/cz_loose_lookup.inc'));
edit(gameFilesystem,'void FS_ClearSearchPath( void )\n{',
    '#include "platform/ctr/cz_loose_lookup.inc"\n\nvoid FS_ClearSearchPath( void )\n{\n\tCZLoose_Clear();');
if (!fs.readFileSync(path.join(root,gameFilesystem),'utf8').includes('if( looseHandle )'))
    edit(gameFilesystem,'Q_sprintf( netpath, "%s%s", search->filename, name );\n\t\t\tif( FS_SysFileExists',
    'Q_sprintf( netpath, "%s%s", search->filename, name );\n\t\t\tif( !CZLoose_MayExist( netpath ) ) continue;\n\t\t\tif( FS_SysFileExists');
edit(gameFilesystem,'FS_CreatePath( real_path );// Create directories up to the file',
    'CZLoose_Forget( real_path );\n\t\tFS_CreatePath( real_path );// Create directories up to the file');
edit(gameFilesystem,'iRet = rename( oldpath, newpath );',
    'iRet = rename( oldpath, newpath );\n\tif( iRet == 0 )\n\t{\n\t\tCZLoose_Forget( oldpath );\n\t\tCZLoose_Forget( newpath );\n\t}');
edit(gameFilesystem,'iRet = remove( real_path );',
    'iRet = remove( real_path );\n\tif( iRet == 0 ) CZLoose_Forget( real_path );');

// A loose read can keep the descriptor returned by the search itself.
// File timestamps still use the separate FS_FileTime API when requested.
edit(gameFilesystem,'static file_t* FS_SysOpen( const char* filepath, const char* mode )',
    'static file_t* FS_SysOpenWithHandle( const char* filepath, const char* mode, int handle )');
edit(gameFilesystem,'\tfile->filetime = FS_SysFileTime( filepath );','\t// Query timestamps through FS_FileTime only when needed.');
edit(gameFilesystem,'file->handle = open( filepath, mod|opt, 0666 );',
    'file->handle = handle >= 0 ? handle : open( filepath, mod|opt, 0666 );');
edit(gameFilesystem,'MsgDev( D_ERROR, "FS_SysOpen: Cannot lseek file: %s\\n", strerror(errno));\n\t\treturn NULL;',
    'MsgDev( D_ERROR, "FS_SysOpen: Cannot lseek file: %s\\n", strerror(errno));\n\t\tclose( file->handle );\n\t\tMem_Free( file );\n\t\treturn NULL;');
edit(gameFilesystem,'\n\treturn file;\n}\n\n\n/*\n===========\nFS_OpenPackedFile',
    '\n\treturn file;\n}\n\nstatic file_t *FS_SysOpen( const char *path, const char *mode )\n{\n\treturn FS_SysOpenWithHandle( path, mode, -1 );\n}\n\n/*\n===========\nFS_OpenPackedFile');
edit(gameFilesystem,'searchpath_t *FS_FindFile( const char *name, int* index, qboolean gamedironly )',
    'static searchpath_t *FS_FindFileInternal( const char *name, int *index, qboolean gamedironly, int *looseHandle )');
edit(gameFilesystem,'if( !CZLoose_MayExist( netpath ) ) continue;\n\t\t\tif( FS_SysFileExists',
    'if( !CZLoose_MayExist( netpath ) ) continue;\n\t\t\tif( looseHandle )\n\t\t\t{\n\t\t\t\t*looseHandle = open( netpath, O_RDONLY|O_BINARY );\n\t\t\t\tif( *looseHandle < 0 ) continue;\n\t\t\t\tif( index ) *index = -1;\n\t\t\t\treturn search;\n\t\t\t}\n\t\t\tif( FS_SysFileExists');
edit(gameFilesystem,'searchpath_t *FS_GetSearchPaths()\n{',
    'searchpath_t *FS_FindFile( const char *name, int *index, qboolean gamedironly )\n{\n\treturn FS_FindFileInternal( name, index, gamedironly, NULL );\n}\n\nsearchpath_t *FS_GetSearchPaths()\n{');
edit(gameFilesystem,'search = FS_FindFile( filename, &pack_ind, gamedironly );\n\n\t// not found?',
    'int looseHandle = -1;\n\tsearch = FS_FindFileInternal( filename, &pack_ind, gamedironly,\n\t\tCZDiag_UsesLooseSteamData() && !Q_strcmp( mode, "rb" ) ? &looseHandle : NULL );\n\n\t// not found?');
edit(gameFilesystem,'return FS_SysOpen( path, mode );','return FS_SysOpenWithHandle( path, mode, looseHandle );');

const mapSoundSource = 'Xash3DS/engine/client/s_load.c';
if (!fs.readFileSync(path.join(root,mapSoundSource),'utf8').includes('deferred=%u')) {
edit(mapSoundSource,'void S_EndRegistration( void )\n{',
    'void S_EndRegistration( void )\n{\n\tdouble start = Sys_DoubleTime();\n\tunsigned samples = 0;');
edit(mapSoundSource,'\t\tS_LoadSound( sfx );\n\t}\n\ts_registering = false;',
    '\t\tif( !sfx->cache ) ++samples;\n\t\tS_LoadSound( sfx );\n\t}\n\tCZDiag_Log( "phase=map_audio_registration samples=%u ms=%.0f", samples, (Sys_DoubleTime()-start)*1000.0 );\n\ts_registering = false;');
}

// Routine asset detail is buffered until the next phase/error marker.
edit(startupDiag,"    fputc('\\n', phase_log);\n    fflush(phase_log);",
    "    fputc('\\n', phase_log);\n    if (strncmp(format,\"phase=studio_header \",20) &&\n        strncmp(format,\"phase=brush_texture \",20) &&\n        strncmp(format,\"phase=memory event=studio_begin \",32))\n        fflush(phase_log);");
edit(mapSoundSource,'\tunsigned samples = 0;', '\tunsigned samples = 0, deferred = 0;');
edit(mapSoundSource,'\t\tif( !sfx->cache ) ++samples;',
    '\t\t// Dialogue can load on first use. Keep weapon and movement samples ready.\n\t\tif( !sfx->cache && CZDiag_UsesLooseSteamData() &&\n\t\t\t(!Q_strnicmp( sfx->name, "radio/", 6 ) || !Q_strnicmp( sfx->name, "hostage/", 8 ) ||\n\t\t\t !Q_strnicmp( sfx->name, "bot/", 4 )) )\n\t\t{\n\t\t\t++deferred;\n\t\t\tcontinue;\n\t\t}\n\t\tif( !sfx->cache ) ++samples;');
edit(mapSoundSource,'phase=map_audio_registration samples=%u ms=%.0f", samples,',
    'phase=map_audio_registration samples=%u deferred=%u ms=%.0f", samples, deferred,');
edit('Xash3DS/engine/client/cl_main.c','\tR_NewMap(); // tell the render about new map',
    '\tCZDiag_Log("phase=map_graphics_world_begin");\n\tR_NewMap(); // tell the render about new map');
edit('Xash3DS/engine/client/cl_main.c','\tclgame.dllFuncs.pfnVidInit();\n\n\t// release unused SpriteTextures',
    '\tclgame.dllFuncs.pfnVidInit();\n\tCZDiag_Log("phase=map_graphics_world_ready");\n\n\t// release unused SpriteTextures');


// Experimental audio cache is generated outside runtime and mounted only for CS.
for (const name of ['cz_pack_build.inc','cz_model_cache.inc','cz_model_cache_files.inc'])
    fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
fs.copyFileSync('native/cstrike/cz_audio_cache.inc',path.join(root,'Xash3DS/engine/platform/ctr/cz_audio_cache.inc'));
edit(startupDiag, 'int CZDiag_Begin(void)',
    '#include <dirent.h>\n#include <strings.h>\n#include "cz_touch_ui.h"\n#include "cz_audio_cache.inc"\n#include "cz_model_cache.inc"\n\nint CZDiag_Begin(void)');
edit(gameFilesystem,'\tFS_AddGameHierarchy( GI->gamefolder, FS_GAMEDIR_PATH );',
    '\tFS_AddGameHierarchy( GI->gamefolder, FS_GAMEDIR_PATH );\n\tif( !Q_stricmp(GI->gamefolder, "cstrike") )\n\t{\n\t\textern const char *CZAudioCache_Path(void);\n\t\tconst char *cache=CZAudioCache_Path();\n\t\tif( cache ) FS_AddPack_Fullpath(cache,NULL,false,FS_NOWRITE_PATH|FS_GAMEDIR_PATH);\n\t}');

edit('csclient/cl_dll/cdll_int.cpp','gEngfuncs = *pEnginefuncs;','gEngfuncs = *pEnginefuncs;\n\tCZDiag_Log("phase=cs_client_initialize interface=%d",iVersion);');
edit('regamelite/dlls/game.cpp','g_bIsCzeroGame = UTIL_IsGame("czero");','CZDiag_Log("phase=cs_server_initialize");\n\tg_bIsCzeroGame = UTIL_IsGame("czero");');

// CS-only memory investigation. Preserve the tested Half-Life allocator profile.
for(const name of ['cz_memory_diag.c','cz_memory_diag.h'])fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
edit('Xash3DS/engine/common/host.c','u32 __ctru_linear_heap_size = 0;','u32 __ctru_linear_heap_size = 28 * 1024 * 1024;');
edit('Xash3DS/engine/common/host.c','#include "platform/ctr/cs3ds_diag.h"','#include "platform/ctr/cs3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/common/host.c','CZDiag_Log("phase=common_ready");','CZDiag_Log("phase=common_ready");\n\tCZMem_Snapshot("common_ready",NULL,0);');
edit('Xash3DS/engine/server/sv_init.c','#include "platform/ctr/cs3ds_diag.h"','#include "platform/ctr/cs3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit("Xash3DS/engine/server/sv_init.c", "CZDiag_Log(\"phase=map_begin map=%s\",mapname);", "CZDiag_Log(\"phase=map_begin map=%s\",mapname);\n\tCZUI_Loading(va(\"Loading map %.48s\", mapname));\n\tCZMem_Snapshot(\"map_begin\",mapname,0);\n\tCZIO_Begin();\n\tCZDiag_Log( \"phase=cs_bindings t1=%s t4=%s vgui=%.0f\",\n\t\tKey_GetBinding( K_AUX17 ) ? Key_GetBinding( K_AUX17 ) : \"-\",\n\t\tKey_GetBinding( K_AUX20 ) ? Key_GetBinding( K_AUX20 ) : \"-\", Cvar_VariableValue( \"_vgui_menus\" ) );");
edit('Xash3DS/engine/client/gl_studio.c','#include "common.h"','#include "common.h"\n#include "platform/ctr/cs3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/client/gl_studio.c','if( loaded ) *loaded = false;',
 'if( loaded ) *loaded = false;\n\tstatic unsigned diagnostic_models;\n\tif(buffer && diagnostic_models++ < 256) {\n\t\tconst studiohdr_t *disk=(const studiohdr_t *)buffer;\n\t\tCZDiag_Log("phase=studio_header model=%s length=%d cache_offset=%d textures=%d",mod->name,disk->length,disk->texturedataindex,disk->numtextures);\n\t\tCZMem_Snapshot("studio_begin",mod->name,disk->texturedataindex>0?(size_t)disk->texturedataindex:(size_t)disk->length);\n\t}');
edit('Xash3DS/engine/common/zone.c','#include "common.h"','#include "common.h"\n#include "platform/ctr/cs3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
const zone=path.join(root,'Xash3DS/engine/common/zone.c');
let z=fs.readFileSync(zone,'utf8');
if(!z.includes('static void CZMem_PoolFailure')) {
 const helper=`static void CZMem_PoolFailure(mempool_t *pool,size_t requested,const char *file,int line)
{
    CZDiag_Log("phase=allocation_failed pool=%s request=%lu file=%s line=%d counters_include_pending=1",pool->name,(unsigned long)requested,file,line);
    CZMem_Snapshot("allocation_failed",pool->name,requested);
    // Fixed stack storage; do not allocate memory while reporting allocation failure.
    mempool_t *largest[12]={0}; unsigned scanned=0;
    for(mempool_t *p=poolchain;p && scanned++<4096;p=p->next) {
        if(p->sentinel1!=MEMHEADER_SENTINEL1) break;
        for(unsigned i=0;i<12;i++)if(!largest[i]||p->realsize>largest[i]->realsize) {
            for(unsigned j=11;j>i;j--)largest[j]=largest[j-1];
            largest[i]=p;break;
        }
    }
    for(unsigned i=0;i<12 && largest[i];i++)CZDiag_Log("phase=pool_usage rank=%u name=%s payload=%lu real=%lu",i,largest[i]->name,(unsigned long)largest[i]->totalsize,(unsigned long)largest[i]->realsize);
}

`;
 z=z.replace('void *_Mem_Alloc(',helper+'void *_Mem_Alloc(');
 for(const variable of ['clump','mem']) {
  const before='if( '+variable+' == NULL ) Sys_Error( "Mem_Alloc: out of memory (alloc at %s:%i)\\n", filename, fileline );';
  const after='if( '+variable+' == NULL ) { CZMem_PoolFailure(pool,size,filename,fileline); Sys_Error( "Mem_Alloc: out of memory (alloc at %s:%i)\\n", filename, fileline ); }';
  if(!z.includes(before))throw Error('Missing allocator failure context '+variable);z=z.replace(before,after);
 }
 fs.writeFileSync(zone,z);
}
// picaGL cannot dereference a failed texture allocation after a heap rebalance.
const tex=path.join(root,'picaGL/source/texture.c');
let t=fs.readFileSync(tex,'utf8').replaceAll('\r\n','\n');
if(!t.includes('CZMem_GpuFailure')) {
 t='#include <stddef.h>\nextern void CZMem_GpuFailure(size_t bytes,const char *stage) __attribute__((noreturn));\n'+t;
 const before='if(!ret)\n\t\tret = linearAlloc(size);';
 if(!t.includes(before))throw Error('Missing PICA allocator context');
 t=t.replace(before,before+'\n\tif(!ret) CZMem_GpuFailure(size,"pica_texture");');
 t=t.replace('if(!tiled_output)\n\t\t\treturn;','if(!tiled_output)\n\t\t\tCZMem_GpuFailure(texture->width * texture->height * texture->bpp,"pica_tile");');
 fs.writeFileSync(tex,t);
}

edit('Xash3DS/engine/common/host.c','28 * 1024 * 1024; // use SDK automatic heap split on New 3DS','28 * 1024 * 1024; // CS offline profile: 28 MiB for GPU allocations');

// The local server advertises GI->max_edicts. Reserve its client array before
// map precaching fragments the ordinary heap. The engine still owns the pool.
const game = 'Xash3DS/engine/client/cl_game.c';
edit('Xash3DS/engine/client/client.h', '\tcl_entity_t          *entities;', [
    '\tcl_entity_t          *entityReserve;             // owned by clgame.mempool across maps',
    '\tint                  entityReserveCount;',
    '\tcl_entity_t          *entities;'
].join('\n'));
edit(game, '#include "client.h"', '#include "client.h"\n#include "platform/ctr/cs3ds_diag.h"');
edit(game, 'clgame.maxRemapInfos = 0; // will be alloc on first call CL_InitEdicts();', `clgame.entityReserveCount = GI->max_edicts;
\tclgame.entityReserve = Mem_Alloc( clgame.mempool, sizeof( cl_entity_t ) * clgame.entityReserveCount );
\tCZDiag_Log( "phase=client_entities_reserved count=%d bytes=%lu", clgame.entityReserveCount,
\t\t(unsigned long)( sizeof( cl_entity_t ) * clgame.entityReserveCount ) );

\tclgame.maxRemapInfos = 0; // will be alloc on first call CL_InitEdicts();`);
edit(game, '\tclgame.entities = Mem_Alloc( clgame.mempool, sizeof( cl_entity_t ) * clgame.maxEntities );', `\tsize_t entityBytes = sizeof( cl_entity_t ) * clgame.maxEntities;
\tif( clgame.entityReserve && clgame.maxEntities <= clgame.entityReserveCount )
\t{
\t\tclgame.entities = clgame.entityReserve;
\t\tQ_memset( clgame.entities, 0, entityBytes );
\t}
\telse
\t{
\t\t// A server or demo can advertise a larger array than the local game.
\t\tZ_Free( clgame.entityReserve );
\t\tclgame.entityReserve = NULL;
\t\tclgame.entityReserveCount = 0;
\t\tclgame.entities = Mem_Alloc( clgame.mempool, entityBytes );
\t}`);
edit(game, '\tZ_Free( clgame.entities );', '\tif( clgame.entities != clgame.entityReserve )\n\t\tZ_Free( clgame.entities );');
edit(game, '\n}\n\nvoid CL_FreeEdicts( void )', `
\tif( clgame.maxEntities > 2 )
\t\tCZDiag_Log( "phase=client_entities_ready count=%d reserved=%d", clgame.maxEntities,
\t\t\tclgame.entities == clgame.entityReserve );
}

void CL_FreeEdicts( void )`);

const common = 'Xash3DS/engine/common/common.c';
const fsSource = 'Xash3DS/engine/common/filesystem.c';
const localize = 'Xash3DS/mainui_3ds/MenuStrings.cpp';
edit(fsSource, '#include "common.h"', '#include "common.h"\n#include <limits.h>\n#include "platform/ctr/cz_memory_diag.h"');
const loader = fs.readFileSync('native/cstrike/cz_dll_file.inc', 'utf8').trimEnd();
edit(fsSource, 'byte *FS_LoadFile( const char *path,', loader + '\n\nbyte *FS_LoadFile( const char *path,');
edit('Xash3DS/engine/common/common.h', 'byte* COM_LoadFileForMe(', 'byte *FS_LoadDLLFile( const char *path, int *pLength );\nbyte* COM_LoadFileForMe(');

const copyFile = `pfile = FS_LoadFile( name, &iLength, false );
	if( pLength ) *pLength = iLength;

	if( pfile )
	{
		file = malloc( iLength + 1 );
		Q_memcpy( file, pfile, iLength );
		file[iLength] = '\\0';
		Mem_Free( pfile );
		pfile = file;
	}

	return pfile;`;
const oldLocals = 'string\tname;\n\tbyte\t*file, *pfile;\n\tfs_offset_t\tiLength;';
const normalizePath = `if( !filename || !*filename )
	{
		if( pLength ) *pLength = 0;
		return NULL;
	}

	Q_strncpy( name, filename, sizeof( name ));
	COM_FixSlashes( name );`;
edit(common, oldLocals + '\n\n\t' + normalizePath + '\n\n\t' + copyFile,
    'string\tname;\n\n\t' + normalizePath + '\n\n\treturn FS_LoadDLLFile( name, pLength );');
edit(common, oldLocals + '\n\n\tASSERT( usehunk == 5 );\n\n\t' + normalizePath + '\n\n\t' + copyFile,
    'ASSERT( usehunk == 5 );\n\treturn COM_LoadFileForMe( filename, pLength );');

// Strip the UTF-16LE BOM in the owned buffer. Moving the payload down by two
// bytes leaves an aligned, in-bounds terminator even without a NUL on disk.
edit(localize, `int ansiLength = unicodeLength + 1;
		char *afile = new char[ansiLength]; // save original pointer, so we can free it later
		uchar16 *autf16 = new uchar16[unicodeLength/2 + 1];`, `if( unicodeLength < 4 || ( unicodeLength & 1 ) ||
			(unsigned char)pFileBuf[0] != 0xff || (unsigned char)pFileBuf[1] != 0xfe )
		{
			Con_Printf( "Invalid UTF-16LE dictionary %s\\n", filename );
			EngFuncs::COM_FreeFile( pFileBuf );
			return;
		}
		uchar16 *autf16 = (uchar16 *)pFileBuf;
		memmove( pFileBuf, pFileBuf + 2, unicodeLength - 2 );
		autf16[unicodeLength / 2 - 1] = 0;

		// Each surrogate pair uses four bytes and fits in the six budgeted here.
		size_t capacity = 1;
		for( const uchar16 *unit = autf16; *unit; ++unit )
			capacity += 1 + ( *unit > 0x7f ) + ( *unit > 0x7ff );
		char *afile = capacity <= INT_MAX ? (char *)malloc( capacity ) : NULL;
		if( !afile )
		{
			Con_Printf( "Could not allocate %lu bytes for dictionary %s\\n", (unsigned long)capacity, filename );
			EngFuncs::COM_FreeFile( pFileBuf );
			return;
		}
		int ansiLength = (int)capacity;`);
edit(localize, '#include <ctype.h>', '#include <ctype.h>\n#include <limits.h>\n#include <stdlib.h>');
edit(localize, `memcpy( autf16, pFileBuf + 2, unicodeLength - 1 );
		autf16[unicodeLength/2-1] = 0; //null terminator

		Q_UTF16ToUTF8( autf16, afile, ansiLength, STRINGCONVERT_ASSERT_REPLACE );`,
    'afile[0] = 0;\n\t\tQ_UTF16ToUTF8( autf16, afile, ansiLength, STRINGCONVERT_ASSERT_REPLACE );\n\t\tEngFuncs::COM_FreeFile( pFileBuf );');
edit(localize, 'delete[] afile;\n\t\tdelete[] autf16;\n\n\t\tEngFuncs::COM_FreeFile( pFileBuf );', 'free( afile );');

const tgaSource = 'Xash3DS/engine/common/imagelib/img_tga.c';
edit(tgaSource, '#include "imagelib.h"', '#include "imagelib.h"\n#include "platform/ctr/cz_memory_diag.h"\n#include "platform/ctr/cs3ds_diag.h"');
edit(tgaSource, 'targa_rgba = image.rgba = Mem_Alloc( host.imagepool, image.size );',
    `static unsigned tgaReports;
	if( tgaReports++ < 12 )
		CZDiag_Log( "phase=tga_decode name=%.96s width=%d height=%d bytes=%lu", name, columns, rows, (unsigned long)image.size );
	targa_rgba = image.rgba = CZMem_AllocIndexed( host.imagepool, image.size, __FILE__, __LINE__ );`);

const zoneSource = 'Xash3DS/engine/common/zone.c';
const imageSource = 'Xash3DS/engine/common/imagelib/img_utils.c';
edit(imageSource, '#include "imagelib.h"', '#include "imagelib.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit(imageSource, '// reallocate image buffer\n\timage.rgba = Mem_Alloc( host.imagepool, image.size );',
    '// Keep the staging buffer in the image pool until its owner releases it.\n\timage.rgba = CZMem_AllocIndexed( host.imagepool, image.size, __FILE__, __LINE__ );');
edit(imageSource, 'Mem_FreePool( &host.imagepool );', 'Mem_FreePool( &host.imagepool );\n\tCZMem_EndIndexed();');
edit(zoneSource, '#include "platform/ctr/cz_memory_diag.h"', '#include "platform/ctr/cz_memory_diag.h"\n#include <3ds.h>');
const signature = 'void *_Mem_Alloc( byte *poolptr, size_t size, const char *filename, int fileline )';
const internal = 'static void *Mem_AllocInternal( byte *poolptr, size_t size, const char *filename, int fileline, cz_alloc_t use )';
edit(zoneSource, signature + '\n{', `typedef enum { CZ_ALLOC_NORMAL, CZ_ALLOC_INDEXED, CZ_ALLOC_MODEL_INPUT, CZ_ALLOC_FILE_INPUT } cz_alloc_t;
static void *modelInput;
static void *fileSlot;
static qboolean fileSlotBusy;
static unsigned fileUses;
static void *imageSlot;
static qboolean imageSlotBusy;
static unsigned imageUses, imageMisses;
${internal};

${signature}
{
	return Mem_AllocInternal( poolptr, size, filename, fileline, CZ_ALLOC_NORMAL );
}

void *CZMem_AllocIndexed( byte *pool, size_t size, const char *file, int line )
{
	return Mem_AllocInternal( pool, size, file, line, CZ_ALLOC_INDEXED );
}

void *CZMem_AllocModelInput( byte *pool, size_t size, const char *file, int line )
{
	return Mem_AllocInternal( pool, size, file, line, CZ_ALLOC_MODEL_INPUT );
}

void *CZMem_AllocFileInput( byte *pool, size_t size, const char *file, int line )
{
	return Mem_AllocInternal( pool, size, file, line, CZ_ALLOC_FILE_INPUT );
}

void CZMem_EndFileInput( void )
{
	if( fileSlotBusy ) Sys_Error( "File input still live after filesystem teardown" );
	free( fileSlot );
	fileSlot = NULL;
	fileUses = 0;
}

void CZMem_EndIndexed( void )
{
	if( imageSlotBusy ) Sys_Error( "Indexed image still live after pool teardown" );
	if( imageSlot ) linearFree( imageSlot );
	imageSlot = NULL;
	imageUses = imageMisses = 0;
}

${internal}
{`);
edit(zoneSource, 'mem = (memheader_t *)malloc( sizeof( memheader_t ) + size + sizeof( int ));', `mem = NULL;
		// Reserve once for large BSP/WAV input files. Pool bookkeeping and
		// sentinels still cover each loan; nested/oversize loads use normal malloc.
		if( use == CZ_ALLOC_FILE_INPUT && !fileSlotBusy && size <= 8 * 1024 * 1024 )
		{
			if( !fileSlot ) fileSlot = malloc( sizeof( memheader_t ) + 8 * 1024 * 1024 + sizeof( int ) );
			if( fileSlot )
			{
				mem = fileSlot;
				fileSlotBusy = true;
				++fileUses;
				// Keep a reuse counter without synchronously writing for every input file.
				if( fileUses == 1 || fileUses % 128 == 0 )
					CZDiag_Log( "phase=file_input_slot uses=%u bytes=%lu", fileUses, (unsigned long)size );
			}
		}
		if( use == CZ_ALLOC_MODEL_INPUT && !modelInput )
		{
			size_t bytes = sizeof( memheader_t ) + size + sizeof( int );
			size_t available = linearSpaceFree();
			if( available >= bytes && available - bytes >= 2 * 1024 * 1024 )
				mem = modelInput = linearAlloc( bytes );
		}
		if( use == CZ_ALLOC_INDEXED && !imageSlotBusy && size <= 1024 * 1024 )
		{
			if( !imageSlot ) imageSlot = linearAlloc( sizeof( memheader_t ) + 1024 * 1024 + sizeof( int ) );
			if( imageSlot )
			{
				mem = imageSlot;
				imageSlotBusy = true;
				imageUses++;
				if( imageUses == 1 || imageUses == 256 || ( size == 152832 && imageUses < 1024 ) )
					CZDiag_Log( "phase=indexed_slot uses=%u bytes=%lu", imageUses, (unsigned long)size );
			}
		}
		if( !mem )
		{
			if( use == CZ_ALLOC_INDEXED && imageMisses++ < 8 ) CZMem_Snapshot( "indexed_fallback", NULL, size );
			mem = malloc( sizeof( memheader_t ) + size + sizeof( int ) );
		}`);
edit(zoneSource, '\n\t\tfree( mem );', '\n\t\tif( CZWorld_Owns(mem) ) CZWorld_Free(mem);\n\t\telse if( mem == imageSlot ) imageSlotBusy = false;\n\t\telse if( CZSound_Owns(mem) ) CZSound_Free(mem);\n\t\telse if( mem == fileSlot ) fileSlotBusy = false;\n\t\telse if( mem == modelInput ) { modelInput = NULL; linearFree( mem ); }\n\t\telse free( mem );');
edit(fsSource, 'Mem_FreePool( &fs_mempool );', 'Mem_FreePool( &fs_mempool );\n\tCZMem_EndFileInput();');

edit("Xash3DS/engine/platform/ctr/in_ctr.c","#include \"common.h\"","#include \"common.h\"\n#include \"client.h\"\n#include \"platform/ctr/cs3ds_diag.h\"");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","static inline void UpdateButtons( void )","static int CZMenuKey( int index )\n{\n\tif( cls.key_dest == key_menu )\n\t{\n\t\tswitch( btnmap[index].btn )\n\t\t{\n\t\tcase KEY_DLEFT: return K_LEFTARROW;\n\t\tcase KEY_DRIGHT: return K_RIGHTARROW;\n\t\tcase KEY_B: return K_ESCAPE;\n\t\t}\n\t}\n\treturn btnmap[index].key;\n}\n\nstatic inline void UpdateButtons( void )");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","\tfor(int i = 0; i < 14; i++)\n\t{\n\t\tif( ( hidKeysDown() & btnmap[i].btn ) )\n\t\t\t\tKey_Event( btnmap[i].key, true );\n\t\telse if( ( hidKeysUp() & btnmap[i].btn ) )\n\t\t\t\tKey_Event( btnmap[i].key, false );\n\t}","\tstatic int activeKeys[14];\n\tfor( int i = 0; i < 14; i++ )\n\t{\n\t\tif( hidKeysDown() & btnmap[i].btn )\n\t\t{\n\t\t\tactiveKeys[i] = CZMenuKey( i );\n\t\t\tKey_Event( activeKeys[i], true );\n\t\t}\n\t\telse if( hidKeysUp() & btnmap[i].btn )\n\t\t{\n\t\t\tKey_Event( activeKeys[i] ? activeKeys[i] : btnmap[i].key, false );\n\t\t\tactiveKeys[i] = 0;\n\t\t}\n\t}");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","Key_Event(button_pressed, true);","static unsigned touchReports;\n\t\t\tif( touchReports++ < 16 )\n\t\t\t\tCZDiag_Log( \"phase=touch_key key=%d dest=%d binding=%s\", button_pressed,\n\t\t\t\t\tcls.key_dest, Key_GetBinding( button_pressed ) ? Key_GetBinding( button_pressed ) : \"-\" );\n\t\t\tKey_Event(button_pressed, true);");
edit("Xash3DS/engine/common/filesystem.c","FS_AddWad_Fullpath( fullpath, NULL, false );","qboolean mounted = FS_AddWad_Fullpath( fullpath, NULL, false );\n\t\t\tCZDiag_Log( \"phase=wad_register path=%s registered=%d errno=%d\", fullpath, mounted, mounted ? 0 : errno );");
edit("Xash3DS/engine/common/filesystem.c","#include \"platform/ctr/cz_memory_diag.h\"","#include \"platform/ctr/cz_memory_diag.h\"\n#include \"platform/ctr/cs3ds_diag.h\"");
edit("Xash3DS/engine/common/model.c","#include \"mod_local.h\"","#include \"mod_local.h\"\n#include \"platform/ctr/cz_memory_diag.h\"\n#include \"platform/ctr/cs3ds_diag.h\"");
edit("Xash3DS/engine/common/model.c","// set the emo-texture for missed","static unsigned textureReports;\n\t\tif( textureReports++ < 64 )\n\t\t\tCZDiag_Log( \"phase=brush_texture name=%s embedded=%d wads=%d loaded=%d\",\n\t\t\t\tmt.name, mt.offsets[0] > 0, wadlist.count, tx->gl_texturenum != 0 );\n\n\t\t// set the emo-texture for missed");

edit("regamelite/dlls/client.cpp","else if (FStrEq(pcmd, \"jointeam\"))\n\t\t{","else if (FStrEq(pcmd, \"jointeam\"))\n\t\t{\n\t\t\tCZDiag_Log( \"phase=cs_join command=jointeam value=%s\", CMD_ARGV_(1) );");
edit("regamelite/dlls/client.cpp","else if (FStrEq(pcmd, \"joinclass\"))\n\t\t{","else if (FStrEq(pcmd, \"joinclass\"))\n\t\t{\n\t\t\tCZDiag_Log( \"phase=cs_join command=joinclass value=%s\", CMD_ARGV_(1) );");
edit("Xash3DS/engine/server/sv_init.c",'#include "platform/ctr/cz_memory_diag.h"','#include "platform/ctr/cz_memory_diag.h"\n#include "keydefs.h"');

edit("Xash3DS/engine/common/filesystem.c","\n\treturn wad;\n}","\n\t// Keep metadata resident while freeing the SD archive's live file slot.\n\tif( wad->mode == O_RDONLY && wad->handle >= 0 )\n\t{\n\t\tclose( wad->handle );\n\t\twad->handle = -1;\n\t}\n\treturn wad;\n}");
edit("Xash3DS/engine/common/filesystem.c","byte *W_ReadLump( wfile_t *wad, dlumpinfo_t *lump, fs_offset_t *lumpsizeptr )\n{\n\tbyte\t*buf;\n\tsize_t\tsize = 0;","byte *W_ReadLump( wfile_t *wad, dlumpinfo_t *lump, fs_offset_t *lumpsizeptr )\n{\n\tbyte\t*buf;\n\tsize_t\tsize = 0;\n\tint handle;\n\tqboolean temporary;");
edit("Xash3DS/engine/common/filesystem.c","\tif( lseek( wad->handle, lump->filepos, SEEK_SET ) == -1 )\n\t{\n\t\tMsgDev( D_ERROR, \"W_ReadLump: %s is corrupted\\n\", lump->name );\n\t\treturn NULL;\n\t}\n\n\tbuf = (byte *)Mem_Alloc( wad->mempool, lump->disksize );\n\tsize = read( wad->handle, buf, lump->disksize );","\n\ttemporary = wad->handle < 0;\n\thandle = temporary ? open( wad->filename, O_RDONLY|O_BINARY, 0x666 ) : wad->handle;\n\tif( handle < 0 ) return NULL;\n\tif( lseek( handle, lump->filepos, SEEK_SET ) == -1 )\n\t{\n\t\tif( temporary ) close( handle );\n\t\tMsgDev( D_ERROR, \"W_ReadLump: %s is corrupted\\n\", lump->name );\n\t\treturn NULL;\n\t}\n\n\tbuf = (byte *)Mem_Alloc( wad->mempool, lump->disksize );\n\tsize = read( handle, buf, lump->disksize );\n\tif( temporary ) close( handle );");

for (const name of ['cz_controls.c', 'cz_controls.h'])
    fs.copyFileSync(path.join('native/cstrike', name), path.join(root, 'Xash3DS/engine/platform/ctr', name));
const defaults = fs.readFileSync('native/cstrike/cs3ds.cfg', 'utf8').replaceAll('\r\n', '\n');
const defaultsHeader = 'static const char CZ_CS_DEFAULTS[] =\n' +
    defaults.split(/(?<=\n)/).filter(Boolean).map(line => '    ' + JSON.stringify(line)).join('\n') + ';\n';
fs.writeFileSync(path.join(root, 'Xash3DS/engine/platform/ctr/cz_controls_defaults.h'), defaultsHeader);
edit('Xash3DS/engine/common/host.c', '#include "platform/ctr/cz_memory_diag.h"',
    '#include "platform/ctr/cz_memory_diag.h"\n#include "platform/ctr/cz_controls.h"');
edit('Xash3DS/engine/common/host.c', 'Host_Userconfigd_f();',
    'Host_Userconfigd_f();\n\tCZCS_ApplyDefaults();');

for(const name of ['cz_touch_ui.c','cz_touch_ui.h','cz_front_menu.inc','cz_settings.inc','cz_update.inc','cz_update_https.inc','cz_update_ca.inc','cz_update_version.h','cz_wallpaper.inc','cz_wallpaper_library.inc','cz_ui_anim.inc','cz_ui_blend.h','cz_lang.inc','cz_lang_data.h','cz_hint_keys.h','cz_input.inc','cz_welcome.inc','cz_setup_screen.inc']) fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
fs.copyFileSync('native/cstrike/cz_touch_ui.h',path.join(root,'csclient/cz_touch_ui.h'));
// The welcome tour's two still pictures of a game. They show the user's own game files, so they are
// not in Git (tools/generate-welcome-art.py makes them); without them the wallpaper stays.
{
    const scenes=['cz_welcome_team','cz_welcome_play'];
    const sources=scenes.map(name=>`reports/local/welcome-art/${name}.bin`);
    const present=sources.every(source=>fs.existsSync(source));
    if (present) scenes.forEach((name,i)=>fs.copyFileSync(sources[i],path.join(root,`Xash3DS/engine/platform/ctr/assets/${name}.bin`)));
    else console.warn('Welcome tour pictures missing from reports/local/welcome-art: the wallpaper is shown instead.');
    fs.writeFileSync(path.join(root,'Xash3DS/engine/platform/ctr/cz_welcome_art.h'),
        `#define CZ_WELCOME_ART ${present ? 1 : 0}\n`+(present ? scenes.map(name=>`#include "${name}_bin.h"\n`).join('') : ''));
}
edit("Xash3DS/engine/platform/ctr/in_ctr.c","#include \"platform/ctr/cs3ds_diag.h\"","#include \"platform/ctr/cs3ds_diag.h\"\n#include \"platform/ctr/cz_touch_ui.h\"");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","memcpy(framebuffer, overlay, 240*320*2);","if(keyboard_enabled) memcpy(framebuffer, overlay, 240*320*2);\n\tCZUI_Draw(framebuffer, keyboard_enabled);");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","static inline void UpdateTouch( void )\n{","static inline void UpdateTouch( void )\n{\n\tstatic qboolean menuTouch;");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","if(hidKeysDown() & KEY_TOUCH)\n\t{","if(hidKeysDown() & KEY_TOUCH)\n\t{\n\t\tmenuTouch = CZUI_HasMenu() && !keyboard_enabled && touch.py < 213;\n\t\tif(menuTouch)\n\t\t{\n\t\t\tCZUI_Touch(touch.px, touch.py);\n\t\t\told_touch = touch;\n\t\t\treturn;\n\t\t}");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","if(!button_pressed)\n\t\t{","if(!button_pressed && !menuTouch)\n\t\t{");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","button_pressed = 0;\n\t}","button_pressed = 0;\n\t\tmenuTouch = false;\n\t}");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","touch.px > 135 && touch.px < 185","touch.px > 108 && touch.px < 212");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","UpdateTouch();\n}","UpdateTouch();\n\tif(cls.key_dest != key_game) CZUI_ClearMenu();\n\tif(CZUI_Dirty()) DrawSubscreen();\n}");
edit("csclient/cl_dll/hud/menu.cpp","#include \"hud.h\"","#include \"hud.h\"\n#include \"cz_touch_ui.h\"");
const menuFile = path.join(root,"csclient/cl_dll/hud/menu.cpp");
let menuCode=fs.readFileSync(menuFile,'utf8').replaceAll('\r\n','\n');
if(!menuCode.includes('CZUI_SetMenu(m_bitsValidSlots')){
 const start=menuCode.indexOf("int CHudMenu :: Draw( float flTime )"),end=menuCode.indexOf('// selects an item from the menu',start);
 if(start<0||end<0)throw Error('Missing HUD menu draw context');
 menuCode=menuCode.slice(0,start)+"int CHudMenu :: Draw( float flTime )\n{\n\tif(m_flShutoffTime > 0 && m_flShutoffTime <= gHUD.m_flTime)\n\t{\n\t\tm_fMenuDisplayed = 0;\n\t\tm_iFlags &= ~HUD_DRAW;\n\t\treturn 1;\n\t}\n\tCZUI_SetMenu(m_bitsValidSlots, g_szMenuString, !strcmp(g_szPrelocalisedMenuString, \"#Buy\"));\n\treturn 1;\n}\n\n"+menuCode.slice(end);
 menuCode=menuCode.replace(/^([\t ]*)m_fMenuDisplayed = 0;/gm, '$&\n$1CZUI_ClearMenu();');
 fs.writeFileSync(menuFile,menuCode);
}
edit("regamelite/dlls/gamerules.cpp","if (!gpGlobals->deathmatch)\n\t\treturn new CHalfLifeTraining;","CZDiag_Log(\"phase=cs_rules deathmatch=%.0f maxclients=%.0f\", gpGlobals->deathmatch, (double)gpGlobals->maxClients);\n\tif (!gpGlobals->deathmatch)\n\t\treturn new CHalfLifeTraining;");
edit("regamelite/dlls/client.cpp","BOOL HandleMenu_ChooseTeam(CBasePlayer *player, int slot)\n{","BOOL HandleMenu_ChooseTeam(CBasePlayer *player, int slot)\n{\n\tCZDiag_Log(\"phase=team_begin slot=%d team=%d joining=%d dead=%.0f\", slot,\n\t\t(int)player->m_iTeam, (int)player->m_iJoiningState, (double)player->pev->deadflag);");
edit("regamelite/dlls/client.cpp","void HandleMenu_ChooseAppearance(CBasePlayer *player, int slot)\n{","void HandleMenu_ChooseAppearance(CBasePlayer *player, int slot)\n{\n\tCZDiag_Log(\"phase=class_begin slot=%d team=%d joining=%d\", slot,\n\t\t(int)player->m_iTeam, (int)player->m_iJoiningState);");

// The CS listen server and client register models through Mod_FindName.
// Resolve only known stock variants after path normalization, before cache lookup.
const modelSource = 'Xash3DS/engine/common/model.c';
edit(modelSource, 'model_t *Mod_FindName( const char *filename, qboolean create )',
    `static const char *CZCS_SharedPlayerModel( const char *name )
{
	static const struct { const char *variant; const char *shared; } aliases[] =
	{
		{ "models/player.mdl", "models/player/gign/gign.mdl" },
		{ "models/player/urban/urban.mdl", "models/player/gign/gign.mdl" },
		{ "models/player/gsg9/gsg9.mdl", "models/player/gign/gign.mdl" },
		{ "models/player/arctic/arctic.mdl", "models/player/leet/leet.mdl" },
		{ "models/player/guerilla/guerilla.mdl", "models/player/terror/terror.mdl" }
	};
	static unsigned reported;
	for( unsigned i = 0; i < sizeof(aliases) / sizeof(aliases[0]); ++i )
	{
		if( Q_stricmp( name, aliases[i].variant ) ) continue;
		if( !(reported & (1u << i)) )
		{
			reported |= 1u << i;
			CZDiag_Log( "phase=shared_player_model variant=%s shared=%s", name, aliases[i].shared );
		}
		return aliases[i].shared;
	}
	return name;
}

model_t *Mod_FindName( const char *filename, qboolean create )`);
edit(modelSource, '// search the currently loaded models',
    'filename = CZCS_SharedPlayerModel( name );\n\tif( filename != name ) Q_strncpy( name, filename, sizeof( name ));\n\n\t// search the currently loaded models');


edit('csclient/cl_dll/hud/hud.cpp', '( currentScale == invalidScale &&', '( false && currentScale == invalidScale &&');
edit('csclient/cl_dll/hud/status_icons.cpp', 'int y = ScreenHeight / 2;', 'int y = 170;');
edit('csclient/cl_dll/hud/status_icons.cpp', 'y -= ( m_IconList[i].rc.bottom - m_IconList[i].rc.top ) + 5;', '// Icons advance downward beneath the radar.');
edit('csclient/cl_dll/hud/status_icons.cpp', 'SPR_DrawAdditive( 0, x, y, &m_IconList[i].rc );', 'SPR_DrawAdditive( 0, x, y, &m_IconList[i].rc );\n\t\t\ty += ( m_IconList[i].rc.bottom - m_IconList[i].rc.top ) + 5;');
edit('csclient/cl_dll/hud/timer.cpp','int x = ScreenWidth/2;','int x = ScreenWidth - 150;');
edit('csclient/cl_dll/hud/timer.cpp','int y = ScreenHeight - 1.5 * gHUD.m_iFontHeight ;','int y = 35;');

const radar = 'csclient/cl_dll/hud/radar.cpp';
edit(radar, '#include "triangleapi.h"', `#include "triangleapi.h"
extern "C" float CZCS_RadarScale(void);
static float czRadarRatio, czRadarPhysical;
static int CZRadarSize(int value) { return (int)(value * czRadarRatio + 0.5f); }
static void CZRadarFill( int x, int y, int w, int h, int r, int g, int b, int a )
{
	gEngfuncs.pfnFillRGBA( CZRadarSize(x), CZRadarSize(y), CZRadarSize(w), CZRadarSize(h), r, g, b, a );
}
#undef FillRGBA
#define FillRGBA CZRadarFill`);
edit(radar, 'SPR_DrawHoles(0, 0, 0, &m_hRadarOpaque.rect);',
 'gEngfuncs.pfnSPR_DrawGeneric(0, 0, 0, NULL, 770, 771, CZRadarSize(m_hRadarOpaque.rect.right - m_hRadarOpaque.rect.left), CZRadarSize(m_hRadarOpaque.rect.bottom - m_hRadarOpaque.rect.top));');
edit(radar, 'SPR_DrawAdditive( 0, 0, 0, &m_hRadarOpaque.rect );',
 'gEngfuncs.pfnSPR_DrawGeneric(0, 0, 0, NULL, 1, 1, CZRadarSize(m_hRadarOpaque.rect.right - m_hRadarOpaque.rect.left), CZRadarSize(m_hRadarOpaque.rect.bottom - m_hRadarOpaque.rect.top));');
for (const expression of ['(iMaxRadius + x - size * 2)', '(iMaxRadius + y - size * 2)', '(iMaxRadius + x + size * 2)', '(iMaxRadius + y + size * 2)'])
 edit(radar, expression + ' * gHUD.m_flScale', expression + ' * czRadarPhysical');

const mainMenu = 'Xash3DS/mainui_3ds/menus/Main.cpp';
edit(mainMenu, '#define ART_MINIMIZE_N', 'extern "C" int CZDiag_UsesLooseSteamData(void);\n\n#define ART_MINIMIZE_N');
edit(mainMenu, '\tAddItem( minimizeBtn );\n\tAddItem( quitButton );',
    '\t// The handheld menu supplies its own controls when desktop artwork is absent.\n\tif( !CZDiag_UsesLooseSteamData() )\n\t{\n\t\tAddItem( minimizeBtn );\n\t\tAddItem( quitButton );\n\t}');
edit(mainMenu, 'newGame.onReleased = UI_NewGame_Menu;', 'newGame.onReleased = UI_CreateGame_Menu;');

edit(mainMenu,'\n\tdialog.Link( this );','\n\tnewGame.SetGrayed( false );\n\thazardCourse.SetGrayed( true );\n\tsaveRestore.SetGrayed( true );\n\tpreviews.SetGrayed( true );\n\tcustomGame.SetGrayed( true );\n\tdialog.Link( this );');
const multi = 'Xash3DS/mainui_3ds/menus/Multiplayer.cpp';
edit(multi, 'UI_InternetGames_Menu, QMF_NOTIFY', 'UI_InternetGames_Menu, QMF_GRAYED | QMF_NOTIFY');
edit(multi, 'UI_LanGame_Menu, QMF_NOTIFY', 'UI_CreateGame_Menu, QMF_NOTIFY');
const create = 'Xash3DS/mainui_3ds/menus/CreateGame.cpp';
edit(create, 'nat.bChecked = true;', 'nat.bChecked = false;\n\tnat.SetGrayed(true);\n\tdedicatedServer.SetGrayed(true);\n\thltv.SetGrayed(true);');
edit(create, 'int idx = EngFuncs::RandomLong( 1, menu->mapsListModel.GetRows() );', 'int idx = EngFuncs::RandomLong( 1, menu->mapsListModel.GetRows() - 1 );');

edit('Xash3DS/mainui_3ds/menus/CreateGame.cpp','maxClients.LinkCvar( "maxplayers" );','maxClients.LinkCvar( "maxplayers" );\n\tmaxClients.SetGrayed(true);');
edit('Xash3DS/mainui_3ds/menus/CreateGame.cpp','menu->maxClients.WriteCvar();','menu->maxClients.WriteCvar();\n\tEngFuncs::CvarSetValue("maxplayers", 2);\n\tEngFuncs::CvarSetValue("coop", 0);\n\tEngFuncs::CvarSetValue("bot_quota", 0);\n\tEngFuncs::CvarSetValue("sv_lan", 1);');
edit('Xash3DS/mainui_3ds/menus/CreateGame.cpp','atoi( menu->maxClients.GetBuffer() ), cmd2','2, cmd2');

edit(multi, 'L( "LAN game" ), L( "Set up the game on the local area network" ), PC_LAN_GAME, UI_CreateGame_Menu', 'L( "GameUI_GameMenu_CreateServer" ), L( "Choose an offline map" ), PC_CREATE_GAME, UI_CreateGame_Menu');


const input = 'Xash3DS/engine/platform/ctr/in_ctr.c';
edit(input, '#include "client.h"', '#include "client.h"\n#include "platform/ctr/cz_controls.h"');
edit(input, "{ KEY_Y, 'e' }", "{ KEY_Y, 'r' }");
edit(input, "{ KEY_X, 'f' }", "{ KEY_X, K_SPACE }");
edit(input, "{ KEY_B, K_SPACE }", "{ KEY_B, 'b' }");
edit(input, 'button_pressed = K_AUX17 + (touch.px / 80);', 'if (touch.px >= 4 && touch.px < 104) button_pressed = K_AUX17;\n\t\t\telse if (touch.px >= 110 && touch.px < 210) button_pressed = K_AUX18;');
edit(input, 'UpdateAxes();\n\tUpdateButtons();', 'if (hidKeysDown() & ~KEY_TOUCH) CZUI_Wake();\n\tUpdateButtons(); // first, so that a press a menu takes is not also a look\n\tUpdateAxes();');
edit(input, '{ KEY_L, K_MOUSE2 }', '{ KEY_L, K_CTRL }');
edit(input, '{ KEY_ZL, K_CTRL }', '{ KEY_ZL, K_MWHEELUP }');
edit(input, "{ KEY_ZR, 'r' }", '{ KEY_ZR, K_MWHEELDOWN }');
edit(input, 'case KEY_DLEFT: return K_LEFTARROW;', 'case KEY_DLEFT:\n\t\tcase KEY_L:\n\t\tcase KEY_ZL: return K_LEFTARROW;');
edit(input, 'case KEY_DRIGHT: return K_RIGHTARROW;', 'case KEY_DRIGHT:\n\t\tcase KEY_R:\n\t\tcase KEY_ZR: return K_RIGHTARROW;');
edit(input, 'Key_Event( activeKeys[i] ? activeKeys[i] : btnmap[i].key, false );',
    'if (activeKeys[i] >= 0) Key_Event( activeKeys[i] ? activeKeys[i] : btnmap[i].key, false );');
edit(input,'if(touch.py < 42 && touch.py > 1)','if(CZUI_Gameplay() && touch.py < 42 && touch.py > 1)');
edit(input,'hidScanInput();\n\thidTouchRead(&touch);', `int context = cls.disable_screen || (cls.state > ca_disconnected && cls.state < ca_active) ? 2 :
		(cls.state == ca_active ? 1 : 0);
	CZUI_SetContext(context);
	hidScanInput();
	hidTouchRead(&touch);`);
if (!fs.readFileSync(path.join(root,'Xash3DS/engine/common/host.c'),'utf8').includes('CZAudioCache_Prepare();'))
    edit('Xash3DS/engine/common/host.c','CZDiag_GraphicsReady();','CZDiag_GraphicsReady();\n\tCZUI_Loading("Starting Counter-Strike");');
edit('Xash3DS/engine/common/host.c','\tCZUI_Loading("Starting Counter-Strike");',
    '\textern void CZAudioCache_Prepare(void);\n\tCZAudioCache_Prepare();\n\tCZUI_Loading("Starting Counter-Strike");');
// Model and sprite cache: prepared after the audio cache, and mounted just above
// the base game folder so custom/ and downloaded/ files still take priority.
if (!fs.readFileSync(path.join(root,'Xash3DS/engine/common/host.c'),'utf8').includes('CZModelCache_Prepare();'))
    edit('Xash3DS/engine/common/host.c','\tCZAudioCache_Prepare();\n','\tCZAudioCache_Prepare();\n\textern void CZModelCache_Prepare(void);\n\tCZModelCache_Prepare();\n');
edit(gameFilesystem,'void FS_AddGameHierarchy( const char *dir, int flags )\n{',
    'static void CZ_MountModelCache( const char *path )\n{\n\tif( !FS_AddPack_Fullpath( path, NULL, false, FS_NOWRITE_PATH|FS_GAMEDIR_PATH )) return;\n'
    + '\tsearchpath_t *pack = fs_searchpaths, *above = pack;\n\tif( !pack || !pack->pack || Q_stricmp( pack->pack->filename, path )) return;\n'
    + '\tconst char *base = va( "%s%s/", fs_basedir, GI->gamefolder );\n'
    + '\twhile( above->next && ( above->next->pack || above->next->wad || Q_stricmp( above->next->filename, base )))\n\t\tabove = above->next;\n'
    + '\tif( above == pack || !above->next ) return;\n\tfs_searchpaths = pack->next;\n\tpack->next = above->next;\n\tabove->next = pack;\n}\n\n'
    + 'void CZ_MountCaches( const char *audio, const char *models )\n{\n'
    + '\tif( audio ) FS_AddPack_Fullpath( audio, NULL, false, FS_NOWRITE_PATH|FS_GAMEDIR_PATH );\n'
    + '\tif( models ) CZ_MountModelCache( models );\n}\n\n'
    + 'void FS_AddGameHierarchy( const char *dir, int flags )\n{');
edit(gameFilesystem,'if( cache ) FS_AddPack_Fullpath(cache,NULL,false,FS_NOWRITE_PATH|FS_GAMEDIR_PATH);',
    'if( cache ) FS_AddPack_Fullpath(cache,NULL,false,FS_NOWRITE_PATH|FS_GAMEDIR_PATH);\n\t\textern const char *CZModelCache_Path(void);\n\t\tif( CZModelCache_Path() ) CZ_MountModelCache( CZModelCache_Path() );');
edit('Xash3DS/engine/common/host.c','#include "platform/ctr/cz_controls.h"','#include "platform/ctr/cz_controls.h"\n#include "platform/ctr/cz_touch_ui.h"');


edit('Xash3DS/engine/server/sv_init.c','#include "keydefs.h"','#include "keydefs.h"\n#include "platform/ctr/cz_touch_ui.h"');
edit('Xash3DS/engine/client/cl_main.c','#include "client.h"','#include "client.h"\n#include "platform/ctr/cz_touch_ui.h"');
edit('Xash3DS/engine/client/cl_main.c','void CL_PrepSound( void )\n{','void CL_PrepSound( void )\n{\n\tCZUI_Loading("Preparing map audio");');
edit('Xash3DS/engine/client/cl_main.c','void CL_PrepVideo( void )\n{','void CL_PrepVideo( void )\n{\n\tCZUI_Loading("Preparing map graphics");');
edit('Xash3DS/engine/client/cl_main.c','CVAR_ARCHIVE|CVAR_LATCH, "scale hud','CVAR_ARCHIVE, "scale hud');
edit('csclient/cl_dll/hud/hud_redraw.cpp','void CHud::Think(void)\n{', `void CHud::Think(void)
{
	float scale = CVAR_GET_FLOAT("hud_scale");
	if (scale >= 0.30f && scale <= 0.625f && scale != m_flScale)
	{
		m_flScale = scale;
		GetScreenInfo(&m_scrinfo);
	}`);

edit('Xash3DS/mainui_3ds/menus/CreateGame.cpp','void Reload( void ) override;',
    'void Reload( void ) override;\n\tbool KeyDown(int key) override;\n\tbool KeyUp(int key) override;');
edit('Xash3DS/mainui_3ds/menus/CreateGame.cpp','void CMenuCreateGame::Reload( void )',
`bool CMenuCreateGame::KeyDown(int key)
{
	if (msgBox.IsVisible() || (key != K_LEFTARROW && key != K_RIGHTARROW))
		return CMenuFramework::KeyDown(key);
	CMenuBaseItem *current = ItemAtCursor();
	int section = current == &mapsList ? 2 :
		(current == &hostName || current == &maxClients || current == &password ? 1 : 0);
	section = (section + (key == K_RIGHTARROW ? 1 : 2)) % 3;
	if (section == 0) SetCursorToItem(*done);
	if (section == 1) SetCursorToItem(hostName);
	if (section == 2) SetCursorToItem(mapsList);
	return true;
}
bool CMenuCreateGame::KeyUp(int key)
{
	if (!msgBox.IsVisible() && (key == K_LEFTARROW || key == K_RIGHTARROW)) return true;
	return CMenuFramework::KeyUp(key);
}

void CMenuCreateGame::Reload( void )`);

// An overview is optional. The spectator code already renders an unknown-map
// fallback for NULL. Reject oversized overview images before palette or pixels.
edit('Xash3DS/engine/client/cl_game.c', 'static qboolean CL_LoadHudSprite(',
`// Read only the BMP dimensions before the filesystem allocates the complete file.
static qboolean CZ_OversizedMapBMP( const char *name )
{
	byte header[26];
	int32_t width, height;
	uint32_t dibSize;
	file_t *file = FS_Open( name, "rb", false );
	if( !file ) return false;

	fs_offset_t count = FS_Read( file, header, sizeof(header) );
	FS_Close( file );
	if( count != sizeof(header) || header[0] != 'B' || header[1] != 'M' ) return false;
	memcpy( &dibSize, header + 14, 4 );
	if( dibSize != 40 ) return false;
	memcpy( &width, header + 18, 4 );
	memcpy( &height, header + 22, 4 );
	int64_t rows = height < 0 ? -(int64_t)height : height;
	if( width <= 0 || (uint64_t)width * rows <= 262144 ) return false;

	CZDiag_Log( "phase=overview_header_skipped name=%.96s width=%d height=%d", name, (int)width, (int)height );
	return true;
}

static qboolean CL_LoadHudSprite(`);
edit("Xash3DS/engine/client/cl_game.c", "buf = FS_LoadFile( szSpriteName, &size, false );", "if( mapSprite && CZ_OversizedMapBMP( szSpriteName )) return false;\n\tbuf = FS_LoadFile( szSpriteName, &size, false );");
edit('Xash3DS/engine/common/imagelib/img_bmp.c','#include "imagelib.h"',
    '#include "imagelib.h"\n#include "platform/ctr/cs3ds_diag.h"');
edit('Xash3DS/engine/common/imagelib/img_bmp.c','// special hack for loading qfont',
`if (host.overview_loading && (size_t)image.width * image.height > 262144)
	{
		CZDiag_Log("phase=overview_skipped name=%.96s width=%d height=%d", name, image.width, image.height);
		return false;
	}

	// special hack for loading qfont`);


edit('Xash3DS/engine/client/cl_events.c','#include "event_flags.h"','#include "event_flags.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/client/cl_events.c','ev->func( &ei->args );', `double started = Sys_DoubleTime();
				ev->func( &ei->args );
				CZPerf_Record(0, cl.event_precache[ei->index], Sys_DoubleTime() - started);`);
edit('Xash3DS/engine/client/s_load.c','#include "sound.h"','#include "sound.h"\n#include "platform/ctr/cz_memory_diag.h"');
const soundIncludes = '#include "platform/ctr/cz_memory_diag.h"\n#include "platform/ctr/cs3ds_diag.h"';
const duplicateSoundIncludes = soundIncludes + '\n#include "platform/ctr/cz_memory_diag.h"';
if (fs.readFileSync(path.join(root,mapSoundSource),'utf8').replaceAll('\r\n','\n').includes(duplicateSoundIncludes))
    fs.writeFileSync(path.join(root,mapSoundSource),fs.readFileSync(path.join(root,mapSoundSource),"utf8").replaceAll("\r\n","\n").replace(duplicateSoundIncludes,soundIncludes));
edit(mapSoundSource,'#include "platform/ctr/cz_memory_diag.h"',soundIncludes);
edit('Xash3DS/engine/client/s_load.c','if( Q_stricmp( sfx->name, "*default" ))',
    'double started = Sys_DoubleTime();\n\tif( Q_stricmp( sfx->name, "*default" ))');
edit('Xash3DS/engine/client/s_load.c','sfx->cache = sc;',
    'sfx->cache = sc;\n\tif (!s_registering && !Q_strnicmp(sfx->name, "weapons/", 8))\n\t\tCZPerf_Record(1, sfx->name, Sys_DoubleTime() - started);');
edit('Xash3DS/engine/platform/ctr/cs3ds_diag.c','#include "cz_build_id.h"','#include "cz_build_id.h"\n#include "cz_memory_diag.h"');
edit('Xash3DS/engine/platform/ctr/cs3ds_diag.c','last_tick=now;','last_tick=now;\n    CZPerf_Report();');

edit('Xash3DS/engine/common/host.c','// execute startup config and cmdline',
    'CZCS_RegisterSettings();\n\t\t// execute startup config and cmdline');
// Sticks and match buttons go through the layout chosen in Controls (cz_input.inc).
edit(input, 'static inline void UpdateAxes( void )', '#include "cz_input.inc"\n\nstatic inline void UpdateAxes( void )');
edit(input, '\tJoy_AxisMotionEvent( 0, 0, left_x * 180 );\n\tJoy_AxisMotionEvent( 0, 1, left_y * -180 );\n\n\tJoy_AxisMotionEvent( 0, 2, right_x * -180 );\n\tJoy_AxisMotionEvent( 0, 3, right_y *  180 );',
    '\tCZInput_Axes( left_x, left_y, right_x, right_y );');
edit(input,'menuTouch = CZUI_HasMenu() && !keyboard_enabled && touch.py < 213;',
    'menuTouch = !keyboard_enabled && CZUI_PanelTouch(touch.px, touch.py);\n\t\tif (menuTouch) { old_touch = touch; return; }\n\t\tmenuTouch = CZUI_HasMenu() && !keyboard_enabled && touch.py < 213;');

// The launcher selects local loopback. Use the existing 16-frame ring at both ends.
edit('Xash3DS/engine/server/sv_init.c',
    '( svgame.globals->maxClients == 1 && !Host_IsDedicated() ) ? SINGLEPLAYER_BACKUP',
    '( !Host_IsDedicated() && (svgame.globals->maxClients == 1 || Sys_CheckParm("-noip")) ) ? SINGLEPLAYER_BACKUP');
edit('Xash3DS/engine/client/cl_game.c',
    '( cl.maxclients == 1 ) ? SINGLEPLAYER_BACKUP',
    '( cl.maxclients == 1 || (!cls.demoplayback && NET_IsLocalAddress(cls.netchan.remote_address) && Sys_CheckParm("-noip")) ) ? SINGLEPLAYER_BACKUP');
edit('Xash3DS/engine/client/cl_game.c','cls.num_client_entities = CL_UPDATE_BACKUP * 64;',
    'cls.num_client_entities = CL_UPDATE_BACKUP * 64;\n\tCZDiag_Log("phase=local_history frames=%d bytes=%u", CL_UPDATE_BACKUP, (unsigned)(sizeof(entity_state_t) * cls.num_client_entities));');

// The wheel paths select an inventory entry but upstream fastswitch only handles slot keys.
edit(input, 'if(CZUI_Gameplay() && touch.py < 42 && touch.py > 1)', 'if(CZUI_Gameplay() && !keyboard_enabled && touch.py >= 2 && touch.py < 40 && touch.px < 210)');
edit(input, 'menuTouch = !keyboard_enabled && CZUI_PanelTouch(touch.px, touch.py);', 'menuTouch = CZUI_Wake() || (!keyboard_enabled && CZUI_PanelTouch(touch.px, touch.py));');
const ammoFile = path.join(root, 'csclient/cl_dll/hud/ammo.cpp');
edit('csclient/cl_dll/hud/ammo.cpp', 'WEAPON *gpLastSel;', 'static WEAPON *czCyclePreview;\nstatic float czCycleUntil;\nWEAPON *gpLastSel;');
edit('csclient/cl_dll/hud/ammo.cpp', 'void CHudAmmo::Reset(void)\n{', 'void CHudAmmo::Reset(void)\n{\n\tczCyclePreview = NULL;');
edit('csclient/cl_dll/hud/ammo.cpp', '\tDrawWList(flTime);', '\tWEAPON *pending = gpActiveSel;\n\tif (!pending && flTime < czCycleUntil && czCyclePreview && !gHUD.m_fPlayerDead)\n\t\tgpActiveSel = czCyclePreview;\n\tDrawWList(flTime);\n\tgpActiveSel = pending;');
let ammoCode = fs.readFileSync(ammoFile,'utf8').replaceAll('\r\n','\n');
const oldSelect = '\t\t\t\t\tgpActiveSel = wsp;\n\t\t\t\t\treturn;';
const equip = '\t\t\t\t\tif (m_pHud_FastSwitch && m_pHud_FastSwitch->value) {\n' +
    '\t\t\t\t\t\tServerCmd(wsp->szName);\n\t\t\t\t\t\tczCyclePreview = wsp;\n\t\t\t\t\t\tczCycleUntil = gHUD.m_flTime + 1.25f;\n' +
    '\t\t\t\t\t\tgpLastSel = wsp;\n\t\t\t\t\t\tgpActiveSel = NULL;\n' +
    '\t\t\t\t\t} else gpActiveSel = wsp;\n\t\t\t\t\treturn;';
if (!ammoCode.includes(equip)) {
    if (ammoCode.split(oldSelect).length !== 3) throw Error('Unexpected weapon cycle paths');
    const anchor = 'gpActiveSel = m_pWeapon;';
    const next = ammoCode.indexOf('void CHudAmmo::UserCmd_NextWeapon(void)');
    const end = ammoCode.indexOf('void CHudAmmo::UserCmd_Autobuy()', next);
    const cycle = ammoCode.slice(next,end).replaceAll(anchor, 'gpActiveSel = (m_pHud_FastSwitch && m_pHud_FastSwitch->value && czCyclePreview && gHUD.m_flTime < czCycleUntil) ? czCyclePreview : m_pWeapon;');
    fs.writeFileSync(ammoFile, (ammoCode.slice(0,next)+cycle+ammoCode.slice(end)).replaceAll(oldSelect, equip));
}

edit(radar, 'if( cl_radartype->value )', 'czRadarPhysical = CZCS_RadarScale() * (7.0f / 6.0f);\n\tczRadarRatio = czRadarPhysical / (gHUD.m_flScale > 0.0f ? gHUD.m_flScale : 1.0f);\n\tif( cl_radartype->value )');

 // Static entities keep stable addresses once the renderer links their efrags.
 // Stock CS worlds can use zero of the 512 slots.
edit('Xash3DS/engine/client/client.h', 'cl_entity_t          *static_entities;', 'cl_entity_t          *static_entities[MAX_STATIC_ENTITIES];');
edit('Xash3DS/engine/client/cl_game.c', 'clgame.static_entities = Mem_Alloc( clgame.mempool, sizeof( cl_entity_t ) * MAX_STATIC_ENTITIES );', '/* Static client entities are allocated on first use by CL_ParseStaticEntity. */');
edit('Xash3DS/engine/client/cl_parse.c', 'ent = &clgame.static_entities[i];',
    'if( !clgame.static_entities[i] )\n\t\tclgame.static_entities[i] = Mem_Alloc( clgame.mempool, sizeof( *ent ) );\n\tent = clgame.static_entities[i];');
edit('Xash3DS/engine/client/cl_game.c', 'Z_Free( clgame.static_entities );\n\tclgame.static_entities = NULL;',
    'for( int i = 0; i < MAX_STATIC_ENTITIES && clgame.static_entities[i]; ++i )\n\t{\n\t\tZ_Free( clgame.static_entities[i] );\n\t\tclgame.static_entities[i] = NULL;\n\t}');

// The stock CS generic player is byte-identical to GIGN in the packaged data.

// Keep sound handles stable without reserving a full name buffer for 8192 unused sounds.
const soundFile = 'Xash3DS/engine/client/s_load.c';
edit('Xash3DS/engine/client/sound.h','struct sfx_s\t*hashNext;', 'struct sfx_s\t*hashNext;\n\tint slot;');
edit(soundFile,'static sfx_t\ts_knownSfx[MAX_SFX];','static sfx_t\t*s_knownSfx[MAX_SFX];');
const soundPath = path.join(root,soundFile);
let sounds = fs.readFileSync(soundPath,'utf8').replaceAll('\r\n','\n');
sounds = sounds.replaceAll(/for\( i = 0, sfx = s_knownSfx; i < s_numSfx; i\+\+, sfx\+\+ ?\)\n\t\{/g,
    'for( i = 0; i < s_numSfx; i++ )\n\t{\n\t\tsfx = s_knownSfx[i];');
fs.writeFileSync(soundPath,sounds);
edit(soundFile,'sfx = &s_knownSfx[i];\n\tQ_memset( sfx, 0, sizeof( *sfx ));',
    'if( !s_knownSfx[i] ) s_knownSfx[i] = Z_Malloc( sizeof( *sfx ) );\n\tsfx = s_knownSfx[i];\n\tQ_memset( sfx, 0, sizeof( *sfx ));\n\tsfx->slot = i;');
edit(soundFile,'return sfx - s_knownSfx;','return sfx->slot;');
edit(soundFile,'return &s_knownSfx[handle];','return s_knownSfx[handle];');
edit(soundFile,'for( i = 0, sfx = s_knownSfx; i < s_numSfx; i++, sfx++ )\n\t\tS_FreeSound( sfx );',
    'for( i = 0; i < s_numSfx; i++ )\n\t{\n\t\tsfx = s_knownSfx[i];\n\t\tS_FreeSound( sfx );\n\t\tZ_Free( sfx );\n\t}');

// The desktop sweep explicitly opts into a one-shot callback after the first valid frame.
// Startup "wait" commands can otherwise run before the client's own sign-on commands.
edit('Xash3DS/engine/client/cl_frame.c', 'Netchan_ReportFlow( &cls.netchan );',
    'Netchan_ReportFlow( &cls.netchan );\n\t\tif( Sys_CheckParm("-noip") && NET_IsLocalAddress(cls.netchan.remote_address) && Cvar_VariableInteger("cz_test_match") == 1 )\n\t\t{\n\t\t\tCvar_Set("cz_test_match", "0");\n\t\t\tCbuf_AddText("cz_mapcheck_play\\n");\n\t\t}');
edit('csclient/cl_dll/hud/ammo.cpp', 'int CHudAmmo::VidInit(void)\n{',
    'static bool czReportedArmed;\nint CHudAmmo::VidInit(void)\n{\n\tczReportedArmed = false;');
edit('csclient/cl_dll/hud/ammo.cpp', '\tm_pWeapon = pWeapon;\n\n\t/*if( gHUD.m_iFOV',
    '\tm_pWeapon = pWeapon;\n\tif (!czReportedArmed && iClip > 0) {\n\t\tczReportedArmed = true;\n\t\tCZDiag_Log("phase=active_weapon id=%d clip=%d", iId, iClip);\n\t}\n\n\t/*if( gHUD.m_iFOV');

// Optional per-entity spawn trace for a map that stops before sign-on.
edit('Xash3DS/engine/server/sv_game.c', 'qboolean\tcreate_world = true;',
    'qboolean\tcreate_world = true;\n\tconst int traceSpawns = Cvar_VariableInteger("cz_trace_spawns");\n\tunsigned traced = 0;');
edit('Xash3DS/engine/server/sv_game.c','if( svgame.dllFuncs.pfnSpawn( ent ) == -1 )',
    'if( traceSpawns && traced++ < 2048 ) CZDiag_Log("phase=map_spawn index=%d class=%.64s", NUM_FOR_EDICT(ent), STRING(ent->v.classname));\n\t\t\tif( svgame.dllFuncs.pfnSpawn( ent ) == -1 )');
edit('Xash3DS/engine/server/sv_game.c','#include "common.h"','#include "common.h"\n#include "platform/ctr/cs3ds_diag.h"');

// On a disposable emulator SD, exercise real sample loading and mixing even when
// NDSP lacks console firmware. Only the final audio output is substituted.
const audio3ds = 'Xash3DS/engine/platform/ctr/snd_ctr.c';
edit(audio3ds,'static int sound_initialized = 0;',
    'static int sound_initialized = 0;\nstatic int testMixer;\nstatic u64 testStart;');
edit(audio3ds,'if(R_FAILED(result)) return false;',
    'testMixer = R_FAILED(result) && FS_FileExists("cz-mapcheck-mixer.flag", true);\n\tif(R_FAILED(result) && !testMixer) return false;\n\tif(testMixer) { testStart = osGetTime(); CZDiag_Log("phase=audio_test_mixer"); }');
edit(audio3ds,'CZDiag_Log("phase=audio_alloc_failed"); ndspExit();','CZDiag_Log("phase=audio_alloc_failed"); if(!testMixer) ndspExit();');
edit(audio3ds,'    ndspSetOutputMode(NDSP_OUTPUT_STEREO);','    if (!testMixer) {\n    ndspSetOutputMode(NDSP_OUTPUT_STEREO);');
edit(audio3ds,'ndspChnSetFormat(0, NDSP_FORMAT_STEREO_PCM16);','ndspChnSetFormat(0, NDSP_FORMAT_STEREO_PCM16);\n    }');
edit(audio3ds,'ndspChnWaveBufAdd(0, &wave_buf);','if (!testMixer) ndspChnWaveBufAdd(0, &wave_buf);');
edit(audio3ds,'return ndspChnGetSamplePos(0);','if (testMixer) return ((osGetTime() - testStart) * SAMPLE_RATE / 1000) % NUM_SAMPLES;\n\treturn ndspChnGetSamplePos(0);');
edit(audio3ds,'if(sound_initialized)\n\t\tDSP_FlushDataCache','if(sound_initialized && !testMixer)\n\t\tDSP_FlushDataCache');
edit(audio3ds,'void SNDDMA_Shutdown(void)\n{\n}', 'void SNDDMA_Shutdown(void)\n{\n\tif (!sound_initialized) return;\n\tif (!testMixer) { ndspChnWaveBufClear(0); ndspExit(); }\n\tlinearFree(audio_buffer);\n\taudio_buffer = NULL;\n\tdma.buffer = NULL;\n\tdma.initialized = false;\n\tsound_initialized = 0;\n}');

// Store the 16 local snapshots inline so pre-connection and menu reads always
// have valid storage. Allocate the full arrays only for a longer history.
edit('Xash3DS/engine/client/client.h','frames[MULTIPLAYER_BACKUP];','localFrames[SINGLEPLAYER_BACKUP], *frames;');
edit('Xash3DS/engine/client/client.h','predict[MULTIPLAYER_BACKUP];','localPredict[SINGLEPLAYER_BACKUP], *predict;');
edit("Xash3DS/engine/client/cl_main.c", "void CL_Init( void )\n{\n\tqboolean loaded;", "void CL_Init( void )\n{\n\tqboolean loaded;\n\tcl.frames = cl.localFrames;\n\tcl.predict = cl.localPredict;");
edit('Xash3DS/engine/client/cl_main.c','Q_memset( &cl, 0, sizeof( cl ));',
    'Q_memset( &cl, 0, sizeof( cl ));\n\tcl.frames = cl.localFrames;\n\tcl.predict = cl.localPredict;');
edit('Xash3DS/engine/client/cl_game.c','\tcls.packet_entities = Z_Realloc(',
    '\tif( CL_UPDATE_BACKUP > SINGLEPLAYER_BACKUP )\n\t{\n\t\tcl.frames = Mem_Alloc( clgame.mempool, CL_UPDATE_BACKUP * sizeof( *cl.frames ) );\n\t\tcl.predict = Mem_Alloc( clgame.mempool, CL_UPDATE_BACKUP * sizeof( *cl.predict ) );\n\t}\n\tcls.packet_entities = Z_Realloc(');
edit('Xash3DS/engine/client/cl_game.c','void CL_FreeEdicts( void )\n{',
    'void CL_FreeEdicts( void )\n{\n\tif( cl.frames && cl.frames != cl.localFrames ) Z_Free( cl.frames );\n\tif( cl.predict && cl.predict != cl.localPredict ) Z_Free( cl.predict );\n\tcl.frames = cl.localFrames;\n\tcl.predict = cl.localPredict;\n\tCL_UPDATE_BACKUP = SINGLEPLAYER_BACKUP;\n\tcl.parsecountmod &= CL_UPDATE_MASK;');


// The offline server loads the next BSP before the new client precache pass.
// Reclaim map-specific assets, but preserve the shared CS equipment caches.
edit("Xash3DS/engine/common/model.c", "void Mod_LoadWorld( const char *name, uint *checksum, qboolean multiplayer )",
`static qboolean CZCS_SharedStudio( const char *name )
{
 static const char *prefixes[] = { "models/player/", "models/v_", "models/p_", "models/w_", "models/shield/" };
 for( unsigned i = 0; i < sizeof(prefixes)/sizeof(prefixes[0]); ++i )
  if( !Q_strncmp( name, prefixes[i], Q_strlen(prefixes[i]) )) return true;
 return false;
}

void Mod_LoadWorld( const char *name, uint *checksum, qboolean multiplayer )`);
edit("Xash3DS/engine/common/model.c",
    "// clear all studio submodels on restart",
    "const qboolean purgeStudio = cm_models[0].name[0] && Sys_CheckParm(\"-noip\");\n\tint purged = 0;\n\tif( purgeStudio ) S_ReleaseMapSamples();\n\t// clear all studio submodels on restart");
edit("Xash3DS/engine/common/model.c",
    "if( cm_models[i].type == mod_studio )\n\t\t\tcm_models[i].submodels = NULL;",
    "if( cm_models[i].type == mod_studio && purgeStudio && !CZCS_SharedStudio( cm_models[i].name ))\n\t\t{\n\t\t\tMod_FreeModel( &cm_models[i] );\n\t\t\tpurged++;\n\t\t}\n\t\telse if( cm_models[i].type == mod_studio )\n\t\t\tcm_models[i].submodels = NULL;");
// Player animation caches are large and shared by all maps. Reuse them instead
// of repeatedly allocating them between small map/sound/texture records. Normal
// needload registration and Mod_FreeUnused still release any unused models.
edit("Xash3DS/engine/common/model.c",
    "// purge all submodels",
    "if( purged ) CZDiag_Log( \"phase=map_studio_release models=%d\", purged );\n\t// purge all submodels");

// Keep sound names and handles valid while releasing decoded samples from the old map.
edit("Xash3DS/engine/client/client.h", "void S_BeginRegistration( void );",
`void S_BeginRegistration( void );
void S_ReleaseMapSamples( void );`);
const previousSoundRelease = `void S_ReleaseMapSamples( void )
{
	if( !dma.initialized ) return;
	S_StopAllSounds();
	for( int i = 0; i < s_numSfx; i++ )
	{
		sfx_t *sfx = s_knownSfx[i];
		if( !sfx || !sfx->cache ) continue;
		const char *shared[] = { "weapons/", "player/", "items/", "common/", "radio/", "buttons/" };
		qboolean keep = false;
		for( unsigned j = 0; j < sizeof(shared)/sizeof(shared[0]); ++j )
			if( !Q_strncmp( sfx->name, shared[j], Q_strlen(shared[j]) )) { keep = true; break; }
		/* Release all decoded samples so their dedicated region coalesces. */
		FS_FreeSound( sfx->cache );
		sfx->cache = NULL;
	}
}`;
const boundedSoundRelease = `extern int CZDiag_UsesLooseSteamData(void);

void S_ReleaseMapSamples( void )
{
	if( !dma.initialized ) return;
	S_StopAllSounds();
	size_t keptBytes = 0;
	unsigned kept = 0;
	const size_t retentionLimit = CZDiag_UsesLooseSteamData() ? 768 * 1024 : 0;
	static const char *const shared[] = { "weapons/", "player/", "items/", "common/", "radio/", "buttons/" };
	for( int i = 0; i < s_numSfx; i++ )
	{
		sfx_t *sfx = s_knownSfx[i];
		if( !sfx || !sfx->cache ) continue;
		qboolean keep = false;
		for( unsigned j = 0; j < sizeof(shared)/sizeof(shared[0]); ++j )
			if( !Q_strncmp( sfx->name, shared[j], Q_strlen(shared[j]) )) { keep = true; break; }
		if( keep && sfx->cache->size < retentionLimit - keptBytes )
		{
			keptBytes += sfx->cache->size;
			++kept;
			continue;
		}
		/* Release map-specific and excess sounds so the arena can coalesce. */
		FS_FreeSound( sfx->cache );
		sfx->cache = NULL;
	}
	CZDiag_Log( "phase=shared_audio_retained samples=%u bytes=%lu", kept, (unsigned long)keptBytes );
}`;
if (fs.readFileSync(path.join(root,mapSoundSource),'utf8').replaceAll('\r\n','\n').includes(previousSoundRelease))
    edit(mapSoundSource,previousSoundRelease,boundedSoundRelease);
else
    edit(mapSoundSource,"void S_BeginRegistration( void )",
        boundedSoundRelease + "\n\nvoid S_BeginRegistration( void )");

// Stock Siege includes two locked rotating doors with no "distance" key.
// AngularMove already handles identical angles. Preserve the stationary model.
edit('regamelite/dlls/doors.cpp', 'assert (("rotating door start/end positions are equal", m_vecAngle1 != m_vecAngle2));',
    '/* A stationary rotating door is valid, e.g. the locked doors on cs_siege. */');

// Large studio input files are temporary while their retained cache is built.
if (!fs.readFileSync(path.join(root,'Xash3DS/engine/common/filesystem.c'),'utf8').includes('buf = CZMem_AllocModelInput('))
edit('Xash3DS/engine/common/filesystem.c', "\t\treturn buf;\n\t}\n\n\t// Try to load\n\tfilesize = file->real_length;\n\tbuf = (byte *)Mem_Alloc( fs_mempool, filesize + 1 );",
`		return buf;
	}

	// Try to load
	filesize = file->real_length;
	if( filesize >= 4096 && filesize < 8388608 && (!Q_stricmp( FS_FileExtension( path ), "bsp" ) || !Q_stricmp( FS_FileExtension( path ), "wav" ) || (filesize < 1048576 && !Q_stricmp( FS_FileExtension( path ), "mdl" ))))
		buf = CZMem_AllocFileInput( fs_mempool, (size_t)filesize + 1, __FILE__, __LINE__ );
	else if( filesize >= 1048576 && filesize <= 8388608 && !Q_stricmp( FS_FileExtension( path ), "mdl" ))
		buf = CZMem_AllocModelInput( fs_mempool, (size_t)filesize + 1, __FILE__, __LINE__ );
	else
		buf = (byte *)Mem_Alloc( fs_mempool, filesize + 1 );`);

// Only the built-in renderer consumes these records in the static CS profile.
// All live field offsets stay the same. BSP files contain dface_t, not this extension.
edit("Xash3DS/common/com_model.h", "int\t\treserved[32];\t// just for future expansions or mod-makers",
`/* The static handheld renderer has no consumers of the reserved tail. */`);

// Texture resampling overwrites the complete result. Keep the largest scratch
// allocation until renderer shutdown instead of copying and shrinking it per texture.
edit("Xash3DS/engine/client/gl_image.c", "static byte\t*scaledImage = NULL;",
`static size_t scaledCapacity;
static byte	*scaledImage = NULL;`);
edit("Xash3DS/engine/client/gl_image.c", "scaledImage = Mem_Realloc( r_temppool, scaledImage, outWidth * outHeight * 4 );",
`size_t required = (size_t)outWidth * outHeight * 4;
	if( required > scaledCapacity )
	{
		if( scaledImage ) Mem_Free( scaledImage );
		scaledImage = Mem_Alloc( r_temppool, required );
		scaledCapacity = required;
	}`);
edit("Xash3DS/engine/client/gl_image.c", "r_numTextures = 0;\n\tscaledImage = NULL;",
`r_numTextures = 0;
	scaledImage = NULL;
	scaledCapacity = 0;`);
edit("Xash3DS/engine/client/gl_image.c", "Q_memset( r_textures, 0, sizeof( r_textures ));\n\tr_numTextures = 0;",
`if( scaledImage ) Mem_Free( scaledImage );
	scaledImage = NULL;
	scaledCapacity = 0;
	Q_memset( r_textures, 0, sizeof( r_textures ));
	r_numTextures = 0;`);

edit('Xash3DS/engine/common/host.c', 'void EXPORT Host_Shutdown( void )\n{', 'void EXPORT Host_Shutdown( void )\n{\n\tCZUI_Wake();');

const botManager = 'regamelite/dlls/bot/cs_bot_manager.cpp';
edit(botManager, 'void CCSBotManager::ServerActivate()\n{', `void CCSBotManager::ServerActivate()
{
	if (CVAR_GET_FLOAT("cz_bot_match") == 1) {
		CVAR_SET_FLOAT("cz_bot_match", 0);
		CVAR_SET_FLOAT("bot_quota", CVAR_GET_FLOAT("cz_bot_count") > 0 ? clamp((int)CVAR_GET_FLOAT("cz_bot_count"),1,5) : 1);
		CVAR_SET_FLOAT("bot_auto_vacate", 0);
		CVAR_SET_FLOAT("bot_difficulty", clamp((int)CVAR_GET_FLOAT("cz_bot_level"),0,3));
		CVAR_SET_FLOAT("bot_join_after_player", 1);
		CVAR_SET_FLOAT("bot_quota_match", 0);
		CVAR_SET_STRING("bot_join_team", "any");
		CVAR_SET_STRING("bot_chatter", "off");
	}`);
edit(botManager, '\tValidateMapData();\n\tRestartRound();',
    '\tif (cv_bot_quota.value > 0) ValidateMapData();\n\tRestartRound();');
edit(botManager, 'bool CCSBotManager::BotAddCommand(BotProfileTeamType team, bool isFromConsole)', 'static bool czLearnRequested;\n\nbool CCSBotManager::BotAddCommand(BotProfileTeamType team, bool isFromConsole)');
edit(botManager, '\t// create the bot\n\tif (AddBot(profile, team))', `    const bool previousLearnRequest = czLearnRequested;
    char nav[96];
    Q_snprintf(nav, sizeof(nav), "maps/%s.nav", STRING(gpGlobals->mapname));
    czLearnRequested = isFromConsole && !CVAR_GET_FLOAT("cz_lan_match") && GET_FILE_SIZE(nav) <= 0;
    const bool added = AddBot(profile, team);
    czLearnRequested = previousLearnRequest;
    if (added)`);
edit(botManager, 'bool CCSBotManager::AddBot(const BotProfile *profile, BotProfileTeamType team)\n{\n\tif (!g_bEnableCSBot)\n\t\treturn false;',
    'bool CCSBotManager::AddBot(const BotProfile *profile, BotProfileTeamType team)\n{\n\tif (!g_bEnableCSBot)\n\t\treturn false;\n\n\tTheCSBots()->ValidateMapData();\n\tif (!TheNavAreaList.Count() && !czLearnRequested) {\n\t\tCVAR_SET_FLOAT("bot_quota", 0);\n\t\tCONSOLE_ECHO("Bot unavailable: this map needs matching navigation data.\\n");\n\t\treturn false;\n\t}');
// Keep the original merge order, but return to the frame loop between slices.
const navArea = 'regamelite/game_shared/bot/nav_area.cpp';
const navAreaHeader = 'regamelite/game_shared/bot/nav_area.h';
const botLearn = 'regamelite/dlls/bot/cs_bot_learn.cpp';
const meshStep = 'bool StepGeneratedAreaMerge(int &cursor, unsigned budget)';
const areaPath = path.join(root, navArea);
let areaSource = fs.readFileSync(areaPath, 'utf8').replaceAll('\r\n', '\n');
if (!areaSource.includes('bool StepGeneratedAreaMerge(')) {
    const first = areaSource.indexOf('void MergeGeneratedAreas()\n{');
    const last = areaSource.indexOf('\n// Return true if area is more or less square', first);
    if (first < 0 || last < 0) throw Error('Unexpected navigation merge source');
    const merge = areaSource.slice(first, last);
    const a = merge.indexOf('\t\t\tCNavArea *area');
    const b = merge.lastIndexOf('\n\t\t}\n\t}');
    if (a < 0 || b < 0) throw Error('Unexpected navigation merge loop');
    const mergeOneArea = merge.slice(a,b).replaceAll(/^\t\t\t/gm, '\t\t').replace('TheNavAreaList[it]', 'TheNavAreaList[cursor]');
    areaSource = areaSource.slice(0,first) + meshStep + '\n{\n'
        + '\twhile (budget-- && cursor != TheNavAreaList.InvalidIndex())\n\t{\n'
        + '\t\tbool merged = false;\n\t\tdo {\n' + mergeOneArea
        + '\n\t\t} while (false);\n'
        + '\t\tcursor = merged ? TheNavAreaList.Head() : TheNavAreaList.Next(cursor);\n'
        + '\t}\n\treturn cursor == TheNavAreaList.InvalidIndex();\n}\n'
        + areaSource.slice(last);
    fs.writeFileSync(areaPath, areaSource);
}
if (!fs.readFileSync(path.join(root,navAreaHeader),'utf8').includes('bool &changed')) edit(navAreaHeader, 'friend void MergeGeneratedAreas();', 'friend ' + meshStep + ';');
if (!fs.readFileSync(path.join(root,navAreaHeader),'utf8').includes('bool &changed')) edit(navAreaHeader, '\nvoid MergeGeneratedAreas();', '\n' + meshStep + ';\nvoid FinishGeneratedAreaMesh();');
if (!fs.readFileSync(areaPath,'utf8').includes('void FinishGeneratedAreaMesh()')) edit(navArea, '\tConnectGeneratedAreas();\n\tMergeGeneratedAreas();\n\tSquareUpAreas();',
    '\tConnectGeneratedAreas();\n}\n\nvoid FinishGeneratedAreaMesh()\n{\n\tSquareUpAreas();');
// Sweep forward after a merge. Repeat complete passes until no adjacent
// rectangle can merge, avoiding a full prefix scan after every deletion.
edit(navArea, '\t\tcursor = merged ? TheNavAreaList.Head() : TheNavAreaList.Next(cursor);',
    '\t\tif (merged) changed = true;\n'
    + '\t\telse cursor = TheNavAreaList.Next(cursor);\n'
    + '\t\tif (cursor == TheNavAreaList.InvalidIndex() && changed)\n'
    + '\t\t{\n\t\t\tchanged = false;\n\t\t\tcursor = TheNavAreaList.Head();\n\t\t}\n');
const mergeSignature = 'bool StepGeneratedAreaMerge(int &cursor, bool &changed, unsigned budget)';
edit(navArea, meshStep, mergeSignature);
edit(navAreaHeader, 'friend ' + meshStep + ';', 'friend ' + mergeSignature + ';');
edit(navAreaHeader, '\n' + meshStep + ';', '\n' + mergeSignature + ';');
// Walk generated edges in their geometric direction. A malformed edge must
// stop at a missing link or an invalid step instead of looping indefinitely.
const edgeSource = fs.readFileSync(areaPath, 'utf8').replaceAll('\r\n', '\n');
if (!edgeSource.includes('NextGeneratedEdgeNode')) {
    const start = edgeSource.indexOf('void ConnectGeneratedAreas()\n{');
    const end = edgeSource.indexOf('\n// Merge areas together', start);
    if (start < 0 || end < 0) throw Error('Unexpected generated connection source');
    const edge = edgeSource.slice(start, end)
        .replaceAll('node = node->GetConnectedNode(EAST))', 'node = NextGeneratedEdgeNode(node, EAST))')
        .replaceAll('node = node->GetConnectedNode(SOUTH))', 'node = NextGeneratedEdgeNode(node, SOUTH))')
        .replaceAll('; node != area->m_node[', '; node && node != area->m_node[');
    const helper = 'static CNavNode *NextGeneratedEdgeNode(CNavNode *node, NavDirType direction)\n'
        + '{\n\tCNavNode *next = node->GetConnectedNode(direction);\n\tif (!next) return NULL;\n'
        + '\tconst Vector &from = *node->GetPosition();\n\tconst Vector &to = *next->GetPosition();\n'
        + '\tconst bool forward = direction == EAST ? to.x > from.x : to.y > from.y;\n'
        + '\treturn forward ? next : NULL;\n}\n\n';
    fs.writeFileSync(areaPath, edgeSource.slice(0,start)+helper+edge+edgeSource.slice(end));
}
// Generated areas have no loaded overlap records. Track incoming connections
// during this phase so subsuming a rectangle only visits affected neighbors.
edit(navArea, '#include <assert.h>', '#include <assert.h>\n#include <map>\n#include <set>');
edit(navArea, 'NavAreaList TheNavAreaList;',
    'NavAreaList TheNavAreaList;\nstatic bool czIndexGeneratedLinks;\n'
    + 'static std::map<CNavArea *, std::set<CNavArea *> > czIncomingGeneratedLinks;');
edit(navArea, '\tm_connect[dir].AddToTail(con);\n\n\t//static char *dirName',
    '\tm_connect[dir].AddToTail(con);\n\tif (czIndexGeneratedLinks) czIncomingGeneratedLinks[area].insert(this);\n\n\t//static char *dirName');
edit(navArea, '\t// tell the other areas we are going away\n\tFOR_EACH_LL (TheNavAreaList, it)',
    '\t// Merging generated areas already redirects every incoming link.\n\tif (!czIndexGeneratedLinks)\n\tFOR_EACH_LL (TheNavAreaList, it)');
const generatedLinksSource = fs.readFileSync(areaPath,'utf8').replaceAll('\r\n','\n');
if (!generatedLinksSource.includes('replaceIncomingReference')) {
    const fn = generatedLinksSource.indexOf('void CNavArea::MergeAdjacentConnections(');
    const first = generatedLinksSource.indexOf('\tFOR_EACH_LL (TheNavAreaList, it)',fn);
    const last = generatedLinksSource.indexOf('\n}\n',first);
    if (fn < 0 || first < 0 || last < 0) throw Error('Unexpected incoming navigation connections source');
    let apply = generatedLinksSource.slice(first,last);
    apply = apply.replace('\tFOR_EACH_LL (TheNavAreaList, it)\n\t{\n\t\tCNavArea *area = TheNavAreaList[it];',
        '\tauto replaceIncomingReference = [&](CNavArea *area)\n\t{')
        .replace('if (area == this || area == adjArea)\n\t\t\tcontinue;', 'if (area == this || area == adjArea)\n\t\t\treturn;')
        .replace('area->m_connect[dir].AddToTail(connect);',
            'area->m_connect[dir].AddToTail(connect);\n\t\t\t\tif (czIndexGeneratedLinks) czIncomingGeneratedLinks[this].insert(area);');
    const optimized = '\n\tif (czIndexGeneratedLinks) {\n'
        + '\t\tauto incoming = czIncomingGeneratedLinks.find(adjArea);\n'
        + '\t\tif (incoming != czIncomingGeneratedLinks.end()) {\n'
        + '\t\t\tfor (auto area : incoming->second) replaceIncomingReference(area);\n'
        + '\t\t\tczIncomingGeneratedLinks.erase(incoming);\n\t\t}\n'
        + '\t\tfor (int direction=0; direction<NUM_DIRECTIONS; ++direction) {\n'
        + '\t\t\tFOR_EACH_LL (adjArea->m_connect[direction], it) {\n'
        + '\t\t\t\tauto target = czIncomingGeneratedLinks.find(adjArea->m_connect[direction][it].area);\n'
        + '\t\t\t\tif (target != czIncomingGeneratedLinks.end()) target->second.erase(adjArea);\n'
        + '\t\t\t}\n\t\t}\n'
        + '\t} else {\n\t\tFOR_EACH_LL (TheNavAreaList, it) replaceIncomingReference(TheNavAreaList[it]);\n\t}';
    fs.writeFileSync(areaPath, generatedLinksSource.slice(0,first) + apply + ';' + optimized + generatedLinksSource.slice(last));
}
edit(navArea, '\tConnectGeneratedAreas();\n}',
    '\tczIncomingGeneratedLinks.clear();\n\tczIndexGeneratedLinks = true;\n\tConnectGeneratedAreas();\n}');
const finishMesh = 'void FinishGeneratedAreaMesh()\n{\n\tSquareUpAreas();';
if (!fs.readFileSync(areaPath,'utf8').includes('czIndexGeneratedLinks = false;\n\tczIncomingGeneratedLinks.clear();\n\tSquareUpAreas();'))
    edit(navArea, finishMesh, 'void FinishGeneratedAreaMesh()\n{\n\tczIndexGeneratedLinks = false;\n\tczIncomingGeneratedLinks.clear();\n\tSquareUpAreas();');
if (!fs.readFileSync(areaPath,'utf8').includes('AbortNavigationBatchFile();')) edit(navArea, 'void DestroyNavigationMap()\n{',
    'void DestroyNavigationMap()\n{\n\tczIndexGeneratedLinks = false;\n\tczIncomingGeneratedLinks.clear();');
// During one approach analysis the observer and world traces are fixed.
edit(navArea, '#include <set>', '#include <set>\n#include <cmath>');
edit(navArea, '\tfloat length = dir.NormalizeInPlace();\n\n\t// create unique marker',
    '\tfloat length = dir.NormalizeInPlace();\n'
    + '\tif (!std::isfinite(length) || length <= 0.0f || length > 65536.0f) {\n'
    + '\t\tdelete e;\n\t\treturn;\n\t}\n\n\t// create unique marker');
if (!fs.readFileSync(areaPath,'utf8').includes('#include <vector>')) edit(navArea, '#include <set>', '#include <set>\n#include <vector>');
const approach = fs.readFileSync(areaPath,'utf8').replaceAll('\r\n','\n');
if (!approach.includes('approachVisibility')) {
    const first = approach.indexOf('void CNavArea::ComputeApproachAreas ()');
    const last = approach.indexOf('\nCNavAreaGrid::CNavAreaGrid()',first);
    if (first < 0 || last < 0) throw Error('Unexpected tactical approach analysis source');
    const body = approach.slice(first,last)
        .replace('\tenum { MAX_PATH_LENGTH = 256 };',
            '\tstd::vector<signed char> approachVisibility(m_nextID, 0);\n'
            + '\tauto visibleFromEye = [&](const CNavArea *area) {\n'
            + '\t\tsigned char &state = approachVisibility[area->GetID()];\n'
            + '\t\tif (!state) state = area->IsVisible(eye) ? 1 : -1;\n'
            + '\t\treturn state > 0;\n\t};\n\n\tenum { MAX_PATH_LENGTH = 256 };')
        .replace('farArea->IsVisible (eye)', 'visibleFromEye(farArea)')
        .replace('path[i]->IsVisible (eye)', 'visibleFromEye(path[i])')
        .replace('\t\t\t\t// traverse path to find first area', '\t\t\t\tconst int blockedBefore = BlockedIDCount;\n\t\t\t\t// traverse path to find first area')
        .replace('\t\t\t\t\t// we are done with this path\n\t\t\t\t\tbreak;\n\t\t\t\t}',
            '\t\t\t\t\t// we are done with this path\n\t\t\t\t\tbreak;\n\t\t\t\t}\n'
            + '\t\t\t\tif (BlockedIDCount == blockedBefore) break;');
    if (!body.includes('approachVisibility') || !body.includes('BlockedIDCount == blockedBefore'))
        throw Error('Tactical approach analysis patch did not match');
    fs.writeFileSync(areaPath, approach.slice(0,first)+body+approach.slice(last));
}
edit('regamelite/dlls/bot/cs_bot.h', '\tvoid UpdateLearnProcess();',
    '\tvoid UpdateLearnProcess();\n\tbool m_mergingGeneratedAreas;\n\tint m_generatedAreaCursor;');
edit(botLearn, 'void CCSBot::StartLearnProcess()\n{',
    'void CCSBot::StartLearnProcess()\n{\n\tm_mergingGeneratedAreas = false;');
if (!fs.readFileSync(path.join(root,botLearn),'utf8').includes('m_generatedAreaPassChanged = false;')) edit(botLearn, '\t\t\tStartAnalyzeAlphaProcess();\n\t\t\treturn;',
    '\t\t\tm_mergingGeneratedAreas = true;\n\t\t\tm_generatedAreaCursor = TheNavAreaList.Head();\n\t\t\tm_generatedAreaPassChanged = false;\n\t\t\tstartProgressMeter("Merging navigation areas...");\n\t\t\tCONSOLE_ECHO("Merging navigation areas in slices...\\n");\n\t\t\treturn;');
edit(botLearn, 'void CCSBot::UpdateLearnProcess()\n{', 'void CCSBot::UpdateLearnProcess()\n{\n'
    + '\tif (m_mergingGeneratedAreas)\n\t{\n'
    + '\t\tif (!StepGeneratedAreaMerge(m_generatedAreaCursor, m_generatedAreaPassChanged, 128)) return;\n'
    + '\t\tm_mergingGeneratedAreas = false;\n\t\tFinishGeneratedAreaMesh();\n\t\tStartAnalyzeAlphaProcess();\n\t\treturn;\n\t}\n');
edit('regamelite/dlls/bot/cs_bot.h', '\tint m_generatedAreaCursor;',
    '\tint m_generatedAreaCursor;\n\tbool m_generatedAreaPassChanged;');
edit(botLearn, '\tQ_sprintf (cmd, "changelevel %s\\n", STRING (gpGlobals->mapname));',
    '\tif (CVAR_GET_FLOAT("cz_nav_batch")) {\n\t\tCVAR_SET_FLOAT("cz_nav_batch_saved", 1);\n\t\treturn;\n\t}\n'
    + '\tQ_sprintf (cmd, "changelevel %s\\n", STRING (gpGlobals->mapname));');
edit(botLearn, 'void CCSBot::StartAnalyzeAlphaProcess()\n{',
    'void CCSBot::StartAnalyzeAlphaProcess()\n{\n\tCONSOLE_ECHO("Analyzing hiding spots and approaches...\\n");');
edit(botLearn, 'void CCSBot::StartAnalyzeBetaProcess()\n{',
    'void CCSBot::StartAnalyzeBetaProcess()\n{\n\tCONSOLE_ECHO("Analyzing encounters and sniper spots...\\n");');
edit(botLearn, 'void CCSBot::UpdateSaveProcess()\n{',
    'void CCSBot::UpdateSaveProcess()\n{\n\tCONSOLE_ECHO("Saving generated bot navigation...\\n");');
edit(botLearn, '"Merging navigation areas in slices...\\n");',
    '"Merging navigation areas in slices...\\n");\n\t\t\tCVAR_SET_FLOAT("cz_nav_batch_stage", 1);');
edit(botLearn, '"Analyzing hiding spots and approaches...\\n");',
    '"Analyzing hiding spots and approaches...\\n");\n\tCVAR_SET_FLOAT("cz_nav_batch_stage", 2);');
edit(botLearn, '"Analyzing encounters and sniper spots...\\n");',
    '"Analyzing encounters and sniper spots...\\n");\n\tCVAR_SET_FLOAT("cz_nav_batch_stage", 3);');
edit(botLearn, '"Saving generated bot navigation...\\n");',
    '"Saving generated bot navigation...\\n");\n\tCVAR_SET_FLOAT("cz_nav_batch_stage", 4);');
edit(botLearn, 'float progress = (double (_currentIndex) / double (_navAreaCount)) * 0.5f;',
    'float progress = _navAreaCount ? 50.0f * _currentIndex / _navAreaCount : 50.0f;\n'
    + '\tif (CVAR_GET_FLOAT("cz_nav_batch")) CVAR_SET_FLOAT("cz_nav_batch_progress", progress);');
edit(botLearn, 'float progress = (double (_currentIndex) / double (_navAreaCount) + 1.0f) * 0.5f;',
    'float progress = _navAreaCount ? 50.0f + 50.0f * _currentIndex / _navAreaCount : 100.0f;\n'
    + '\tif (CVAR_GET_FLOAT("cz_nav_batch")) CVAR_SET_FLOAT("cz_nav_batch_progress", progress);');
if (!fs.readFileSync(path.join(root,botLearn),'utf8').includes('cz_nav_pc_trace')) edit(botLearn, '\tarea->ComputeSpotEncounters();\n\tarea->ComputeSniperSpots();',
    '\tconst bool trace = CVAR_GET_FLOAT("cz_nav_pc_trace") != 0.0f;\n'
    + '\tif (trace) CONSOLE_ECHO("NAV area %u encounters\\n", area->GetID());\n'
    + '\tarea->ComputeSpotEncounters();\n'
    + '\tif (trace) CONSOLE_ECHO("NAV area %u sniper spots\\n", area->GetID());\n'
    + '\tarea->ComputeSniperSpots();\n'
    + '\tif (trace) CONSOLE_ECHO("NAV area %u complete\\n", area->GetID());');
// Sniper classification only updates when a visible sample increases the
// maximum range. Avoid tracing samples that cannot change that result.
edit(navArea, '\t\t\t\twalkable.z = area->GetZ(&walkable) + HalfHumanHeight;\n\n\t\t\t\t// check line of sight',
    '\t\t\t\twalkable.z = area->GetZ(&walkable) + HalfHumanHeight;\n'
    + '\t\t\t\tif ((eye - walkable).LengthSquared() <= farthestRangeSq) continue;\n\n'
    + '\t\t\t\t// check line of sight');
edit(navArea, 'void CNavArea::AddSpotEncounters(const class CNavArea *from, NavDirType fromDir, const CNavArea *to, NavDirType toDir)',
    'static bool IsValidNavTracePoint(const Vector &point)\n{\n'
    + '\treturn std::isfinite(point.x) && std::isfinite(point.y) && std::isfinite(point.z) &&\n'
    + '\t\tfabsf(point.x) < 65536.0f && fabsf(point.y) < 65536.0f && fabsf(point.z) < 65536.0f;\n}\n\n'
    + 'void CNavArea::AddSpotEncounters(const class CNavArea *from, NavDirType fromDir, const CNavArea *to, NavDirType toDir)');
edit(navArea, '\tbool done = false;\n\tfor (float along = 0.0f; !done; along += stepSize)\n\t{\n\t\t// make sure we check the endpoint of the path segment\n\t\tif (along >= length)\n\t\t{\n\t\t\talong = length;\n\t\t\tdone = true;\n\t\t}',
    '\tconst int steps = (int)ceilf(length / stepSize);\n'
    + '\tfor (int step = 0; step <= steps; ++step)\n\t{\n'
    + '\t\tconst float along = step == steps ? length : step * stepSize;');
edit(navArea, '\t\teye = e->path.from + along * dir;\n\n\t\t// check each hiding spot',
    '\t\teye = e->path.from + along * dir;\n\t\tif (!IsValidNavTracePoint(eye)) continue;\n\n\t\t// check each hiding spot');
edit(navArea, '\t\t\tconst Vector *spotPos = spot->GetPosition();\n\n\t\t\tdelta.x = spotPos->x - eye.x;',
    '\t\t\tconst Vector *spotPos = spot->GetPosition();\n\t\t\tif (!IsValidNavTracePoint(*spotPos)) continue;\n\n'
    + '\t\t\tdelta.x = spotPos->x - eye.x;');
// Each generated area's NAV record is independent after the shared header.
const navFile = 'regamelite/game_shared/bot/nav_file.cpp';
const navHeader = 'regamelite/game_shared/bot/nav_file.h';
edit(navHeader, 'bool SaveNavigationMap(const char *filename);', [
    'bool SaveNavigationMap(const char *filename);',
    'void BeginNavigationBatchFile();',
    'bool WriteNavigationBatchArea(CNavArea *area);',
    'bool FinishNavigationBatchFile(const char *filename);',
    'void AbortNavigationBatchFile();'
].join('\n'));
edit(navAreaHeader, 'void ComputeSpotEncounters();',
    'void ClearGeneratedEncounters();\n\tvoid ComputeSpotEncounters();');
if (!fs.readFileSync(path.join(root, navArea),'utf8').includes('void CNavArea::ClearGeneratedEncounters()'))
edit(navArea, 'void CNavArea::ComputeSpotEncounters()\n{',
    'void CNavArea::ClearGeneratedEncounters()\n{\n\tm_spotEncounterList.PurgeAndDeleteElements();\n}\n\n'
    + 'void CNavArea::ComputeSpotEncounters()\n{');
edit(navArea, 'void DestroyNavigationMap()\n{\n\tczIndexGeneratedLinks = false;',
    'void DestroyNavigationMap()\n{\n\tAbortNavigationBatchFile();\n\tczIndexGeneratedLinks = false;');
edit(navFile, 'bool SaveNavigationMap(const char *filename)\n{',
    'static FILE *OpenNavigationFile(const char *filename)\n{');
edit(navFile, 'if (filename == NULL)\n\t\treturn false;\n\n\t// Store the NAV file',
    'if (filename == NULL)\n\t\treturn NULL;\n\n\t// Store the NAV file');
edit(navFile, 'if (!fd)\n\t\treturn false;\n\n\t// store "magic number"',
    'if (!fd)\n\t\treturn NULL;\n\n\t// store "magic number"');
edit(navFile, 'if (bspFilename == NULL)\n\t\treturn false;',
    'if (bspFilename == NULL) {\n\t\tQ_close(fd);\n\t\treturn NULL;\n\t}');
edit(navFile, '\t// store each area\n\tFOR_EACH_LL (TheNavAreaList, it)',
    '\treturn fd;\n}\n\nbool SaveNavigationMap(const char *filename)\n{\n'
    + '\tFILE *fd = OpenNavigationFile(filename);\n\tif (!fd) return false;\n'
    + '\tconst unsigned version = 5;\n\t// store each area\n\tFOR_EACH_LL (TheNavAreaList, it)');
edit(navFile, '// Performs a lightweight sanity-check of the specified map',
    'static FILE *czNavigationBatchFile;\nstatic char czNavigationBatchPath[272];\nstatic unsigned czNavigationBatchAreas;\n\n'
    + 'void AbortNavigationBatchFile()\n{\n'
    + '\tif (czNavigationBatchFile) Q_close(czNavigationBatchFile);\n'
    + '\tczNavigationBatchFile = NULL;\n'
    + '\tif (czNavigationBatchPath[0]) remove(czNavigationBatchPath);\n\tczNavigationBatchPath[0] = 0;\n}\n\n'
    + 'void BeginNavigationBatchFile()\n{\n\tAbortNavigationBatchFile();\n'
    + '\tchar game[256];\n\tGET_GAME_DIR(game);\n'
    + '\tQ_snprintf(czNavigationBatchPath, sizeof(czNavigationBatchPath), "%s/maps/%s.nav.tmp", game, STRING(gpGlobals->mapname));\n'
    + '\tczNavigationBatchFile = OpenNavigationFile(czNavigationBatchPath);\n\tczNavigationBatchAreas = 0;\n}\n\n'
    + 'bool WriteNavigationBatchArea(CNavArea *area)\n{\n'
    + '\tif (!czNavigationBatchFile) return false;\n'
    + '\tarea->Save(czNavigationBatchFile, 5);\n\tarea->ClearGeneratedEncounters();\n'
    + '\t++czNavigationBatchAreas;\n\treturn !ferror(czNavigationBatchFile);\n}\n\n'
    + 'bool FinishNavigationBatchFile(const char *filename)\n{\n'
    + '\tif (!czNavigationBatchFile || Q_strcmp(filename, czNavigationBatchPath) ||\n'
    + '\t\tczNavigationBatchAreas != (unsigned)TheNavAreaList.Count() || ferror(czNavigationBatchFile)) {\n'
    + '\t\tAbortNavigationBatchFile();\n\t\treturn false;\n\t}\n'
    + '\tconst bool saved = Q_close(czNavigationBatchFile) == 0;\n'
    + '\tczNavigationBatchFile = NULL;\n'
    + '\tif (!saved) remove(czNavigationBatchPath);\n\tczNavigationBatchPath[0] = 0;\n\treturn saved;\n}\n\n'
    + '// Performs a lightweight sanity-check of the specified map');
edit(botLearn, '\tm_processMode = PROCESS_ANALYZE_BETA;\n\tm_analyzeIter = TheNavAreaList.Head ();',
    '\tm_processMode = PROCESS_ANALYZE_BETA;\n'
    + '\tif (CVAR_GET_FLOAT("cz_nav_batch")) BeginNavigationBatchFile();\n\tm_analyzeIter = TheNavAreaList.Head ();');
edit(botLearn, '\tif (trace) CONSOLE_ECHO("NAV area %u complete\\n", area->GetID());',
    '\tif (CVAR_GET_FLOAT("cz_nav_batch") && !WriteNavigationBatchArea(area)) return false;\n'
    + '\tif (trace) CONSOLE_ECHO("NAV area %u complete\\n", area->GetID());');
// Navigation files contain exact list sizes. Avoid reserving more nodes than
// needed for each path and resolve spot IDs once against a map-local index.
const navLoadFile = 'regamelite/game_shared/bot/nav_file.cpp';
if (fs.readFileSync(path.join(root,navLoadFile),'utf8').includes('#include <algorithm>')) {
    edit(navLoadFile, '#include <vector>', '#include <vector>\n#include <new>\n\nextern "C" void *CZNav_AllocStorage(size_t bytes);');
} else edit(navLoadFile, '#include <assert.h>', '#include <assert.h>\n#include <algorithm>\n#include <vector>\n#include <new>\n\nextern "C" void *CZNav_AllocStorage(size_t bytes);');
edit('regamelite/game_shared/steam_util.h',
    '\tbool Read(void *data, int length);',
    '\tbool Read(void *data, int length);\n\tint BytesRemaining() const { return m_bytesLeft; }');
edit('regamelite/game_shared/bot/nav_area.h',
    '\tNavErrorType PostLoad();',
    '\tNavErrorType PostLoad(HidingSpot *const *spots, int spotCount);');
edit(navLoadFile,
    'NavErrorType CNavArea::PostLoad()',
    'NavErrorType CNavArea::PostLoad(HidingSpot *const *spots, int spotCount)');
edit(navLoadFile,
    '\t\t\torder->spot = GetHidingSpotByID(order->id);',
    '\t\t\tconst unsigned int id = order->id;\n'
    + '\t\t\tconst auto end = spotCount ? spots + spotCount : spots;\n'
    + '\t\t\tconst auto found = spotCount ? std::lower_bound(spots, end, id,\n'
    + '\t\t\t\t[](const HidingSpot *spot, unsigned int value) { return spot->GetID() < value; }) : end;\n'
    + '\t\t\torder->spot = found != end && (*found)->GetID() == id ? *found : NULL;');
if (!fs.readFileSync(path.join(root, navLoadFile),'utf8').includes('m_loadedEncounters ='))
edit(navLoadFile,
    '\tfor (unsigned int e = 0; e < count; ++e)\n\t{\n\t\tSpotEncounter *encounter = new SpotEncounter;',
    '\tif (count <= (unsigned int)file->BytesRemaining() / 11)\n\t\tm_spotEncounterList.EnsureCapacity(count);\n'
    + '\tfor (unsigned int e = 0; e < count; ++e)\n\t{\n\t\tSpotEncounter *encounter = new SpotEncounter;');
edit(navLoadFile,
    '\t\tencounter->toDir = static_cast<NavDirType>(dir);\n\n\t\t// read list of spots along this path\n\t\tunsigned char spotCount;\n\t\tfile->Read(&spotCount, sizeof(unsigned char));\n\n\t\tSpotOrder order;',
    '\t\tencounter->toDir = static_cast<NavDirType>(dir);\n\n\t\t// read list of spots along this path\n\t\tunsigned char spotCount;\n\t\tfile->Read(&spotCount, sizeof(unsigned char));\n\t\tencounter->spotList.EnsureCapacity(spotCount);\n\t\tSpotOrder order;');
edit(navLoadFile,
    '\t// allow areas to connect to each other, etc\n\tFOR_EACH_LL (TheNavAreaList, it)\n\t{\n\t\tCNavArea *area = TheNavAreaList[it];\n\t\tarea->PostLoad();\n\t}',
    '\t// Use a single sorted index to resolve encounter references during load.\n'
    + '\tstd::vector<HidingSpot *> spots;\n'
    + '\tspots.reserve(TheHidingSpotList.Count());\n'
    + '\tFOR_EACH_LL (TheHidingSpotList, index)\n\t\tspots.push_back(TheHidingSpotList[index]);\n'
    + '\tstd::stable_sort(spots.begin(), spots.end(),\n'
    + '\t\t[](const HidingSpot *left, const HidingSpot *right) { return left->GetID() < right->GetID(); });\n'
    + '\tFOR_EACH_LL (TheNavAreaList, it)\n\t\tTheNavAreaList[it]->PostLoad(spots.data(), spots.size());');
edit(navLoadFile,
    '\tSteamFile navFile(filename);',
    '\tCONSOLE_ECHO("Loading bot navigation: %s\\n", filename);\n\tSteamFile navFile(filename);');
edit(navLoadFile,
    '\t// add the areas to the grid\n\tTheNavAreaGrid.Initialize(extent.lo.x, extent.hi.x, extent.lo.y, extent.hi.y);',
    '\tCONSOLE_ECHO("Read %u bot navigation areas\\n", count);\n'
    + '\t// add the areas to the grid\n\tTheNavAreaGrid.Initialize(extent.lo.x, extent.hi.x, extent.lo.y, extent.hi.y);');

// Loaded encounters have a shared area lifetime. Store their objects together
// and keep pointer identity and iteration order for the existing bot callers.
edit(navAreaHeader, '\tSpotEncounterList m_spotEncounterList;',
    '\tSpotEncounter *m_loadedEncounters;\n\tSpotEncounterList m_spotEncounterList;');
edit(navArea, 'void CNavArea::Initialize()\n{',
    'void CNavArea::Initialize()\n{\n\tm_loadedEncounters = NULL;');
edit(navArea, 'void CNavArea::Strip()\n{\n\tm_approachCount = 0;\n\tm_spotEncounterList.PurgeAndDeleteElements();\t// memory leak',
    'void CNavArea::Strip()\n{\n\tm_approachCount = 0;\n\tClearGeneratedEncounters();');
edit(navArea, 'CNavArea::~CNavArea()\n{',
    'CNavArea::~CNavArea()\n{\n\tClearGeneratedEncounters();');
if (!fs.readFileSync(path.join(root,navArea),'utf8').includes('if (m_loadedEncounters)')) edit(navArea,
    'void CNavArea::ClearGeneratedEncounters()\n{\n\tm_spotEncounterList.PurgeAndDeleteElements();\n}',
    'void CNavArea::ClearGeneratedEncounters()\n{\n'
    + '\tif (m_loadedEncounters)\n\t{\n'
    + '\t\tm_spotEncounterList.Purge();\n'
    + '\t\tdelete[] m_loadedEncounters;\n'
    + '\t\tm_loadedEncounters = NULL;\n\t}\n'
    + '\telse\n\t{\n\t\tm_spotEncounterList.PurgeAndDeleteElements();\n\t}\n}');
edit(navArea, '\tm_spotEncounterList.RemoveAll();\n\n\tif (cv_bot_quicksave.value',
    '\tClearGeneratedEncounters();\n\n\tif (cv_bot_quicksave.value');
edit(navLoadFile, '\t\tSpotEncounter *encounter = new SpotEncounter;',
    '\t\tSpotEncounter *encounter = m_loadedEncounters ? &m_loadedEncounters[e] : new SpotEncounter;');
if (!fs.readFileSync(path.join(root,navLoadFile),'utf8').includes('m_loadedEncounters =')) edit(navLoadFile,
    '\tif (count <= (unsigned int)file->BytesRemaining() / 11)\n\t\tm_spotEncounterList.EnsureCapacity(count);',
    '\tif (count && count <= (unsigned int)file->BytesRemaining() / 11)\n\t{\n'
    + '\t\tm_loadedEncounters = new SpotEncounter[count];\n'
    + '\t\tm_spotEncounterList.EnsureCapacity(count);\n\t}');
edit(navArea, '#include <vector>',
    '#include <vector>\n\nextern "C" void CZNav_FreeStorage(void *storage);');
edit(navArea,
    '\t\tm_spotEncounterList.Purge();\n\t\tdelete[] m_loadedEncounters;',
    '\t\tfor (int i = 0; i < m_spotEncounterList.Count(); ++i)\n'
    + '\t\t\tm_loadedEncounters[i].~SpotEncounter();\n'
    + '\t\tm_spotEncounterList.Purge();\n\t\tCZNav_FreeStorage(m_loadedEncounters);');
edit(navLoadFile,
    '\tif (count && count <= (unsigned int)file->BytesRemaining() / 11)\n\t{\n\t\tm_loadedEncounters = new SpotEncounter[count];',
    '\tif (count && count <= (unsigned int)file->BytesRemaining() / 11 && count <= SIZE_MAX / sizeof(SpotEncounter))\n\t{\n'
    + '\t\tm_loadedEncounters = static_cast<SpotEncounter *>(CZNav_AllocStorage(count * sizeof(SpotEncounter)));\n'
    + '\t\tfor (unsigned int i = 0; i < count; ++i)\n\t\t\tnew (&m_loadedEncounters[i]) SpotEncounter;');
// Release outgoing navigation before the engine allocates the next map's data.
edit('regamelite/dlls/bot/cs_bot_manager.cpp',
    'void CCSBotManager::ServerDeactivate()\n{\n\tm_bServerActive = false;\n}',
    'void CCSBotManager::ServerDeactivate()\n{\n\tm_bServerActive = false;\n'
    + '\tDestroyNavigationMap();\n\tm_isMapDataLoaded = false;\n}');
// The handheld draws numbered menus. Archived Steam VGUI preferences must
// not send players to desktop menus or reject the handheld's menuselect events.
edit('regamelite/dlls/player.cpp',
    '\tpszKeyVal = GET_KEY_VALUE(infobuffer, "_vgui_menus");\n\n\tif (Q_strcmp(pszKeyVal, ""))\n\t\tm_bVGUIMenus = Q_atoi(pszKeyVal) != 0;\n\telse\n\t\tm_bVGUIMenus = true;',
    '\tm_bVGUIMenus = false; // The 3DS client uses numbered menus.');
edit('csclient/cl_dll/hud/hud.cpp', 'CVAR_CREATE( "_vgui_menus", "1", FCVAR_ARCHIVE | FCVAR_USERINFO );',
    'CVAR_CREATE( "_vgui_menus", "0", FCVAR_ARCHIVE | FCVAR_USERINFO );');
// joinclass is issued by the handheld faction buttons and must close the HUD menu.
edit('regamelite/dlls/client.cpp',
    '\t\t\tHandleMenu_ChooseAppearance(player, slot);\n\t\t}\n\t\telse if (player->pev->deadflag == DEAD_NO)',
    '\t\t\tHandleMenu_ChooseAppearance(player, slot);\n\t\t\tif (player->m_iMenu == Menu_OFF)\n'
    + '\t\t\t\tShowMenu(player, 0, 0, FALSE, "");\n\t\t}\n\t\telse if (player->pev->deadflag == DEAD_NO)');

// Adaptive difficulty changes aim variation only, below Expert in a
// match where every active human is on the same side.
const assistWeapon = 'regamelite/dlls/bot/cs_bot_weapon.cpp';
edit(assistWeapon, '// Fire our active weapon towards our current enemy', `static int czStreakTeam, czStreak;
void CZAssist_Round(int team)
{
 if (!team) { czStreakTeam=czStreak=0; return; }
 czStreak=team==czStreakTeam ? Q_min(czStreak+1,8) : 1;
 czStreakTeam=team;
}

static float CZAssist_AimError(const CCSBot *bot)
{
 if (cv_bot_difficulty.value >= 3.0f || !CVAR_GET_FLOAT("cz_adaptive_bots") || czStreak<2) return 1.0f;
 int humans=0;
 for (int slot=1; slot<=gpGlobals->maxClients; ++slot) {
  CBasePlayer *player=static_cast<CBasePlayer *>(UTIL_PlayerByIndex(slot));
  if (!player || player->IsBot() || player->has_disconnected || (player->pev->flags & FL_DORMANT)) continue;
  if (player->m_iTeam!=CT && player->m_iTeam!=TERRORIST) continue;
  if (humans && humans!=player->m_iTeam) return 1.0f;
  humans=player->m_iTeam;
 }
 if (!humans) return 1.0f;
 const bool ally=bot->m_iTeam==humans;
 if (czStreakTeam!=humans) {
  const float help=Q_min(czStreak-1,4)*0.15f;
  return ally ? 1.0f-help*0.45f : 1.0f+help;
 }
 if (ally || czStreak<3) return 1.0f;
 const float oneLevel=cv_bot_difficulty.value<1.0f ? 0.35f : 0.28f;
 const float progression=czStreak==3 ? 0.5f : czStreak==4 ? 0.75f : 1.0f;
 return 1.0f-oneLevel*progression;
}

// Fire our active weapon towards our current enemy`);
edit('regamelite/dlls/multiplay_gamerules.cpp',
    'void CHalfLifeMultiplay::RestartRound()\n{',
    'extern void CZAssist_Round(int team);\n\nvoid CHalfLifeMultiplay::RestartRound()\n{\n'
    + '\tCZAssist_Round(m_bCompleteReset || !m_bFirstConnected ? 0 : '
    + 'm_iRoundWinStatus == WINSTATUS_CTS ? CT : m_iRoundWinStatus == WINSTATUS_TERRORISTS ? TERRORIST : 0);');
edit(assistWeapon, 'float error = maxOffset * (1 - accuracy);', `float error = maxOffset * (1 - accuracy);
	if (GetProfile()->GetSkill() <= 0.25f)
	{
		// Keep the existing variation and gun recoil, but moving bots cannot
		// settle their aim as precisely. Some bursts overshoot their target.
		const bool strafing = pev->velocity.Length2D() > 75.0f;
		const float movementError = strafing ? 1.80f : 1.25f;
		const float overshoot = RANDOM_FLOAT(0.0f, 1.0f) < (strafing ? 0.42f : 0.22f) ? 1.65f : 1.0f;
		error = (error * movementError + (strafing ? 8.0f : 3.0f)) * overshoot;
	}
	error *= CZAssist_AimError(this);`);

// Model lighting only. Regular depth testing still occludes players behind walls.
if (!fs.readFileSync(path.join(root,'csclient/cl_dll/studio/StudioModelRenderer.cpp'),'utf8').includes('const float floor ='))
edit('csclient/cl_dll/studio/StudioModelRenderer.cpp',
    '\t\tIEngineStudio.StudioSetupLighting(&lighting);\n\n\t\tm_pPlayerInfo =',
    '\t\tif (CVAR_GET_FLOAT("cz_player_shadow_lift"))\n\t\t{\n'
    + '\t\t\tconst float peak = fmaxf(lighting.color[0], fmaxf(lighting.color[1], lighting.color[2]));\n'
    + '\t\t\tconst float lift = fmaxf(0.0f, 0.25f - peak);\n'
    + '\t\t\tfor (int channel = 0; channel < 3; ++channel) lighting.color[channel] += lift;\n'
    + '\t\t}\n\t\tIEngineStudio.StudioSetupLighting(&lighting);\n\n\t\tm_pPlayerInfo =');

edit('csclient/cl_dll/hud/scoreboard.cpp',
    'xstart     = 0.125f * ScreenWidth;\n\t\t\txend       = ScreenWidth - xstart;\n\t\t\tystart     = 90;\n\t\t\tyend       = ScreenHeight - ystart;',
    'xstart     = 0.035f * ScreenWidth;\n\t\t\txend       = ScreenWidth - xstart;\n\t\t\tystart     = 0.075f * ScreenHeight;\n\t\t\tyend       = ScreenHeight - ystart;');
const deathFeed = 'csclient/cl_dll/hud/death.cpp';
edit(deathFeed, 'int CHudDeathNotice :: Draw( float flTime )\n{', `extern "C" float CZCS_KillFeedScale(void);
#define deathNameScale CZCS_KillFeedScale()
static int DrawDeathName(int x, int y, const char *name, const float *rgb)
{
 return DrawUtils::DrawHudString(x,y,ScreenWidth,name,
     rgb ? int(rgb[0]*255) : 230, rgb ? int(rgb[1]*255) : 230,
     rgb ? int(rgb[2]*255) : 220, deathNameScale);
}

int CHudDeathNotice :: Draw( float flTime )
{`);
edit(deathFeed,'DrawUtils::ConsoleStringLen(rgDeathNoticeList[i].szVictim)','DrawUtils::HudStringLen(rgDeathNoticeList[i].szVictim, deathNameScale)');
edit(deathFeed,'DrawUtils::ConsoleStringLen( rgDeathNoticeList[i].szKiller )','DrawUtils::HudStringLen(rgDeathNoticeList[i].szKiller, deathNameScale)');
edit(deathFeed,'DrawUtils::DrawConsoleString( x, y, rgDeathNoticeList[i].szKiller )','DrawDeathName(x, y, rgDeathNoticeList[i].szKiller, rgDeathNoticeList[i].KillerColor)');
edit(deathFeed,'DrawUtils::DrawConsoleString( x, y, rgDeathNoticeList[i].szVictim )','DrawDeathName(x, y, rgDeathNoticeList[i].szVictim, rgDeathNoticeList[i].VictimColor)');

edit('Xash3DS/engine/client/vid_common.c', 'Cvar_Get( "gamma", "1.0", CVAR_ARCHIVE, "gamma amount" )',
    'Cvar_Get( "gamma", "2.5", CVAR_ARCHIVE, "gamma amount" )');
for(const file of ['cl_video.c','gl_backend.c'])
    edit('Xash3DS/engine/client/'+file, 'bound( 0.5f, vid_gamma->value, 2.3f )',
        'bound( 0.5f, vid_gamma->value, 3.0f )');


{
 const file=path.join(root,'csclient/cl_dll/hud/scoreboard.cpp');
 const source=fs.readFileSync(file,'utf8');
 if (!source.includes('constexpr float scoreTextScale')) {
  const scaled=source.replace(/(DrawUtils::DrawHudString(?:Reverse)?\([^\r\n]+) \);/g,'$1, scoreTextScale );');
  if (source===scaled) throw Error('Score text draw context missing');
  fs.writeFileSync(file,scaled.replace('#define ROW_GAP  15','#define ROW_GAP  18\nstatic constexpr float scoreTextScale=1.15f;'));
 }
}

// Defusers break away when hit early, but finish a near-complete defuse.
const defuseState = 'regamelite/dlls/bot/states/cs_bot_defuse_bomb.cpp';
edit(defuseState, '\t// look at the bomb\n', `	CBasePlayer *attacker = me->GetAttacker();
	if (attacker && attacker->IsAlive() && attacker->m_iTeam != me->m_iTeam &&
		me->GetTimeSinceAttacked() < 0.6f)
	{
		float remaining = 99.0f;
		CBaseEntity *entity = NULL;
		while ((entity = UTIL_FindEntityByClassname(entity, "grenade")) != NULL)
		{
			CGrenade *bomb = static_cast<CGrenade *>(entity);
			if (bomb->m_bIsC4 && bomb->m_bStartDefuse && static_cast<CBaseEntity *>(bomb->m_pBombDefuser) == me)
			{
				remaining = bomb->m_flDefuseCountDown - gpGlobals->time;
				break;
			}
		}
		if (remaining > 1.0f)
		{
			if (me->IsVisible(attacker)) me->Attack(attacker);
			else me->Idle();
			return;
		}
	}

	// look at the bomb
`);
const moveBomb = 'regamelite/dlls/bot/states/cs_bot_move_to.cpp';
edit(moveBomb, '\t// build path to, or nearly to, goal position\n\tme->ComputePath(TheNavAreaGrid.GetNavArea(&m_goalPosition), &m_goalPosition, route);',
    '\t// Use the bomb’s actual floor, including after it falls from a ledge.\n'
    + '\tCNavArea *goal = TheNavAreaGrid.GetNavArea(&m_goalPosition, me->GetTask()==CCSBot::DEFUSE_BOMB ? 40.0f : 120.0f);\n'
    + '\tif (!goal && me->GetTask()==CCSBot::DEFUSE_BOMB) goal = TheNavAreaGrid.GetNearestNavArea(&m_goalPosition);\n'
    + '\tme->ComputePath(goal, &m_goalPosition, route);');
edit(moveBomb,
    'Vector toBomb = *bombPos - me->pev->origin + Vector(0, 0, me->GetFeetZ());\n\n\t\t\t\t\t\tif (toBomb.IsLengthLessThan(defuseRange))',
    'Vector feet(me->pev->origin.x, me->pev->origin.y, me->GetFeetZ());\n'
    + '\t\t\t\t\t\tVector toBomb = *bombPos - feet;\n'
    + '\t\t\t\t\t\tTraceResult access;\n'
    + '\t\t\t\t\t\tUTIL_TraceLine(me->pev->origin+me->pev->view_ofs, *bombPos+Vector(0,0,4), ignore_monsters, me->edict(), &access);\n'
    + '\t\t\t\t\t\tif (fabsf(toBomb.z)<40.0f && toBomb.IsLengthLessThan(defuseRange) && access.flFraction==1.0f)');
edit('regamelite/dlls/bot/cs_bot.h',
    '\tVector m_goalPosition;\n\tRouteType m_routeType;',
    '\tVector m_goalPosition;\n\tVector m_bombRouteCheckPosition;\n\tfloat m_bombRouteCheckTime;\n'
    + '\tbool m_bombRouteRetried;\n\tRouteType m_routeType;');
edit(moveBomb, '\tm_radioedPlan = false;\n\tm_askedForCover = false;',
    '\tm_radioedPlan = false;\n\tm_askedForCover = false;\n'
    + '\tm_bombRouteCheckPosition=me->pev->origin;\n\tm_bombRouteCheckTime=gpGlobals->time;\n\tm_bombRouteRetried=false;');
edit(moveBomb, '\t// look around\n\tme->UpdateLookAround();', `	if (me->GetTask()==CCSBot::DEFUSE_BOMB)
	{
		if ((me->pev->origin-m_bombRouteCheckPosition).LengthSquared()>48.0f*48.0f)
		{
			m_bombRouteCheckPosition=me->pev->origin;
			m_bombRouteCheckTime=gpGlobals->time;
		}
		else if (gpGlobals->time-m_bombRouteCheckTime>8.0f)
		{
			const Vector *bomb=me->GetGameState()->GetBombPosition();
			if (!bomb || m_bombRouteRetried)
			{
				me->Idle();
				return;
			}
			m_bombRouteRetried=true;
			m_bombRouteCheckTime=gpGlobals->time;
			CNavArea *floor=TheNavAreaGrid.GetNavArea(bomb,40.0f);
			if (!floor) floor=TheNavAreaGrid.GetNearestNavArea(bomb);
			me->ComputePath(floor,bomb,FASTEST_ROUTE);
		}
	}
	// look around
	me->UpdateLookAround();`);
const plantState = 'regamelite/dlls/bot/states/cs_bot_plant_bomb.cpp';
edit(plantState, '\tif (holdingC4)\n\t\tme->PrimaryAttack();\n\telse', `	if (holdingC4)
	{
		// Keep the plant off drop-offs when a nearby ledge has insufficient support.
		const Vector feet(me->pev->origin.x,me->pev->origin.y,me->GetFeetZ());
		const Vector offsets[]={Vector(9,0,0),Vector(-9,0,0),Vector(0,9,0),Vector(0,-9,0)};
		for (const Vector &offset : offsets)
		{
			TraceResult ground;
			const Vector edge=feet+offset;
			UTIL_TraceLine(edge+Vector(0,0,12),edge-Vector(0,0,18),ignore_monsters,me->edict(),&ground);
			if (ground.flFraction!=1.0f || ground.fStartSolid) continue;
			CNavArea *area=me->GetLastKnownArea();
			if (area && (*area->GetCenter()-feet).LengthSquared()>24.0f*24.0f)
			{
				me->MoveTo(area->GetCenter(),FASTEST_ROUTE);
				return;
			}
			break;
		}
		me->PrimaryAttack();
	}
	else`);
// Roll a short hesitation once per target acquisition. Keep existing aim error,
// recoil, burst cadence and surprise logic independent of this delay.
edit('regamelite/dlls/bot/cs_bot.h',
    '\tfloat m_currentEnemyAcquireTimestamp;',
    '\tfloat m_currentEnemyAcquireTimestamp;\n\tfloat m_engagementDelay;');
edit('regamelite/dlls/bot/cs_bot_init.cpp',
    '\tm_currentEnemyAcquireTimestamp = 0.0f;',
    '\tm_currentEnemyAcquireTimestamp = 0.0f;\n\tm_engagementDelay = 0.0f;');
edit('regamelite/dlls/bot/cs_bot.cpp',
    '\t\tm_currentEnemyAcquireTimestamp = gpGlobals->time;',
    '\t\tm_currentEnemyAcquireTimestamp = gpGlobals->time;\n'
    + '\t\tm_engagementDelay = GetProfile()->GetAttackDelay();\n'
    + '\t\tif (enemy)\n\t\t{\n'
    + '\t\t\tconst float inexperience = 1.0f - GetProfile()->GetSkill();\n'
    + '\t\t\tconst float hesitationChance = 0.60f * inexperience * inexperience;\n'
    + '\t\t\tif (RANDOM_FLOAT(0.0f, 1.0f) < hesitationChance)\n'
    + '\t\t\t\tm_engagementDelay += RANDOM_FLOAT(0.10f, 0.28f);\n'
    + '\t\t}');
edit('regamelite/dlls/bot/cs_bot_weapon.cpp',
    'GetTimeSinceAcquiredCurrentEnemy() >= GetProfile()->GetAttackDelay()',
    'GetTimeSinceAcquiredCurrentEnemy() >= m_engagementDelay');
const profilePath = path.join(root, 'regamelite/game_shared/bot/bot_profile.cpp');
const profiles = fs.readFileSync(profilePath, 'utf8').replaceAll('\r\n', '\n');
const tiers = [
    {name:'EASY', skill:20, aggression:35, reaction:0.72, attackDelay:0.08},
    {name:'NORMAL', skill:47, aggression:50, reaction:0.48, attackDelay:0.03},
    {name:'HARD', skill:70, aggression:60, reaction:0.32, attackDelay:0},
    {name:'EXPERT', skill:91, aggression:70, reaction:0.22, attackDelay:0},
];
const profileDefaults = 'Default\n Teamwork = 60\n End\nTemplate Handheld\n End\n';
const botNames = [
    ['Ben','Chris','Dan','Jamie','Sam','Tom','Owen','Dean','Hugh','Lee'],
    ['Alex','Charlie','Elliot','Jack','Max','Ryan','Paul','Rob','Simon','Neil'],
    ['Adam','Drew','Luke','Morgan','Nate','Will','Pat','Glen','Joel','Sean'],
    ['Blake','Cameron','Cole','Jesse','Miles','Tyler','Danny','Finn','Evan','Noah']
];
const profileFallback = tiers.map((tier,index) => botNames[index].map(name =>
    'Handheld ' + name +
    '\n Difficulty = ' + tier.name + '\n Skill = ' + tier.skill +
    '\n Aggression = ' + tier.aggression + '\n ReactionTime = ' + tier.reaction +
    '\n AttackDelay = ' + tier.attackDelay + '\n End\n'
).join('')).join('');
const profileDeclaration = 'static const char czFallbackProfiles[] = ' + JSON.stringify(profileDefaults+profileFallback) + ';';
if (!profiles.includes('czFallbackProfiles')) {
    const start = profiles.indexOf('void BotProfileManager::Init(');
    const stop = profiles.indexOf('\n}', start);
    if (start < 0 || stop < 0) throw Error('Bot profile parser context changed');
    const method = profiles.slice(start, stop).replace('const char *dataFile = dataPointer;',
        profileDeclaration + '\n'
        + '\tconst bool useFallback = !dataPointer && !Q_stricmp(filename, "BotProfile.db");\n'
        + '\tif (useFallback) dataLength = sizeof(czFallbackProfiles) - 1;\n'
        + '\tconst char *dataFile = useFallback ? czFallbackProfiles : dataPointer;')
        .replace('(const unsigned char *)dataPointer, dataLength','(const unsigned char *)dataFile, dataLength')
        .replaceAll('FREE_FILE(dataPointer);', 'if (dataPointer) FREE_FILE(dataPointer);');
    if (!method.includes('czFallbackProfiles')) throw Error('Bot profile fallback insertion failed');
    fs.writeFileSync(profilePath, profiles.slice(0,start)+method+profiles.slice(stop));
} else if (!profiles.includes(profileDeclaration)) {
    const refreshed = profiles.replace(/static const char czFallbackProfiles\[\] = [^\n]+;/,
        () => profileDeclaration);
    if (refreshed === profiles) throw Error('Unexpected prepared bot profile declaration');
    fs.writeFileSync(profilePath,refreshed);
}
edit('regamelite/game_shared/bot/nav_file.cpp', '\tQ_close(fd);\n\n\treturn true;',
    '\tconst bool written = !ferror(fd);\n\treturn Q_close(fd) == 0 && written;');
if (!fs.readFileSync(path.join(root,botLearn),'utf8').includes('SaveNavigationMap(temp)')) edit(botLearn, '\tSaveNavigationMap(filename);\n\n\tQ_sprintf(msg, "Navigation file',
    '\tfor (char *ch = filename; *ch; ++ch) if (*ch == 92) *ch = \'/\';\n\tchar temp[272];\n\tQ_snprintf(temp, sizeof(temp), "%s.tmp", filename);\n\tif (!SaveNavigationMap(temp) || rename(temp, filename) != 0) {\n\t\tremove(temp);\n\t\thideProgressMeter();\n\t\tStartNormalProcess();\n\t\tCVAR_SET_FLOAT("bot_quota", 0);\n\t\tCONSOLE_ECHO("Could not save bot navigation. Return to the menu and retry.\\n");\n\t\treturn;\n\t}\n\tSERVER_COMMAND("fs_rescan\\n");\n\n\tQ_sprintf(msg, "Navigation file');
edit(botLearn, '\t\tCONSOLE_ECHO("Could not save bot navigation. Return to the menu and retry.\\n");',
    '\t\tif (CVAR_GET_FLOAT("cz_nav_batch")) CVAR_SET_FLOAT("cz_nav_batch_saved", -1);\n'
    + '\t\tCONSOLE_ECHO("Could not save bot navigation. Return to the menu and retry.\\n");');
edit(botLearn, '\tSERVER_COMMAND("fs_rescan\\n");\n\n\tQ_sprintf(msg, "Navigation file',
    '\tif (!CVAR_GET_FLOAT("cz_nav_batch")) SERVER_COMMAND("fs_rescan\\n");\n\n\tQ_sprintf(msg, "Navigation file');
edit(botLearn, '\tif (!SaveNavigationMap(temp) || rename(temp, filename) != 0) {',
    '\tconst bool saved = CVAR_GET_FLOAT("cz_nav_batch") ? FinishNavigationBatchFile(temp) : SaveNavigationMap(temp);\n'
    + '\tif (!saved || rename(temp, filename) != 0) {');
// Older prepared trees may already contain the original unconditional guard.
const preparedBotManager = path.join(root, botManager);
const legacyGuard = '\n\tTheCSBots()->ValidateMapData();\n\tif (!TheNavAreaList.Count()) {\n\t\tCVAR_SET_FLOAT("bot_quota", 0);\n\t\tCONSOLE_ECHO("Bot unavailable: this map needs matching navigation data.\\n");\n\t\treturn false;\n\t}\n';
const preparedBotSource = fs.readFileSync(preparedBotManager, 'utf8');
if (preparedBotSource.includes(legacyGuard))
    fs.writeFileSync(preparedBotManager, preparedBotSource.replace(legacyGuard, ''));
edit(botManager, 'CONSOLE_ECHO("Navigation map loaded.\\n");',
    'CONSOLE_ECHO("Navigation map loaded.\\n");\n\tCZDiag_Log("phase=bot_navigation areas=%d", TheNavAreaList.Count());');
edit(botManager, '\t\tHandleMenu_ChooseAppearance(pBot, skin);',
    '\t\tHandleMenu_ChooseAppearance(pBot, skin);\n\t\tCZDiag_Log("phase=bot_joined team=%d", (int)pBot->m_iTeam);');
edit('regamelite/game_shared/bot/nav_file.cpp', "\t\tif (bspSize != saveBspSize)\n\t\t{\n\t\t\t// this nav file is out of date for this bsp file\n\t\t\tchar *msg = \"*** WARNING ***\\nThe AI navigation data is from a different version of this map.\\nThe CPU players will likely not perform well.\\n\";\n\t\t\tHintMessageToAllPlayers(msg);\n\t\t\tCONSOLE_ECHO(\"\\n-----------------\\n\");\n\t\t\tCONSOLE_ECHO(msg);\n\t\t\tCONSOLE_ECHO(\"-----------------\\n\\n\");\n\t\t}", '\t\tif (bspSize != saveBspSize) return NAV_INVALID_FILE;');
edit('Xash3DS/engine/server/sv_game.c', '// only fakeclients allows\n\n\toldcl', '// only fakeclients allows\n\n\tstatic qboolean botMoved, botAttacked;\n\tif (!botMoved && (fmove || smove)) { botMoved = true; CZDiag_Log("phase=bot_move"); }\n\tif (!botAttacked && (buttons & 1)) { botAttacked = true; CZDiag_Log("phase=bot_attack"); }\n\n\toldcl');

edit("regamelite/game_shared/bot/nav_file.cpp","Q_sprintf(bspFilename, \"maps\\\\%s.bsp\", STRING(gpGlobals->mapname));","Q_sprintf(bspFilename, \"maps/%s.bsp\", STRING(gpGlobals->mapname));");
edit("regamelite/game_shared/bot/nav_file.cpp","Q_sprintf(filename, \"maps\\\\%s.nav\", STRING(gpGlobals->mapname));","Q_sprintf(filename, \"maps/%s.nav\", STRING(gpGlobals->mapname));");

// Publish real client score messages and engine ping/name information at 2 Hz.
edit('csclient/cl_dll/hud/hud_redraw.cpp','#include "hud.h"','#include "hud.h"\n#include "cz_touch_ui.h"');
// Everyone's health for the scoreboard. The game only tells a player their own, so the server
// sends each change, and all of them every few seconds, for joiners who missed one.
edit('csclient/cl_dll/hud/hud_redraw.cpp','#include "cz_touch_ui.h"','#include "cz_touch_ui.h"\nextern int g_CZHealth[];');
edit('csclient/cl_dll/hud/scoreboard.cpp','extra_player_info_t\tg_PlayerExtraInfo[MAX_PLAYERS+1];',
    'int g_CZHealth[MAX_PLAYERS+1]; // health plus one, 0 until heard\nstatic int __MsgFunc_CZHealth(const char *name, int size, void *data)\n{\n\tBufferReader reader(name, data, size);\n\tconst int index = reader.ReadByte(), health = reader.ReadByte();\n\tif (index > 0 && index <= MAX_PLAYERS) g_CZHealth[index] = health + 1;\n\treturn 1;\n}\nextra_player_info_t\tg_PlayerExtraInfo[MAX_PLAYERS+1];');
edit('csclient/cl_dll/hud/scoreboard.cpp','\tHOOK_MESSAGE( ScoreInfo );','\tgEngfuncs.pfnHookUserMsg("CZHealth", __MsgFunc_CZHealth);\n\tHOOK_MESSAGE( ScoreInfo );');
edit('regamelite/dlls/player.cpp','int gmsgHealth = 0;','int gmsgHealth = 0;\nint gmsgCZHealth = 0;');
edit('regamelite/dlls/player.cpp','\tgmsgHealth = REG_USER_MSG("Health", 1);','\tgmsgHealth = REG_USER_MSG("Health", 1);\n\tgmsgCZHealth = REG_USER_MSG("CZHealth", 2);');
edit('regamelite/dlls/player.cpp','void CBasePlayer::PostThink()\n{\n',`void CBasePlayer::PostThink()
{
	{
		static int sent[MAX_CLIENTS + 1];
		static float again[MAX_CLIENTS + 1];
		const int index = entindex();
		const int health = !IsAlive() ? 0 : pev->health < 1.0f ? 1 : pev->health > 255.0f ? 255 : (int)pev->health;
		// a time far ahead is left over from the last map
		if (index > 0 && index <= MAX_CLIENTS && (sent[index] != health || gpGlobals->time >= again[index] || again[index] > gpGlobals->time + 5.0f))
		{
			sent[index] = health;
			again[index] = gpGlobals->time + 3.0f;
			MESSAGE_BEGIN(MSG_ALL, gmsgCZHealth);
				WRITE_BYTE(index);
				WRITE_BYTE(health);
			MESSAGE_END();
		}
	}
`);
if (fs.readFileSync(path.join(root,'csclient/cl_dll/hud/hud_redraw.cpp'),'utf8').includes('static float nextScore')) {
// Refresh the score callback signature in incremental builds.
edit('csclient/cl_dll/hud/hud_redraw.cpp',
    'CZUI_ScoreRow(i, info.name, g_PlayerExtraInfo[i].frags, g_PlayerExtraInfo[i].deaths, info.ping, g_PlayerExtraInfo[i].teamnumber);',
    'CZUI_ScoreRow(i, info.name, g_PlayerExtraInfo[i].frags, g_PlayerExtraInfo[i].deaths, info.ping, g_PlayerExtraInfo[i].teamnumber, g_PlayerExtraInfo[i].dead, info.thisplayer);');

}
edit('csclient/cl_dll/hud/hud_redraw.cpp','int CHud :: Redraw( float flTime, int intermission )\n{',
    'int CHud :: Redraw( float flTime, int intermission )\n{\n static float nextScore;\n if (flTime >= nextScore || flTime < nextScore - 1.0f) {\n  nextScore = flTime + 0.5f;\n  CZUI_ScoreBegin();\n  for (int i=1; i<=MAX_PLAYERS; ++i) {\n   hud_player_info_t info = {};\n   gEngfuncs.pfnGetPlayerInfo(i, &info);\n   CZUI_ScoreRow(i, info.name, g_PlayerExtraInfo[i].frags, g_PlayerExtraInfo[i].deaths, info.ping, g_PlayerExtraInfo[i].teamnumber, g_PlayerExtraInfo[i].dead, info.thisplayer, g_PlayerExtraInfo[i].dead ? 0 : g_CZHealth[i] ? g_CZHealth[i] - 1 : 100);\n  }\n  CZUI_ScoreEnd();\n }');

edit('csclient/cl_dll/hud/hud_redraw.cpp','\t\tSPR_DrawAdditive(i, x, y, NULL);\n\t}\n\n\treturn 1;\n}',
    '\t\tSPR_DrawAdditive(i, x, y, NULL);\n\t}\n\n\tif (CZUI_ReportActive()) gEngfuncs.pfnDrawConsoleString(145, 3, (char *)"REPORT RECORDING");\n\treturn 1;\n}');
edit(input,'touch.py > 213 && touch.px > 108 && touch.px < 212','touch.py > 213 && touch.px >= 117 && touch.px < 204');

edit(input,'touch.py > 213 && touch.px >= 117 && touch.px < 204','CZUI_KeyboardHit(touch.px, touch.py, keyboard_enabled)');

// Submenu banners load through Bitmap::Draw when that submenu is shown.
// Drop eager artwork-only callbacks while preserving the main menu precache.
for (const [file, command, precache, show = precache] of [
    ['AdvancedControls', 'advcontrols', 'AdvControls'],
    ['Audio', 'audio', 'Audio'],
    ['Configuration', 'options', 'Options'],
    ['Controls', 'controls', 'Controls'],
    ['CreateGame', 'creategame', 'CreateGame'],
    ['CustomGame', 'customgame', 'CustomGame'],
    ['GameOptions', 'gameoptions', 'GameOptions'],
    ['Gamepad', 'gamepad', 'GamePad'],
    ['LoadGame', 'loadgame', 'LoadGame'],
    ['Multiplayer', 'multiplayer', 'MultiPlayer'],
    ['NewGame', 'newgame', 'NewGame'],
    ['PlayerSetup', 'playersetup', 'PlayerSetup'],
    ['SaveLoad', 'saveload', 'SaveLoad'],
    ['ServerBrowser', 'internetgames', 'ServerBrowser', 'InternetGames'],
    ['Touch', 'touch', 'Touch'],
    ['TouchOptions', 'touchoptions', 'TouchOptions'],
    ['Video', 'video', 'Video'],
    ['VideoModes', 'vidmodes', 'VidModes'],
    ['VideoOptions', 'vidoptions', 'VidOptions'],
]) {
    edit('Xash3DS/mainui_3ds/menus/' + file + '.cpp',
        'ADD_MENU( menu_' + command + ', UI_' + precache + '_Precache, UI_' + show + '_Menu );',
        'ADD_MENU( menu_' + command + ', NULL, UI_' + show + '_Menu );');
}

edit('Xash3DS/engine/client/cl_main.c', '#include "platform/ctr/cz_touch_ui.h"', '#include "platform/ctr/cz_touch_ui.h"\n#include "platform/ctr/cs3ds_diag.h"');
edit('Xash3DS/engine/client/cl_main.c', '\tR_Init();\t// init renderer\n\tS_Init();\t// init sound',
    '\tCZDiag_Log("phase=startup_renderer_begin");\n\tR_Init();\n\tCZDiag_Log("phase=startup_renderer_ready");\n\tS_Init();\n\tCZDiag_Log("phase=startup_sound_ready");');
edit('Xash3DS/engine/client/cl_scrn.c', '#include "common.h"', '#include "common.h"\n#include "platform/ctr/cs3ds_diag.h"');
edit('Xash3DS/engine/client/cl_scrn.c', '\tCom_ResetLibraryError();\n\n\tif( host.state != HOST_RESTART && !UI_LoadProgs( ))',
    '\tCZDiag_Log("phase=startup_ui_begin");\n\tCom_ResetLibraryError();\n\n\tif( host.state != HOST_RESTART && !UI_LoadProgs( ))');
edit('Xash3DS/engine/client/cl_scrn.c', '\tscr_init = true;', '\tscr_init = true;\n\tCZDiag_Log("phase=startup_ui_ready");');

// Spin and table widgets resolve their arrows on draw, including focused states.
const arrowPrecache = ['LEFTARROW', 'LEFTARROWFOCUS', 'RIGHTARROW', 'RIGHTARROWFOCUS',
    'UPARROW', 'UPARROWFOCUS', 'DOWNARROW', 'DOWNARROWFOCUS']
    .map(name => '\tEngFuncs::PIC_Load( UI_' + name + ' );').join('\n');
edit('Xash3DS/mainui_3ds/BaseMenu.cpp', arrowPrecache,
    '\t// Table and spin controls load their arrows on demand.');
edit('Xash3DS/mainui_3ds/menus/TouchButtons.cpp',
    '\tEngFuncs::PIC_Load( ART_BANNER );\n\tuiTouchButtons.model.gettingList = false; // prevent filling list before init',
    '\t// The banner loads when the touch controls menu is drawn.\n\tuiTouchButtons.model.gettingList = false; // prevent filling list before init');

// Check the optional stock bot voice pack once per chatter database parse.
// If any WAV is present, retain individual duration lookups for that pack.
const chatter = 'regamelite/dlls/bot/cs_bot_chatter.cpp';
edit(chatter, '#include "precompiled.h"', '#include "precompiled.h"\n\nextern "C" int CZBot_HasRadioWavs(void);');
edit(chatter, 'char compositeFilename[RadioPathLen];',
    'char compositeFilename[RadioPathLen];\n\tbool checkedStockVoices = false;\n\tbool hasStockVoices = true;\n\tunsigned missingVoiceDurations = 0;');
edit(chatter, 'Q_snprintf(compositeFilename, RadioPathLen, "sound\\\\%s", speak->m_phrase);\n\t\t\t\tspeak->m_duration = (double)GET_APPROX_WAVE_PLAY_LEN(compositeFilename) / 1000.0f;',
    [
        'Q_snprintf(compositeFilename, RadioPathLen, "sound/%s", speak->m_phrase);',
        "\t\t\t\tfor (char *part = compositeFilename; *part; ++part)",
        "\t\t\t\t\tif (*part == '\\\\') *part = '/';",
        '\t\t\t\tconst char stockVoicePath[] = "sound/radio/bot/";',
        '\t\t\t\tconst char *voiceName = compositeFilename + sizeof(stockVoicePath) - 1;',
        '\t\t\t\tconst bool stockVoice = !Q_strnicmp(compositeFilename, stockVoicePath, sizeof(stockVoicePath) - 1)',
        '\t\t\t\t\t&& !strchr(voiceName, \'/\');',
        '\t\t\t\tif (stockVoice && !checkedStockVoices)',
        '\t\t\t\t{',
        '\t\t\t\t\thasStockVoices = CZBot_HasRadioWavs();',
        '\t\t\t\t\tcheckedStockVoices = true;',
        '\t\t\t\t}',
        '\t\t\t\tspeak->m_duration = stockVoice && !hasStockVoices ? 0.0f',
        '\t\t\t\t\t: (double)GET_APPROX_WAVE_PLAY_LEN(compositeFilename) / 1000.0f;',
    ].join('\n'));
edit(chatter, 'CONSOLE_ECHO("Warning: Couldn\'t get duration of phrase \'%s\'\\n", compositeFilename);',
    '++missingVoiceDurations;');
edit(chatter, '\tFREE_FILE(phraseDataFile);\n\n\treturn true;',
    '\tFREE_FILE(phraseDataFile);\n\tif (missingVoiceDurations)\n\t\tCONSOLE_ECHO("Bot chatter: %u voice durations unavailable; using one-second defaults.\\n", missingVoiceDurations);\n\n\treturn true;');
edit('Xash3DS/engine/common/soundlib/snd_utils.c',
    'uint GAME_EXPORT Sound_GetApproxWavePlayLen( const char *filepath )',
    'int CZBot_HasRadioWavs(void)\n{\n\tsearch_t *voices = FS_Search("sound/radio/bot/*.wav", true, false);\n\tif (!voices) return false;\n\tMem_Free(voices);\n\treturn true;\n}\n\nuint GAME_EXPORT Sound_GetApproxWavePlayLen( const char *filepath )');

const {configureLan} = await import('./configure-lan.mjs'); configureLan(root);
// Handheld, on-demand QR reports. The encoder is MIT licensed and copied with
// its original copyright notice; no additional SD report file is created.
for(const name of ['cz_report.c','cz_report.h'])
 fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
for(const name of ['qrcodegen.c','qrcodegen.h'])
 fs.copyFileSync(path.join('native/third_party/qrcodegen',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
edit('Xash3DS/engine/platform/ctr/cs3ds_diag.c','#include "cz_build_id.h"','#include "cz_build_id.h"\n#include "cz_report.h"');
if (!fs.readFileSync(path.join(root,startupDiag),'utf8').includes('const int keep=verboseLog'))
edit('Xash3DS/engine/platform/ctr/cs3ds_diag.c','    va_start(args, format);\n    vfprintf(phase_log, format, args);',
 '    va_start(args, format);\n    char reportLine[160];\n    va_list reportArgs;\n    va_copy(reportArgs,args);\n    vsnprintf(reportLine,sizeof(reportLine),format,reportArgs);\n    va_end(reportArgs);\n    CZReport_Event(reportLine);\n    vfprintf(phase_log, format, args);');
{
 const file=path.join(root,'Xash3DS/engine/platform/ctr/in_ctr.c');
 let input=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
 const before='hidScanInput();\n\thidTouchRead(&touch);';
 const after='hidScanInput();\n\tCZReport_Frame();\n\tif(CZUI_ReportChord(hidKeysDown(),hidKeysHeld())){keyboard_enabled=0;return;}\n\thidTouchRead(&touch);';
 if(!input.includes('#include "platform/ctr/cz_report.h"')){
  const marker='#include "platform/ctr/cz_touch_ui.h"';
  if(input.split(marker).length!==2)throw Error('Report input include context');
  input=input.replace(marker,marker+'\n#include "platform/ctr/cz_report.h"');
 }
 if(!input.includes(after)){
  if(input.split(before).length!==2)throw Error('Report shortcut input context');
  fs.writeFileSync(file,input.replace(before,after));
 }
}

// Consume front-menu button presses only while the engine's menu owns input.
{
 const file=path.join(root,"Xash3DS/engine/platform/ctr/in_ctr.c");
 let source=fs.readFileSync(file,'utf8');
 const anchor='static inline void UpdateButtons( void )\n{\n\tstatic int activeKeys[14];';
 const result='static inline void UpdateButtons( void )\n{\n\tstatic int activeKeys[14];\n\tunsigned frontKeys = (!keyboard_enabled && cls.state == ca_disconnected && cls.key_dest == key_menu)\n\t\t? CZUI_FrontKeys(hidKeysDown()) : 0;';
 if(!source.includes(result)){
  if(source.split(anchor).length!==2)throw Error('Front menu input context missing');
  source=source.replace(anchor,result);
  const key='if( hidKeysDown() & btnmap[i].btn )\n\t\t{';
  if(source.split(key).length!==2)throw Error('Front menu key context missing');
  // Stop when the bomb is planted or put away, so the next weapon does not fire.
  const release='if( activeKeys[i] == K_MOUSE1 && btnmap[i].btn == czUseButton && !CZUI_PlantReady() )'
    +'\n\t\t{\n\t\t\tKey_Event(K_MOUSE1, false);\n\t\t\tactiveKeys[i] = -1;\n\t\t}\n\t\t';
  source=source.replace(key,release+key+'\n\t\t\tif (frontKeys & btnmap[i].btn) { activeKeys[i] = -1; continue; }'
    +'\n\t\t\tif (cls.key_dest == key_game && cls.state == ca_active) {'
    +'\n\t\t\t\tactiveKeys[i] = CZInput_Press(btnmap[i].btn, CZMenuKey( i ));'
    +'\n\t\t\t\tif (activeKeys[i] > 0) Key_Event(activeKeys[i], true);'
    +'\n\t\t\t\tcontinue;\n\t\t\t}');
  source=source.replace('static int activeKeys[14];\n\tunsigned frontKeys','static int activeKeys[14];\n\tczTaken &= hidKeysHeld();\n\tunsigned frontKeys');
  fs.writeFileSync(file,source);
 }
}

{
 const file=path.join(root,"Xash3DS/engine/platform/ctr/in_ctr.c");
 const source=fs.readFileSync(file,'utf8');
 const before='\tUpdateAxes();\n\tUpdateTouch();';
 const after='\tUpdateAxes();\n\tif(CZUI_TakeKeyboardToggle()){keyboard_enabled=!keyboard_enabled;CZUI_Refresh();}\n\tUpdateTouch();';
 if(!source.includes(after)){
  if(source.split(before).length!==2)throw Error('Front keyboard toggle input context missing');
  fs.writeFileSync(file,source.replace(before,after));
 }
}

{
 const file=path.join(root,"Xash3DS/engine/platform/ctr/in_ctr.c");
 let source=fs.readFileSync(file,'utf8');
 source=source.replace('(cls.state == ca_active && cls.key_dest == key_game ? 1 : 0);',
    '(cls.state == ca_active ? 1 : 0);');
 const before='if (frontKeys & btnmap[i].btn) { activeKeys[i] = -1; continue; }';
 const after='if ((frontKeys & btnmap[i].btn) || (cls.state == ca_active && btnmap[i].btn == KEY_START)) { czTaken |= btnmap[i].btn; activeKeys[i] = -1; continue; }';
 if(!source.includes(after)){
  if(source.split(before).length!==2)throw Error('In-match Start input context missing');
  source=source.replace(before,after);
 }
 fs.writeFileSync(file,source);
}
// Isolate world-lifetime allocations; external BSPs retain normal pools.
edit(zoneSource, 'uint\t\tsentinel2;\t// should always be MEMHEADER_SENTINEL1\n} mempool_t;', 'uint\t\tsentinel2;\t// should always be MEMHEADER_SENTINEL1\n\tqboolean worldStorage;\n} mempool_t;');
// Regenerate allocator bodies rather than appending a second version on reconfigure.
{
 const p=path.join(root,zoneSource);
 const s=fs.readFileSync(p,'utf8').replaceAll('\r\n','\n');
 fs.writeFileSync(p,s.replace(/\/\* Map-owned blocks[\s\S]*?void CZMem_End(?:World|Sound)\(void\) \{[\s\S]*?\n\}/g,''));
}
fs.copyFileSync('native/cstrike/cz_world_arena.inc',path.join(root,'Xash3DS/engine/common/cz_world_arena.inc'));
edit(zoneSource, 'mempool_t *poolchain; // critical stuff', 'mempool_t *poolchain; // critical stuff\n#include \"cz_world_arena.inc\"');
if(!fs.readFileSync(path.join(root,zoneSource),'utf8').includes('if( pool->worldStorage )')) edit(zoneSource, '\tif( size < 4096 )', '\tif( pool->worldStorage )\n\t{\n\t\tmem = CZWorld_Alloc(sizeof(*mem)+size+sizeof(int));\n\t\tif(!mem) { CZMem_PoolFailure(pool,size,filename,fileline); Sys_Error("Map geometry storage exhausted"); }\n\t\tmem->clump=NULL;\n\t\tpool->realsize+=sizeof(*mem)+size+sizeof(int);\n\t}\n\telse if( size < 4096 )');
edit('Xash3DS/engine/common/model.c', 'loadmodel->mempool = Mem_AllocPool( va( "^2%s^7", loadmodel->name ));', 'loadmodel->mempool = Mem_AllocPool( va( "^2%s^7", loadmodel->name ));\n\tif(world.loading) CZMem_WorldPool(loadmodel->mempool);');
edit('Xash3DS/engine/common/model.c', 'Mem_FreePool( &com_studiocache );', 'Mem_FreePool( &com_studiocache );\n\tCZMem_EndWorld();');
// Every small pool owns at least one clump. Hundreds of sprite, WAD and model
// pools held a few bytes in 64 KB each. 16 KB still exceeds the 4 KB clump limit.
edit(zoneSource,'#define MEMCLUMPSIZE\t(65536 - 1536)','#define MEMCLUMPSIZE\t(16384 - 1536)');
// One memory line per map load stays in normal logs for hardware crash reports.
edit('Xash3DS/engine/server/sv_init.c','CZMem_Snapshot("map_begin",mapname,0);','CZMem_Snapshot("map_begin",mapname,0);\n\tCZMem_LogMap(mapname);');
// Load-time I/O. Each SD open costs far more than a small read, and profiling a
// cold map load showed most of it waiting on opens.
// 1. Existence checks come from the cached directory listing, not open/close.
edit(gameFilesystem,'if( !CZLoose_MayExist( netpath ) ) continue;\n\t\t\tif( looseHandle )',
    'const czLooseResult_t listed = CZLoose_Lookup( netpath );\n\t\t\tif( listed == CZ_LOOSE_ABSENT || listed == CZ_LOOSE_DIR ) continue;\n\t\t\tif( looseHandle )');
edit(gameFilesystem,'if( FS_SysFileExists( netpath, !(search->flags & FS_CUSTOM_PATH ) ) )\n\t\t\t{\n\t\t\t\tif( index != NULL ) *index = -1;',
    'if( listed == CZ_LOOSE_FILE || FS_SysFileExists( netpath, !(search->flags & FS_CUSTOM_PATH ) ) )\n\t\t\t{\n\t\t\t\tif( index != NULL ) *index = -1;');
// 2. Keep the four most recently used WAD archives open instead of reopening
// one for every texture.
edit(gameFilesystem,'byte *W_ReadLump( wfile_t *wad, dlumpinfo_t *lump, fs_offset_t *lumpsizeptr )\n{',
    'enum { CZ_HOT_WADS = 4 };\nstatic wfile_t *czHotWads[CZ_HOT_WADS];\nstatic unsigned czHotWadNext;\n\n'
    + 'static void CZ_ForgetHotWad( wfile_t *wad )\n{\n\tfor( int i = 0; i < CZ_HOT_WADS; i++ )\n\t\tif( czHotWads[i] == wad ) czHotWads[i] = NULL;\n}\n\n'
    + 'static int CZ_HotWadHandle( wfile_t *wad )\n{\n\tif( wad->handle >= 0 ) return wad->handle;\n\tconst int handle = open( wad->filename, O_RDONLY|O_BINARY, 0x666 );\n\tif( handle < 0 ) return handle;\n'
    + '\tconst unsigned slot = czHotWadNext++ % CZ_HOT_WADS;\n\tif( czHotWads[slot] && czHotWads[slot]->handle >= 0 )\n\t{\n\t\tclose( czHotWads[slot]->handle );\n\t\tczHotWads[slot]->handle = -1;\n\t}\n'
    + '\tczHotWads[slot] = wad;\n\twad->handle = handle;\n\treturn handle;\n}\n\n'
    + 'byte *W_ReadLump( wfile_t *wad, dlumpinfo_t *lump, fs_offset_t *lumpsizeptr )\n{');
edit(gameFilesystem,'temporary = wad->handle < 0;\n\thandle = temporary ? open( wad->filename, O_RDONLY|O_BINARY, 0x666 ) : wad->handle;',
    'temporary = false;\n\thandle = wad->mode == O_RDONLY ? CZ_HotWadHandle( wad ) : wad->handle;');
edit(gameFilesystem,'void W_Close( wfile_t *wad )\n{\n\tfs_offset_t\tofs;\n\n\tif( !wad ) return;',
    'static void CZ_ForgetHotWad( wfile_t *wad );\n\nvoid W_Close( wfile_t *wad )\n{\n\tfs_offset_t\tofs;\n\n\tif( !wad ) return;\n\tCZ_ForgetHotWad( wad );');
// 3. The client recomputes the checksum of the map the server has just read.
edit('Xash3DS/engine/common/crclib.c','qboolean CRC32_MapFile( dword *crcvalue, const char *filename, qboolean multiplayer )\n{',
    'static qboolean CZ_ReadMapCRC( dword *crcvalue, const char *filename, qboolean multiplayer );\n\n'
    + '/* One load reads the same map twice. Reuse the result while name, size and\n * timestamp source are unchanged. */\n'
    + 'qboolean CRC32_MapFile( dword *crcvalue, const char *filename, qboolean multiplayer )\n{\n\tstatic char name[MAX_SYSPATH];\n\tstatic dword value;\n\tstatic fs_offset_t size;\n'
    + '\tif( !crcvalue || multiplayer == false ) return CZ_ReadMapCRC( crcvalue, filename, multiplayer );\n\tconst fs_offset_t now = FS_FileSize( filename, false );\n'
    + '\tif( now > 0 && now == size && !Q_stricmp( name, filename ))\n\t{\n\t\t*crcvalue = value;\n\t\treturn true;\n\t}\n'
    + '\tname[0] = \'\\0\';\n\tif( !CZ_ReadMapCRC( crcvalue, filename, multiplayer )) return false;\n\tQ_strncpy( name, filename, sizeof( name ));\n\tvalue = *crcvalue;\n\tsize = now;\n\treturn true;\n}\n\n'
    + 'static qboolean CZ_ReadMapCRC( dword *crcvalue, const char *filename, qboolean multiplayer )\n{');
// Match timing detail (cz_memory_diag.c): GPU wait and the slowest server message.
edit('Xash3DS/engine/client/gl_rmain.c','#elif defined _3DS\n\tpglSwapBuffers();',
    '#elif defined _3DS\n\t{\n\t\textern void CZPerf_Swap(double);\n\t\tconst double czStarted = Sys_DoubleTime();\n\t\tpglSwapBuffers();\n\t\tCZPerf_Swap( Sys_DoubleTime() - czStarted );\n\t}');
edit('Xash3DS/engine/client/cl_parse.c','\t// parse the message\n\twhile( 1 )\n\t{\n',
    '\textern void CZPerf_Message( int, double );\n\tdouble czStarted = 0.0;\n\tint czCommand = 0;\n\n\t// parse the message\n\twhile( 1 )\n\t{\n\t\tif( czStarted ) CZPerf_Message( czCommand, Sys_DoubleTime() - czStarted );\n\t\tczStarted = 0.0;\n\n');
edit('Xash3DS/engine/client/cl_parse.c','cmd = BF_ReadByte( msg );\n\n\t\t// record command',
    'cmd = BF_ReadByte( msg );\n\t\tczCommand = cmd;\n\t\tczStarted = Sys_DoubleTime();\n\n\t\t// record command');

// Bots. Approach points take many line traces and are read every few seconds
// at most, yet were rebuilt each time a bot moved 50 units (about a tenth of
// all processor time in a ten-player match). Build them when they are read.
const czBot='regamelite/dlls/bot/';
edit(czBot+'cs_bot.h','\tvoid ComputeApproachPoints();','\tvoid RefreshApproachPoints();\n\tvoid ComputeApproachPoints();');
edit(czBot+'cs_bot_update.cpp','\t// update approach points\n\tconst float recomputeApproachPointTolerance = 50.0f;\n\tif ((m_approachPointViewPosition - pev->origin).IsLengthGreaterThan(recomputeApproachPointTolerance))\n\t{\n\t\tComputeApproachPoints();\n\t\tm_approachPointViewPosition = pev->origin;\n\t}',
    '\t// Approach points are refreshed where they are read.');
edit(czBot+'cs_bot_nav.cpp','void CCSBot::DrawApproachPoints()',
    'void CCSBot::RefreshApproachPoints()\n{\n\tconst float recomputeApproachPointTolerance = 50.0f;\n\tif ((m_approachPointViewPosition - pev->origin).IsLengthGreaterThan(recomputeApproachPointTolerance))\n\t{\n\t\tComputeApproachPoints();\n\t\tm_approachPointViewPosition = pev->origin;\n\t}\n}\n\nvoid CCSBot::DrawApproachPoints()');
edit(czBot+'cs_bot_vision.cpp','\t\tif (m_approachPointCount == 0)\n','\t\tRefreshApproachPoints();\n\t\tif (m_approachPointCount == 0)\n');
edit(czBot+'cs_bot_listen.cpp','\t\tif (m_approachPointCount == 0)\n\t\t\treturn false;','\t\tRefreshApproachPoints();\n\t\tif (m_approachPointCount == 0)\n\t\t\treturn false;');
// Players ask for the same few animation names on every command.
edit('regamelite/dlls/animation.cpp','\tfor (int i = 0; i < pstudiohdr->numseq; ++i)\n\t{\n\t\tif (!Q_stricmp(pseqdesc[i].label, label))\n\t\t\treturn i;\n\t}\n\n\t// Not found\n\treturn ACT_INVALID;',
    '\tstatic struct { const studiohdr_t *model; unsigned hash; int index; } found[64];\n\tunsigned hash = 2166136261u;\n\tfor (const char *p = label; *p; ++p)\n\t\thash = (hash ^ (unsigned char)(*p | 32)) * 16777619u;\n\tauto &slot = found[(hash ^ ((unsigned long)pstudiohdr >> 4)) & 63];\n\tif (slot.model == pstudiohdr && slot.hash == hash && slot.index < pstudiohdr->numseq && !Q_stricmp(pseqdesc[slot.index].label, label))\n\t\treturn slot.index;\n\n\tfor (int i = 0; i < pstudiohdr->numseq; ++i)\n\t{\n\t\tif (!Q_stricmp(pseqdesc[i].label, label))\n\t\t{\n\t\t\tslot.model = pstudiohdr;\n\t\t\tslot.hash = hash;\n\t\t\tslot.index = i;\n\t\t\treturn i;\n\t\t}\n\t}\n\n\t// Not found\n\treturn ACT_INVALID;');
// Every joining bot made the server read motd.txt from the card again.
edit('regamelite/dlls/multiplay_gamerules.cpp','\telse\n\t\tSendMOTDToClient(pl->edict());','\telse if (!pl->IsBot())\n\t\tSendMOTDToClient(pl->edict());');
// picaGL stores only mip level 0 (glTexImage2D returns for any other level),
// so the software mip chain built for every texture was discarded work.
edit('Xash3DS/engine/client/gl_image.c','\t// not needs\n\tif( tex->flags & TF_NOMIPMAP )\n\t\treturn;',
    '#ifdef _3DS\n\treturn;\n#endif\n\n\t// not needs\n\tif( tex->flags & TF_NOMIPMAP )\n\t\treturn;');
// Apply the same independently coalescing allocator to decoded sound storage.
const soundArena = fs.readFileSync('native/cstrike/cz_world_arena.inc','utf8')
 .replaceAll('CZWorld','CZSound').replaceAll('czWorld','czSound').replaceAll('cz_world','cz_sound')
 .replaceAll('CZ_WORLD','CZ_SOUND').replaceAll('CZMem_WorldPool','CZMem_SoundPool').replaceAll('CZMem_EndWorld','CZMem_EndSound')
 .replaceAll('worldStorage','soundStorage').replaceAll('world_arena','sound_arena').replaceAll('14u * 1024u','8u * 1024u');
edit(zoneSource,'typedef struct mempool_s\n{','typedef struct mempool_s\n{\n\tqboolean soundStorage;');
fs.writeFileSync(path.join(root,'Xash3DS/engine/common/cz_sound_arena.inc'),soundArena);
edit(zoneSource,'static void CZMem_PoolFailure','#include \"cz_sound_arena.inc\"\nstatic void CZMem_PoolFailure');
edit(zoneSource,'\telse if( size < 4096 )','\telse if( pool->soundStorage )\n\t{\n\t\tmem = CZSound_Alloc(sizeof(*mem)+size+sizeof(int));\n\t\tif(!mem) { CZMem_PoolFailure(pool,size,filename,fileline); Sys_Error("Decoded sound storage exhausted"); }\n\t\tmem->clump=NULL;\n\t\tpool->realsize+=sizeof(*mem)+size+sizeof(int);\n\t}\n\telse if( size < 4096 )');
edit('Xash3DS/engine/common/soundlib/snd_utils.c','#include "soundlib.h"','#include "soundlib.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/common/soundlib/snd_utils.c','host.soundpool = Mem_AllocPool( "SoundLib Pool" );','host.soundpool = Mem_AllocPool( "SoundLib Pool" );\n\tCZMem_SoundPool(host.soundpool);');
edit('Xash3DS/engine/common/soundlib/snd_utils.c','Mem_FreePool( &host.soundpool );','Mem_FreePool( &host.soundpool );\n\tCZMem_EndSound();');
// NAV inputs are read only during parsing and can use the shared file buffer.
edit('Xash3DS/engine/common/filesystem.c',
    '(!Q_stricmp( FS_FileExtension( path ), "bsp" ) || !Q_stricmp( FS_FileExtension( path ), "wav" )',
    '(!Q_stricmp( FS_FileExtension( path ), "nav" ) || !Q_stricmp( FS_FileExtension( path ), "bsp" ) || !Q_stricmp( FS_FileExtension( path ), "wav" )');
// The reserve handles the common case. A renderer allocation can still use
// heap space when geometry and navigation together fill the reserve.
edit(zoneSource,
    'if(!mem) { CZMem_PoolFailure(pool,size,filename,fileline); Sys_Error("Map geometry storage exhausted"); }',
    'if(!mem) mem = malloc(sizeof(*mem)+size+sizeof(int));\n'
    + '\t\tif(!mem) { CZMem_PoolFailure(pool,size,filename,fileline); Sys_Error("Map geometry storage exhausted"); }');
// Geometry and loaded navigation can use the same existing map-lifetime reserve.
if (!fs.readFileSync(path.join(root,zoneSource),'utf8').includes('void *CZNav_AllocStorage')) edit(zoneSource, '#include "cz_world_arena.inc"', '#include "cz_world_arena.inc"\nvoid *CZNav_AllocStorage(size_t bytes)\n{\n void *storage = NULL;\n if(czWorldStorage && bytes <= CZ_WORLD_BYTES - czWorldLive) storage = CZWorld_Alloc(bytes);\n if(!storage) storage = malloc(bytes);\n if(!storage) Sys_Error("Bot navigation storage exhausted");\n return storage;\n}\nvoid CZNav_FreeStorage(void *storage)\n{\n if(CZWorld_Owns(storage)) CZWorld_Free(storage);\n else free(storage);\n}');
edit(zoneSource,
    'void *storage = czWorldStorage ? CZWorld_Alloc(bytes) : NULL;',
    'void *storage = NULL;\n if(czWorldStorage && bytes <= CZ_WORLD_BYTES - czWorldLive) storage = CZWorld_Alloc(bytes);');
// Packet history has application/client lifetime, not map lifetime.
edit(game,'void CL_InitEdicts( void )','static entity_state_t *czPacketReserve;\nstatic size_t czPacketCapacity;\n\nvoid CL_InitEdicts( void )');
edit(game,'cls.packet_entities = Z_Realloc( cls.packet_entities, sizeof( entity_state_t ) * cls.num_client_entities );',`size_t packetBytes = sizeof(entity_state_t) * cls.num_client_entities;
 if(packetBytes > czPacketCapacity) {
  czPacketReserve = Mem_Realloc(clgame.mempool, czPacketReserve, packetBytes);
  czPacketCapacity = packetBytes;
 }
 cls.packet_entities = czPacketReserve;
 Q_memset(cls.packet_entities, 0, packetBytes);`);
edit(game,'Z_Free( cls.packet_entities );','/* Packet history is retained until the client pool is unloaded. */');
edit(game,'Mem_FreePool( &clgame.mempool );','Mem_FreePool( &clgame.mempool );\n\tczPacketReserve=NULL; czPacketCapacity=0;');
edit(game,'clgame.entityReserveCount = GI->max_edicts;','czPacketCapacity = sizeof(entity_state_t) * MULTIPLAYER_BACKUP * 64;\n\tczPacketReserve = Mem_Alloc(clgame.mempool, czPacketCapacity);\n\tclgame.entityReserveCount = GI->max_edicts;');
const serverInit='Xash3DS/engine/server/sv_init.c';
const serverMain='Xash3DS/engine/server/sv_main.c';
if (fs.readFileSync(path.join(root,serverInit),'utf8').includes('static void *czServerBuffers[3]'))
edit(serverInit,
    '  czServerBuffers[slot]=Z_Realloc(czServerBuffers[slot],bytes);',
    '  if(czServerBuffers[slot]) Z_Free(czServerBuffers[slot]);\n  czServerBuffers[slot]=Z_Malloc(bytes);');
edit(serverInit,'svs.clients = Z_Malloc( sizeof( sv_client_t ) * sv_maxclients->integer );','svs.clients = CZSV_Buffer(0, sizeof( sv_client_t ) * sv_maxclients->integer );');
if (!fs.readFileSync(path.join(root,serverInit),'utf8').includes('svs.packet_entities = CZSV_PacketHistory('))
edit(serverInit,'svs.packet_entities = Z_Malloc( sizeof( entity_state_t ) * svs.num_client_entities );','svs.packet_entities = CZSV_Buffer(1, sizeof( entity_state_t ) * svs.num_client_entities );');
edit(serverInit,'svs.baselines = Z_Malloc( sizeof( entity_state_t ) * GI->max_edicts );','svs.baselines = CZSV_Buffer(2, sizeof( entity_state_t ) * GI->max_edicts );');
for(const field of ['clients','packet_entities','baselines']) edit(serverMain,'Mem_Free( svs.'+field+' );','/* Retained server '+field+' buffer is released at engine shutdown. */');
edit('Xash3DS/engine/common/host.c','SV_ShutdownFilter();','SV_ShutdownFilter();\n\tCZSV_ReleaseBuffers();');
{
 const file=path.join(root,serverInit); let s=fs.readFileSync(file,'utf8');
 if(!s.includes('static void *czServerBuffers[3]')) fs.appendFileSync(file,`
static void *czServerBuffers[3];
static size_t czServerCapacity[3];
void *CZSV_Buffer(int slot, size_t bytes) {
 if(slot<0 || slot>=3) Sys_Error("Invalid server buffer");
 if(bytes>czServerCapacity[slot]) {
  if(czServerBuffers[slot]) Z_Free(czServerBuffers[slot]);
  czServerBuffers[slot]=Z_Malloc(bytes);
  czServerCapacity[slot]=bytes;
 }
 Q_memset(czServerBuffers[slot],0,bytes);
 return czServerBuffers[slot];
}
void CZSV_ReleaseBuffers(void) {
 for(int i=0;i<3;i++) {
  if(czServerBuffers[i]) Z_Free(czServerBuffers[i]);
  czServerBuffers[i]=NULL; czServerCapacity[i]=0;
 }
}
`);
}

// Packet history entries are accessed individually. Fixed-size chunks keep the
// full history capacity without requiring one contiguous allocation on growth.
edit(serverInit,
    'svs.packet_entities = CZSV_Buffer(1, sizeof( entity_state_t ) * svs.num_client_entities );',
    'svs.packet_entities = CZSV_PacketHistory(svs.num_client_entities);');
edit('Xash3DS/engine/server/server.h',
    'void SV_DeactivateServer( void );',
    'void SV_DeactivateServer( void );\nentity_state_t *CZSV_PacketHistory(int count);\nentity_state_t *CZSV_PacketEntity(int index);');
for (const name of ['sv_frame.c','sv_pmove.c']) {
    const pathName='Xash3DS/engine/server/'+name;
    const target=path.join(root,pathName);
    const text=fs.readFileSync(target,'utf8');
    const patched=text.replace(/&svs\.packet_entities\[([^\]\r\n]+)\]/g,'CZSV_PacketEntity($1)');
    if (patched!==text) fs.writeFileSync(target,patched);
}
edit(serverInit,'void CZSV_ReleaseBuffers(void) {',`enum { CZ_PACKET_CHUNK = 64 };
static entity_state_t **czPacketChunks;
static int czPacketChunkCount;

entity_state_t *CZSV_PacketHistory(int count)
{
 int chunks = (count + CZ_PACKET_CHUNK - 1) / CZ_PACKET_CHUNK;
 if(chunks > czPacketChunkCount) {
  czPacketChunks = Z_Realloc(czPacketChunks, (size_t)chunks * sizeof(*czPacketChunks));
  while(czPacketChunkCount < chunks)
   czPacketChunks[czPacketChunkCount++] = Z_Malloc(CZ_PACKET_CHUNK * sizeof(entity_state_t));
 }
 for(int i=0; i<chunks; ++i)
  Q_memset(czPacketChunks[i],0,CZ_PACKET_CHUNK * sizeof(entity_state_t));
 return chunks ? czPacketChunks[0] : NULL;
}

entity_state_t *CZSV_PacketEntity(int index)
{
 return &czPacketChunks[index / CZ_PACKET_CHUNK][index % CZ_PACKET_CHUNK];
}

void CZSV_ReleaseBuffers(void) {
 for(int i=0; i<czPacketChunkCount; ++i) Z_Free(czPacketChunks[i]);
 if(czPacketChunks) Z_Free(czPacketChunks);
 czPacketChunks=NULL;
 czPacketChunkCount=0;`);

// BMP decoding has the same temporary image-pool lifetime as TGA/index expansion.
edit('Xash3DS/engine/common/imagelib/img_bmp.c','#include "platform/ctr/cs3ds_diag.h"','#include "platform/ctr/cs3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/common/imagelib/img_bmp.c','image.rgba = Mem_Alloc( host.imagepool, image.size );','image.rgba = CZMem_AllocIndexed( host.imagepool, image.size, __FILE__, __LINE__ );');
// Scale the joystick response after the engine's dead zone, without changing button input.
const joySource = 'Xash3DS/engine/client/joyinput.c';
edit(joySource, '#include "joyinput.h"', '#include "joyinput.h"\n#include "platform/ctr/cz_controls.h"');
for(const [axis,control,look] of [['fw','forward',0],['side','side',0],['dpitch','pitch',1],['dyaw','yaw',1]]) {
    const operator = ['fw','dyaw'].includes(axis) ? '-=' : '+=';
    const lhs = ('*' + axis).padEnd(8) + operator + ' ';
    const term = lhs + 'joy_' + control + '->value';
    edit(joySource, term, lhs + 'CZCS_Sensitivity(' + look + ') * joy_' + control + '->value');
}
const topSwap = 'picaGL/source/picaGL.c';
edit(topSwap, 'void pglSwapBuffers()\n{\n\tglFlush();', `extern int CZUI_TopFrame(void);
void pglSwapBuffers()
{
	glFlush();
	if (pglState->display == GFX_TOP && CZUI_TopFrame())
	{
		_queueRun(false);
		return;
	}`);
const inputFile = path.join(root,input);
let wallpaperInput = fs.readFileSync(inputFile,'utf8');
if (!wallpaperInput.includes('CZUI_TopMenu(')) {
    wallpaperInput = wallpaperInput.replace('CZUI_SetContext(context);', `CZUI_SetContext(context);
	CZUI_TopMenu(context == 0 && cls.state == ca_disconnected && cls.key_dest == key_menu);`);
    wallpaperInput = wallpaperInput.replace('unsigned frontKeys = (!keyboard_enabled', `unsigned frontKeys = !keyboard_enabled ? CZUI_OptionKeys(hidKeysDown()) : 0;
	if (!frontKeys) frontKeys = (!keyboard_enabled`);
    if (!wallpaperInput.includes('CZUI_OptionKeys(') || !wallpaperInput.includes('CZUI_TopMenu('))
        throw Error('Unexpected handheld wallpaper input context');
    fs.writeFileSync(inputFile, wallpaperInput);
}

if (!wallpaperInput.includes('CZUI_OpenQuitDialog();')) {
    const marker = 'unsigned frontKeys = !keyboard_enabled ? CZUI_OptionKeys(hidKeysDown()) : 0;';
    if (!wallpaperInput.includes(marker)) throw Error('Start quit input context missing');
    wallpaperInput = wallpaperInput.replace(marker, `unsigned frontKeys = 0;
	if (hidKeysDown() & KEY_START) {
		keyboard_enabled=0;
		CZUI_OpenQuitDialog();
		frontKeys=hidKeysDown();
	} else if (!keyboard_enabled) frontKeys=CZUI_OptionKeys(hidKeysDown());`);
    fs.writeFileSync(inputFile, wallpaperInput);
}

if (!wallpaperInput.includes('CZUI_WallpaperFrame();')) {
    const marker = 'if(CZUI_Dirty()) CZUI_Present(keyboard_enabled,shift_pressed);';
    if (!wallpaperInput.includes(marker)) throw Error('Wallpaper refresh point missing');
    fs.writeFileSync(inputFile,wallpaperInput.replace(marker,'CZUI_WallpaperFrame();\n\t'+marker));
}

// Keep repeat timing in the UI so holding a control never repeats other actions.
{
 const file=path.join(root,'Xash3DS/engine/platform/ctr/in_ctr.c');
 const source=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
 const needle='\tstatic qboolean menuTouch;\n\tif(hidKeysDown() & KEY_TOUCH)';
 const replacement='\tstatic qboolean menuTouch;\n\tif (!keyboard_enabled) CZUI_SettingsHold(touch.px,touch.py,hidKeysHeld(),hidKeysDown());\n\tif(hidKeysDown() & KEY_TOUCH)';
 if (!source.includes(replacement)) {
  if (source.split(needle).length!==2) throw Error('Unexpected settings repeat input context');
  fs.writeFileSync(file,source.replace(needle,replacement));
 }
}

if (!fs.readFileSync(path.join(root,'csclient/cl_dll/studio/StudioModelRenderer.cpp'),'utf8').includes('const float floor = CZLAN_ShadowBoost'))
edit('csclient/cl_dll/studio/StudioModelRenderer.cpp',
    'const float lift = fmaxf(0.0f, 0.25f - peak);',
    'const float floor = CVAR_GET_FLOAT("cz_player_shadow_lift") ? 0.42f : 0.25f;\n'
    + '\t\t\tconst float lift = fmaxf(0.0f, floor - peak);');

// Normal runs record only lifecycle timings and fatal errors. Test fixtures and
// an explicit SD flag retain full diagnostics.
edit(startupDiag, 'static FILE *phase_log;',
    'static FILE *phase_log;\nstatic int verboseLog;\nint CZDiag_Verbose(void) { return verboseLog; }');
edit(startupDiag, '    CZDiag_Log("phase=main_enter',
    '    verboseLog=readable(CZ_RUNTIME_ROOT "/cstrike/cz-test-mode.flag") || readable("sdmc:/3ds/cs3ds/cz-verbose-log.flag");\n'
    + '    CZDiag_Log("phase=main_enter');
edit(startupDiag, '    if (!phase_log) return;\n    fprintf(phase_log, "time_ms=%llu ", (unsigned long long)osGetTime());\n    va_list args;',
    '    if (!phase_log) return;\n'
    + '    const int keep=verboseLog || !strncmp(format,"phase=startup_",14) || !strncmp(format,"phase=common_",13) || !strncmp(format,"phase=frame_loop_begin",22) || !strncmp(format,"phase=main_enter",16) || !strncmp(format,"phase=map_begin",15) ||\n'
    + '        !strncmp(format,"phase=ui_ready",14) || !strncmp(format,"phase=process_exit",18) || !strncmp(format,"phase=match_frame_budget",24) || !strncmp(format,"phase=weapon_timing",19) ||\n'
    + '        !strncmp(format,"phase=map_memory",16) || !strncmp(format,"phase=load_io",13) || !strncmp(format,"phase=match_detail",18) || !strncmp(format,"phase=model_cache",17) ||\n'
    + '        strstr(format,"fatal_error") || strstr(format,"allocation_failed") || strstr(format,"preflight_failed");\n'
    + '    if (!keep && !CZReport_Active()) return;\n    va_list args;');
edit(startupDiag, '    vfprintf(phase_log, format, args);\n    va_end(args);\n    fputc',
    '    if (!keep) { va_end(args); return; }\n'
    + '    fprintf(phase_log, "time_ms=%llu ", (unsigned long long)osGetTime());\n'
    + '    vfprintf(phase_log, format, args);\n    va_end(args);\n    fputc');
edit('Xash3DS/engine/common/sys_con.c','if( Sys_CheckParm( "-log" ) && host.developer != 0 )',
    'if( CZDiag_Verbose() && Sys_CheckParm( "-log" ) && host.developer != 0 )');
edit('Xash3DS/engine/platform/ctr/cs3ds_diag.h','int CZDiag_Begin(void);',
    'int CZDiag_Begin(void);\nint CZDiag_Verbose(void);');

// Count human reservations separately from engine and bot slots. Reconnects
// reach gotnewcl before this check and keep their existing reservation.
edit('Xash3DS/engine/server/sv_client.c',
    '\t// find a client slot\n\tnewcl = NULL;',
    '\tif (from.type != NA_LOOPBACK && Cvar_VariableInteger("cz_lan_match")) {\n'
    + '\t\tint limit=bound(1,Cvar_VariableInteger("cz_human_limit"),12), humans=0;\n'
    + '\t\tfor(int slot=0;slot<sv_maxclients->integer;++slot)\n'
    + '\t\t\tif(svs.clients[slot].state>=cs_connected && !svs.clients[slot].fakeclient) ++humans;\n'
    + '\t\tif(humans>=limit) {\n'
    + '\t\t\tNetchan_OutOfBandPrint(NS_SERVER,from,"%s\\nThe host reached the player limit.\\n",errorpacket);\n'
    + '\t\t\tNetchan_OutOfBandPrint(NS_SERVER,from,"disconnect\\n");\n\t\t\treturn;\n\t\t}\n\t}\n'
    + '\t// find a client slot\n\tnewcl = NULL;');

// Bound the delta history for high slot counts. The server already falls back
// to a fresh snapshot when an older frame is outside the history ring.
edit(serverInit,
    'svs.num_client_entities = sv_maxclients->integer * SV_UPDATE_BACKUP * 64;',
    'svs.num_client_entities = (sv_maxclients->integer > 10 ? 10 : sv_maxclients->integer) * SV_UPDATE_BACKUP * 64;');

edit('csclient/cl_dll/studio/StudioModelRenderer.cpp', '#include "StudioModelRenderer.h"',
    '#include "StudioModelRenderer.h"\nextern "C" int CZLAN_ShadowBoost(void);');
edit('csclient/cl_dll/studio/StudioModelRenderer.cpp',
    'const float floor = CVAR_GET_FLOAT("cz_player_shadow_lift") ? 0.42f : 0.25f;',
    'const float floor = CZLAN_ShadowBoost() ? 0.42f : 0.25f;');

// Empty and bot slots do not reserve eight 80 KB receive buffers. Allocate
// only for a split packet in flight, then release on completion or teardown.
const splitHeader='Xash3DS/engine/common/netchan.h';
const splitSource='Xash3DS/engine/common/net_chan.c';
edit(splitHeader, '\tbyte data[NET_MAX_PAYLOAD];\n\tbyte received;',
    '\tbyte *data;\n\tbyte received;');
edit(splitSource, '\tp = &ns->packets[packet->id & NETSPLIT_BACKUP_MASK];',
    '\tif (!packet->count || packet->index >= packet->count || !packet->part || packet->length > NET_MAX_PAYLOAD ||\n'
    + '\t\tpacket->part > NET_MAX_PAYLOAD || (size_t)packet->part * packet->index + *length - NETSPLIT_HEADER_SIZE > NET_MAX_PAYLOAD) return false;\n'
    + '\tp = &ns->packets[packet->id & NETSPLIT_BACKUP_MASK];\n'
    + '\tif (!p->data) {\n\t\tp->data=malloc(NET_MAX_PAYLOAD);\n\t\tif (!p->data) return false;\n\t\tQ_memset(p->data,0,NET_MAX_PAYLOAD);\n\t}');
edit(splitSource, '\t\tQ_memcpy( data, p->data, len );\n\t\treturn true;',
    '\t\tQ_memcpy( data, p->data, len );\n\t\tfree(p->data);\n\t\tp->data=NULL;\n\t\treturn true;');
edit(splitSource, 'void Netchan_Clear( netchan_t *chan )\n{\n\tint\ti;',
    'void Netchan_Clear( netchan_t *chan )\n{\n\tint\ti;\n'
    + '\tfor (i=0;i<NETSPLIT_BACKUP;++i) {\n'
    + '\t\tfree(chan->netsplit.packets[i].data);\n'
    + '\t\tQ_memset(&chan->netsplit.packets[i],0,sizeof(chan->netsplit.packets[i]));\n\t}');
edit('Xash3DS/engine/server/sv_client.c', '\t*newcl = temp;\n\n\tif( sv_maxclients->integer == 1 ) // restore physinfo for singleplayer',
    '\tif(newcl!=&temp) Netchan_Clear(&newcl->netchan);\n\t*newcl = temp;\n\n\tif( sv_maxclients->integer == 1 ) // restore physinfo for singleplayer');

// Large local Wi-Fi sessions use the same ring depth as offline matches.
// Older deltas outside the ring already trigger a complete snapshot.
edit(serverInit,
    '(svgame.globals->maxClients == 1 || !NET_CZActive())',
    '(svgame.globals->maxClients >= 10 || !NET_CZActive())');

{
 const file=path.join(root,'Xash3DS/engine/platform/ctr/in_ctr.c');
 const source=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
 const needle='\t\tmenuTouch = CZUI_Wake()';
 const replacement='\t\tif (CZUI_NameTouch(touch.px,touch.py)) {menuTouch=true;old_touch=touch;return;}\n\t\tmenuTouch = CZUI_Wake()';
 if(!source.includes(replacement)) {
  if(source.split(needle).length!==2) throw Error('Name keyboard touch context missing');
  fs.writeFileSync(file,source.replace(needle,replacement));
 }
}

// Spread the full AI updates of players spawned together over three frames.
// Preserve the stock command interval and full-think interval for each bot.
edit('regamelite/game_shared/bot/bot.cpp',
    'm_flNextFullBotThink = gpGlobals->time + g_flBotFullThinkInterval;\n\tm_flPreviousCommandTime = gpGlobals->time;',
    'm_flNextFullBotThink = gpGlobals->time + g_flBotFullThinkInterval\n'
    + '\t\t- (m_id % 3) * g_flBotCommandInterval;\n\tm_flPreviousCommandTime = gpGlobals->time;');

edit('Xash3DS/engine/common/host.c',
    '\tHost_ServerFrame (); // server frame\n\n\tif ( !Host_IsDedicated() )\n\t\tHost_ClientFrame (); // client frame',
    '\tconst double serverBegin = Sys_DoubleTime();\n'
    + '\tHost_ServerFrame (); // server frame\n'
    + '\tconst double clientBegin = Sys_DoubleTime();\n'
    + '\tif ( !Host_IsDedicated() )\n\t\tHost_ClientFrame (); // client frame\n'
    + '\tCZPerf_Frame(serverBegin, clientBegin, Sys_DoubleTime());');

// Multiple handheld clients can share a host address under emulation or NAT.
// On the local Wi-Fi transport the peer's full UDP endpoint identifies its slot.
{
 const serverClient='Xash3DS/engine/server/sv_client.c';
 const match='NET_CompareBaseAdr( from, cl->netchan.remote_address ) && ( cl->netchan.qport == qport || from.port == cl->netchan.remote_address.port )';
 const file=path.join(root,serverClient);
 const source=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
 const exact='(NET_CZActive() ? NET_CompareAdr(from, cl->netchan.remote_address) : ('+match+'))';
 if(!source.includes(exact)) {
  if(source.split(match).length!==3)throw Error('Unexpected LAN reconnect context');
  fs.writeFileSync(file,source.replaceAll(match,exact));
 }
}
edit('Xash3DS/engine/server/sv_main.c', '#include "common.h"',
    '#include "common.h"\n#include "platform/ctr/cz_lan.h"');
edit('Xash3DS/engine/server/sv_main.c',
    '\t\t\tif( cl->netchan.qport != qport )\n\t\t\t\tcontinue;',
    '\t\t\tif( cl->netchan.qport != qport || (NET_CZActive() && cl->netchan.remote_address.port != net_from.port) )\n\t\t\t\tcontinue;');
edit('Xash3DS/engine/server/sv_client.c',
    '// bots don\'t have a real ping\n\tif( cl->fakeclient )',
    '// Bots and the local listen host never traverse the network.\n\tif( cl->fakeclient || NET_IsLocalAddress(cl->netchan.remote_address) )');
edit('Xash3DS/engine/common/system.c',
    'void Sys_Quit( void )\n{\n\tMsgDev',
    'void Sys_Quit( void )\n{\n\tif (!host.crashed && host.framecount > 2) {\n'
    + '\t\textern void CZUI_Quitting(void);\n\t\tCZUI_Quitting();\n\t}\n\tMsgDev');
edit('regamelite/dlls/bot/states/cs_bot_buy.cpp',
    'const float waitToBuyTime = 2.0f; // 0.25f;',
    'const float waitToBuyTime = 2.0f + (me->entindex() % 5) * 0.09f;');

// Diversify quiet hunts while keeping objective and noise investigation priority.
const huntState = "regamelite/dlls/bot/states/cs_bot_hunt.cpp";
edit("regamelite/dlls/bot/cs_bot.h",
    "void ClearHuntArea() { m_huntArea = NULL; }\nprivate:\n\tCNavArea *m_huntArea;",
    "void ClearHuntArea() { m_huntArea = NULL; m_nextQuietSweep = 0.0f; }\nprivate:\n\tCNavArea *m_huntArea;\n\tfloat m_nextQuietSweep = 0.0f;");
edit("regamelite/dlls/bot/states/cs_bot_hunt.cpp",
    "\t// listen for enemy noises",
    "\tconst float quietTime = Q_min(ctrl->GetElapsedRoundTime(), me->GetTimeSinceLastSawEnemy());\n\tif (me->IsNoiseHeard()) m_nextQuietSweep = gpGlobals->time + 25.0f;\n\n\t// listen for enemy noises");
edit("regamelite/dlls/bot/states/cs_bot_hunt.cpp",
    "\t\tm_huntArea = NULL;\n\t\tfloat oldest = 0.0f;",
    "\t\tconst CNavArea *previous = m_huntArea;\n\t\tm_huntArea = NULL;\n\t\t// Search a known map region after a long silence. Normal sight and sound\n\t\t// still determine whether the bot discovers a player there.\n\t\tif (quietTime >= 90.0f && gpGlobals->time >= m_nextQuietSweep)\n\t\t{\n\t\t\tm_nextQuietSweep = gpGlobals->time + RANDOM_FLOAT(25.0f, 30.0f);\n\t\t\tconst float chance = Q_min(0.65f, 0.20f + (quietTime - 90.0f) * 0.006f);\n\t\t\tif (RANDOM_FLOAT(0.0f, 1.0f) < chance)\n\t\t\t{\n\t\t\t\tconst char *classname = me->m_iTeam == CT ? \"info_player_deathmatch\" : \"info_player_start\";\n\t\t\t\tCBaseEntity *spawn = NULL;\n\t\t\t\tCNavArea *target = NULL;\n\t\t\t\tint candidates = 0;\n\t\t\t\twhile ((spawn = UTIL_FindEntityByClassname(spawn, classname)) != NULL)\n\t\t\t\t{\n\t\t\t\t\tCNavArea *area = TheNavAreaGrid.GetNearestNavArea(&spawn->pev->origin);\n\t\t\t\t\tif (area && area != previous && area != me->GetLastKnownArea() &&\n\t\t\t\t\t\tRANDOM_LONG(1, ++candidates) == 1)\n\t\t\t\t\t\ttarget = area;\n\t\t\t\t}\n\t\t\t\tif (target && me->ComputePath(target, NULL, SAFEST_ROUTE))\n\t\t\t\t{\n\t\t\t\t\tm_huntArea = target;\n\t\t\t\t\treturn;\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t\tfloat oldest = -1.0f;\n\t\tCNavArea *fallback = NULL;\n\t\tfloat fallbackAge = -1.0f;");

edit(huntState, '\t\tint areaCount = 0;\n\t\tconst float minSize = 150.0f;',
    '\t\t// Prefer open areas with several approaches.\n\t\tconst float minSize = 150.0f;');
edit(huntState, '\t\t\t++areaCount;\n\n\t\t\t// skip the small areas',
    '\t\t\tif (area == previous || area == me->GetLastKnownArea()) continue;\n'
    + '\t\t\tconst float age = gpGlobals->time - area->GetClearedTimestamp(me->m_iTeam - 1);\n'
    + '\t\t\tif (age > fallbackAge) { fallback = area; fallbackAge = age; }\n\n\t\t\t// skip the small areas');
edit(huntState, '\t\t\t// keep track of the least recently cleared area\n\t\t\tfloat age = gpGlobals->time - area->GetClearedTimestamp(me->m_iTeam - 1);',
    '\t\t\t// Rank eligible large areas by time since clearing.');
{
 const file=path.join(root,huntState);
 const source=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');
 const first=source.indexOf('\t\t// if all the areas were too small');
 const end=source.indexOf('\t\tif (m_huntArea != NULL)',first);
 if (first>=0 && end>first)
   fs.writeFileSync(file,source.slice(0,first)+'\t\tif (!m_huntArea) m_huntArea = fallback;\n\n'+source.slice(end));
 else if (!source.includes('if (!m_huntArea) m_huntArea = fallback;'))
   throw Error('Missing hunt fallback context');
}

// Record successful client map preparation and reserve one ammo purchase for configured Auto-buy.
edit("Xash3DS/engine/client/cl_main.c",
    " cl.video_prepped = true;",
    " cl.video_prepped = true;\n\tCZUI_RecordMap(clgame.mapname);");
edit("regamelite/dlls/player.cpp",
    "\t\tAutoBuyInfoStruct *commandInfo = GetAutoBuyCommandInfo(command);\n\n\t\tif (ShouldExecuteAutoBuyCommand(commandInfo, boughtPrimary, boughtSecondary))",
    "\t\tAutoBuyInfoStruct *commandInfo = GetAutoBuyCommandInfo(command);\n\t\tif (commandInfo && !Q_strncmp(string, \"cz_reserve \", 11) &&\n\t\t\t(commandInfo->m_class & (AUTOBUYCLASS_PRIMARY | AUTOBUYCLASS_SECONDARY)) &&\n\t\t\t!(commandInfo->m_class & (AUTOBUYCLASS_AMMO | AUTOBUYCLASS_SHIELD)))\n\t\t{\n\t\t\tWeaponInfoStruct *weapon = GetWeaponInfo(AliasToWeaponID(command));\n\t\t\tif (weapon && m_iAccount < weapon->cost + weapon->clipCost) continue;\n\t\t}\n\t\tif (ShouldExecuteAutoBuyCommand(commandInfo, boughtPrimary, boughtSecondary))");

// Route the standard A-button scope tap using the client's active weapon notification.
edit("csclient/cl_dll/hud/ammo.cpp",
    "static bool czReportedArmed;\nint CHudAmmo::VidInit(void)\n{\n\tczReportedArmed = false;",
    "extern \"C\" void CZUI_SetScopeWeapon(int capable);\nextern \"C\" void CZUI_SetBombWeapon(int active);\nstatic bool czReportedArmed;\nint CHudAmmo::VidInit(void)\n{\n\tCZUI_SetScopeWeapon(0);\n\tCZUI_SetBombWeapon(0);\n\tczReportedArmed = false;");
edit("csclient/cl_dll/hud/ammo.cpp",
    "\tif ( iId < 1 )\n\t{\n\t\tSetCrosshair(0, nullrc, 0, 0, 0);",
    "\tif ( iId < 1 )\n\t{\n\t\tif (iId == -1 && iClip == -1) { CZUI_SetScopeWeapon(0); CZUI_SetBombWeapon(0); }\n\t\tSetCrosshair(0, nullrc, 0, 0, 0);");
edit("csclient/cl_dll/hud/ammo.cpp",
    "\tm_pWeapon = pWeapon;\n\tif (!czReportedArmed",
    "\tm_pWeapon = pWeapon;\n\tCZUI_SetScopeWeapon(iId == WEAPON_AWP || iId == WEAPON_SCOUT || iId == WEAPON_G3SG1 ||\n\t\tiId == WEAPON_SG550 || iId == WEAPON_AUG || iId == WEAPON_SG552);\n\tCZUI_SetBombWeapon(iId == WEAPON_C4);\n\tif (!czReportedArmed");

// Skip legacy menu work and repeated SD archive metadata opens at launch.
edit("Xash3DS/mainui_3ds/BaseMenu.cpp",
    "\tEngFuncs::CreateMapsList( TRUE );",
    "\t// The handheld picker has its own catalog. Create Game builds its list on demand.");
edit("Xash3DS/mainui_3ds/BaseMenu.cpp",
    "\tCMenuBackgroundBitmap::LoadBackground( );",
    "\t// Legacy background textures are loaded only if their draw path is used.");
edit("Xash3DS/mainui_3ds/controls/BackgroundBitmap.cpp",
    "\tif( s_iBackgroundCount == 0 )\n\t{\n\t\tDrawColor();",
    "\t// The native wallpaper covers this background on the handheld menu.\n\tif (CZUI_HasTopWallpaper()) { DrawColor(); return; }\n\tstatic bool loadAttempted;\n\tif (!loadAttempted) { loadAttempted = true; LoadBackground(); }\n\tif( s_iBackgroundCount == 0 )\n\t{\n\t\tDrawColor();");
edit("Xash3DS/mainui_3ds/controls/BackgroundBitmap.cpp",
    "#include \"BaseWindow.h\"",
    "#include \"BaseWindow.h\"\nextern \"C\" int CZUI_HasTopWallpaper(void);");
edit("Xash3DS/engine/common/filesystem.c",
    "\tpack->filetime = FS_SysFileTime( packfile );",
    "\t// 3DS archive stat returns no modification time and reopens the file.\n\tpack->filetime = 0;");
edit("Xash3DS/engine/common/filesystem.c",
    "\twad->filetime = FS_SysFileTime( filename );",
    "\t// The 3DS archive driver reports zero timestamps for open files.\n\twad->filetime = 0;");

// The pinned codec builds a fresh adaptive tree per packet. Its static tree
// has no readers. Fail preparation if the upstream implementation changes.
const codec = fs.readFileSync(path.join(root,'Xash3DS/engine/common/net_huff.c'),'utf8');
if ((codec.match(/\bhuffTree\b/g) || []).length !== 3 || !codec.includes('Huff_AddReference( huffTree, i )'))
    throw Error('Recheck static Huffman tree usage');
edit('Xash3DS/engine/common/net_chan.c','Huff_Init ();','/* Per-packet trees are initialized by the codec. */');
edit('Xash3DS/engine/common/host.c','recursive_mkdir( "sdmc:/3ds/cs3ds/runtime/valve/save", 0775 ); // crashes without this dir',
    '/* CZDiag_Begin already verified the save directory. */');

// Keep the original ordered search nodes. Resolve only after both extension
// and WAD name match, for direct lookups and wildcard enumeration alike.
edit(gameFilesystem,'static qboolean FS_AddWad_Fullpath(',`static qboolean CZ_EnsureWad( searchpath_t *search )
{
    wfile_t *pending = search->wad;
    if( pending->handle != -2 ) return pending->handle != -3;
    wfile_t *loaded = W_Open( pending->filename, "rb" );
    CZDiag_Log( "phase=wad_open path=%s loaded=%d", pending->filename, loaded != NULL );
    if( !loaded )
    {
        pending->handle = -3;
        return false;
    }
    search->wad = loaded;
    Mem_Free( pending );
    return true;
}

static qboolean FS_AddWad_Fullpath(`);
edit(gameFilesystem,'wad = W_Open( wadfile, "rb" );',`{
        wad = (wfile_t *)Mem_Alloc( fs_mempool, sizeof( wfile_t ));
        Q_strncpy( wad->filename, wadfile, sizeof( wad->filename ));
        wad->handle = -2; // pending, no descriptor or lump pool yet
    }`);
edit(gameFilesystem,'W_Close( search->wad );',`if( search->wad->handle < -1 ) Mem_Free( search->wad );
            else W_Close( search->wad );`);
edit(gameFilesystem,'lump = W_FindLump( search->wad, shortname, type );',`if( !CZ_EnsureWad( search ) ) continue;
            lump = W_FindLump( search->wad, shortname, type );`);
edit(gameFilesystem,'wad = searchpath->wad;',`if( !CZ_EnsureWad( searchpath ) ) continue;
            wad = searchpath->wad;`);

// ctr/dll_ctr.c only resolves registered static modules. Looking for a bare
// library name on disk first treats it as an unqualified WAD lump.
edit('Xash3DS/engine/common/library.c','hInst = FS_FindLibrary( dllname, false );',
    'hInst = NULL; // Use the registered 3DS dlopen path below.');

// Steam charset overrides live in loose files, packs or the font/graphics
// archives. Do not scan map texture WADs for optional localized fonts.
edit(gameFilesystem,'FS_FileBase( name, shortname );\n\n\t\t\tif( !CZ_EnsureWad( search ) ) continue;',`if( anywadname && CZDiag_UsesLooseSteamData() &&
                !Q_stricmp( FS_FileExtension( name ), "fnt" ) &&
                (!Q_strnicmp( name, "creditsfont_", 12 ) ||
                 (!Q_strnicmp( name, "font", 4 ) && name[4] >= '0' && name[4] <= '2' && name[5] == '_')) &&
                Q_stricmp( shortname, "fonts.wad" ) && Q_stricmp( shortname, "gfx.wad" ) )
                continue;
            FS_FileBase( name, shortname );
            if( !CZ_EnsureWad( search ) ) continue;`);

// Only checksum the base archive if an override actually exists.
for (const [file,archive,checksum,format] of [
    ['console.c','fonts.wad','0x3c0a0029','"font%i_%s.fnt", fontNumber'],
    ['cl_scrn.c','gfx.wad','0x49eb9f16','"creditsfont_%s.fnt"']
]) {
    const crcTest = '!CRC32_File( &crc, "'+archive+'" ) || crc == '+checksum;
    const args = format+', Cvar_VariableString( "con_charset" )';
    edit('Xash3DS/engine/client/'+file,
        'if( '+crcTest+' )\n\t{\n\t\tconst char *path2 = va('+args+' );\n\t\tif( FS_FileExists( path2, false ) )\n\t\t\tpath = path2;\n\t}',
        '{\n\t\tconst char *path2 = va('+args+' );\n\t\tif( FS_FileExists( path2, false ) && ('+crcTest+') )\n\t\t\tpath = va('+args+' );\n\t}');
}

// The depth offset is emitted by _picaDepthMap, not _picaDepthTestWriteMask.
// One representable f24 step below 1 per unit. The engine uses -2 with LEQUAL.
for (const value of ['true','false']) {
    const toggle = 'pglState->polygonOffsetState = '+value+';\n\t\t\tpglState->changes |= ';
    edit('picaGL/source/state.c',toggle+'STATE_DEPTHTEST_CHANGE;',toggle+'STATE_DEPTHMAP_CHANGE;');
}
edit('picaGL/source/depth.c','//Not correct, but seems to do it for my needs\n\tpglState->polygonOffset = units / (1 << 10);',
    '// Use a small f24 bias to avoid pulling decals through nearby geometry.\n\tpglState->polygonOffset = units / 131072.0f;');

// Equivalent to the pinned libctru f32tof24 and GPUCMD_AddInternal for
// three-word incremental writes. Reserve a complete vertex in one check.
const immediatePath = 'picaGL/source/immediate.c';
const immediate = fs.readFileSync(path.join(root,immediatePath),'utf8').replaceAll('\r\n','\n');
if (!immediate.includes('CZ_VertexAttribute')) {
    const original = immediate.match(/inline void glVertex3f\(GLfloat x, GLfloat y, GLfloat z\)\n\{[^}]+\}/)?.[0];
    if (!original || original.split('_picaFixedAttribute(').length !== 5) throw Error('Check immediate vertex layout');
    edit(immediatePath, original, `static inline u32 CZ_Float24(float f)
{
    union { float f; u32 bits; } v = { f };
    const u32 sign = (v.bits >> 8) & 0x800000u;
    const u32 exp = (v.bits >> 23) & 255u;
    if (exp < 64) return sign;
    if (exp > 191) return sign | 0x7f0000u;
    return sign | ((exp - 64) << 16) | ((v.bits >> 7) & 0xffffu);
}

static inline void CZ_VertexAttribute(u32 *out, float x, float y, float z, float w)
{
    const u32 a = CZ_Float24(x), b = CZ_Float24(y);
    const u32 c = CZ_Float24(z), d = CZ_Float24(w);
    out[0] = (d << 8) | (c >> 16);
    out[1] = GPUCMD_HEADER(1u, 0xf, GPUREG_FIXEDATTRIB_DATA0) | (2u << 20);
    out[2] = (c << 16) | (b >> 8);
    out[3] = (b << 24) | a;
}

void glVertex3f(GLfloat x, GLfloat y, GLfloat z)
{
    const u32 words = pglState->texUnitState[1] ? 16 : 12;
    if (!gpuCmdBuf || gpuCmdBufOffset > gpuCmdBufSize || words > gpuCmdBufSize - gpuCmdBufOffset)
    {
        svcBreak(USERBREAK_PANIC);
        return;
    }
    u32 *dst = gpuCmdBuf + gpuCmdBufOffset;
    CZ_VertexAttribute(dst, x, y, z, 0);
    CZ_VertexAttribute(dst+4, pglState->currentColor.r, pglState->currentColor.g,
        pglState->currentColor.b, pglState->currentColor.a);
    CZ_VertexAttribute(dst+8, pglState->currentTexCoord[0].s, pglState->currentTexCoord[0].t, 0, 0);
    if (words == 16)
        CZ_VertexAttribute(dst+12, pglState->currentTexCoord[1].s, pglState->currentTexCoord[1].t, 0, 0);
    gpuCmdBufOffset += words;
}`);
}

// Append a complete token and terminate it before the next strlen.
// Replacing the old NUL with a space previously exposed stale buy aliases.
edit('regamelite/dlls/player.cpp',`if (len < MAX_AUTOBUY_LENGTH - 1)
	{
		if (len > 0)
			m_autoBuyString[ len ] = ' ';

		Q_strncat(m_autoBuyString, str, MAX_AUTOBUY_LENGTH - len - 1);
	}`,`const size_t size = Q_strlen(str);
	if (!size || size + len + (len > 0) >= sizeof(m_autoBuyString)) return;
	if (len) m_autoBuyString[len++] = ' ';
	memcpy(m_autoBuyString + len, str, size + 1);`);

for (const file of ['common/pm_trace.c','server/sv_world.c'])
    edit('Xash3DS/engine/'+file,'MsgDev( D_WARN, "trace backed up past 0.0\\n" );',
        '{ extern int CZDiag_Verbose(void); static int reported; if (!reported && CZDiag_Verbose()) { reported=1; MsgDev( D_WARN, "trace backed up past 0.0\\n" ); } }');

const combatClient='Xash3DS/engine/client/cl_main.c';
edit(combatClient,'\tS_EndRegistration();',`	// Bounce sounds are client-selected and can be absent from the server list.
	for (int shell=1; shell<=3; ++shell) {
		S_RegisterSound(va("weapons/sshell%i.wav",shell));
		S_RegisterSound(va("player/pl_shell%i.wav",shell));
	}
	S_EndRegistration();`);
for (const [index,call] of ['CL_ReadPackets();','// update the screen\n\tSCR_UpdateScreen ();','S_RenderFrame( &cl.refdef );'].entries())
    edit(combatClient,call,`{
		extern void CZPerf_Stage(int, double);
		const double started = Sys_DoubleTime();
		${call}
		if (cls.state == ca_active) CZPerf_Stage(${index}, Sys_DoubleTime()-started);
	}`);

// Keep the declaration only across consecutive immediate-mode draws.
// Array draws and clears also pass through this function and invalidate it.
edit('picaGL/source/internal.h','GLuint 				batchedDraws;', 'GLuint 				batchedDraws;\n    unsigned czImmediateLayout;');
edit('picaGL/source/pica.c','uint32_t param[2];\n\n\tparam[0] = format & 0xFFFFFFFF;',`uint32_t param[2];
    const unsigned layout = mask == 0xffff && format == 0 &&
        ((count == 3 && permutaion == 0x210) || (count == 4 && permutaion == 0x3210)) ? count : 0;
    if (layout && pglState->czImmediateLayout == layout) return;
    pglState->czImmediateLayout = layout;

	param[0] = format & 0xFFFFFFFF;`);
edit('picaGL/source/picaGL.c','case APTHOOK_ONRESTORE:\n\t\t{','case APTHOOK_ONRESTORE:\n\t\t{\n            pglState->czImmediateLayout = 0;');
edit('picaGL/source/misc.c','pglState->batchedDraws = 0;', 'pglState->batchedDraws = 0;\n    pglState->czImmediateLayout = 0;');
// Bound command usage as well as draw count. Leave 3/4 of the command
// buffer free for a large next primitive and keep the array geometry guard.
for (const file of ['immediate.c','arrays.c'])
    edit('picaGL/source/'+file,'if(++pglState->batchedDraws > MAX_BATCHED_DRAWS)',
        'if(++pglState->batchedDraws >= 3 * MAX_BATCHED_DRAWS || gpuCmdBufOffset >= COMMAND_BUFFER_LENGTH / 4)');

// The shared client firing code chooses one of five random bullet marks.
edit(combatClient,'\thost.decalList = NULL;\n\thost.numdecals = 0;',`	host.decalList = NULL;
	host.numdecals = 0;
    int readyMarks = 0;
    for (int mark = 1; mark <= 5; ++mark) {
        int id = CL_DecalIndexFromName(va("{shot%i", mark));
        if (id && CL_DecalIndex(id)) ++readyMarks;
    }
    CZDiag_Log("phase=impact_marks ready=%d",readyMarks);`);

// The HUD feed is complete at flDisplayTime. Keep duplicate text diagnostic-only.
const deathHud='csclient/cl_dll/hud/death.cpp';
edit(deathHud,'int CHudDeathNotice :: MsgFunc_DeathMsg(', 'extern "C" int CZDiag_Verbose(void);\nint CHudDeathNotice :: MsgFunc_DeathMsg(');
edit(deathHud,'rgDeathNoticeList[i].flDisplayTime = gHUD.m_flTime + hud_deathnotice_time->value;',
    'rgDeathNoticeList[i].flDisplayTime = gHUD.m_flTime + hud_deathnotice_time->value;\n\tif (!CZDiag_Verbose()) return 1;');
const buyState='regamelite/dlls/bot/states/cs_bot_buy.cpp';
edit(buyState,'#include "precompiled.h"', '#include "precompiled.h"\nextern "C" int CZDiag_Verbose(void);');
edit(buyState,'UTIL_DPrintf("%s bot spawned outside of a buy zone (%d, %d, %d)\\n",',
    'if (CZDiag_Verbose()) UTIL_DPrintf("%s bot spawned outside of a buy zone (%.0f, %.0f, %.0f)\\n",');

// Record the component costs together for the single worst server frame.
const serverFrame='Xash3DS/engine/server/sv_main.c';
edit(serverFrame,'void Host_ServerFrame( void )\n{',`double czRulesTime;
extern void CZPerf_ServerParts(double,double,double,double);
void Host_ServerFrame( void )
{
    const double czBegin=Sys_DoubleTime();
    czRulesTime=0;`);
edit(serverFrame,'\tSV_RunGameFrame ();',`    const double czWorld=Sys_DoubleTime();
	SV_RunGameFrame ();
    const double czSend=Sys_DoubleTime();`);
edit(serverFrame,'\tMaster_Heartbeat ();',`	Master_Heartbeat ();
    CZPerf_ServerParts(czWorld-czBegin, czRulesTime, czSend-czWorld-czRulesTime, Sys_DoubleTime()-czSend);`);
edit('Xash3DS/engine/server/sv_phys.c','\tsvgame.dllFuncs.pfnStartFrame();',`    extern double czRulesTime;
    const double czStartRules=Sys_DoubleTime();
	svgame.dllFuncs.pfnStartFrame();
    czRulesTime=Sys_DoubleTime()-czStartRules;`);
// SV_FakeConnect runs before team assignment. Use a resident CS model until
// the game assigns the bot its actual team model instead of loading valve data.
edit('Xash3DS/engine/server/sv_client.c',
    'Info_SetValueForKey( userinfo, "model", "gordon", sizeof( userinfo ) );',
    'Info_SetValueForKey( userinfo, "model", "gign", sizeof( userinfo ) );');

// Keep the map's buying rules, but reserve these announcements for diagnostics.
const buyingRules='regamelite/dlls/multiplay_gamerules.cpp';
edit(buyingRules,'#include "precompiled.h"', '#include "precompiled.h"\nextern "C" int CZDiag_Verbose(void);');
for (const line of ["EVERYONE CAN BUY!", "Only CT's can buy!!", "Only T's can buy!!", "No one can buy!!"]) {
    const announcement='ALERT(at_console, "'+line+'\\n");';
    edit(buyingRules,announcement,'if (CZDiag_Verbose()) '+announcement);
}

// CL_PlayTempEntitySound chooses more bounce variants than CBreakable
// registers. Use the server's material cues, including computer breakables.
edit(combatClient,'\tS_EndRegistration();',`    extern int CZDiag_Verbose(void);
    unsigned debrisMask = 0;
    for (int n = 1; n < MAX_SOUNDS && cl.sound_precache[n][0]; ++n) {
        const char *cue = cl.sound_precache[n];
        if (!Q_stricmp(cue,"debris/bustmetal1.wav")) debrisMask |= 1;
        if (!Q_stricmp(cue,"debris/bustglass1.wav")) debrisMask |= 2;
        if (!Q_stricmp(cue,"debris/bustcrate1.wav")) debrisMask |= 4;
    }
    if (debrisMask & 1)
        for (int n = 1; n <= 6; ++n)
            S_RegisterSound(va("debris/metal%d.wav",n));
    if (debrisMask & 2) S_RegisterSound("debris/glass4.wav");
    if (debrisMask & 4) S_RegisterSound("debris/wood4.wav");
	S_EndRegistration();
    if (CZDiag_Verbose()) CZDiag_Log("phase=debris_ready materials=%u",debrisMask);`);
edit('Xash3DS/engine/client/s_load.c','if (!s_registering && !Q_strnicmp(sfx->name, "weapons/", 8))',
    'if (!s_registering && (!Q_strnicmp(sfx->name, "weapons/", 8) || !Q_strnicmp(sfx->name, "debris/", 7)))');
edit(combatClient,'CZDiag_Log("phase=impact_marks ready=%d",readyMarks);',`CZDiag_Log("phase=impact_marks ready=%d",readyMarks);
    // Non-normal and breakable surfaces use different impacts than world walls.
    for (int mark = 1; mark <= 4; ++mark) {
        int id = CL_DecalIndexFromName(mark == 4 ? "{bproof1" : va("{break%i",mark));
        if (id) CL_DecalIndex(id);
    }`);

import {configurePerformance} from './configure-performance.mjs';
import {configureStereo} from './configure-stereo.mjs';
configurePerformance(root,edit);
configureStereo(root,edit);

// Bots buy grenades more often and throw them.
fs.copyFileSync('native/cstrike/cz_bot_grenade.inc', path.join(root, 'regamelite/dlls/bot/cz_bot_grenade.inc'));
edit(buyState,'(RANDOM_FLOAT(0.0f, 100.0f) < 33.3f) ? true : false','(RANDOM_FLOAT(0.0f, 100.0f) < 65.0f) ? true : false');
edit('regamelite/dlls/bot/cs_bot.h','\tbool m_isWaitingToTossGrenade;','\tbool m_isWaitingToTossGrenade;\n\tfloat m_czNadeCheck = 0.0f, m_czNadeThrowAt = 0.0f, m_czNadeUntil = 0.0f, m_czNadeSave = 0.0f;\n\tVector m_czNadeSpot;\n\tvoid CZGrenadeThink();\n\tbool CZGrenadeWorth(const Vector &spot, float sure);\n\tvoid CZGrenadeInHand(const Vector *spot, float sure);');
edit('regamelite/dlls/bot/cs_bot_init.cpp','\tm_isWaitingToTossGrenade = false;','\tm_isWaitingToTossGrenade = false;\n\tm_czNadeCheck = m_czNadeUntil = m_czNadeSave = 0.0f;');
edit('regamelite/dlls/bot/cs_bot_update.cpp','#include "cz_lobby.h"','#include "cz_lobby.h"\n#include "cz_bot_grenade.inc"');
edit('regamelite/dlls/bot/cs_bot_update.cpp','\tif (IsEndOfSafeTime() && IsUsingGrenade()','\tCZGrenadeThink();\n\n\tif (IsEndOfSafeTime() && IsUsingGrenade()');
edit('regamelite/dlls/bot/cs_bot_update.cpp','ThrowGrenade(&threat->pev->origin);','CZGrenadeInHand(&threat->pev->origin, 0.8f);');
edit('regamelite/dlls/bot/cs_bot_update.cpp','\t\t\tThrowGrenade(&target);','\t\t\tif (m_czNadeUntil == 0.0f) CZGrenadeInHand(&target, 0.15f);');
edit('regamelite/dlls/bot/cs_bot_update.cpp','if (IsHunting() && IsWellPastSafe() && IsUsingGrenade())','if (IsHunting() && IsWellPastSafe() && IsUsingGrenade() && m_czNadeUntil == 0.0f)');

// B closes the touch keyboard, in the menus and in a match.
edit('Xash3DS/engine/platform/ctr/in_ctr.c','} else if (!keyboard_enabled) frontKeys=CZUI_OptionKeys(hidKeysDown());',
 '} else if (keyboard_enabled && (hidKeysDown() & KEY_B)) {\n\t\tkeyboard_enabled=0;\n\t\tCZUI_Refresh();\n\t\tfrontKeys=KEY_B;\n\t} else if (!keyboard_enabled) frontKeys=CZUI_OptionKeys(hidKeysDown());');
// The host's choice of who carries the bomb at a round's start.
edit('regamelite/dlls/multiplay_gamerules.cpp','bool giveToHumans = (cv_bot_defer_to_human.value > 0.0);',
 'bool giveToHumans = (cv_bot_defer_to_human.value > 0.0) || CVAR_GET_FLOAT("cz_bomb_to_players") != 0.0f;');


// Friendly fire is the host's choice too. With it on, team kills are part of the game: nobody is thrown out.
edit('regamelite/dlls/multiplay_gamerules.cpp','if (CVAR_GET_FLOAT("mp_friendlyfire") != 0 || pAttacker == pPlayer)',
 'if (CVAR_GET_FLOAT("mp_friendlyfire") != 0 || CVAR_GET_FLOAT("cz_friendly_fire") != 0 || pAttacker == pPlayer)');
edit('regamelite/dlls/multiplay_gamerules.cpp','CVAR_GET_FLOAT("mp_autokick") != 0.0f)',
 'CVAR_GET_FLOAT("mp_autokick") != 0.0f && CVAR_GET_FLOAT("cz_friendly_fire") == 0.0f)');

// A bot never hurts its own side by accident, bot or person: no damage, so no blood, chat or score.
// The exception is a bot that has turned on a person who killed one of theirs.
edit('regamelite/dlls/player.cpp','void CBasePlayer::TraceAttack(entvars_t *pevAttacker, float flDamage, Vector vecDir, TraceResult *ptr, int bitsDamageType)\n{\n',
 `static bool CZBotSpares(CBasePlayer *victim, entvars_t *pevAttacker)
{
	CBaseEntity *entity = CBaseEntity::Instance(pevAttacker);
	if (!entity || entity == victim || !entity->IsPlayer())
		return false;

	CBasePlayer *attacker = static_cast<CBasePlayer *>(entity);
	if (!attacker->IsBot() || attacker->m_iTeam != victim->m_iTeam)
		return false;

	CCSBot *bot = static_cast<CCSBot *>(attacker);
	return victim->IsBot() || !bot->IsAttacking() || bot->GetEnemy() != victim;
}

void CBasePlayer::TraceAttack(entvars_t *pevAttacker, float flDamage, Vector vecDir, TraceResult *ptr, int bitsDamageType)
{
	if (CZBotSpares(this, pevAttacker))
		return;

`);
edit('regamelite/dlls/player.cpp','int CBasePlayer::TakeDamage(entvars_t *pevInflictor, entvars_t *pevAttacker, float flDamage, int bitsDamageType)\n{\n',
 'int CBasePlayer::TakeDamage(entvars_t *pevInflictor, entvars_t *pevAttacker, float flDamage, int bitsDamageType)\n{\n\tif (CZBotSpares(this, pevAttacker))\n\t\treturn 0;\n\n');
// The friendly fire switch counts for blood and grenades too.
edit('regamelite/dlls/player.cpp','CVAR_GET_FLOAT("mp_friendlyfire") == 0)',
 'CVAR_GET_FLOAT("mp_friendlyfire") == 0 && CVAR_GET_FLOAT("cz_friendly_fire") == 0)');
edit('regamelite/dlls/player.cpp','if (CVAR_GET_FLOAT("mp_friendlyfire"))',
 'if (CVAR_GET_FLOAT("mp_friendlyfire") || CVAR_GET_FLOAT("cz_friendly_fire"))');
// Kills stop at nothing: a team kill or self-kill takes one off only while there is one to take.
edit('regamelite/dlls/multiplay_gamerules.cpp','\t// update the scores\n\t// killed scores\n',
 '\tif (pKiller->frags < 0)\n\t\tpKiller->frags = 0;\n\tif (pVictim->pev->frags < 0)\n\t\tpVictim->pev->frags = 0;\n\n\t// update the scores\n\t// killed scores\n');
edit('regamelite/dlls/player.cpp','\tpev->frags += score;\n','\tpev->frags += score;\n\tif (pev->frags < 0)\n\t\tpev->frags = 0;\n');

// Player shadow boost. In a joined game the host's setting counts, and the model's shaded side is
// filled in as well: lifting the light colour alone left it at under a third of that.
edit('csclient/cl_dll/studio/StudioModelRenderer.cpp',
    'if (CVAR_GET_FLOAT("cz_player_shadow_lift"))', 'if (CZLAN_ShadowBoost())');
edit('csclient/cl_dll/studio/StudioModelRenderer.cpp',
    'for (int channel = 0; channel < 3; ++channel) lighting.color[channel] += lift;',
    'for (int channel = 0; channel < 3; ++channel) lighting.color[channel] += lift;\n'
    + '\t\t\tlighting.ambientlight = -1; // tells the engine to fill the shaded side');
// A on the console holds Use too, so pressing it with nothing near must not beep.
edit('regamelite/dlls/player.cpp',
    'if (m_afButtonPressed & IN_USE)\n\t\t\tEMIT_SOUND(ENT(pev), CHAN_ITEM, "common/wpn_denyselect.wav"',
    'if ((m_afButtonPressed & IN_USE) && IsBot())\n\t\t\tEMIT_SOUND(ENT(pev), CHAN_ITEM, "common/wpn_denyselect.wav"');

// Players are drawn by the Counter-Strike renderer, not the base one edited above.
{
  const players = 'csclient/cl_dll/studio/GameStudioModelRenderer.cpp';
  edit(players, '#include "cz_studio_player.h"', '#include "cz_studio_player.h"\nextern "C" int CZLAN_ShadowBoost(void);');
  edit(players, '\t\tIEngineStudio.StudioSetupLighting(&lighting);\n\n\t\tm_pPlayerInfo = IEngineStudio.PlayerInfo(m_nPlayerIndex);',
    '\t\tif (CZLAN_ShadowBoost())\n\t\t{\n'
    + '\t\t\tfloat peak = lighting.color[0] > lighting.color[1] ? lighting.color[0] : lighting.color[1];\n'
    + '\t\t\tif (lighting.color[2] > peak) peak = lighting.color[2];\n'
    + '\t\t\tif (peak < 0.42f) for (int channel = 0; channel < 3; ++channel) lighting.color[channel] += 0.42f - peak;\n'
    + '\t\t\tlighting.ambientlight = -1; // tells the engine to fill the shaded side\n'
    + '\t\t}\n'
    + '\t\tIEngineStudio.StudioSetupLighting(&lighting);\n\n\t\tm_pPlayerInfo = IEngineStudio.PlayerInfo(m_nPlayerIndex);');
}

// The score display draws on the top screen (cz_score.inc).
for(const name of ['cz_score.inc','cz_score_font.h']) fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/client',name));
const view='Xash3DS/engine/client/cl_view.c';
edit(view,'#include "joyinput.h" // Joy_DrawOnScreenKeyboard( )','#include "joyinput.h" // Joy_DrawOnScreenKeyboard( )\n#include "cz_score.inc"');
edit(view,'\t\tVGui_Paint();\n\t}','\t\tVGui_Paint();\n\t\tCZScore_Draw();\n\t}');
// The open pill has its own clock, and the kill list moves below it.
edit('csclient/cl_dll/hud/timer.cpp','int CHudTimer::Draw( float fTime )\n{','extern "C" int CZScore_Expanded(void);\nint CHudTimer::Draw( float fTime )\n{\n\tif ( CZScore_Expanded() ) return 1;');
edit('csclient/cl_dll/hud/death.cpp','int CHudDeathNotice :: Draw( float flTime )\n{','extern "C" int CZScore_Expanded(void);\n\nint CHudDeathNotice :: Draw( float flTime )\n{');
edit('csclient/cl_dll/hud/death.cpp','y = YRES(DEATHNOTICE_TOP) + 2 + (20 * i);','y = YRES(DEATHNOTICE_TOP) + (CZScore_Expanded() ? YRES(120) : 0) + 2 + (20 * i);');
// Out of the round, the bottom screen has the scoreboard and the open pill has the top of this one.
edit('csclient/cl_dll/hud/scoreboard.cpp','int CHudScoreboard :: Draw( float flTime )','extern "C" int CZScore_Expanded(void);\nint CHudScoreboard :: Draw( float flTime )');
edit('csclient/cl_dll/hud/scoreboard.cpp','gHUD.m_Health.m_iHealth > 0 && !gHUD.m_iIntermission) )','(gHUD.m_Health.m_iHealth > 0 || CZScore_Expanded()) && !gHUD.m_iIntermission) )');

// A player without their Counter-Strike files gets the Setup screen. A .cia carries the project's own
// files and puts them on the card; the .3dsx has none, so this does nothing there.
edit(startupDiag, 'int CZDiag_Begin(void)\n{', `static void install_file(const char *from, const char *to, int replace)
{
    struct stat source, target;
    if (stat(from,&source)) return;
    static char block[64*1024], there[64*1024];
    if (!stat(to,&target) && (!replace || target.st_size==source.st_size)) {
        if (replace!=2) return;	// 2: new pictures can have the old size, so the bytes are compared
        FILE *a=fopen(from,"rb"), *b=fopen(to,"rb");
        int same=a && b;
        size_t n;
        while (same && (n=fread(block,1,sizeof(block),a))>0) same=fread(there,1,n,b)==n && !memcmp(block,there,n);
        if (a) fclose(a);
        if (b) fclose(b);
        if (same) return;
    }
    FILE *in=fopen(from,"rb"), *out=fopen(to,"wb");
    size_t read;
    int ok=in && out;
    while (ok && (read=fread(block,1,sizeof(block),in))>0) ok=fwrite(block,1,read,out)==read;
    if (in) fclose(in);
    if (out && fclose(out)) ok=0;
    CZDiag_Log("phase=install_file path=%s ok=%d",to,ok);
}
static void install_own_files(void)
{
    if (R_FAILED(romfsInit())) return;
    struct stat own;
    if (!stat("romfs:/cs-generated-nav.pak",&own)) {
        make_dir(CZ_RUNTIME_ROOT);
        make_dir(CZ_RUNTIME_ROOT "/cstrike");
        make_dir("sdmc:/3ds/cs3ds/wallpapers");
        install_file("romfs:/cs-generated-nav.pak",CZ_RUNTIME_ROOT "/cstrike/cs-generated-nav.pak",1);
        install_file("romfs:/cs-menu-art.bin","sdmc:/3ds/cs3ds/cs-menu-art.bin",2);
        install_file("romfs:/3ds-edition.bmp","sdmc:/3ds/cs3ds/wallpapers/5.bmp",0);
    }
    romfsExit();
}

// What the start-up check looked for, for the Setup screen's debugging page and its log.
static int setup_screen(const char *const *required, int count)
{
    static char names[9][64], states[9][64];
    const char *files[9], *results[9];
    char missing[300]="";
    int shown=0;
    FILE *report=fopen("sdmc:/3ds/cs3ds/setup-debug.log","w");
    if (report) fprintf(report,"CS 3DS Edition setup check. Root: %s\\n",CZ_RUNTIME_ROOT);
    for (int i=0;i<count && shown<9;++i) {
        int seen=0;	// the list names a file twice where one stands in for a pack
        for (int j=0;j<i;++j) if (!strcmp(required[i],required[j])) seen=1;
        if (seen) continue;
        const int n=shown++;
        char file[256]; struct stat info;
        snprintf(file,sizeof(file),CZ_RUNTIME_ROOT "/%s",required[i]);
        snprintf(names[n],sizeof(names[n]),"%s",required[i]);
        if (present(file)) snprintf(states[n],sizeof(states[n]),"found");
        else if (stat(file,&info)) snprintf(states[n],sizeof(states[n]),errno==ENOENT ? "not found" : "error: %s",strerror(errno));
        else snprintf(states[n],sizeof(states[n]),"unreadable, %lld bytes",(long long)info.st_size);
        files[n]=names[n]; results[n]=states[n];
        if (report) fprintf(report,"%s: %s\\n",file,states[n]);
        // Name the file only where some of the game is already there.
        if (!missing[0] && !present(file) && (present(CZ_RUNTIME_ROOT "/valve/liblist.gam") || present(CZ_RUNTIME_ROOT "/cstrike/liblist.gam")))
            snprintf(missing,sizeof(missing),"Not found: %s",required[i]);
    }
    if (report) fclose(report);
    const int skip=CZUI_SetupScreen(missing[0] ? missing : NULL,files,results,shown);
    if (skip && (report=fopen("sdmc:/3ds/cs3ds/setup-debug.log","a"))) {
        fputs("Skipped the check from the debugging page; loading anyway.\\n",report);
        fclose(report);
    }
    return skip;
}

int CZDiag_Begin(void)
{`);
edit(startupDiag, '    bool cstrikePacked=', '    install_own_files();\n    bool cstrikePacked=');
edit(startupDiag, 'return stop_before_engine("Game data missing. See phase log for filename."); }', `{
            // Make the folders the player copies into, then explain.
            make_dir(CZ_RUNTIME_ROOT "/cstrike");
            if (setup_screen(required,(int)(sizeof(required)/sizeof(required[0])))) {
                verboseLog=1;	// and console lines on the top screen
                CZDiag_Log("phase=preflight_skipped");
                break;
            }
            CZDiag_Log("phase=preflight_exit");
            if (phase_log) { fclose(phase_log); phase_log=NULL; }
            return 0;
        } }`);
fs.copyFileSync('native/cstrike/cs3ds_icon.png',path.join(root,'Xash3DS/icon.png'));

// Held-over fixes for release (29 December).
// A view-model animation fires each of its events once. The engine chose them by a window as wide as
// the last frame, so when the game clock eased backwards a shot's muzzle flash fired again every
// frame, turning on screen until the clock caught up.
edit('Xash3DS/engine/client/cl_frame.c','void GAME_EXPORT CL_WeaponAnim( int iAnim, int body )\n{',
	'int czWeaponAnimCount;\n\nvoid GAME_EXPORT CL_WeaponAnim( int iAnim, int body )\n{');
edit('Xash3DS/engine/client/cl_frame.c','\tcl.weaponseq = iAnim;\n','\tcl.weaponseq = iAnim;\n\tczWeaponAnimCount++;\n');
edit('Xash3DS/engine/client/gl_studio.c','else start = f - e->curstate.framerate * host.frametime * pseqdesc->fps;\n',
`else start = f - e->curstate.framerate * host.frametime * pseqdesc->fps;

	if( e == &clgame.viewent )
	{
		extern int czWeaponAnimCount;
		static int count = -1, sequence = -1;
		static float done;

		if( count != czWeaponAnimCount || sequence != e->curstate.sequence ||
			(( pseqdesc->flags & STUDIO_LOOPING ) && done - f > ( pseqdesc->numframes - 1 ) * 0.5f ))
		{
			count = czWeaponAnimCount;
			sequence = e->curstate.sequence;
			done = -0.01f;
		}
		start = done;
		if( f > done ) done = f;
	}
`);
// Console lines and notices over the game are for debugging only.
const czConsole='Xash3DS/engine/client/console.c';
edit(czConsole,'#include "common.h"','#include "common.h"\n#include "platform/ctr/cs3ds_diag.h"');
edit(czConsole,'if( !host.developer || Cvar_VariableInteger( "cl_background" )','if( !host.developer || !CZDiag_Verbose() || Cvar_VariableInteger( "cl_background" )');
edit(czConsole,'if( host.developer && ( !Cvar_VariableInteger( "cl_background" )','if( host.developer && CZDiag_Verbose() && ( !Cvar_VariableInteger( "cl_background" )');
// Nor the console itself while a map loads, where the same warnings showed over the art.
edit(czConsole,'\t// if disconnected, render console full screen\n','\tif( !CZDiag_Verbose() && cls.key_dest != key_console && cls.state != ca_disconnected ) return;\n\n\t// if disconnected, render console full screen\n');
// The kill list starts below the round timer, alive or watching. Radio calls and chat are drawn in
// the game's own lettering, a quarter as large again: the console's is too small to read here.
{ const file=path.join(root,'csclient/cl_dll/hud/death.cpp'), text=fs.readFileSync(file,'utf8');
  const placed=text.replace(/y = [^;\n]*\+ 2 \+ \(20 \* i\);/g,'y = (CZScore_Expanded() ? YRES(176) : YRES(92)) + 2 + (20 * i);');
  if(!placed.includes('YRES(92)')) throw Error('Kill list position not found');
  fs.writeFileSync(file,placed); }
{ const file=path.join(root,'csclient/cl_dll/include/draw_util.h'); let text=fs.readFileSync(file,'utf8');
  const swap=(before,after)=>{ if(text.includes(after)) return; if(!text.includes(before)) throw Error('Message text context: '+before); text=text.replaceAll(before,after); };
  swap('if ( gHUD.hud_textmode->value )','if ( true ) // readable on the 3DS');
  swap('color[0] * 255, color[1] * 255, color[2] * 255 );','color[0] * 255, color[1] * 255, color[2] * 255, 1.25f );');
  swap('return HudStringLen( (char *)szIt );','return HudStringLen( (char *)szIt, 1.25f );');
  swap('*height = 13, *width = HudStringLen( (char *)szIt );','*height = 17, *width = HudStringLen( (char *)szIt, 1.25f );');
  fs.writeFileSync(file,text); }
// No tutorial hints.
edit('regamelite/dlls/player.cpp','\tpszKeyVal = GET_KEY_VALUE(infobuffer, "_ah");\n\n\tif (Q_strcmp(pszKeyVal, ""))\n\t\tm_bShowHints = Q_atoi(pszKeyVal) != 0;\n\telse\n\t\tm_bShowHints = true;',
	'\tm_bShowHints = false;');
// While watching, only L and R change who is watched (cz_input.inc).
edit('csclient/cl_dll/hud/hud_spectator.cpp','void UTIL_StringToVector(','extern "C" int CZCS_Watching( void ) { return g_iUser1 != 0; }\n\nvoid UTIL_StringToVector(');
// Whether a map is on its way, for the top screen (cz_wallpaper.inc).
edit(view,'#include "cz_score.inc"','#include "cz_score.inc"\nint CZCL_Connecting( void ) { return cls.state == ca_connecting || cls.state == ca_connected; }');
