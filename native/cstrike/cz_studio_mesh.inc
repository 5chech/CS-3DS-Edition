/* Faster model drawing with the same result as the generic path in gl_studio.c.
   The first draw of a mesh turns its strips into one indexed triangle list with
   shared vertices. Later draws write only position, colour and texture
   coordinates, straight into the GPU's geometry buffer. */

#include "entity_types.h"

extern void *glCZMeshReserve(int bytes);
extern void glCZMeshDraw(const void *vertices, const unsigned short *indices, int count);
extern void glCZSkinDraw(const void *vertices, const void *uv, const unsigned short *indices, int count);
extern void pglFinishPresent(void);
extern void *linearAlloc(size_t size);
extern void linearFree(void *mem);
extern unsigned long linearSpaceFree(void);
extern long GSPGPU_FlushDataCache(const void *adr, unsigned long size);

#define CZ_MESH_SLOTS 512
#define CZ_MESH_CHUNK 0x20000
#define CZ_MESH_CHUNKS 16
#define CZ_FIXED_CHUNKS 20
#define CZ_GPU_BONES 26	// as many as fit in the vertex program's registers
#define CZ_GPU_LIGHTS 3

typedef struct
{
	const short	*key;
	float		s, t;
	int		halfUV;
	int		numVerts, numIndices;
	const unsigned short	*index;
	const unsigned short	*source;	// vertex, normal
	const vec2_t	*uv;
	const struct czskin_s	*packed;
	qboolean	noPack;
	qboolean	fixed;		// the GPU reads index and uv where they are
	const struct czgpupart_s	*gpu;
	qboolean	noGpu;
} czmesh_t;

/* A mesh as the GPU reads it when it places and lights the vertices itself. It never
   changes: a draw sends only the bones and the light. A mesh with more bones than the
   vertex program has room for is cut into parts. */
typedef struct
{
	float	pos[3], uv[2];
	short	normal[3];
	byte	vertBone, normBone;	// first row of the bone, counted within the part
} czgpuvert_t;

// Bones sent together. Meshes of one model that need no more than these between them share it.
typedef struct
{
	int		numBones;
	byte		bone[CZ_GPU_BONES];
} czpalette_t;

typedef struct czgpupart_s
{
	const struct czgpupart_s	*next;
	const czgpuvert_t	*verts;
	const unsigned short	*index;
	const czpalette_t	*bones;
	int		numIndices;
} czgpupart_t;

// Same layout in picaGL's arrays.c.
typedef struct
{
	float	dir[3], invR;		// main light
	float	bias, ambient;
	float	color[4];
	int	numMoving;
	float	place[CZ_GPU_LIGHTS][4];	// muzzle flashes: origin, 1 / radius squared
	float	moving[CZ_GPU_LIGHTS][3];
} czgpulight_t;

extern void glCZBonesDraw(const void *vertices, const unsigned short *indices, int count, const float (*bones)[3][4], const unsigned char *list, int numBones, const czgpulight_t *light, int again);

/* For original 3DS speed, which has no L2 cache: all that changes with the pose in
   one stream, so that a model is read once from start to end. */
typedef struct czskin_s
{
	float	pos[3];
	short	normal[3];
	byte	vertBone, normBone;
} czskin_t;

// Debris, which is drawn many pieces at a time.
typedef struct
{
	float	pos[3], uv[2];
	short	normal[3];
	byte	vertBone, normBone;
} czpacked_t;

typedef struct { float pos[3]; uint color; float uv[2]; } czvertex_t;
typedef struct { float pos[3]; uint color; } czposed_t;

static czmesh_t	cz_meshes[CZ_MESH_SLOTS];
static byte	*cz_meshPool;
static byte	*cz_meshChunk;
static int	cz_meshChunks, cz_meshUsed;
static byte	*cz_fixedChunk[CZ_FIXED_CHUNKS];
static int	cz_fixedChunks, cz_fixedUsed;
static int	cz_fixedShort;		// frames until meshes that found no such memory may ask again
static uint	cz_light[MAXSTUDIOVERTS];
static qboolean	cz_fastStudio;
static int	cz_numLight;
extern int	cz_slowCpu;
static qboolean	cz_direct;		// lighting and bones are applied while drawing
int		cz_gpuSkin = 1;		// by the GPU, r_gpuskin
static const vec3_t	*cz_srcVerts, *cz_srcNorms;
static const byte	*cz_srcVertBone, *cz_srcNormBone;
int		cz_modelGeneration;	// changes when cached models may have been freed

static void CZStudio_ClearProps( void );
static void CZStudio_ClearFast( void );
static void CZStudio_ClearStill( void );
static const void	*cz_paletteModel;	// whose meshes share
static czpalette_t	*cz_palette;

void CZStudio_ClearMeshes( void )
{
	CZStudio_ClearFast();
	cz_paletteModel = cz_palette = NULL;
	cz_modelGeneration++;
	if( cz_fixedChunks ) pglFinishPresent();
	while( cz_fixedChunks ) linearFree( cz_fixedChunk[--cz_fixedChunks] );
	cz_fixedShort = 0;
	if( cz_meshPool ) Mem_FreePool( &cz_meshPool );
	cz_meshPool = cz_meshChunk = NULL;
	cz_meshChunks = cz_meshUsed = 0;
	Q_memset( cz_meshes, 0, sizeof( cz_meshes ));
	CZStudio_ClearProps();
}

static void *CZStudio_Alloc( int size )
{
	byte	*result;

	size = ( size + 7 ) & ~7;
	if( size > CZ_MESH_CHUNK ) return NULL;
	if( !cz_meshChunk || cz_meshUsed + size > CZ_MESH_CHUNK )
	{
		if( cz_meshChunks == CZ_MESH_CHUNKS ) return NULL;
		if( !cz_meshPool ) cz_meshPool = Mem_AllocPool( "Studio Meshes" );
		cz_meshChunk = Mem_Alloc( cz_meshPool, CZ_MESH_CHUNK );
		cz_meshChunks++;
		cz_meshUsed = 0;
	}
	result = cz_meshChunk + cz_meshUsed;
	cz_meshUsed += size;
	return result;
}

// Memory the GPU can read. Leaves room for textures and sounds.
static void *CZStudio_AllocFixed( int size )
{
	byte	*result;

	size = ( size + 15 ) & ~15;
	if( size > CZ_MESH_CHUNK ) return NULL;
	if( !cz_fixedChunks || cz_fixedUsed + size > CZ_MESH_CHUNK )
	{
		if( cz_fixedChunks == CZ_FIXED_CHUNKS ) return NULL;
		if( linearSpaceFree() < 0x400000 || !( result = linearAlloc( CZ_MESH_CHUNK )))
		{
			if( !cz_fixedShort ) cz_fixedShort = 30;
			return NULL;
		}
		cz_fixedChunk[cz_fixedChunks++] = result;
		cz_fixedUsed = 0;
	}
	result = cz_fixedChunk[cz_fixedChunks-1] + cz_fixedUsed;
	cz_fixedUsed += size;
	return result;
}

// g_xarray* are free here: this path never fills them for drawing.
static qboolean CZStudio_BuildMesh( czmesh_t *mesh, const short *cmds, float s, float t, int halfUV )
{
	static short	table[4096];
	unsigned short	*index = g_xarrayelems, *source;
	const short	*seen[2048];
	vec2_t		*uv;
	int		i, count, verts = 0, elems = 0;

	Q_memset( table, -1, sizeof( table ));
	while(( count = *cmds++ ) != 0 )
	{
		const qboolean	strip = count > 0;
		int		first = 0, last[2] = { 0, 0 };

		if( !strip ) count = -count;
		for( i = 0; i < count; i++, cmds += 4 )
		{
			uint	hash = (( cmds[0] * 31u + cmds[1] ) * 31u + cmds[2] ) * 31u + cmds[3];
			int	v;

			hash = ( hash ^ ( hash >> 12 )) & 4095;
			while(( v = table[hash] ) >= 0 && Q_memcmp( seen[v], cmds, 8 ))
				hash = ( hash + 1 ) & 4095;
			if( v < 0 )
			{
				if( verts == 2048 ) return false;
				v = table[hash] = verts;
				seen[verts++] = cmds;
			}

			if( i == 0 ) first = v;
			if( i >= 2 )
			{
				if( elems + 3 > MAXARRAYVERTS * 6 ) return false;
				if( !strip )
				{
					index[elems++] = first;
					index[elems++] = last[1];
				}
				else if( i & 1 )
				{
					index[elems++] = last[1];
					index[elems++] = last[0];
				}
				else
				{
					index[elems++] = last[0];
					index[elems++] = last[1];
				}
				index[elems++] = v;
			}
			last[0] = last[1];
			last[1] = v;
		}
	}

	source = CZStudio_Alloc( verts * 2 * sizeof( *source ));
	uv = CZStudio_AllocFixed( verts * sizeof( *uv ) + elems * sizeof( *index ));
	if( uv )
	{
		index = (unsigned short *)( uv + verts );
		mesh->fixed = true;
	}
	else
	{
		index = CZStudio_Alloc( elems * sizeof( *index ));
		uv = CZStudio_Alloc( verts * sizeof( *uv ));
	}
	if( !index || !source || !uv ) return false;

	Q_memcpy( index, g_xarrayelems, elems * sizeof( *index ));
	for( i = 0; i < verts; i++ )
	{
		source[i*2+0] = seen[i][0];
		source[i*2+1] = seen[i][1];
		uv[i][0] = halfUV ? HalfToFloat( seen[i][2] ) : seen[i][2] * s;
		uv[i][1] = halfUV ? HalfToFloat( seen[i][3] ) : seen[i][3] * t;
	}
	if( mesh->fixed ) GSPGPU_FlushDataCache( uv, verts * sizeof( *uv ) + elems * sizeof( *index ));
	mesh->s = s; mesh->t = t; mesh->halfUV = halfUV;
	mesh->numVerts = verts; mesh->numIndices = elems;
	mesh->index = index; mesh->source = source; mesh->uv = (const vec2_t *)uv;
	return true;
}

