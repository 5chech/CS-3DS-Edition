import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(process.argv[2]??'');
if(!root.startsWith(path.resolve('build')+path.sep)||!fs.existsSync(path.join(root,'cstrike-preparation.json')))throw Error('Prepared CS candidate required');
const {restoreLan} = await import('./configure-lan.mjs'); restoreLan(root);
const inputConfigured = fs.readFileSync(path.join(root,"Xash3DS/engine/platform/ctr/in_ctr.c"),"utf8").includes("CZCS_AdjustHUD");
function edit(p,before,after){if(p==="Xash3DS/engine/platform/ctr/in_ctr.c" && inputConfigured)return;const file=path.join(root,p);let s=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n');if(s.includes(after))return;if(s.split(before).length!==2)throw Error('Unexpected source context '+p);fs.writeFileSync(file,s.replace(before,after));}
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
edit('Xash3DS/engine/platform/ctr/cz_build_id.h','baseline-0002','cs-0022');
edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c','const char *required[]={"liblist.gam"','const char *required[]={"../cstrike/liblist.gam","../cstrike/pak0.pak","../cstrike/cz3ds.cfg","liblist.gam"');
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
edit(zoneSource, signature + '\n{', `typedef enum { CZ_ALLOC_NORMAL, CZ_ALLOC_INDEXED, CZ_ALLOC_MODEL_INPUT } cz_alloc_t;
static void *modelInput;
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
edit(zoneSource, '\n\t\tfree( mem );', '\n\t\tif( mem == imageSlot ) imageSlotBusy = false;\n\t\telse if( mem == modelInput ) { modelInput = NULL; linearFree( mem ); }\n\t\telse free( mem );');

edit("Xash3DS/engine/platform/ctr/in_ctr.c","#include \"common.h\"","#include \"common.h\"\n#include \"client.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","static inline void UpdateButtons( void )","static int CZMenuKey( int index )\n{\n\tif( cls.key_dest == key_menu )\n\t{\n\t\tswitch( btnmap[index].btn )\n\t\t{\n\t\tcase KEY_DLEFT: return K_LEFTARROW;\n\t\tcase KEY_DRIGHT: return K_RIGHTARROW;\n\t\tcase KEY_B: return K_ESCAPE;\n\t\t}\n\t}\n\treturn btnmap[index].key;\n}\n\nstatic inline void UpdateButtons( void )");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","\tfor(int i = 0; i < 14; i++)\n\t{\n\t\tif( ( hidKeysDown() & btnmap[i].btn ) )\n\t\t\t\tKey_Event( btnmap[i].key, true );\n\t\telse if( ( hidKeysUp() & btnmap[i].btn ) )\n\t\t\t\tKey_Event( btnmap[i].key, false );\n\t}","\tstatic int activeKeys[14];\n\tfor( int i = 0; i < 14; i++ )\n\t{\n\t\tif( hidKeysDown() & btnmap[i].btn )\n\t\t{\n\t\t\tactiveKeys[i] = CZMenuKey( i );\n\t\t\tKey_Event( activeKeys[i], true );\n\t\t}\n\t\telse if( hidKeysUp() & btnmap[i].btn )\n\t\t{\n\t\t\tKey_Event( activeKeys[i] ? activeKeys[i] : btnmap[i].key, false );\n\t\t\tactiveKeys[i] = 0;\n\t\t}\n\t}");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","Key_Event(button_pressed, true);","static unsigned touchReports;\n\t\t\tif( touchReports++ < 16 )\n\t\t\t\tCZDiag_Log( \"phase=touch_key key=%d dest=%d binding=%s\", button_pressed,\n\t\t\t\t\tcls.key_dest, Key_GetBinding( button_pressed ) ? Key_GetBinding( button_pressed ) : \"-\" );\n\t\t\tKey_Event(button_pressed, true);");
edit("Xash3DS/engine/common/filesystem.c","FS_AddWad_Fullpath( fullpath, NULL, false );","qboolean mounted = FS_AddWad_Fullpath( fullpath, NULL, false );\n\t\t\tCZDiag_Log( \"phase=wad_mount path=%s loaded=%d errno=%d\", fullpath, mounted, mounted ? 0 : errno );");
edit("Xash3DS/engine/common/filesystem.c","#include \"platform/ctr/cz_memory_diag.h\"","#include \"platform/ctr/cz_memory_diag.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
edit("Xash3DS/engine/common/model.c","#include \"mod_local.h\"","#include \"mod_local.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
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

for(const name of ['cz_touch_ui.c','cz_touch_ui.h']) fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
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
		(cls.state == ca_active && cls.key_dest == key_game ? 1 : 0);
	CZUI_SetContext(context);
	hidScanInput();
	hidTouchRead(&touch);`);
edit('Xash3DS/engine/common/host.c','CZDiag_GraphicsReady();','CZDiag_GraphicsReady();\n\tCZUI_Loading("Starting Counter-Strike");');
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
// Reclaim the previous world's studio caches before allocating its successor.
edit("Xash3DS/engine/common/model.c",
    "// clear all studio submodels on restart",
    "const qboolean purgeStudio = cm_models[0].name[0] && Sys_CheckParm(\"-noip\");\n\tint purged = 0;\n\tif( purgeStudio ) S_ReleaseMapSamples();\n\t// clear all studio submodels on restart");
edit("Xash3DS/engine/common/model.c",
    "if( cm_models[i].type == mod_studio )\n\t\t\tcm_models[i].submodels = NULL;",
    "if( cm_models[i].type == mod_studio && purgeStudio )\n\t\t{\n\t\t\tMod_FreeModel( &cm_models[i] );\n\t\t\tpurged++;\n\t\t}\n\t\telse if( cm_models[i].type == mod_studio )\n\t\t\tcm_models[i].submodels = NULL;");
edit("Xash3DS/engine/common/model.c",
    "// purge all submodels",
    "if( purged ) CZDiag_Log( \"phase=map_studio_release models=%d\", purged );\n\t// purge all submodels");

// Keep sound names and handles valid while releasing decoded samples from the old map.
edit("Xash3DS/engine/client/client.h", "void S_BeginRegistration( void );",
`void S_BeginRegistration( void );
void S_ReleaseMapSamples( void );`);
edit("Xash3DS/engine/client/s_load.c", "void S_BeginRegistration( void )",
`void S_ReleaseMapSamples( void )
{
	if( !dma.initialized ) return;
	S_StopAllSounds();
	for( int i = 0; i < s_numSfx; i++ )
	{
		sfx_t *sfx = s_knownSfx[i];
		if( !sfx || !sfx->cache ) continue;
		FS_FreeSound( sfx->cache );
		sfx->cache = NULL;
	}
}

void S_BeginRegistration( void )`);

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
	if( filesize >= 1048576 && filesize <= 8388608 && !Q_stricmp( FS_FileExtension( path ), "mdl" ))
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

edit(input,'touch.py > 213 && touch.px > 108 && touch.px < 212','touch.py > 213 && touch.px >= 117 && touch.px < 204');

edit(input,'touch.py > 213 && touch.px >= 117 && touch.px < 204','CZUI_KeyboardHit(touch.px, touch.py, keyboard_enabled)');

const {configureLan} = await import('./configure-lan.mjs'); configureLan(root);
