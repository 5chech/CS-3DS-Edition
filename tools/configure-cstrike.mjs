import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(process.argv[2]??'');
if(!root.startsWith(path.resolve('build')+path.sep)||!fs.existsSync(path.join(root,'cstrike-preparation.json')))throw Error('Prepared CS candidate required');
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

edit('Xash3DS/engine/common/launcher.c','{"cz3ds","-log","-dev","2","+map","c1a0",NULL}','{"cz3ds","-game","cstrike","-log","-dev","2","+_vgui_menus","0","+deathmatch","1","+coop","0","+maxplayers","2","+menu_main",NULL}');
edit('Xash3DS/engine/platform/ctr/cz_build_id.h','baseline-0002','cs-0013');
edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c','const char *required[]={"liblist.gam"','const char *required[]={"../cstrike/liblist.gam","../cstrike/pak0.pak","../cstrike/cz3ds.cfg","liblist.gam"');
edit('csclient/cl_dll/cdll_int.cpp','gEngfuncs = *pEnginefuncs;','gEngfuncs = *pEnginefuncs;\n\tCZDiag_Log("phase=cs_client_initialize interface=%d",iVersion);');
edit('regamelite/dlls/game.cpp','g_bIsCzeroGame = UTIL_IsGame("czero");','CZDiag_Log("phase=cs_server_initialize");\n\tg_bIsCzeroGame = UTIL_IsGame("czero");');

// CS-only memory investigation. Preserve the tested Half-Life allocator profile.
for(const name of ['cz_memory_diag.c','cz_memory_diag.h'])fs.copyFileSync(path.join('native/cstrike',name),path.join(root,'Xash3DS/engine/platform/ctr',name));
edit('Xash3DS/engine/common/host.c','u32 __ctru_linear_heap_size = 0;','u32 __ctru_linear_heap_size = 24 * 1024 * 1024;');
edit('Xash3DS/engine/common/host.c','#include "platform/ctr/cz3ds_diag.h"','#include "platform/ctr/cz3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/common/host.c','CZDiag_Log("phase=common_ready");','CZDiag_Log("phase=common_ready");\n\tCZMem_Snapshot("common_ready",NULL,0);');
edit('Xash3DS/engine/server/sv_init.c','#include "platform/ctr/cz3ds_diag.h"','#include "platform/ctr/cz3ds_diag.h"\n#include "platform/ctr/cz_memory_diag.h"');
edit('Xash3DS/engine/server/sv_init.c','CZDiag_Log("phase=map_begin map=%s",mapname);','CZDiag_Log("phase=map_begin map=%s",mapname);\n\tCZMem_Snapshot("map_begin",mapname,0);');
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

edit('Xash3DS/engine/common/host.c','24 * 1024 * 1024; // use SDK automatic heap split on New 3DS','24 * 1024 * 1024; // CS-only memory experiment: reclaim 8 MiB for normal heap');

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
const internal = 'static void *Mem_AllocInternal( byte *poolptr, size_t size, const char *filename, int fileline, qboolean indexed )';
edit(zoneSource, signature + '\n{', `static void *imageSlot;
static qboolean imageSlotBusy;
static unsigned imageUses, imageMisses;
${internal};

${signature}
{
	return Mem_AllocInternal( poolptr, size, filename, fileline, false );
}

void *CZMem_AllocIndexed( byte *pool, size_t size, const char *file, int line )
{
	return Mem_AllocInternal( pool, size, file, line, true );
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
		if( indexed && !imageSlotBusy && size <= 1024 * 1024 )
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
			if( indexed && imageMisses++ < 8 ) CZMem_Snapshot( "indexed_fallback", NULL, size );
			mem = malloc( sizeof( memheader_t ) + size + sizeof( int ) );
		}`);
edit(zoneSource, '\n\t\tfree( mem );', '\n\t\tif( mem == imageSlot ) imageSlotBusy = false;\n\t\telse free( mem );');

edit("Xash3DS/engine/platform/ctr/in_ctr.c","#include \"common.h\"","#include \"common.h\"\n#include \"client.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","static inline void UpdateButtons( void )","static int CZMenuKey( int index )\n{\n\tif( cls.key_dest == key_menu )\n\t{\n\t\tswitch( btnmap[index].btn )\n\t\t{\n\t\tcase KEY_DLEFT: return K_LEFTARROW;\n\t\tcase KEY_DRIGHT: return K_RIGHTARROW;\n\t\tcase KEY_B: return K_ESCAPE;\n\t\t}\n\t}\n\treturn btnmap[index].key;\n}\n\nstatic inline void UpdateButtons( void )");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","\tfor(int i = 0; i < 14; i++)\n\t{\n\t\tif( ( hidKeysDown() & btnmap[i].btn ) )\n\t\t\t\tKey_Event( btnmap[i].key, true );\n\t\telse if( ( hidKeysUp() & btnmap[i].btn ) )\n\t\t\t\tKey_Event( btnmap[i].key, false );\n\t}","\tstatic int activeKeys[14];\n\tfor( int i = 0; i < 14; i++ )\n\t{\n\t\tif( hidKeysDown() & btnmap[i].btn )\n\t\t{\n\t\t\tactiveKeys[i] = CZMenuKey( i );\n\t\t\tKey_Event( activeKeys[i], true );\n\t\t}\n\t\telse if( hidKeysUp() & btnmap[i].btn )\n\t\t{\n\t\t\tKey_Event( activeKeys[i] ? activeKeys[i] : btnmap[i].key, false );\n\t\t\tactiveKeys[i] = 0;\n\t\t}\n\t}");
edit("Xash3DS/engine/platform/ctr/in_ctr.c","Key_Event(button_pressed, true);","static unsigned touchReports;\n\t\t\tif( touchReports++ < 16 )\n\t\t\t\tCZDiag_Log( \"phase=touch_key key=%d dest=%d binding=%s\", button_pressed,\n\t\t\t\t\tcls.key_dest, Key_GetBinding( button_pressed ) ? Key_GetBinding( button_pressed ) : \"-\" );\n\t\t\tKey_Event(button_pressed, true);");
edit("Xash3DS/engine/common/filesystem.c","FS_AddWad_Fullpath( fullpath, NULL, false );","qboolean mounted = FS_AddWad_Fullpath( fullpath, NULL, false );\n\t\t\tCZDiag_Log( \"phase=wad_mount path=%s loaded=%d errno=%d\", fullpath, mounted, mounted ? 0 : errno );");
edit("Xash3DS/engine/common/filesystem.c","#include \"platform/ctr/cz_memory_diag.h\"","#include \"platform/ctr/cz_memory_diag.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
edit("Xash3DS/engine/common/model.c","#include \"mod_local.h\"","#include \"mod_local.h\"\n#include \"platform/ctr/cz3ds_diag.h\"");
edit("Xash3DS/engine/common/model.c","// set the emo-texture for missed","static unsigned textureReports;\n\t\tif( textureReports++ < 64 )\n\t\t\tCZDiag_Log( \"phase=brush_texture name=%s embedded=%d wads=%d loaded=%d\",\n\t\t\t\tmt.name, mt.offsets[0] > 0, wadlist.count, tx->gl_texturenum != 0 );\n\n\t\t// set the emo-texture for missed");
edit("Xash3DS/engine/server/sv_init.c","CZMem_Snapshot(\"map_begin\",mapname,0);","CZMem_Snapshot(\"map_begin\",mapname,0);\n\tCZDiag_Log( \"phase=cs_bindings t1=%s t4=%s vgui=%.0f\",\n\t\tKey_GetBinding( K_AUX17 ) ? Key_GetBinding( K_AUX17 ) : \"-\",\n\t\tKey_GetBinding( K_AUX20 ) ? Key_GetBinding( K_AUX20 ) : \"-\", Cvar_VariableValue( \"_vgui_menus\" ) );");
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
 menuCode=menuCode.slice(0,start)+"int CHudMenu :: Draw( float flTime )\n{\n\tif(m_flShutoffTime > 0 && m_flShutoffTime <= gHUD.m_flTime)\n\t{\n\t\tm_fMenuDisplayed = 0;\n\t\tm_iFlags &= ~HUD_DRAW;\n\t\treturn 1;\n\t}\n\tCZUI_SetMenu(m_bitsValidSlots, g_szMenuString);\n\treturn 1;\n}\n\n"+menuCode.slice(end);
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
static int CZRadarSize( int value ) { return value * 7 / 6; }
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
 edit(radar, expression + ' * gHUD.m_flScale', expression + ' * (7.0f / 6.0f) * gHUD.m_flScale');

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
edit('Xash3DS/mainui_3ds/menus/CreateGame.cpp','menu->maxClients.WriteCvar();','menu->maxClients.WriteCvar();\n\tEngFuncs::CvarSetValue("maxplayers", 2);\n\tEngFuncs::CvarSetValue("coop", 0);\n\tEngFuncs::CvarSetValue("sv_lan", 1);');
edit('Xash3DS/mainui_3ds/menus/CreateGame.cpp','atoi( menu->maxClients.GetBuffer() ), cmd2','2, cmd2');

edit(multi, 'L( "LAN game" ), L( "Set up the game on the local area network" ), PC_LAN_GAME, UI_CreateGame_Menu', 'L( "GameUI_GameMenu_CreateServer" ), L( "Choose an offline map" ), PC_CREATE_GAME, UI_CreateGame_Menu');


const input = 'Xash3DS/engine/platform/ctr/in_ctr.c';
edit(input, '#include "client.h"', '#include "client.h"\n#include "platform/ctr/cz_controls.h"');
edit(input, '{ KEY_L, K_MOUSE2 }', '{ KEY_L, K_CTRL }');
edit(input, '{ KEY_ZL, K_CTRL }', '{ KEY_ZL, K_MWHEELUP }');
edit(input, "{ KEY_ZR, 'r' }", '{ KEY_ZR, K_MWHEELDOWN }');
edit(input, 'case KEY_DLEFT: return K_LEFTARROW;', 'case KEY_DLEFT:\n\t\tcase KEY_L:\n\t\tcase KEY_ZL: return K_LEFTARROW;');
edit(input, 'case KEY_DRIGHT: return K_RIGHTARROW;', 'case KEY_DRIGHT:\n\t\tcase KEY_R:\n\t\tcase KEY_ZR: return K_RIGHTARROW;');
edit(input, 'return btnmap[index].key;\n}', `if (cls.key_dest == key_game)
	{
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
edit('Xash3DS/engine/server/sv_init.c','CZMem_Snapshot("map_begin",mapname,0);',
    'CZUI_Loading(va("Loading map %.48s", mapname));\n\tCZMem_Snapshot("map_begin",mapname,0);');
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