static qboolean CZStudio_Pack( czmesh_t *mesh )
{
	czskin_t	*out;
	int		i, j;

	if( mesh->packed ) return true;
	if( mesh->noPack || !mesh->fixed ) return false;
	// Keep space for meshes that are still to come.
	out = cz_meshChunks <= CZ_MESH_CHUNKS - 4 ? CZStudio_Alloc( mesh->numVerts * sizeof( *out )) : NULL;
	if( !out )
	{
		mesh->noPack = true;
		return false;
	}
	mesh->packed = out;
	for( i = 0; i < mesh->numVerts; i++, out++ )
	{
		const int	v = mesh->source[i*2+0], n = mesh->source[i*2+1];

		VectorCopy( cz_srcVerts[v], out->pos );
		for( j = 0; j < 3; j++ ) out->normal[j] = (short)( bound( -1.0f, cz_srcNorms[n][j], 1.0f ) * 32767.0f );
		out->vertBone = cz_srcVertBone[v];
		out->normBone = cz_srcNormBone[n];
	}
	return true;
}

// Uses g_xarrayelems, like CZStudio_BuildMesh.
static qboolean CZStudio_BuildGpu( czmesh_t *mesh )
{
	static short	remap[2048], order[2048];
	static byte	used[MAXARRAYVERTS * 2];
	const int		tris = mesh->numIndices / 3;
	const czgpupart_t	**link = &mesh->gpu;
	czpalette_t	*shared = NULL;
	int		left = tris, i, j, k;

	if( mesh->gpu ) return true;
	if( mesh->noGpu || !mesh->fixed ) return false;
	mesh->noGpu = true;		// until all of it is there
	if( tris > (int)sizeof( used ) || !tris ) return false;
	Q_memset( used, 0, tris );

	// Would the last palette of this model do, with what is missing added?
	if( cz_palette && cz_paletteModel == m_pSubModel )
	{
		byte	have[MAXSTUDIOBONES];
		int	count = cz_palette->numBones;

		Q_memset( have, 0, sizeof( have ));
		for( i = 0; i < count; i++ ) have[cz_palette->bone[i]] = true;
		for( i = 0; i < mesh->numIndices * 2; i++ )
		{
			const unsigned short	*from = &mesh->source[mesh->index[i/2]*2];
			const int			bone = ( i & 1 ) ? cz_srcNormBone[from[1]] : cz_srcVertBone[from[0]];

			if( bone >= MAXSTUDIOBONES ) return false;
			if( !have[bone] ) { have[bone] = true; count++; }
		}
		if( count <= CZ_GPU_BONES ) shared = cz_palette;
	}

	while( left > 0 )
	{
		czgpupart_t	*part;
		czgpuvert_t	*out;
		unsigned short	*index;
		byte		slot[MAXSTUDIOBONES], bones[CZ_GPU_BONES + 6];
		int		numBones = 0, verts = 0, elems = 0;

		Q_memset( slot, 255, sizeof( slot ));
		Q_memset( remap, -1, sizeof( remap ));
		if( shared ) for( ; numBones < shared->numBones; numBones++ )
		{
			bones[numBones] = shared->bone[numBones];
			slot[bones[numBones]] = numBones;
		}
		for( i = 0; i < tris; i++ )
		{
			const int	before = numBones;

			if( used[i] ) continue;
			for( j = 0; j < 6; j++ )
			{
				const unsigned short	*from = &mesh->source[mesh->index[i*3+j/2]*2];
				const int			bone = ( j & 1 ) ? cz_srcNormBone[from[1]] : cz_srcVertBone[from[0]];

				if( bone >= MAXSTUDIOBONES ) { mesh->gpu = NULL; return false; }
				if( slot[bone] != 255 ) continue;
				slot[bone] = numBones;
				bones[numBones++] = bone;
			}
			if( numBones > CZ_GPU_BONES )
			{
				while( numBones > before ) slot[bones[--numBones]] = 255;
				continue;
			}
			for( j = 0; j < 3; j++ )
			{
				const int	v = mesh->index[i*3+j];

				if( remap[v] < 0 )
				{
					remap[v] = verts;
					order[verts++] = v;
				}
				g_xarrayelems[elems++] = remap[v];
			}
			used[i] = true;
			left--;
		}

		part = CZStudio_Alloc( sizeof( *part ));
		out = CZStudio_AllocFixed( verts * sizeof( *out ) + elems * sizeof( *index ));
		if( !shared ) shared = CZStudio_Alloc( sizeof( *shared ));
		if( !part || !out || !shared ) { mesh->gpu = NULL; return false; }
		index = (unsigned short *)( out + verts );
		part->next = NULL;
		part->verts = out;
		part->index = index;
		part->numIndices = elems;
		shared->numBones = numBones;	// what was there keeps its place
		Q_memcpy( shared->bone, bones, numBones );
		part->bones = cz_palette = shared;
		cz_paletteModel = m_pSubModel;
		shared = NULL;
		Q_memcpy( index, g_xarrayelems, elems * sizeof( *index ));
		for( i = 0; i < verts; i++, out++ )
		{
			const int	v = mesh->source[order[i]*2+0], n = mesh->source[order[i]*2+1];

			VectorCopy( cz_srcVerts[v], out->pos );
			out->uv[0] = mesh->uv[order[i]][0];
			out->uv[1] = mesh->uv[order[i]][1];
			for( k = 0; k < 3; k++ ) out->normal[k] = (short)( bound( -1.0f, cz_srcNorms[n][k], 1.0f ) * 32767.0f );
			out->vertBone = slot[cz_srcVertBone[v]] * 3;
			out->normBone = slot[cz_srcNormBone[n]] * 3;
		}
		GSPGPU_FlushDataCache( part->verts, verts * sizeof( *out ) + elems * sizeof( *index ));
		*link = part;
		link = &part->next;
	}
	mesh->noGpu = false;
	return true;
}

// Returns NULL when the mesh has to use the generic path.
static czmesh_t *CZStudio_FindMesh( const short *cmds, float s, float t, int halfUV )
{
	uint	i, hash = ((uint)(size_t)cmds >> 2 ) * 2654435761u >> 23;

	for( i = 0; i < 16; i++ )
	{
		czmesh_t	*mesh = &cz_meshes[( hash + i ) & ( CZ_MESH_SLOTS - 1 )];

		if( mesh->key == cmds )
		{
			// Not "==": fast-math turns that into a test that sizes like 120 never pass.
			if( fabsf( mesh->s - s ) < 1e-6f && fabsf( mesh->t - t ) < 1e-6f && mesh->halfUV == halfUV )
				return mesh->index ? mesh : NULL;
			return NULL;
		}
		if( !mesh->key )
		{
			mesh->key = cmds;
			mesh->s = s; mesh->t = t; mesh->halfUV = halfUV;
			return CZStudio_BuildMesh( mesh, cmds, s, t, halfUV ) ? mesh : NULL;
		}
	}
	return NULL;
}

/* A map that has just loaded still holds its reading buffer, so the models in the first frames
   find no room for the GPU's copy. They used to stay with the slow path for the whole match. */
