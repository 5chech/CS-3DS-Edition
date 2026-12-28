/* Map drawing in batches. The map's vertices stay in GPU-visible memory for the
   whole match, so a frame only writes three indices per triangle. Passes, state
   and drawing order match the generic one-polygon-at-a-time path. */
#include <3ds.h>
#include "platform/ctr/cz3ds_diag.h"

extern void *glCZMeshReserve(int bytes);
extern void glCZMeshTrim(const void *end);
extern void glCZWorldDraw(const float *vertices, const unsigned short *indices, int count, int lightmap);

#include "cz_water_batch.inc"

#define CZ_BATCH_INDICES 3072
#define CZ_BATCH_PAGE 64000	// a wall that starts below ends before 65536

static float	*cz_worldVerts;
static int	*cz_worldFirst;	// first vertex of each surface, or -1
static int	cz_worldSurfaces;
static unsigned short	cz_batch[CZ_BATCH_INDICES];
static int	cz_batchCount, cz_batchPage, cz_batchLight;

/* One cache line for each surface with all that an ordinary wall needs. Without
   an L2 cache, following surface, plane, texture and polygon pointers costs more
   than the drawing. Anything unusual (decals, moving lights, animated textures,
   water, sky) is marked and takes the generic path. */
typedef struct
{
	short		mins[3], maxs[3];
	int		first;		// in cz_worldVerts
	unsigned short	texture, next, lightNext;	// surface number + 1
	byte		count, light;
	byte		flags;
	byte		ready;		// cz_styleGen when its lightmap was up to date
	byte		lit;		// cz_markNow when a dynamic light touched it
	byte		unused[5];
} __attribute__((aligned(32))) czsurf_t;

#define CZS_GENERIC	1	// never in the fast path
#define CZS_DECAL	2	// has or had a decal
#define CZS_BACK	4
#define CZ_MARK_ALWAYS	255

static void	*cz_surfMemory;
static czsurf_t	*cz_surf;
static byte	*cz_mark;		// cz_markNow when a visible leaf holds the surface
static byte	cz_markNow, cz_styleGen;
static int	cz_markFrame, cz_styleValue;
static qboolean	cz_worldFast;
static unsigned short	*cz_texHead, *cz_texUsed;
static int	cz_numTexUsed;
static unsigned short	cz_lightHead[MAX_LIGHTMAPS];

void CZWorld_Free( void )
{
	CZWater_Free();
	if( cz_worldVerts ) linearFree( cz_worldVerts );
	if( cz_worldFirst ) free( cz_worldFirst );
	cz_worldVerts = NULL;
	cz_worldFirst = NULL;
	cz_worldSurfaces = cz_batchCount = 0;
	if( cz_surfMemory ) free( cz_surfMemory );
	cz_surfMemory = NULL;
	cz_surf = NULL;
	cz_worldFast = false;
	cz_numTexUsed = 0;
	Q_memset( cz_lightHead, 0, sizeof( cz_lightHead ));
}

static qboolean CZWorld_Plain( const msurface_t *surf )
{
	return surf->polys && !surf->polys->chain && surf->polys->numverts >= 3 &&
		!( surf->flags & ( SURF_DRAWTURB|SURF_DRAWSKY|SURF_DRAWTILED|SURF_CONVEYOR ));
}

_inline texture_t *R_TextureRandomTiling( texture_t *base, int surfacenum );

static short CZWorld_Bound( float value, qboolean up )
{
	value = up ? ceil( value ) : floor( value );
	return (short)bound( -32768.0f, value, 32767.0f );
}

