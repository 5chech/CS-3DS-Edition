import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(process.argv[2]??'');
if(!root.startsWith(path.resolve('build')+path.sep)||!fs.existsSync(path.join(root,'cstrike-preparation.json')))throw Error('Prepared CS candidate required');
const {restoreLan} = await import('./configure-lan.mjs'); restoreLan(root);
const inputConfigured = fs.readFileSync(path.join(root,"Xash3DS/engine/platform/ctr/in_ctr.c"),"utf8").includes("CZCS_AdjustHUD");
function edit(p,before,after){if(p==="Xash3DS/engine/platform/ctr/in_ctr.c" && inputConfigured)return;const file=path.join(root,p);let s=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');if(s.includes(after))return;if(s.split(before).length!==2)throw Error('Unexpected source context '+p);fs.writeFileSync(file,s.replace(before,after));}
// The update checker uses the devkitPro curl and Mbed TLS ports.
edit('Xash3DS/Makefile','-lclient -lserver -lctru','-lclient -lserver -lcurl -lmbedtls -lmbedx509 -lmbedcrypto -lz -lctru');
edit('Xash3DS/Makefile','$(CTRULIB) $(DEVKITPRO)/portlibs/3ds','$(CTRULIB) $(CZ_HTTPS_PORTLIBS) $(DEVKITPRO)/portlibs/3ds');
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

edit('Xash3DS/engine/common/launcher.c','{"cz3ds","-log","-dev","2","+map","c1a0",NULL}','{"cz3ds","-game","cstrike","-noip","-log","-dev","2","+_vgui_menus","0","+deathmatch","1","+coop","0","+maxplayers","2","+menu_main",NULL}');
edit('Xash3DS/engine/platform/ctr/cz_build_id.h','baseline-0002','cs-0026');
// Steam supplies loose files. Keep packed installs and validate the base PAK when present.
const startupDiag = 'Xash3DS/engine/platform/ctr/cz3ds_diag.c';
const baselineRequired = 'const char *required[]={"liblist.gam","pak0.pak","extras.pak","halflife.wad","gfx.wad"};';
const oldCsRequired = 'const char *required[]={"../cstrike/liblist.gam","../cstrike/pak0.pak","../cstrike/cz3ds.cfg","liblist.gam","pak0.pak","extras.pak","halflife.wad","gfx.wad"};';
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
    'CZLoose_Clear();\n\t\tFS_CreatePath( real_path );// Create directories up to the file');
edit(gameFilesystem,'iRet = rename( oldpath, newpath );',
    'iRet = rename( oldpath, newpath );\n\tif( iRet == 0 ) CZLoose_Clear();');
edit(gameFilesystem,'iRet = remove( real_path );',
    'iRet = remove( real_path );\n\tif( iRet == 0 ) CZLoose_Clear();');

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
fs.copyFileSync('native/cstrike/cz_audio_cache.inc',path.join(root,'Xash3DS/engine/platform/ctr/cz_audio_cache.inc'));
edit(startupDiag, 'int CZDiag_Begin(void)',
    '#include <dirent.h>\n#include <strings.h>\n#include "cz_touch_ui.h"\n#include "cz_audio_cache.inc"\n\nint CZDiag_Begin(void)');
edit(gameFilesystem,'\tFS_AddGameHierarchy( GI->gamefolder, FS_GAMEDIR_PATH );',
    '\tFS_AddGameHierarchy( GI->gamefolder, FS_GAMEDIR_PATH );\n\tif( !Q_stricmp(GI->gamefolder, "cstrike") )\n\t{\n\t\textern const char *CZAudioCache_Path(void);\n\t\tconst char *cache=CZAudioCache_Path();\n\t\tif( cache ) FS_AddPack_Fullpath(cache,NULL,false,FS_NOWRITE_PATH|FS_GAMEDIR_PATH);\n\t}');