void CZStudio_NextFrame( void )
{
	int	i;

	if( !cz_fixedShort || --cz_fixedShort ) return;
	for( i = 0; i < CZ_MESH_SLOTS; i++ )
	{
		czmesh_t	*mesh = &cz_meshes[i];
		vec2_t	*uv;

		if( !mesh->index ) continue;
		mesh->noPack = mesh->noGpu = false;
		if( mesh->fixed ) continue;
		uv = CZStudio_AllocFixed( mesh->numVerts * sizeof( *uv ) + mesh->numIndices * sizeof( short ));
		if( !uv ) break;
		Q_memcpy( uv, mesh->uv, mesh->numVerts * sizeof( *uv ));
		Q_memcpy( uv + mesh->numVerts, mesh->index, mesh->numIndices * sizeof( short ));
		GSPGPU_FlushDataCache( uv, mesh->numVerts * sizeof( *uv ) + mesh->numIndices * sizeof( short ));
		mesh->uv = (const vec2_t *)uv;
		mesh->index = (const unsigned short *)( uv + mesh->numVerts );
		mesh->fixed = true;
	}
	CZStudio_ClearFast();
}

static void CZStudio_DrawPacked( const czmesh_t *mesh, czposed_t *out, uint color, qboolean flat, uint alpha );
static void CZStudio_Late( void );

// Same formula as CZStudio_DrawPackedLit, worked out by picaGL's vertex program.
static void CZStudio_GpuLight( czgpulight_t *to, uint color, qboolean flat, float alpha )
{
	const studiolight_t	*light = &g_studiolight;
	czgpulight_t	l;
	int		i;

	l.numMoving = 0;
	if( flat )
	{
		VectorClear( l.dir );
		l.invR = l.bias = 0.0f;
		l.ambient = 1.0f;
		l.color[0] = ( color & 255 ) * ( 1.0f / 255.0f );
		l.color[1] = ( color >> 8 & 255 ) * ( 1.0f / 255.0f );
		l.color[2] = ( color >> 16 & 255 ) * ( 1.0f / 255.0f );
	}
	else
	{
		const float	r = max( 1.0f, r_studio_lambert->value );

		VectorCopy( cz_lightDir, l.dir );
		l.invR = 1.0f / r;
		l.bias = ( r - 1.0f ) / r;
		l.ambient = CZStudio_Ambient() + 1.0f;
		VectorCopy( light->lightcolor, l.color );
		for( i = 0; i < light->numdlights; i++, l.numMoving++ )
		{
			Vector4Copy( cz_dlightPlace[i], l.place[l.numMoving] );
			VectorCopy( light->dlightcolor[i], l.moving[l.numMoving] );
		}
		for( i = 0; i < light->numelights; i++, l.numMoving++ )
		{
			Vector4Copy( cz_elightPlace[i], l.place[l.numMoving] );
			VectorCopy( light->elightcolor[i], l.moving[l.numMoving] );
		}
	}
	l.color[3] = alpha;
	*to = l;
}

static void CZStudio_DrawGpu( const czmesh_t *mesh, uint color, qboolean flat, float alpha )
{
	const czgpupart_t	*part;
	czgpulight_t	l;

	CZStudio_GpuLight( &l, color, flat, alpha );
	for( part = mesh->gpu; part; part = part->next )
		glCZBonesDraw( part->verts, part->index, part->numIndices, (const float (*)[3][4])g_bonestransform, part->bones->bone, part->bones->numBones, &l, false );
}

// One shade for the whole part, as in CZStudio_Light.
static uint CZStudio_FlatShade( void )
{
	const float	*c = g_studiolight.lightcolor, peak = max( c[0], max( c[1], c[2] ));
	const float	scale = min( CZStudio_Ambient() + 0.8f, peak > 0.0f ? 1.0f / peak : 1.0f ) * 255.0f;

	return (uint)(int)( c[0] * scale ) | (uint)(int)( c[1] * scale ) << 8 | (uint)(int)( c[2] * scale ) << 16;
}

static qboolean CZStudio_DrawMesh( const short *cmds, float s, float t, float a )
{
	czmesh_t	*mesh;
	const unsigned short	*source;
	const float	*uv;
	czvertex_t	*out, *vertices;
	unsigned short	*indices;
	const uint	alpha = (uint)(GLubyte)( 255 * a ) << 24;
	const qboolean	chrome = ( g_nFaceFlags & STUDIO_NF_CHROME ) != 0;
	qboolean	flat = true;
	uint		color = 0xffffff;
	int		i;

	mesh = CZStudio_FindMesh( cmds, s, t, !chrome && ( g_nFaceFlags & STUDIO_NF_UV_COORDS ));
	if( !mesh ) return false;

	if( g_iRenderMode == kRenderTransColor )
	{
		const color24	*clr = &RI.currententity->curstate.rendercolor;
		color = clr->r | clr->g << 8 | clr->b << 16;
	}
	else flat = g_iRenderMode == kRenderTransAdd || ( g_nFaceFlags & STUDIO_NF_FULLBRIGHT );

	if( cz_direct && !flat && ( g_nFaceFlags & STUDIO_NF_FLATSHADE ))
	{
		color = CZStudio_FlatShade();
		flat = true;
	}
	r_stats.c_studio_polys += mesh->numIndices / 3;
	if( cz_direct && cz_gpuSkin && !chrome && ( flat || g_studiolight.numdlights + g_studiolight.numelights <= CZ_GPU_LIGHTS )
		&& CZStudio_BuildGpu( mesh ))
	{
		CZStudio_DrawGpu( mesh, color, flat, ( alpha >> 24 ) * ( 1.0f / 255.0f ));
		return true;
	}
	if( cz_direct && CZStudio_Pack( mesh ))
	{
		czposed_t	*posed = glCZMeshReserve( mesh->numVerts * ( sizeof( *posed ) + ( chrome ? sizeof( vec2_t ) : 0 )));
		const vec2_t	*coords = mesh->uv;

		if( !posed ) return false;
		CZStudio_DrawPacked( mesh, posed, color, flat, alpha );
		if( chrome )
		{
			vec2_t	*shine = (vec2_t *)( posed + mesh->numVerts );

			for( i = 0; i < mesh->numVerts; i++ )
			{
				shine[i][0] = g_chrome[mesh->source[i*2+1]][0] * s;
				shine[i][1] = g_chrome[mesh->source[i*2+1]][1] * t;
			}
			coords = (const vec2_t *)shine;
		}
		glCZSkinDraw( posed, coords, mesh->index, mesh->numIndices );
		return true;
	}
	vertices = glCZMeshReserve( mesh->numVerts * sizeof( czvertex_t ) + ( mesh->fixed ? 0 : mesh->numIndices * sizeof( short )));
	if( !vertices ) return false;
	CZStudio_Late();

	source = mesh->source;
	uv = mesh->uv[0];
	for( i = mesh->numVerts, out = vertices; i > 0; i--, out++, source += 2, uv += 2 )
	{
		const float	*v = g_xformverts[source[0]];

		out->pos[0] = v[0];
		out->pos[1] = v[1];
		out->pos[2] = v[2];
		out->color = ( flat ? color : cz_light[source[1]] ) | alpha;
		if( chrome )
		{
			out->uv[0] = g_chrome[source[1]][0] * s;
			out->uv[1] = g_chrome[source[1]][1] * t;
		}
		else
		{
			out->uv[0] = uv[0];
			out->uv[1] = uv[1];
		}
	}
	if( mesh->fixed ) glCZMeshDraw( vertices, mesh->index, mesh->numIndices );
	else
	{
		indices = (unsigned short *)( vertices + mesh->numVerts );
		Q_memcpy( indices, mesh->index, mesh->numIndices * sizeof( short ));
		glCZMeshDraw( vertices, indices, mesh->numIndices );
	}
	return true;
}

// The generic path reads floating-point light values.
/* Players, weapons and most else are plain: every part solid or cut out, and placed and lit by
   the GPU. What to draw for one model is then the same each time. It is noted here once, in the
   place of the walk through header, skins, textures and meshes for each part of each player. */
#define CZ_FAST_SLOTS	256
#define CZ_FAST_MESHES	10

typedef struct
{
	const mstudiomodel_t	*model;
	short		skin;
	short		count;		// -1: draw it the general way
	int		polys;
	struct { const czgpupart_t *part; short texture, flags; } mesh[CZ_FAST_MESHES];
	struct { const short *cmds; float s, t; short first, count; } shine;	// glasses, at most one mesh of them
} czfast_t;

static czfast_t	cz_fast[CZ_FAST_SLOTS];