static void CZWorld_BuildSurfaces( model_t *world )
{
	const int	count = world->numsurfaces, textures = world->numtextures;
	int	i, j, k, texture = 0;

	if( count <= 0 || count >= 65535 || textures <= 0 || textures >= 65535 ) return;
	cz_surfMemory = calloc( 1, count * ( sizeof( czsurf_t ) + 1 ) + 32 + textures * 2 * sizeof( short ));
	if( !cz_surfMemory ) return;
	cz_surf = (czsurf_t *)(((size_t)cz_surfMemory + 31 ) & ~(size_t)31 );
	cz_texHead = (unsigned short *)( cz_surf + count );
	cz_texUsed = cz_texHead + textures;
	cz_mark = (byte *)( cz_texUsed + textures );
	cz_markNow = cz_styleGen = 1;
	cz_markFrame = cz_styleValue = -1;

	for( i = 0; i < count; i++ )
	{
		const msurface_t	*surf = &world->surfaces[i];
		const mextrasurf_t	*info = SURF_INFO( surf, world );
		texture_t		*t = surf->texinfo ? surf->texinfo->texture : NULL;
		czsurf_t		*out = &cz_surf[i];

		out->flags = CZS_GENERIC;
		if( surf->flags & SURF_NOCULL ) cz_mark[i] = CZ_MARK_ALWAYS;
		// Randomly tiled textures (Dust) never change for a given surface.
		if( t && t->anim_total < 0 ) t = R_TextureRandomTiling( t, i );
		if( cz_worldFirst[i] < 0 || !t || t->anim_total > 0 || t->alternate_anims || t->fb_texturenum ) continue;
		if( surf->flags & ( SURF_NOCULL|SURF_WATERCSG|SURF_REFLECT )) continue;
		if( surf->polys->numverts > 255 || surf->lightmaptexturenum < 0 || surf->lightmaptexturenum >= MAX_LIGHTMAPS ) continue;
		// Only constant light: style 0, or none at all.
		if( surf->styles[0] != 255 && ( surf->styles[0] != 0 || surf->styles[1] != 255 )) continue;
		if( world->textures[texture] != t )
		{
			for( texture = 0; texture < textures && world->textures[texture] != t; texture++ );
			if( texture == textures ) { texture = 0; continue; }
		}
		for( j = 0; j < 3; j++ )
		{
			out->mins[j] = CZWorld_Bound( info->mins[j], false );
			out->maxs[j] = CZWorld_Bound( info->maxs[j], true );
		}
		out->first = cz_worldFirst[i];
		out->count = surf->polys->numverts;
		out->light = surf->lightmaptexturenum;
		out->texture = texture;
		out->flags = ( surf->flags & SURF_PLANEBACK ? CZS_BACK : 0 ) | ( surf->pdecals ? CZS_DECAL : 0 );
	}

	// The walk below uses the node's plane for all its surfaces.
	for( i = 0; i < world->numnodes; i++ )
	{
		const mnode_t	*node = &world->nodes[i];

		for( j = 0, k = node->firstsurface; j < node->numsurfaces; j++, k++ )
			if( world->surfaces[k].plane != node->plane ) cz_surf[k].flags |= CZS_GENERIC;
	}
}

// Runs once per map, after the lightmap coordinates are known.
static void CZWorld_Build( void )
{
	model_t	*world = cl.worldmodel;
	int	i, j, verts = 0;

	CZWorld_Free();
	if( !world ) return;
	CZWater_Build( world );
	for( i = 0; i < world->numsurfaces; i++ )
		if( CZWorld_Plain( &world->surfaces[i] )) verts += world->surfaces[i].polys->numverts;
	if( !verts ) return;

	// Leave room for textures and sounds. Without the buffer the generic path draws the map.
	if( linearSpaceFree() > verts * VERTEXSIZE * sizeof( float ) + 0x400000 )
		cz_worldVerts = linearAlloc( verts * VERTEXSIZE * sizeof( float ));
	cz_worldFirst = malloc( world->numsurfaces * sizeof( int ));
	CZDiag_Log( "phase=model_cache world_vertices=%d kb=%d ready=%d", verts,
		(int)( verts * VERTEXSIZE * sizeof( float ) >> 10 ), cz_worldVerts && cz_worldFirst );
	if( !cz_worldVerts || !cz_worldFirst )
	{
		CZWorld_Free();
		return;
	}

	cz_worldSurfaces = world->numsurfaces;
	for( i = verts = 0; i < world->numsurfaces; i++ )
	{
		const msurface_t	*surf = &world->surfaces[i];
		const uint	*in;
		uint	*out;

		cz_worldFirst[i] = -1;
		if( !CZWorld_Plain( surf )) continue;
		cz_worldFirst[i] = verts;
		in = (const uint *)surf->polys->verts[0];
		out = (uint *)( cz_worldVerts + verts * VERTEXSIZE );
		// The GPU keeps 16 fraction bits. Drop the rest here, as immediate drawing
		// does, so that both paths give the same depth for the lightmap pass.
		for( j = 0; j < surf->polys->numverts * VERTEXSIZE; j++ ) out[j] = in[j] & ~0x7fu;
		verts += surf->polys->numverts;
	}
	CZWorld_BuildSurfaces( world );
	for( i = j = 0; cz_surf && i < world->numsurfaces; i++ ) j += !( cz_surf[i].flags & CZS_GENERIC );
	CZDiag_Log( "phase=model_cache world_surfaces=%d packed=%d", world->numsurfaces, j );
}

