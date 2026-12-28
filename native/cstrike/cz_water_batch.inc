/* Water in batches. Each water surface is a grid of small polygons whose points ripple
   every frame. The generic path sent every point of every polygon through immediate mode,
   for all water of the object, seen or not. Here neighbouring polygons share their points
   and patches out of view or out of the visible area are skipped. The ripple is the one of
   EmitWaterPolys, but the GPU works it out (see cz_vshader.v.pica), so the points never
   change and each run of neighbouring patches is one draw. */
extern void glCZWaterDraw(const void *vertices, const unsigned short *indices, const int (*runs)[2], int numRuns, const float (*values)[4]);

#define CZ_WATER_SCALE	( 256.0f / M_PI2 )
#define CZ_WATER_VERTS	96		// in one patch
#define CZ_WATER_INDICES	288
#define CZ_WATER_PATCHES	64		// in one draw

typedef struct { float x, y, z, s, t; byte wave[4]; } czwatervert_t;

typedef struct
{
	int		surface;
	int		first, firstIndex;
	short		indices;
	vec3_t		mins, maxs;
	byte		visible;
} czwaterpatch_t;

static czwaterpatch_t	*cz_water;
static czwatervert_t	*cz_waterVerts;
static unsigned short	*cz_waterIndex;
static int		cz_numWater;
static const mleaf_t	*cz_waterLeaf[2];
static convar_t		*cz_waterCvar;
static const czwaterpatch_t	*cz_waterList[CZ_WATER_PATCHES];
static int		cz_waterCount;
static qboolean		cz_waterNoCull;

static void CZWater_Free( void )
{
	if( cz_water ) free( cz_water );
	if( cz_waterVerts ) linearFree( cz_waterVerts );
	if( cz_waterIndex ) linearFree( cz_waterIndex );
	cz_water = NULL;
	cz_waterVerts = NULL;
	cz_waterIndex = NULL;
	cz_numWater = cz_waterCount = 0;
}

// Two passes: the first only counts.
static qboolean CZWater_Fill( const model_t *world, qboolean store, int *verts, int *indices )
{
	int	i, j, k;

	cz_numWater = *verts = *indices = 0;
	for( i = 0; i < world->numsurfaces; i++ )
	{
		static float		points[CZ_WATER_VERTS][5];
		const glpoly_t		*poly;
		int			used = 0, elems = 0;

		if( !( world->surfaces[i].flags & SURF_DRAWTURB )) continue;
		for( poly = world->surfaces[i].polys; poly; poly = poly->next )
		{
			const int	count = poly->numverts - 1;	// the last point repeats the second
			unsigned short	number[CZ_WATER_VERTS];
			czwaterpatch_t	*patch;

			if( count < 4 || count * 3 > CZ_WATER_INDICES || count > CZ_WATER_VERTS ) return false;
			if( !used || used + count > CZ_WATER_VERTS || elems + ( count - 1 ) * 3 > CZ_WATER_INDICES )
			{
				if( store )
				{
					patch = &cz_water[cz_numWater];
					patch->surface = i;
					patch->first = *verts;
					patch->firstIndex = *indices;
					patch->visible = true;
					ClearBounds( patch->mins, patch->maxs );
				}
				cz_numWater++;
				used = elems = 0;
			}
			patch = &cz_water[cz_numWater-1];
			for( j = 0; j < count; j++ )
			{
				const float	*v = poly->verts[0] + j * VERTEXSIZE;

				for( k = 0; k < used && Q_memcmp( points[k], v, sizeof( *points )); k++ );
				if( k == used )
				{
					Q_memcpy( points[used++], v, sizeof( *points ));
					if( store )
					{
						const float	scale = 0.125f * CZ_WATER_SCALE;
						czwatervert_t	*out = &cz_waterVerts[*verts];

						VectorCopy( v, &out->x );
						out->s = v[3] / SUBDIVIDE_SIZE;
						out->t = v[4] / SUBDIVIDE_SIZE;
						out->wave[0] = (int)floor( v[0] + v[1] ) & 255;
						out->wave[1] = (int)floor( v[0] * 5.0f - v[1] ) & 255;
						out->wave[2] = (int)floor( v[4] * scale ) & 255;
						out->wave[3] = (int)floor( v[3] * scale ) & 255;
						AddPointToBounds( v, patch->mins, patch->maxs );
					}
					(*verts)++;
				}
				number[j] = k;
			}
			for( j = 1; j < count; j++, elems += 3, *indices += 3 )
			{
				if( !store ) continue;
				cz_waterIndex[*indices+0] = patch->first + number[0];
				cz_waterIndex[*indices+1] = patch->first + number[j];
				cz_waterIndex[*indices+2] = patch->first + number[j + 1 < count ? j + 1 : 1];
			}
			if( store ) patch->indices = elems;
		}
	}
	return true;
}

static void CZWater_Build( const model_t *world )
{
	int	verts, indices;

	CZWater_Free();
	if( !cz_waterCvar ) cz_waterCvar = Cvar_Get( "r_waterbatch", "1", 0, "draw water in batches" );
	cz_waterLeaf[0] = cz_waterLeaf[1] = NULL;
	if( !CZWater_Fill( world, false, &verts, &indices ) || !cz_numWater || verts > 65536 )
	{
		cz_numWater = 0;
		return;
	}
	cz_water = calloc( cz_numWater, sizeof( *cz_water ));
	cz_waterVerts = linearAlloc( verts * sizeof( *cz_waterVerts ));
	cz_waterIndex = linearAlloc( indices * sizeof( *cz_waterIndex ));
	if( !cz_water || !cz_waterVerts || !cz_waterIndex )
	{
		CZWater_Free();
		return;
	}
	CZWater_Fill( world, true, &verts, &indices );
	GSPGPU_FlushDataCache( cz_waterVerts, verts * sizeof( *cz_waterVerts ));
	GSPGPU_FlushDataCache( cz_waterIndex, indices * sizeof( *cz_waterIndex ));
	CZDiag_Log( "phase=model_cache water_patches=%d points=%d triangles=%d", cz_numWater, verts, indices / 3 );
}