static void CZStudio_ClearFast( void )
{
	Q_memset( cz_fast, 0, sizeof( cz_fast ));
}

static void CZStudio_BuildFast( czfast_t *fast )
{
	const mstudiomesh_t	*mesh = (const mstudiomesh_t *)((const byte *)m_pStudioHeader + m_pSubModel->meshindex );
	const mstudiotexture_t	*textures;
	const short	*ref;
	int		i, skin, norms = 0;

	fast->count = -1;
	R_StudioSetupTextureHeader();
	if( !m_pTextureHeader || m_pSubModel->nummesh > CZ_FAST_MESHES || m_pSubModel->numnorms > MAXSTUDIOVERTS || m_pSubModel->numverts > MAXSTUDIOVERTS ) return;
	textures = (const mstudiotexture_t *)((const byte *)m_pTextureHeader + m_pTextureHeader->textureindex );
	ref = (const short *)((const byte *)m_pTextureHeader + m_pTextureHeader->skinindex );
	skin = bound( 0, fast->skin, m_pTextureHeader->numskinfamilies - 1 );
	if( skin > 0 ) ref += skin * m_pTextureHeader->numskinref;
	cz_srcVertBone = (const byte *)m_pStudioHeader + m_pSubModel->vertinfoindex;
	cz_srcNormBone = (const byte *)m_pStudioHeader + m_pSubModel->norminfoindex;
	cz_srcVerts = (const vec3_t *)((const byte *)m_pStudioHeader + m_pSubModel->vertindex );
	cz_srcNorms = (const vec3_t *)((const byte *)m_pStudioHeader + m_pSubModel->normindex );

	for( i = 0; i < m_pSubModel->nummesh; i++ )
	{
		const mstudiotexture_t	*texture = &textures[ref[mesh[i].skinref]];
		czmesh_t		*built;

		if( texture->flags & ( STUDIO_NF_ADDITIVE|STUDIO_NF_ALPHA )) return;
		if( texture->flags & STUDIO_NF_CHROME )
		{
			if( fast->shine.cmds || texture->flags & ( STUDIO_NF_TRANSPARENT|STUDIO_NF_UV_COORDS )) return;
			fast->shine.cmds = (const short *)((const byte *)m_pStudioHeader + mesh[i].triindex );
			fast->shine.s = 1.0f / (float)texture->width;
			fast->shine.t = 1.0f / (float)texture->height;
			fast->shine.first = norms;
			fast->shine.count = mesh[i].numnorms;
			built = CZStudio_FindMesh( fast->shine.cmds, fast->shine.s, fast->shine.t, 0 );
			if( !built || !CZStudio_Pack( built )) return;
			fast->mesh[i].part = NULL;
			fast->polys -= built->numIndices / 3;	// counted when drawn
		}
		else
		{
			built = CZStudio_FindMesh( (const short *)((const byte *)m_pStudioHeader + mesh[i].triindex ), 1.0f / (float)texture->width, 1.0f / (float)texture->height, texture->flags & STUDIO_NF_UV_COORDS );
			if( !built || !CZStudio_BuildGpu( built )) return;
			fast->mesh[i].part = built->gpu;
		}
		norms += mesh[i].numnorms;
		fast->mesh[i].texture = texture->index < 0 || texture->index > MAX_TEXTURES ? tr.defaultTexture : texture->index;
		fast->mesh[i].flags = texture->flags;
		fast->polys += built->numIndices / 3;
	}
	fast->count = i;
}

// The shine of glasses follows the view, so those few points are still worked out here.
static void CZStudio_DrawShine( const czfast_t *fast, int flags )
{
	int	i;

	cz_srcVertBone = (const byte *)m_pStudioHeader + m_pSubModel->vertinfoindex;
	cz_srcNormBone = (const byte *)m_pStudioHeader + m_pSubModel->norminfoindex;
	cz_srcVerts = (const vec3_t *)((const byte *)m_pStudioHeader + m_pSubModel->vertindex );
	cz_srcNorms = (const vec3_t *)((const byte *)m_pStudioHeader + m_pSubModel->normindex );
	cz_numLight = m_pSubModel->numnorms;
	cz_fastStudio = cz_direct = true;
	g_nFaceFlags = flags;
	for( i = fast->shine.first; i < fast->shine.first + fast->shine.count; i++ )
		R_StudioSetupChrome( g_chrome[i], cz_srcNormBone[i], (float *)cz_srcNorms[i] );
	CZStudio_DrawMesh( fast->shine.cmds, fast->shine.s, fast->shine.t, 1.0f );
}

static qboolean CZStudio_DrawFast( void )
{
	const entity_state_t	*state = &RI.currententity->curstate;
	const uint	hash = ((uint)(size_t)m_pSubModel >> 2 ) * 2654435761u >> 24;
	const czpalette_t	*sent = NULL;
	czfast_t		*fast = NULL;
	czgpulight_t	light;
	qboolean		cut = false, lit = false;
	int		i;

	if( !cz_gpuSkin || g_nForceFaceFlags || m_fDoRemap || !RI.drawWorld ) return false;
	// Scenery in the cut-out mode at full strength: only textures with holes look different in it.
	if( g_iRenderMode != kRenderNormal && ( g_iRenderMode != kRenderTransAlpha || state->rendermode != kRenderTransAlpha || state->renderamt != 255 )) return false;
	if( state->renderfx == kRenderFxGlowShell || state->effects & EF_FULLBRIGHT || r_shadows.value != 0.0f || gl_overbright_studio->integer ) return false;
	if( g_studiolight.numdlights + g_studiolight.numelights > CZ_GPU_LIGHTS ) return false;
	for( i = 0; i < 16; i++ )
	{
		fast = &cz_fast[( hash + i ) & ( CZ_FAST_SLOTS - 1 )];
		if( fast->model == m_pSubModel && fast->skin == state->skin ) break;
		if( fast->model ) continue;
		fast->model = m_pSubModel;
		fast->skin = state->skin;
		CZStudio_BuildFast( fast );
		break;
	}
	if( i == 16 || fast->count < 0 ) return false;

	GL_SetRenderMode( kRenderNormal );
	pglDepthMask( GL_TRUE );
	r_stats.c_studio_polys += fast->polys;
	for( i = 0; i < fast->count; i++ )
	{
		const int		flags = fast->mesh[i].flags;
		const qboolean	flat = ( flags & ( STUDIO_NF_FULLBRIGHT|STUDIO_NF_FLATSHADE )) != 0;
		const czgpupart_t	*part;

		if((( flags & STUDIO_NF_TRANSPARENT ) != 0 ) != cut )
		{
			cut = !cut;
			GL_SetRenderMode( cut ? kRenderTransAlpha : kRenderNormal );
			if( cut ) pglAlphaFunc( GL_GREATER, 0.0f );
		}
		if( flat || !lit )
		{
			CZStudio_GpuLight( &light, !flat || flags & STUDIO_NF_FULLBRIGHT ? 0xffffff : CZStudio_FlatShade(), flat, 1.0f );
			lit = !flat;
			sent = NULL;
		}
		GL_Bind( XASH_TEXTURE0, fast->mesh[i].texture );
		if( flags & STUDIO_NF_CHROME )
		{
			CZStudio_DrawShine( fast, flags );
			sent = NULL;
			continue;
		}
		for( part = fast->mesh[i].part; part; part = part->next )
		{
			glCZBonesDraw( part->verts, part->index, part->numIndices, (const float (*)[3][4])g_bonestransform, part->bones->bone, part->bones->numBones, &light, part->bones == sent );
			sent = part->bones;
		}
		g_nFaceFlags = flags;
	}
	return true;
}

static void CZStudio_UseGenericLight( void )
{
	int	i;

	CZStudio_Late();

	for( i = 0; i < cz_numLight; i++ )
	{
		g_lightvalues[i][0] = (( cz_light[i] & 255 ) + 0.5f ) / 255.0f;
		g_lightvalues[i][1] = (( cz_light[i] >> 8 & 255 ) + 0.5f ) / 255.0f;
		g_lightvalues[i][2] = (( cz_light[i] >> 16 & 255 ) + 0.5f ) / 255.0f;
	}
}