// Marks count up to 254 and start again, so old ones never look new.
static void CZWorld_NextMark( void )
{
	int	i;

	if( cz_markFrame == tr.framecount ) return;
	cz_markFrame = tr.framecount;
	if( ++cz_markNow != CZ_MARK_ALWAYS ) return;
	cz_markNow = 1;
	for( i = 0; i < cz_worldSurfaces; i++ )
	{
		if( cz_mark[i] != CZ_MARK_ALWAYS ) cz_mark[i] = 0;
		cz_surf[i].lit = 0;
	}
}

static czsurf_t *CZWorld_Find( const msurface_t *surf )
{
	if( !cz_surf || !cl.worldmodel || surf < cl.worldmodel->surfaces || surf >= cl.worldmodel->surfaces + cz_worldSurfaces )
		return NULL;
	return &cz_surf[surf - cl.worldmodel->surfaces];
}

void CZWorld_Lit( const msurface_t *surf )
{
	czsurf_t	*s = CZWorld_Find( surf );

	if( !s ) return;
	CZWorld_NextMark();
	s->lit = cz_markNow;
}

void CZWorld_Decal( const msurface_t *surf )
{
	czsurf_t	*s = CZWorld_Find( surf );

	if( s ) s->flags |= CZS_DECAL;
}

static void CZWorld_Begin( void )
{
	int	i;

	cz_worldFast = cz_surf && !RI.params && !RI.drawOrtho && RI.currentWaveHeight == 0.0f &&
		glState.faceCull == GL_FRONT && !r_nocull->integer &&
		!r_fullbright->integer && !r_detailtextures->integer && !r_vbo->integer && cl.worldmodel->lightdata;
	if( !cz_worldFast ) return;

	CZWorld_NextMark();
	for( i = 0; i < cz_numTexUsed; i++ ) cz_texHead[cz_texUsed[i]] = 0;
	cz_numTexUsed = 0;
	Q_memset( cz_lightHead, 0, sizeof( cz_lightHead ));
	if( cz_styleValue != RI.lightstylevalue[0] )
	{
		cz_styleValue = RI.lightstylevalue[0];
		if( !++cz_styleGen )
		{
			for( i = 0; i < cz_worldSurfaces; i++ ) cz_surf[i].ready = 0;
			cz_styleGen = 1;
		}
	}
}

static void CZWorld_MarkLeaf( msurface_t **mark, int count )
{
	const msurface_t	*first = cl.worldmodel->surfaces;

	for( ; count > 0; count--, mark++ )
	{
		byte	*m = &cz_mark[*mark - first];
		if( *m != CZ_MARK_ALWAYS ) *m = cz_markNow;
	}
}

// The surfaces on one node. Those left for the generic path return through `generic`.
static void CZWorld_Node( const mnode_t *node, float dist, uint clipflags, void (*generic)( msurface_t *surf, uint clipflags ))
{
	int	i = node->firstsurface;
	const int	end = i + node->numsurfaces;

	for( ; i < end; i++ )
	{
		czsurf_t	*s;

		if( cz_mark[i] != cz_markNow && cz_mark[i] != CZ_MARK_ALWAYS ) continue;
		s = &cz_surf[i];

		if(( s->flags & ( CZS_GENERIC|CZS_DECAL )) || s->lit == cz_markNow || s->ready != cz_styleGen )
		{
			msurface_t	*surf = cl.worldmodel->surfaces + i;

			if( cz_mark[i] == cz_markNow ) surf->visframe = tr.framecount;
			if( !surf->pdecals ) s->flags &= ~CZS_DECAL;
			if( surf->styles[0] == 255 || surf->cached_light[0] == cz_styleValue ) s->ready = cz_styleGen;
			generic( surf, clipflags );
			continue;
		}

		// The GPU drops walls that face away. Skipping them here saves their setup.
		if( s->flags & CZS_BACK ? dist >= -BACKFACE_EPSILON : dist <= BACKFACE_EPSILON ) continue;
		if( clipflags )
		{
			vec3_t	mins, maxs;

			VectorCopy( s->mins, mins );
			VectorCopy( s->maxs, maxs );
			if( R_CullBox( mins, maxs, clipflags )) continue;
		}

		if( !cz_texHead[s->texture] ) cz_texUsed[cz_numTexUsed++] = s->texture;
		s->next = cz_texHead[s->texture];
		cz_texHead[s->texture] = i + 1;
		r_stats.c_world_polys++;
	}
}