edit('csclient/cl_dll/cdll_int.cpp','gEngfuncs = *pEnginefuncs;','gEngfuncs = *pEnginefuncs;\n\tCZDiag_Log("phase=cs_client_initialize interface=%d",iVersion);');
edit('regamelite/dlls/game.cpp','g_bIsCzeroGame = UTIL_IsGame("czero");','CZDiag_Log("phase=cs_server_initialize");\n\tg_bIsCzeroGame = UTIL_IsGame("czero");');

// CS-only memory investigation. Preserve the tested Half-Life allocator profile.
for(const name of ['cz_memory_diag.c','cz_memory_diag.h'])fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
edit('Xash3DS/engine/common/host.c','u32 __ctru_linear_heap_size = 0;','u32 __ctru_linear_heap_size = 28 * 1024 * 1024;');
edit('Xash3DS/engine/common/host.c','#include "platform/ctr/cz3ds_diag.h"','#include "platform/ctr/cz3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/common/host.c','CZDiag_Log("phase=common_ready");','CZDiag_Log("phase=common_ready");\n\tCZMem_Snapshot("common_ready",NULL,0);');
edit('Xash3DS/engine/server/sv_init.c','#include "platform/ctr/cz3ds_diag.h"','#include "platform/ctr/cz3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit("Xash3DS/engine/server/sv_init.c", "CZDiag_Log(\"phase=map_begin map=%s\",mapname);", "CZDiag_Log(\"phase=map_begin map=%s\",mapname);\n\tCZUI_Loading(va(\"Loading map %.48s\", mapname));\n\tCZMem_Snapshot(\"map_begin\",mapname,0);\n\tCZDiag_Log( \"phase=cs_bindings t1=%s t4=%s vgui=%.0f\",\n\t\tKey_GetBinding( K_AUX17 ) ? Key_GetBinding( K_AUX17 ) : \"-\",\n\t\tKey_GetBinding( K_AUX20 ) ? Key_GetBinding( K_AUX20 ) : \"-\", Cvar_VariableValue( \"_vgui_menus\" ) );");
edit('Xash3DS/engine/client/gl_studio.c','#include "common.h"','#include "common.h"\n#include "platform/ctr/cz3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/client/gl_studio.c','if( loaded ) *loaded = false;',
 'if( loaded ) *loaded = false;\n\tstatic unsigned diagnostic_models;\n\tif(buffer && diagnostic_models++ < 256) {\n\t\tconst studiohdr_t *disk=(const studiohdr_t *)buffer;\n\t\tCZDiag_Log("phase=studio_header model=%s length=%d cache_offset=%d textures=%d",mod->name,disk->length,disk->texturedataindex,disk->numtextures);\n\t\tCZMem_Snapshot("studio_begin",mod->name,disk->texturedataindex>0?(size_t)disk->texturedataindex:(size_t)disk->length);\n\t}');
edit('Xash3DS/engine/common/zone.c','#include "common.h"','#include "common.h"\n#include "platform/ctr/cz3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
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
edit(game, '#include "client.h"', '#include "client.h"\n#include "platform/ctr/cz3ds_diag.h"');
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
edit(tgaSource, '#include "imagelib.h"', '#include "imagelib.h"\n#include "platform/ctr/cz_memory_diag.h"\n#include "platform/ctr/cz3ds_diag.h"');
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

edit("Xash3DS/engine/platform/ctr/in_ctr.c","#include \"common.h\"","#include \"common.h\"\n#include \"client.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","static inline void UpdateButtons( void )","static int CZMenuKey( int index )\n{\n\tif( cls.key_dest == key_menu )\n\t{\n\t\tswitch( btnmap[index].btn )\n\t\t{\n\t\tcase KEY_DLEFT: return K_LEFTARROW;\n\t\tcase KEY_DRIGHT: return K_RIGHTARROW;\n\t\tcase KEY_B: return K_ESCAPE;\n\t\t}\n\t}\n\treturn btnmap[index].key;\n}\n\nstatic inline void UpdateButtons( void )");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","\tfor(int i = 0; i < 14; i++)\n\t{\n\t\tif( ( hidKeysDown() & btnmap[i].btn ) )\n\t\t\t\tKey_Event( btnmap[i].key, true );\n\t\telse if( ( hidKeysUp() & btnmap[i].btn ) )\n\t\t\t\tKey_Event( btnmap[i].key, false );\n\t}","\tstatic int activeKeys[14];\n\tfor( int i = 0; i < 14; i++ )\n\t{\n\t\tif( hidKeysDown() & btnmap[i].btn )\n\t\t{\n\t\t\tactiveKeys[i] = CZMenuKey( i );\n\t\t\tKey_Event( activeKeys[i], true );\n\t\t}\n\t\telse if( hidKeysUp() & btnmap[i].btn )\n\t\t{\n\t\t\tKey_Event( activeKeys[i] ? activeKeys[i] : btnmap[i].key, false );\n\t\t\tactiveKeys[i] = 0;\n\t\t}\n\t}");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","Key_Event(button_pressed, true);","static unsigned touchReports;\n\t\t\tif( touchReports++ < 16 )\n\t\t\t\tCZDiag_Log( \"phase=touch_key key=%d dest=%d binding=%s\", button_pressed,\n\t\t\t\t\tcls.key_dest, Key_GetBinding( button_pressed ) ? Key_GetBinding( button_pressed ) : \"-\" );\n\t\t\tKey_Event(button_pressed, true);");
edit("Xash3DS/engine/common/filesystem.c","FS_AddWad_Fullpath( fullpath, NULL, false );","qboolean mounted = FS_AddWad_Fullpath( fullpath, NULL, false );\n\t\t\tCZDiag_Log( \"phase=wad_mount path=%s loaded=%d errno=%d\", fullpath, mounted, mounted ? 0 : errno );");
edit("Xash3DS/engine/common/filesystem.c","#include \"platform/ctr/cz_memory_diag.h\"","#include \"platform/ctr/cz_memory_diag.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
edit("Xash3DS/engine/common/model.c","#include \"mod_local.h\"","#include \"mod_local.h\"\n#include \"platform/ctr/cz_memory_diag.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
edit("Xash3DS/engine/common/model.c","// set the emo-texture for missed","static unsigned textureReports;\n\t\tif( textureReports++ < 64 )\n\t\t\tCZDiag_Log( \"phase=brush_texture name=%s embedded=%d wads=%d loaded=%d\",\n\t\t\t\tmt.name, mt.offsets[0] > 0, wadlist.count, tx->gl_texturenum != 0 );\n\n\t\t// set the emo-texture for missed");

edit("regamelite/dlls/client.cpp","else if (FStrEq(pcmd, \"jointeam\"))\n\t\t{","else if (FStrEq(pcmd, \"jointeam\"))\n\t\t{\n\t\t\tCZDiag_Log( \"phase=cs_join command=jointeam value=%s\", CMD_ARGV_(1) );");
edit("regamelite/dlls/client.cpp","else if (FStrEq(pcmd, \"joinclass\"))\n\t\t{","else if (FStrEq(pcmd, \"joinclass\"))\n\t\t{\n\t\t\tCZDiag_Log( \"phase=cs_join command=joinclass value=%s\", CMD_ARGV_(1) );");
edit("Xash3DS/engine/server/sv_init.c",'#include "platform/ctr/cz_memory_diag.h"','#include "platform/ctr/cz_memory_diag.h"\n#include "keydefs.h"');

edit("Xash3DS/engine/common/filesystem.c","\n\treturn wad;\n}","\n\t// Keep metadata resident while freeing the SD archive's live file slot.\n\tif( wad->mode == O_RDONLY && wad->handle >= 0 )\n\t{\n\t\tclose( wad->handle );\n\t\twad->handle = -1;\n\t}\n\treturn wad;\n}");
edit("Xash3DS/engine/common/filesystem.c","byte *W_ReadLump( wfile_t *wad, dlumpinfo_t *lump, fs_offset_t *lumpsizeptr )\n{\n\tbyte\t*buf;\n\tsize_t\tsize = 0;","byte *W_ReadLump( wfile_t *wad, dlumpinfo_t *lump, fs_offset_t *lumpsizeptr )\n{\n\tbyte\t*buf;\n\tsize_t\tsize = 0;\n\tint handle;\n\tqboolean temporary;");
edit("Xash3DS/engine/common/filesystem.c","\tif( lseek( wad->handle, lump->filepos, SEEK_SET ) == -1 )\n\t{\n\t\tMsgDev( D_ERROR, \"W_ReadLump: %s is corrupted\\n\", lump->name );\n\t\treturn NULL;\n\t}\n\n\tbuf = (byte *)Mem_Alloc( wad->mempool, lump->disksize );\n\tsize = read( wad->handle, buf, lump->disksize );","\n\ttemporary = wad->handle < 0;\n\thandle = temporary ? open( wad->filename, O_RDONLY|O_BINARY, 0x666 ) : wad->handle;\n\tif( handle < 0 ) return NULL;\n\tif( lseek( handle, lump->filepos, SEEK_SET ) == -1 )\n\t{\n\t\tif( temporary ) close( handle );\n\t\tMsgDev( D_ERROR, \"W_ReadLump: %s is corrupted\\n\", lump->name );\n\t\treturn NULL;\n\t}\n\n\tbuf = (byte *)Mem_Alloc( wad->mempool, lump->disksize );\n\tsize = read( handle, buf, lump->disksize );\n\tif( temporary ) close( handle );");

for (const name of ['cz_controls.c', 'cz_controls.h'])
    fs.copyFileSync(path.join('native/cstrike', name), path.join(root, 'Xash3DS/engine/platform/ctr', name));
const defaults = fs.readFileSync('native/cstrike/cz3ds.cfg', 'utf8').replaceAll('\r\n', '\n');
const defaultsHeader = 'static const char CZ_CS_DEFAULTS[] =\n' +
    defaults.split(/(?<=\n)/).filter(Boolean).map(line => '    ' + JSON.stringify(line)).join('\n') + ';\n';
fs.writeFileSync(path.join(root, 'Xash3DS/engine/platform/ctr/cz_controls_defaults.h'), defaultsHeader);
edit('Xash3DS/engine/common/host.c', '#include "platform/ctr/cz_memory_diag.h"',
    '#include "platform/ctr/cz_memory_diag.h"\n#include "platform/ctr/cz_controls.h"');
edit('Xash3DS/engine/common/host.c', 'Host_Userconfigd_f();',
    'Host_Userconfigd_f();\n\tCZCS_ApplyDefaults();');

for(const name of ['cz_touch_ui.c','cz_touch_ui.h','cz_front_menu.inc','cz_settings.inc','cz_update.inc','cz_update_https.inc','cz_update_ca.inc','cz_update_version.h','cz_wallpaper.inc','cz_wallpaper_library.inc']) fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
fs.copyFileSync('native/cstrike/cz_touch_ui.h',path.join(root,'csclient/cz_touch_ui.h'));
edit("Xash3DS/engine/platform/ctr/in_ctr.c","#include \"platform/ctr/cz3ds_diag.h\"","#include \"platform/ctr/cz3ds_diag.h\"\n#include \"platform/ctr/cz_touch_ui.h\"");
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
edit(input, 'UpdateAxes();\n\tUpdateButtons();', 'if (hidKeysDown() & ~KEY_TOUCH) CZUI_Wake();\n\tUpdateAxes();\n\tUpdateButtons();');
edit(input, '{ KEY_L, K_MOUSE2 }', '{ KEY_L, K_CTRL }');
edit(input, '{ KEY_ZL, K_CTRL }', '{ KEY_ZL, K_MWHEELUP }');
edit(input, "{ KEY_ZR, 'r' }", '{ KEY_ZR, K_MWHEELDOWN }');
edit(input, 'case KEY_DLEFT: return K_LEFTARROW;', 'case KEY_DLEFT:\n\t\tcase KEY_L:\n\t\tcase KEY_ZL: return K_LEFTARROW;');
edit(input, 'case KEY_DRIGHT: return K_RIGHTARROW;', 'case KEY_DRIGHT:\n\t\tcase KEY_R:\n\t\tcase KEY_ZR: return K_RIGHTARROW;');
edit(input, 'return btnmap[index].key;\n}', `if (cls.key_dest == key_game)
	{
		if (btnmap[index].btn == KEY_A) return K_MOUSE1;
		if (btnmap[index].btn == KEY_DUP) return 'r';
		if (btnmap[index].btn == KEY_DDOWN) return K_MOUSE2;
	}
	return btnmap[index].key;
}`);
edit(input, 'activeKeys[i] = CZMenuKey( i );', `if (cls.key_dest == key_game && cls.state == ca_active &&
				(btnmap[i].btn == KEY_DLEFT || btnmap[i].btn == KEY_DRIGHT))
			{
				CZCS_AdjustHUD(btnmap[i].btn == KEY_DRIGHT ? 1 : -1);
				activeKeys[i] = -1;
				continue;
			}
			activeKeys[i] = CZMenuKey( i );`);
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
    '#include "imagelib.h"\n#include "platform/ctr/cz3ds_diag.h"');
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
const soundIncludes = '#include "platform/ctr/cz_memory_diag.h"\n#include "platform/ctr/cz3ds_diag.h"';
const duplicateSoundIncludes = soundIncludes + '\n#include "platform/ctr/cz_memory_diag.h"';
if (fs.readFileSync(path.join(root,mapSoundSource),'utf8').replaceAll('\r\n','\n').includes(duplicateSoundIncludes))
    fs.writeFileSync(path.join(root,mapSoundSource),fs.readFileSync(path.join(root,mapSoundSource),"utf8").replaceAll("\r\n","\n").replace(duplicateSoundIncludes,soundIncludes));
edit(mapSoundSource,'#include "platform/ctr/cz_memory_diag.h"',soundIncludes);
edit('Xash3DS/engine/client/s_load.c','if( Q_stricmp( sfx->name, "*default" ))',
    'double started = Sys_DoubleTime();\n\tif( Q_stricmp( sfx->name, "*default" ))');
edit('Xash3DS/engine/client/s_load.c','sfx->cache = sc;',
    'sfx->cache = sc;\n\tif (!s_registering && !Q_strnicmp(sfx->name, "weapons/", 8))\n\t\tCZPerf_Record(1, sfx->name, Sys_DoubleTime() - started);');
edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c','#include "cz_build_id.h"','#include "cz_build_id.h"\n#include "cz_memory_diag.h"');
edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c','last_tick=now;','last_tick=now;\n    CZPerf_Report();');

edit('Xash3DS/engine/common/host.c','// execute startup config and cmdline',
    'CZCS_RegisterSettings();\n\t\t// execute startup config and cmdline');
edit(input, 'activeKeys[i] = CZMenuKey( i );\n\t\t\tKey_Event',
    'activeKeys[i] = CZMenuKey( i );\n\t\t\tif (cls.key_dest == key_game && cls.state == ca_active)\n\t\t\t\tactiveKeys[i] = CZCS_GameKey(i, activeKeys[i]);\n\t\t\tKey_Event');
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
edit('Xash3DS/engine/server/sv_game.c','#include "common.h"','#include "common.h"\n#include "platform/ctr/cz3ds_diag.h"');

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
edit(botManager, 'bool CCSBotManager::AddBot(const BotProfile *profile, BotProfileTeamType team)\n{\n\tif (!g_bEnableCSBot)\n\t\treturn false;',
    'bool CCSBotManager::AddBot(const BotProfile *profile, BotProfileTeamType team)\n{\n\tif (!g_bEnableCSBot)\n\t\treturn false;\n\n\tTheCSBots()->ValidateMapData();\n\tif (!TheNavAreaList.Count()) {\n\t\tCVAR_SET_FLOAT("bot_quota", 0);\n\t\tCONSOLE_ECHO("Bot unavailable: this map needs matching navigation data.\\n");\n\t\treturn false;\n\t}');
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
edit('csclient/cl_dll/hud/hud_redraw.cpp','int CHud :: Redraw( float flTime, int intermission )\n{',
    'int CHud :: Redraw( float flTime, int intermission )\n{\n static float nextScore;\n if (flTime >= nextScore || flTime < nextScore - 1.0f) {\n  nextScore = flTime + 0.5f;\n  CZUI_ScoreBegin();\n  for (int i=1; i<=MAX_PLAYERS; ++i) {\n   hud_player_info_t info = {};\n   gEngfuncs.pfnGetPlayerInfo(i, &info);\n   CZUI_ScoreRow(i, info.name, g_PlayerExtraInfo[i].frags, g_PlayerExtraInfo[i].deaths, info.ping, g_PlayerExtraInfo[i].teamnumber);\n  }\n  CZUI_ScoreEnd();\n }');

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
edit('Xash3DS/mainui_3ds/menus/TouchButtons.cpp',
    'EngFuncs::PIC_Load( ART_BANNER );\n\tuiTouchButtons.model.gettingList = false;',
    'uiTouchButtons.model.gettingList = false;');

edit('Xash3DS/engine/client/cl_main.c', '#include "platform/ctr/cz_touch_ui.h"', '#include "platform/ctr/cz_touch_ui.h"\n#include "platform/ctr/cz3ds_diag.h"');
edit('Xash3DS/engine/client/cl_main.c', '\tR_Init();\t// init renderer\n\tS_Init();\t// init sound',
    '\tCZDiag_Log("phase=startup_renderer_begin");\n\tR_Init();\n\tCZDiag_Log("phase=startup_renderer_ready");\n\tS_Init();\n\tCZDiag_Log("phase=startup_sound_ready");');
edit('Xash3DS/engine/client/cl_scrn.c', '#include "common.h"', '#include "common.h"\n#include "platform/ctr/cz3ds_diag.h"');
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
edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c','#include "cz_build_id.h"','#include "cz_build_id.h"\n#include "cz_report.h"');
edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c','    va_start(args, format);\n    vfprintf(phase_log, format, args);',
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
  source=source.replace(key,key+'\n\t\t\tif (frontKeys & btnmap[i].btn) { activeKeys[i] = -1; continue; }');
  fs.writeFileSync(file,source);
 }
}

{
 const file=path.join(root,"Xash3DS/engine/platform/ctr/in_ctr.c");
 const source=fs.readFileSync(file,'utf8');
 const before='\tUpdateButtons();\n\tUpdateTouch();';
 const after='\tUpdateButtons();\n\tif(CZUI_TakeKeyboardToggle()){keyboard_enabled=!keyboard_enabled;CZUI_Refresh();}\n\tUpdateTouch();';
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
 const after='if ((frontKeys & btnmap[i].btn) || (cls.state == ca_active && btnmap[i].btn == KEY_START)) { activeKeys[i] = -1; continue; }';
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
edit(serverInit,'svs.clients = Z_Malloc( sizeof( sv_client_t ) * sv_maxclients->integer );','svs.clients = CZSV_Buffer(0, sizeof( sv_client_t ) * sv_maxclients->integer );');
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
  czServerBuffers[slot]=Z_Realloc(czServerBuffers[slot],bytes);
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

// BMP decoding has the same temporary image-pool lifetime as TGA/index expansion.
edit('Xash3DS/engine/common/imagelib/img_bmp.c','#include "platform/ctr/cz3ds_diag.h"','#include "platform/ctr/cz3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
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