// Consecutive vertices usually share a bone, which keeps its matrix in registers.
static void CZStudio_Transform( const vec3_t *in, const byte *bone, int count, vec3_t *out )
{
	while( count > 0 )
	{
		const byte	current = *bone;
		const float	(*m)[4] = (const float (*)[4])g_bonestransform[current];
		const float	m00 = m[0][0], m01 = m[0][1], m02 = m[0][2], m03 = m[0][3];
		const float	m10 = m[1][0], m11 = m[1][1], m12 = m[1][2], m13 = m[1][3];
		const float	m20 = m[2][0], m21 = m[2][1], m22 = m[2][2], m23 = m[2][3];

		do
		{
			const float	x = (*in)[0], y = (*in)[1], z = (*in)[2];

			(*out)[0] = x * m00 + y * m01 + z * m02 + m03;
			(*out)[1] = x * m10 + y * m11 + z * m12 + m13;
			(*out)[2] = x * m20 + y * m21 + z * m22 + m23;
			in++; out++; bone++; count--;
		}
		while( count > 0 && *bone == current );
	}
}

// True when nothing solid in the map lies between the two points.
static qboolean CZStudio_ClearLine( const mnode_t *node, const float *start, const float *end )
{
	vec3_t	from, mid;

	VectorCopy( start, from );
	while( node->contents >= 0 )
	{
		const float	t1 = PlaneDiff( from, node->plane );
		const float	t2 = PlaneDiff( end, node->plane );
		const int		side = t1 < 0.0f;

		if( side == ( t2 < 0.0f ))
		{
			node = node->children[side];
			continue;
		}
		VectorLerp( from, t1 / ( t1 - t2 ), end, mid );
		if( !CZStudio_ClearLine( node->children[side], from, mid )) return false;
		VectorCopy( mid, from );
		node = node->children[!side];
	}
	return node->contents != CONTENTS_SOLID;
}

/* Whether a player has to be drawn. The box is larger than any pose, a body on
   the ground included. Behind a wall, a grid of sight lines decides. It shifts
   every frame, so that a gap narrower than its spacing is found within a few
   frames, and one clear line shows the player for half a second. Only map
   geometry hides, never doors, glass or fences. */
int CZStudio_PlayerVisible( const float *origin, int number, int wide, int flash )
{
	static float	seen[MAX_CLIENTS + 1];
	static byte	hit[MAX_CLIENTS + 1];
	const float	reach = wide ? 84.0f : 36.0f;
	const int		columns = wide ? 13 : 7, rows = wide ? 5 : 7;
	const float	low = wide ? -52.0f : -44.0f;
	const float	shiftAcross = tr.framecount * 0.618034f - (int)( tr.framecount * 0.618034f );
	const float	shiftUp = tr.framecount * 0.754878f - (int)( tr.framecount * 0.754878f );
	vec3_t		mins, maxs, to;
	float		length;
	int		i;

	if( !RI.drawWorld || !cl.worldmodel || number < 0 || number > MAX_CLIENTS ) return true;
	VectorSet( mins, origin[0] - 96.0f, origin[1] - 96.0f, origin[2] - 110.0f );
	VectorSet( maxs, origin[0] + 96.0f, origin[1] + 96.0f, origin[2] + 72.0f );
	if( R_CullBox( mins, maxs, RI.clipFlags )) return false;

	// A flash can light up a corner while its shooter stays hidden.
	if( flash || RI.params || !r_viewleaf || r_viewleaf->contents == CONTENTS_SOLID ) return true;
	if( seen[number] <= cl.time && seen[number] + 0.5f > cl.time ) return true;

	VectorSubtract( origin, RI.vieworg, to );
	length = sqrt( to[0] * to[0] + to[1] * to[1] );
	if( length < 96.0f ) return true;

	// Start with the line that was clear last time.
	for( i = 0; i < columns * rows; i++ )
	{
		const int		n = ( i + hit[number] ) % ( columns * rows );
		const float	across = reach * ( 2.0f * ( n % columns + shiftAcross ) / columns - 1.0f ) / length;
		vec3_t		point;

		point[0] = origin[0] - to[1] * across;
		point[1] = origin[1] + to[0] * across;
		point[2] = origin[2] + low + 13.0f * ( n / columns + shiftUp );
		if( CZStudio_ClearLine( cl.worldmodel->nodes, RI.vieworg, point ))
		{
			hit[number] = n;
			seen[number] = cl.time;
			return true;
		}
	}
	return false;
}

/* Lit colour for 256 steps of the angle to the light, by the formula of
   R_StudioLighting. Everything lit alike shares one table. */
static const uint *CZStudio_LightTable( float ambient, float r )
{
	static uint	table[256];
	static float	key[5];
	const float	*color = g_studiolight.lightcolor;
	const float	peak = max( color[0], max( color[1], color[2] ));
	const float	limit = peak > 0.0f ? 1.0f / peak : 1.0f;
	int		i;

	if( key[4] && key[0] == color[0] && key[1] == color[1] && key[2] == color[2] && key[3] == ambient && key[4] == r )
		return table;
	key[0] = color[0]; key[1] = color[1]; key[2] = color[2]; key[3] = ambient; key[4] = r;
	for( i = 0; i < 256; i++ )
	{
		const float	lightcos = (( i - 128 ) / 127.0f + ( r - 1.0f )) / r;
		float		scale = ambient + 1.0f;

		if( lightcos > 0.0f ) scale -= min( lightcos, 1.0f );
		scale = min( max( scale, 0.0f ), limit ) * 255.0f;
		table[i] = (uint)(int)( color[0] * scale ) | (uint)(int)( color[1] * scale ) << 8 | (uint)(int)( color[2] * scale ) << 16;
	}
	return table;
}

// Same formula as R_StudioLighting, stored as the bytes the GPU reads.
static void CZStudio_Light( uint *out, const vec3_t *normal, const byte *bone, int count, int flags )
{
	const studiolight_t	*light = &g_studiolight;
	const float	ambient = CZStudio_Ambient();
	const float	r = max( 1.0f, r_studio_lambert->value ), invR = 1.0f / r;
	const float	red = light->lightcolor[0], green = light->lightcolor[1], blue = light->lightcolor[2];
	const float	peak = max( red, max( green, blue ));
	const float	limit = peak > 0.0f ? 1.0f / peak : 1.0f;
	const int	lights = light->numdlights + light->numelights;
	int		i, j;

	CZStudio_BoneLight();

	if( !RI.drawWorld || ( RI.currententity->curstate.effects & EF_FULLBRIGHT ))
	{
		for( i = 0; i < count; i++ ) out[i] = 0xffffff;
		return;
	}

	if( !lights && !( flags & STUDIO_NF_FLATSHADE ))
	{
		const uint	*table = CZStudio_LightTable( ambient, r );

		for( i = 0; i < count; i++ )
		{
			const int	step = (int)( DotProduct( normal[i], light->blightvec[bone[i]] ) * 127.0f + 128.5f );
			out[i] = table[bound( 0, step, 255 )];
		}
		return;
	}

	for( i = 0; i < count; i++ )
	{
		const float	*n = normal[i];
		const int	b = bone[i];
		float		scale;

		if( flags & STUDIO_NF_FLATSHADE ) scale = ambient + 0.8f;
		else
		{
			float	lightcos = DotProduct( n, light->blightvec[b] );

			if( lightcos > 1.0f ) lightcos = 1.0f;
			lightcos = ( lightcos + ( r - 1.0f )) * invR;
			scale = ambient + 1.0f;
			if( lightcos > 0.0f ) scale -= lightcos;
			if( scale < 0.0f ) scale = 0.0f;
		}

		if( !lights || ( flags & STUDIO_NF_FLATSHADE ))
		{
			scale = min( scale, limit ) * 255.0f;
			out[i] = (uint)(int)( red * scale ) | (uint)(int)( green * scale ) << 8 | (uint)(int)( blue * scale ) << 16;
		}
		else
		{
			float	illum[3], top;

			illum[0] = red * scale; illum[1] = green * scale; illum[2] = blue * scale;
			for( j = 0; j < light->numdlights; j++ )
			{
				const float	d = -DotProduct( n, light->dlightvec[j][b] );
				if( d > 0.0f ) VectorMA( illum, d, light->dlightcolor[j], illum );
			}
			for( j = 0; j < light->numelights; j++ )
			{
				const float	d = -DotProduct( n, light->elightvec[j][b] );
				if( d > 0.0f ) VectorMA( illum, d, light->elightcolor[j], illum );
			}
			top = max( illum[0], max( illum[1], illum[2] ));
			top = top > 1.0f ? 255.0f / top : 255.0f;
			out[i] = (uint)(int)( illum[0] * top ) | (uint)(int)( illum[1] * top ) << 8 | (uint)(int)( illum[2] * top ) << 16;
		}
	}
}

/* Whether this body part can skip the separate bone and light passes. */
static qboolean CZStudio_Direct( void )
{
	return ( cz_slowCpu || cz_gpuSkin ) && cz_fastStudio && RI.drawWorld && !( RI.currententity->curstate.effects & EF_FULLBRIGHT );
}