// Draws one chain, writing the indices straight into the GPU's buffer.
static void CZWorld_Chain( uint number, qboolean lightmap )
{
	unsigned short	*start = NULL, *out = NULL, *end = NULL;
	int		page = 0;

	while( number )
	{
		czsurf_t	*s = &cz_surf[number - 1];
		const uint	next = lightmap ? s->lightNext : s->next;
		const int	count = s->count, p = s->first / CZ_BATCH_PAGE;
		uint	first = s->first - p * CZ_BATCH_PAGE;
		int	i;

		if( next ) __builtin_prefetch( &cz_surf[next - 1] );
		if( !lightmap )
		{
			s->lightNext = cz_lightHead[s->light];
			cz_lightHead[s->light] = number;
		}
		if( !out || p != page || out + ( count - 2 ) * 3 > end )
		{
			if( out )
			{
				glCZMeshTrim( out );
				glCZWorldDraw( cz_worldVerts + page * CZ_BATCH_PAGE * VERTEXSIZE, start, out - start, lightmap );
			}
			start = out = glCZMeshReserve( CZ_BATCH_INDICES * sizeof( short ));
			if( !start ) return;
			end = start + CZ_BATCH_INDICES;
			page = p;
		}
		for( i = 1; i < count - 1; i++, out += 3 )
		{
			out[0] = first;
			out[1] = first + i;
			out[2] = first + i + 1;
		}
		number = next;
	}
	if( !out ) return;
	glCZMeshTrim( out );
	glCZWorldDraw( cz_worldVerts + page * CZ_BATCH_PAGE * VERTEXSIZE, start, out - start, lightmap );
}

static void CZWorld_DrawTextures( void )
{
	int	i;

	if( !cz_worldFast ) return;
	for( i = 0; i < cz_numTexUsed; i++ )
	{
		const int	texture = cz_texUsed[i];

		GL_Bind( XASH_TEXTURE0, cl.worldmodel->textures[texture]->gl_texturenum );
		CZWorld_Chain( cz_texHead[texture], false );
		cz_texHead[texture] = 0;
	}
	cz_numTexUsed = 0;
}

static void CZWorld_DrawLightmap( int number )
{
	const uint	first = cz_lightHead[number];

	cz_lightHead[number] = 0;
	if( first ) CZWorld_Chain( first, true );
}

void CZWorld_Flush( void )
{
	void	*indices;
	const int	count = cz_batchCount;

	if( cz_waterCount ) CZWater_Flush();
	if( !count ) return;
	cz_batchCount = 0;
	indices = glCZMeshReserve( count * sizeof( short ));
	if( !indices ) return;
	Q_memcpy( indices, cz_batch, count * sizeof( short ));
	glCZWorldDraw( cz_worldVerts + cz_batchPage * CZ_BATCH_PAGE * VERTEXSIZE, indices, count, cz_batchLight );
}

// False means the caller has to draw the surface itself.
static qboolean CZWorld_Add( const msurface_t *surf, int lightmap )
{
	const int	number = surf - cl.worldmodel->surfaces;
	const glpoly_t	*poly = surf->polys;
	unsigned short	*out;
	int	first, page, i;

	// Glass and other see-through brushes keep the generic path, which sends the
	// opacity with every vertex. There are few of them.
	switch( RI.currententity->curstate.rendermode )
	{
	case kRenderTransColor:
	case kRenderTransTexture:
	case kRenderTransAdd:
	case kRenderGlow:
		return false;
	}
	if( !cz_worldVerts || number < 0 || number >= cz_worldSurfaces || ( first = cz_worldFirst[number] ) < 0 )
		return false;
	if(( poly->numverts - 2 ) * 3 > CZ_BATCH_INDICES ) return false;

	page = first / CZ_BATCH_PAGE;
	first -= page * CZ_BATCH_PAGE;
	if( cz_batchCount && ( page != cz_batchPage || lightmap != cz_batchLight ||
		cz_batchCount + ( poly->numverts - 2 ) * 3 > CZ_BATCH_INDICES ))
		CZWorld_Flush();
	cz_batchPage = page;
	cz_batchLight = lightmap;
	out = cz_batch + cz_batchCount;
	for( i = 1; i < poly->numverts - 1; i++, out += 3 )
	{
		out[0] = first;
		out[1] = first + i;
		out[2] = first + i + 1;
	}
	cz_batchCount = out - cz_batch;
	return true;
}