static void CZWater_Flush( void )
{
	const float	wave = RI.currentWaveHeight / 32.0f;
	const float	time = fmod( cl.time * CZ_WATER_SCALE, 256.0 ) / 256.0f + 0.5f;
	const float	values[4][4] =
	{
		{ fmod( cl.time * 160.0, 256.0 ) / 256.0f + 0.5f, fmod( cl.time * 171.0, 256.0 ) / 256.0f + 0.5f, time, time },
		{ 1.0f / 256.0f, 8.0f, 16.0f, 0.225f },
		{ 8.0f * wave, 6.4f * wave, 14.4f * wave, 0.125f },
		{ 0.5f, 0.0f, 0.0f, 0.0f }
	};
	int		runs[CZ_WATER_PATCHES][2];
	int		i, numRuns = 0;

	if( !cz_waterCount ) return;
	for( i = 0; i < cz_waterCount; i++ )
	{
		const czwaterpatch_t	*patch = cz_waterList[i];

		if( numRuns && runs[numRuns-1][0] + runs[numRuns-1][1] == patch->firstIndex )
			runs[numRuns-1][1] += patch->indices;
		else
		{
			runs[numRuns][0] = patch->firstIndex;
			runs[numRuns++][1] = patch->indices;
		}
	}
	cz_waterCount = 0;

	if( cz_waterNoCull ) pglDisable( GL_CULL_FACE );
	GL_ResetFogColor();
	glCZWaterDraw( cz_waterVerts, cz_waterIndex, runs, numRuns, values );
	if( cz_waterNoCull ) pglEnable( GL_CULL_FACE );
	GL_SetupFogColorForSurfaces();
}

// Patches in the areas that can be seen from here, worked out when the camera changes area.
static void CZWater_MarkVisible( void )
{
	int	i, side;

	if( cz_waterLeaf[0] == r_viewleaf && cz_waterLeaf[1] == r_viewleaf2 ) return;
	cz_waterLeaf[0] = r_viewleaf;
	cz_waterLeaf[1] = r_viewleaf2;
	for( i = 0; i < cz_numWater; i++ ) cz_water[i].visible = !r_viewleaf || !cl.worldmodel->visdata;
	for( side = 0; side < 2; side++ )
	{
		const byte	*vis;

		if( !cz_waterLeaf[side] || !cl.worldmodel->visdata || ( side && cz_waterLeaf[1] == cz_waterLeaf[0] )) continue;
		vis = Mod_LeafPVS( (mleaf_t *)cz_waterLeaf[side], cl.worldmodel );
		for( i = 0; i < cz_numWater; i++ )
		{
			vec3_t	mins, maxs;

			if( cz_water[i].visible ) continue;
			VectorCopy( cz_water[i].mins, mins );
			VectorCopy( cz_water[i].maxs, maxs );
			mins[0] -= 8.0f; mins[1] -= 8.0f; mins[2] -= 8.0f;
			maxs[0] += 8.0f; maxs[1] += 8.0f; maxs[2] += 64.0f;
			cz_water[i].visible = Mod_BoxVisible( mins, maxs, vis );
		}
	}
}

// False means the caller has to draw the surface itself.
static qboolean CZWater_Add( const msurface_t *surf )
{
	const int		number = surf - cl.worldmodel->surfaces;
	const cl_entity_t	*e = RI.currententity;
	const qboolean	noCull = ( surf->flags & SURF_NOCULL ) != 0;
	const qboolean	moved = !VectorIsNull( e->origin ), turned = !VectorIsNull( e->angles );
	int		low = 0, high = cz_numWater;

	if( !cz_numWater || !cz_waterCvar->integer || RI.params || RI.drawOrtho || glState.activeTMU != 0 || r_novis->integer )
		return false;
	while( low < high )
	{
		const int	middle = ( low + high ) >> 1;

		if( cz_water[middle].surface < number ) low = middle + 1;
		else high = middle;
	}
	if( low == cz_numWater || cz_water[low].surface != number ) return false;

	CZWater_MarkVisible();
	if( cz_waterCount && noCull != cz_waterNoCull ) CZWater_Flush();
	cz_waterNoCull = noCull;
	for( ; low < cz_numWater && cz_water[low].surface == number; low++ )
	{
		const czwaterpatch_t	*patch = &cz_water[low];

		if( !moved && !turned && !patch->visible ) continue;
		if( !turned )
		{
			vec3_t	mins, maxs;

			VectorAdd( patch->mins, e->origin, mins );
			VectorAdd( patch->maxs, e->origin, maxs );
			// The waves reach from 0 to 1.8 times 16 units, times their height.
			if( RI.currentWaveHeight > 0.0f ) maxs[2] += RI.currentWaveHeight;
			else mins[2] += RI.currentWaveHeight;
			if( R_CullBox( mins, maxs, RI.clipFlags )) continue;
		}
		if( cz_waterCount == CZ_WATER_PATCHES ) CZWater_Flush();
		cz_waterList[cz_waterCount++] = patch;
	}
	return true;
}