// The passes that were skipped, for a mesh that could not be packed after all.
static void CZStudio_Late( void )
{
	if( !cz_direct ) return;
	cz_direct = false;
	CZStudio_Transform( cz_srcVerts, cz_srcVertBone, m_pSubModel->numverts, g_xformverts );
	CZStudio_Light( cz_light, cz_srcNorms, cz_srcNormBone, cz_numLight, 0 );
}

// As below, near muzzle flashes and explosions. Same formula as CZStudio_Light.
static void CZStudio_DrawPackedLit( const czmesh_t *mesh, czposed_t *out, uint alpha )
{
	const studiolight_t	*light = &g_studiolight;
	const float	ambient = CZStudio_Ambient();
	const float	r = max( 1.0f, r_studio_lambert->value ), invR = 1.0f / r;
	const float	red = light->lightcolor[0], green = light->lightcolor[1], blue = light->lightcolor[2];
	const int	dlights = light->numdlights, elights = light->numelights;
	const czskin_t	*in = mesh->packed;
	int		i, j;

	for( i = mesh->numVerts; i > 0; i--, in++, out++ )
	{
		const float	(*m)[4] = (const float (*)[4])g_bonestransform[in->vertBone];
		const float	x = in->pos[0], y = in->pos[1], z = in->pos[2];
		const float	n0 = in->normal[0] * ( 1.0f / 32767.0f ), n1 = in->normal[1] * ( 1.0f / 32767.0f ), n2 = in->normal[2] * ( 1.0f / 32767.0f );
		const int	b = in->normBone;
		const float	*v = light->blightvec[b];
		float		lightcos = min( n0 * v[0] + n1 * v[1] + n2 * v[2], 1.0f ), scale = ambient + 1.0f;
		float		c0, c1, c2, top;

		__builtin_prefetch( in + 4 );
		out->pos[0] = x * m[0][0] + y * m[0][1] + z * m[0][2] + m[0][3];
		out->pos[1] = x * m[1][0] + y * m[1][1] + z * m[1][2] + m[1][3];
		out->pos[2] = x * m[2][0] + y * m[2][1] + z * m[2][2] + m[2][3];

		lightcos = ( lightcos + ( r - 1.0f )) * invR;
		if( lightcos > 0.0f ) scale -= lightcos;
		if( scale < 0.0f ) scale = 0.0f;
		c0 = red * scale; c1 = green * scale; c2 = blue * scale;
		for( j = 0; j < dlights + elights; j++ )
		{
			const float	*c = j < dlights ? light->dlightcolor[j] : light->elightcolor[j-dlights];
			float		d;

			v = j < dlights ? light->dlightvec[j][b] : light->elightvec[j-dlights][b];
			d = -( n0 * v[0] + n1 * v[1] + n2 * v[2] );
			if( d <= 0.0f ) continue;
			c0 += d * c[0]; c1 += d * c[1]; c2 += d * c[2];
		}
		top = max( c0, max( c1, c2 ));
		top = top > 1.0f ? 255.0f / top : 255.0f;
		out->color = (uint)(int)( c0 * top ) | (uint)(int)( c1 * top ) << 8 | (uint)(int)( c2 * top ) << 16 | alpha;
	}
}

static void CZStudio_DrawPacked( const czmesh_t *mesh, czposed_t *out, uint color, qboolean flat, uint alpha )
{
	const uint	*table = CZStudio_LightTable( CZStudio_Ambient(), max( 1.0f, r_studio_lambert->value ));
	const vec3_t	*light = (const vec3_t *)g_studiolight.blightvec;
	const czskin_t	*in = mesh->packed;
	int		i = mesh->numVerts;

	CZStudio_BoneLight();

	if( !flat && g_studiolight.numdlights + g_studiolight.numelights )
	{
		CZStudio_DrawPackedLit( mesh, out, alpha );
		return;
	}
	while( i > 0 )
	{
		const byte	bone = in->vertBone;
		const float	(*m)[4] = (const float (*)[4])g_bonestransform[bone];
		const float	m00 = m[0][0], m01 = m[0][1], m02 = m[0][2], m03 = m[0][3];
		const float	m10 = m[1][0], m11 = m[1][1], m12 = m[1][2], m13 = m[1][3];
		const float	m20 = m[2][0], m21 = m[2][1], m22 = m[2][2], m23 = m[2][3];

		do
		{
			const float	x = in->pos[0], y = in->pos[1], z = in->pos[2];

			__builtin_prefetch( in + 4 );
			out->pos[0] = x * m00 + y * m01 + z * m02 + m03;
			out->pos[1] = x * m10 + y * m11 + z * m12 + m13;
			out->pos[2] = x * m20 + y * m21 + z * m22 + m23;
			if( flat ) out->color = color | alpha;
			else
			{
				const float	*l = light[in->normBone];
				const int	step = (int)(( in->normal[0] * l[0] + in->normal[1] * l[1] + in->normal[2] * l[2] ) *
					( 127.0f / 32767.0f ) + 128.5f );
				out->color = table[bound( 0, step, 255 )] | alpha;
			}
			in++; out++; i--;
		}
		while( i > 0 && in->vertBone == bone );
	}
}

/* Spent casings, broken glass and other debris. Each piece went through the
   whole character pipeline, and a firefight has eighty of them. Their models
   never move their bones, so the pose is worked out once. All pieces that share
   a texture are then drawn together. Muzzle flashes do not light them. */
#define CZ_PROP_SLOTS	64
#define CZ_PROP_PARTS	6
#define CZ_PROP_QUEUE	512

typedef struct
{
	const czpacked_t	*verts;
	const unsigned short	*index;
	int		numVerts, numIndices, texture;
} czproppart_t;

typedef struct
{
	const studiohdr_t	*header;
	int		body, skin;
	int		numParts;	// -1 needs the generic path
	float		radius;
	czproppart_t	part[CZ_PROP_PARTS];
} czprop_t;

typedef struct
{
	const czprop_t	*prop;
	cl_entity_t	*ent;
	uint		left;		// parts still to draw
	uint		alpha;
	color24		color;
	vec3_t		light;		// light direction seen from the model
	matrix3x4		m;
} czpiece_t;

static czprop_t	cz_props[CZ_PROP_SLOTS];
static czpiece_t	cz_pieces[CZ_PROP_QUEUE];
static int	cz_numPieces;

void CZ_LightForPoint( const vec3_t point, color24 *light, qboolean invLight, float radius );
void GAME_EXPORT R_StudioSetHeader( studiohdr_t *pheader );
static void GAME_EXPORT R_StudioSetupRenderer( int rendermode );
static void GAME_EXPORT R_StudioRestoreRenderer( void );

static void CZStudio_ClearProps( void )
{
	Q_memset( cz_props, 0, sizeof( cz_props ));
	CZStudio_ClearStill();
	cz_numPieces = 0;
}

// Several debris models have a long animation in which nothing moves.
static qboolean CZStudio_StillPose( const studiohdr_t *header )
{
	const mstudioseqdesc_t	*seq = (const mstudioseqdesc_t *)((const byte *)header + header->seqindex );
	const mstudioanim_t	*anim = (const mstudioanim_t *)((const byte *)header + seq->animindex );
	int			i, j;

	if( header->numseq != 1 || seq->seqgroup || seq->numblends != 1 || header->numbonecontrollers || seq->numevents ) return false;
	for( i = 0; i < header->numbones; i++ )
	{
		for( j = 0; j < 6; j++ )
		{
			const mstudioanimvalue_t	*value;
			int			first, frame, k;

			if( !anim[i].offset[j] ) continue;
			value = (const mstudioanimvalue_t *)((const byte *)&anim[i] + anim[i].offset[j] );
			first = value[1].value;
			for( frame = 0; frame < seq->numframes; frame += value->num.total, value += value->num.valid + 1 )
			{
				if( !value->num.total ) return false;
				for( k = 1; k <= value->num.valid; k++ )
					if( value[k].value != first ) return false;
			}
		}
	}
	return true;
}

static qboolean CZStudio_BuildProp( czprop_t *prop, cl_entity_t *e )
{
	static cl_entity_t	still;
	player_info_t		*info = m_pPlayerInfo;
	const studiohdr_t	*textures;
	const mstudiotexture_t	*texture;
	const short		*skins;
	int			i, j, k, n;

	prop->numParts = 0;
	prop->radius = 0.0f;
	if( !CZStudio_StillPose( prop->header )) return false;

	R_StudioSetHeader( (studiohdr_t *)prop->header );
	RI.currententity = e;
	RI.currentmodel = e->model;
	R_StudioSetupTextureHeader();
	if( !( textures = m_pTextureHeader )) return false;
	texture = (const mstudiotexture_t *)((const byte *)textures + textures->textureindex );
	skins = (const short *)((const byte *)textures + textures->skinindex );
	skins += bound( 0, prop->skin, textures->numskinfamilies - 1 ) * textures->numskinref;

	Q_memset( &still, 0, sizeof( still ));
	still.model = e->model;
	Matrix3x4_LoadIdentity( g_rotationmatrix );
	m_pPlayerInfo = NULL;
	R_StudioSetupBones( &still );
	m_pPlayerInfo = info;

	for( i = 0; i < prop->header->numbodyparts; i++ )
	{
		const mstudiobodyparts_t	*body = (const mstudiobodyparts_t *)((const byte *)prop->header + prop->header->bodypartindex ) + i;
		const mstudiomodel_t	*sub = (const mstudiomodel_t *)((const byte *)prop->header + body->modelindex ) + prop->body / body->base % body->nummodels;
		const mstudiomesh_t		*mesh = (const mstudiomesh_t *)((const byte *)prop->header + sub->meshindex );
		const vec3_t		*verts = (const vec3_t *)((const byte *)prop->header + sub->vertindex );
		const vec3_t		*norms = (const vec3_t *)((const byte *)prop->header + sub->normindex );
		const byte		*vertBone = (const byte *)prop->header + sub->vertinfoindex;
		const byte		*normBone = (const byte *)prop->header + sub->norminfoindex;

		for( j = 0; j < sub->nummesh; j++, mesh++ )
		{
			const mstudiotexture_t	*skin = &texture[skins[mesh->skinref]];
			czproppart_t	*part = &prop->part[prop->numParts];
			czmesh_t		*built;
			czpacked_t	*out;

			if( skin->flags || skin->index <= 0 || skin->index > MAX_TEXTURES || prop->numParts == CZ_PROP_PARTS ) return false;
			built = CZStudio_FindMesh( (const short *)((const byte *)prop->header + mesh->triindex ), 1.0f / skin->width, 1.0f / skin->height, 0 );
			if( !built || built->numVerts > 1024 ) return false;
			if( !built->numIndices ) continue;
			out = CZStudio_Alloc( built->numVerts * sizeof( *out ));
			if( !out ) return false;
			part->verts = out;
			part->index = built->index;
			part->numVerts = built->numVerts;
			part->numIndices = built->numIndices;
			part->texture = skin->index;
			prop->numParts++;

			for( k = 0; k < built->numVerts; k++, out++ )
			{
				const int	v = built->source[k*2+0], w = built->source[k*2+1];
				vec3_t	normal;

				Matrix3x4_VectorTransform( g_bonestransform[vertBone[v]], verts[v], out->pos );
				Matrix3x4_VectorRotate( g_bonestransform[normBone[w]], norms[w], normal );
				for( n = 0; n < 3; n++ ) out->normal[n] = (short)( bound( -1.0f, normal[n], 1.0f ) * 32767.0f );
				out->vertBone = out->normBone = 0;
				out->uv[0] = built->uv[k][0];
				out->uv[1] = built->uv[k][1];
				prop->radius = max( prop->radius, VectorLength( out->pos ));
			}
		}
	}
	return true;
}

static const czprop_t *CZStudio_FindProp( cl_entity_t *e, const studiohdr_t *header )
{
	uint	i, hash = ((uint)(size_t)header >> 4 ) * 31u + e->curstate.body * 7u + e->curstate.skin;

	for( i = 0; i < 8; i++ )
	{
		czprop_t	*prop = &cz_props[( hash + i ) & ( CZ_PROP_SLOTS - 1 )];

		if( prop->header == header && prop->body == e->curstate.body && prop->skin == e->curstate.skin )
			return prop->numParts < 0 ? NULL : prop;
		if( !prop->header )
		{
			cl_entity_t	*ent = RI.currententity;
			model_t		*model = RI.currentmodel;

			prop->header = header;
			prop->body = e->curstate.body;
			prop->skin = e->curstate.skin;
			if( !CZStudio_BuildProp( prop, e )) prop->numParts = -1;
			RI.currententity = ent;
			RI.currentmodel = model;
			return prop->numParts < 0 ? NULL : prop;
		}
	}
	return NULL;
}

/* Trees, bushes, lamps, weapons on the ground: a model with one pose that nobody moves. The game
   library worked out the same bones and the same box for each of them in every frame. Here that
   is done once. */
#define CZ_STILL_SLOTS	128
#define CZ_STILL_BONES	4

typedef struct
{
	const cl_entity_t	*ent;
	const studiohdr_t	*header;	// NULL when free
	int	still;		// 0: only seen here once so far, -1: draw it the general way
	vec3_t	origin, angles, mins, maxs;
	float	radius;
	float	bone[CZ_STILL_BONES][3][4];
	matrix3x4	rotation;
} czstill_t;

static czstill_t	cz_still[CZ_STILL_SLOTS];

static void CZStudio_ClearStill( void )
{
	Q_memset( cz_still, 0, sizeof( cz_still ));
}

void GAME_EXPORT R_StudioSetRemapColors( int newTop, int newBottom );
void GAME_EXPORT R_StudioSetChromeOrigin( void );
static void GAME_EXPORT R_StudioDrawPoints( void );
static void GAME_EXPORT R_StudioSetupModel( int bodypart, void **ppbodypart, void **ppsubmodel );

static void CZStudio_BuildStill( czstill_t *still, cl_entity_t *e, const studiohdr_t *header )
{
	player_info_t	*info = m_pPlayerInfo;
	const float	frame = e->latched.prevframe;
	vec3_t		angles;

	still->still = header->numbones <= CZ_STILL_BONES && !header->numattachments && CZStudio_StillPose( header ) ? 1 : -1;
	if( still->still < 0 ) return;
	R_StudioSetHeader( (studiohdr_t *)header );
	R_StudioSetRemapColors( e->curstate.colormap & 0xFF, ( e->curstate.colormap & 0xFF00 ) >> 8 );
	if( m_fDoRemap || !R_StudioComputeBBox( e, NULL ))
	{
		m_fDoRemap = false;
		still->still = -1;
		return;
	}
	VectorCopy( studio_mins, still->mins );
	VectorCopy( studio_maxs, still->maxs );
	still->radius = studio_radius;
	VectorCopy( still->angles, angles );
	angles[PITCH] = -angles[PITCH];
	Matrix3x4_CreateFromEntity( g_rotationmatrix, angles, e->origin, 1.0f );
	m_pPlayerInfo = NULL;
	R_StudioSetupBones( e );
	m_pPlayerInfo = info;
	e->latched.prevframe = frame;
	Q_memcpy( still->rotation, g_rotationmatrix, sizeof( still->rotation ));
	Q_memcpy( still->bone, g_bonestransform, header->numbones * sizeof( still->bone[0] ));
}

// False when the model has to be drawn the usual way.
int CZStudio_DrawStill( cl_entity_t *e )
{
	const entity_state_t	*state = &e->curstate;
	czstill_t		*still = &cz_still[e->index & ( CZ_STILL_SLOTS - 1 )];
	const studiohdr_t	*header;
	alight_t	lighting;
	vec3_t		dir;
	int		i;

	if( state->entityType != ET_NORMAL || e->player || e->index <= 0 || e == &clgame.viewent || state->renderfx || state->effects ) return false;
	if( state->movetype != MOVETYPE_NONE && state->movetype != MOVETYPE_TOSS ) return false;
	if( state->rendermode != kRenderNormal && ( state->rendermode != kRenderTransAlpha || state->renderamt != 255 )) return false;
	if( state->sequence || state->body < 0 || state->skin < 0 || !RI.drawWorld || RI.params || tr.num_child_entities ) return false;
	if( r_drawentities->integer != 1 || r_shadows.value != 0.0f || !r_gpuskin->integer ) return false;
	header = (const studiohdr_t *)Mod_Extradata( e->model );
	if( !header ) return false;
	if( still->header != header || still->ent != e || !VectorCompare( still->origin, e->origin ) || !VectorCompare( still->angles, state->angles ))
	{
		still->ent = e;
		still->header = header;
		VectorCopy( e->origin, still->origin );
		VectorCopy( state->angles, still->angles );
		still->still = 0;
		if( state->movetype != MOVETYPE_NONE ) return false;	// may be falling
	}
	if( !VectorCompare( e->angles, state->angles )) return false;
	if( !still->still ) CZStudio_BuildStill( still, e, header );
	if( still->still < 0 ) return false;
	if( R_CullModel( e, still->origin, still->mins, still->maxs, still->radius )) return true;

	r_stats.c_studio_models_drawn++;
	g_nStudioCount++;
	R_StudioSetHeader( (studiohdr_t *)header );
	VectorCopy( still->mins, studio_mins );
	VectorCopy( still->maxs, studio_maxs );
	studio_radius = still->radius;
	Q_memcpy( g_rotationmatrix, still->rotation, sizeof( still->rotation ));
	Q_memcpy( g_bonestransform, still->bone, header->numbones * sizeof( still->bone[0] ));
	Q_memcpy( g_lighttransform, still->bone, header->numbones * sizeof( still->bone[0] ));
	lighting.plightvec = dir;
	R_StudioDynamicLight( e, &lighting );
	R_StudioEntityLight( &lighting );
	R_StudioSetupLighting( &lighting );
	R_StudioSetChromeOrigin();
	g_nForceFaceFlags = 0;
	R_StudioSetupRenderer( state->rendermode );
	for( i = 0; i < header->numbodyparts; i++ )
	{
		R_StudioSetupModel( i, NULL, NULL );
		GL_SetRenderMode( state->rendermode );
		R_StudioDrawPoints();
	}
	R_StudioRestoreRenderer();
	return true;
}

void CZStudio_DrawProps( void );

// False when the piece has to be drawn the usual way.
int CZStudio_AddProp( cl_entity_t *e )
{
	const entity_state_t	*state = &e->curstate;
	const czprop_t	*prop;
	const studiohdr_t	*header;
	czpiece_t		*piece;
	vec3_t		angles, down;

	if( state->entityType != ET_TEMPENTITY || e->player || state->renderfx || !RI.drawWorld || RI.params ) return false;
	if( state->rendermode != kRenderNormal && state->rendermode != kRenderTransTexture ) return false;
	if( state->effects & ( EF_FULLBRIGHT|EF_INVLIGHT ) || state->movetype == MOVETYPE_FOLLOW || state->body < 0 || state->skin < 0 ) return false;
	if( !cl.refdef.movevars || r_drawentities->integer != 1 ) return false;
	header = (const studiohdr_t *)Mod_Extradata( e->model );
	if( !header || !( prop = CZStudio_FindProp( e, header ))) return false;
	if( R_CullSphere( e->origin, prop->radius, RI.clipFlags )) return true;
	// A casing about a pixel wide.
	VectorSubtract( e->origin, RI.vieworg, down );
	if( RI.refdef.fov_x > 80.0f && DotProduct( down, RI.vforward ) > prop->radius * 330.0f ) return true;

	if( cz_numPieces == CZ_PROP_QUEUE || ( cz_numPieces && cz_pieces[0].ent->curstate.rendermode != state->rendermode ))
		CZStudio_DrawProps();
	piece = &cz_pieces[cz_numPieces++];
	piece->prop = prop;
	piece->ent = e;
	piece->left = ( 1u << prop->numParts ) - 1;
	piece->alpha = state->rendermode == kRenderNormal ? 255u << 24 : (uint)bound( 0, state->renderamt, 255 ) << 24;
	VectorCopy( e->angles, angles );
	angles[PITCH] = -angles[PITCH];
	Matrix3x4_CreateFromEntity( piece->m, angles, e->origin, 1.0f );
	CZ_LightForPoint( e->origin, &piece->color, false, 0.0f );
	VectorSet( down, cl.refdef.movevars->skyvec_x, cl.refdef.movevars->skyvec_y, cl.refdef.movevars->skyvec_z );
	if( VectorIsNull( down )) VectorSet( down, 0.0f, 0.0f, -1.0f );
	Matrix3x4_VectorIRotate( piece->m, down, piece->light );
	return true;
}

static void CZStudio_DrawPiece( const czpiece_t *piece, const czproppart_t *part, const float *shade, czvertex_t *out )
{
	const czpacked_t	*in = part->verts;
	const float	(*m)[4] = piece->m;
	const float	red = piece->color.r, green = piece->color.g, blue = piece->color.b;
	const float	peak = max( red, max( green, blue ));
	const float	limit = peak > 0.0f ? 255.0f / peak : 1.0f;
	int		i;

	for( i = part->numVerts; i > 0; i--, in++, out++ )
	{
		const float	x = in->pos[0], y = in->pos[1], z = in->pos[2];
		const int		step = (int)(( in->normal[0] * piece->light[0] + in->normal[1] * piece->light[1] + in->normal[2] * piece->light[2] ) *
			( 127.0f / 32767.0f ) + 128.5f );
		const float	scale = min( shade[bound( 0, step, 255 )], limit );

		out->pos[0] = x * m[0][0] + y * m[0][1] + z * m[0][2] + m[0][3];
		out->pos[1] = x * m[1][0] + y * m[1][1] + z * m[1][2] + m[1][3];
		out->pos[2] = x * m[2][0] + y * m[2][1] + z * m[2][2] + m[2][3];
		out->color = (uint)(int)( red * scale ) | (uint)(int)( green * scale ) << 8 | (uint)(int)( blue * scale ) << 16 | piece->alpha;
		out->uv[0] = in->uv[0];
		out->uv[1] = in->uv[1];
	}
}

void CZStudio_DrawProps( void )
{
	static float	shade[256], shadeKey[2];
	const float	ambient = max( 0.1f, r_lighting_ambient->value ), r = max( 1.0f, r_studio_lambert->value );
	const int	count = cz_numPieces;
	int		i, j, k, n;

	if( !count ) return;
	cz_numPieces = 0;
	if( shadeKey[0] != ambient || shadeKey[1] != r )
	{
		shadeKey[0] = ambient; shadeKey[1] = r;
		for( i = 0; i < 256; i++ )
		{
			const float	lightcos = (( i - 128 ) / 127.0f + ( r - 1.0f )) / r;
			shade[i] = max( ambient + 1.0f - bound( 0.0f, lightcos, 1.0f ), 0.0f );
		}
	}

	R_StudioSetupRenderer( cz_pieces[0].ent->curstate.rendermode );
	pglDepthMask( GL_TRUE );
	GL_SetRenderMode( g_iRenderMode );
	if( g_iRenderMode == kRenderNormal && gl_overbright_studio->integer )
	{
		pglTexEnvi( GL_TEXTURE_ENV, GL_TEXTURE_ENV_MODE, GL_COMBINE_ARB );
		pglTexEnvi( GL_TEXTURE_ENV, GL_COMBINE_RGB_ARB, GL_MODULATE );
		pglTexEnvi( GL_TEXTURE_ENV, GL_SOURCE0_RGB_ARB, GL_PREVIOUS_ARB );
		pglTexEnvi( GL_TEXTURE_ENV, GL_SOURCE1_RGB_ARB, GL_TEXTURE );
		pglTexEnvi( GL_TEXTURE_ENV, GL_RGB_SCALE_ARB, 2 );
	}

	for( i = 0; i < count; i++ )
	{
		while( cz_pieces[i].left )
		{
			int		texture = 0, verts = 0, elems = 0, last;
			czvertex_t	*out;
			unsigned short	*index;

			// Everything that still needs this texture, up to a buffer's worth.
			for( j = i; j < count && verts < 3000; j++ )
				for( k = 0; k < cz_pieces[j].prop->numParts; k++ )
				{
					const czproppart_t	*part = &cz_pieces[j].prop->part[k];

					if( !( cz_pieces[j].left & 1u << k ) || ( texture && part->texture != texture )) continue;
					texture = part->texture;
					verts += part->numVerts;
					elems += part->numIndices;
				}
			last = j;

			GL_Bind( XASH_TEXTURE0, texture );
			out = glCZMeshReserve( verts * sizeof( *out ) + elems * sizeof( *index ));
			if( !out ) { cz_pieces[i].left = 0; break; }
			index = (unsigned short *)( out + verts );
			for( j = i, verts = elems = 0; j < last; j++ )
				for( k = 0; k < cz_pieces[j].prop->numParts; k++ )
				{
					const czproppart_t	*part = &cz_pieces[j].prop->part[k];

					if( !( cz_pieces[j].left & 1u << k ) || part->texture != texture ) continue;
					cz_pieces[j].left &= ~( 1u << k );
					CZStudio_DrawPiece( &cz_pieces[j], part, shade, out + verts );
					for( n = 0; n < part->numIndices; n++ ) index[elems+n] = part->index[n] + verts;
					verts += part->numVerts;
					elems += part->numIndices;
				}
			r_stats.c_studio_polys += elems / 3;
			glCZMeshDraw( out, index, elems );
		}
	}
	R_StudioRestoreRenderer();
}
