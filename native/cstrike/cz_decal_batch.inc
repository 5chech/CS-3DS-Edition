/* Bullet holes and blood on one wall, grouped by texture. Each was a draw of its
   own. The caller has set up everything but the texture and its blending. */
extern void *glCZMeshReserve(int bytes);
extern void glCZMeshTrim(const void *end);
extern void glCZMeshDraw(const void *vertices, const unsigned short *indices, int count);

#define CZ_DECAL_VERTS	512

/* A mark keeps its place on the wall, so its outline is cut from the wall once.
   gl_decals.c frees the outline with the mark. */
#define CZ_KEPT_DECALS	512

typedef struct { int num; float verts[1][5]; } czdecalshape_t;

extern int	cz_keptDecals;

static const float *CZDecals_Shape( decal_t *decal, msurface_t *surf, int *num, int *step )
{
	czdecalshape_t	*shape = (czdecalshape_t *)decal->reserved[0];
	const float	*v;
	int		i, j;

	*step = 5;
	if( !shape )
	{
		v = R_DecalSetupVerts( decal, surf, decal->texture, num );
		*step = VERTEXSIZE;
		if( cz_keptDecals >= CZ_KEPT_DECALS || *num > 32 ) return v;
		shape = malloc( sizeof( *shape ) + *num * sizeof( shape->verts[0] ));
		if( !shape ) return v;
		shape->num = *num;
		for( i = 0; i < *num; i++ )
			for( j = 0; j < 5; j++ )
				shape->verts[i][j] = v[i * VERTEXSIZE + j];
		decal->reserved[0] = (int)shape;
		cz_keptDecals++;
		return v;
	}
	*num = shape->num;
	return shape->verts[0];
}

static void CZDecals_Draw( msurface_t *surf )
{
	decal_t	*list[128], *p = surf->pdecals;
	int	i, j, k;

	while( p )
	{
		int	count = 0;

		for( ; p && count < 128; p = p->pnext )
			if( p->texture ) list[count++] = p;

		for( i = 0; i < count; i++ )
		{
			struct { float pos[3]; uint color; float uv[2]; } *out = NULL;
			unsigned short	*index = NULL;
			int		texture, verts = 0, elems = 0;
			gltexture_t	*glt;

			if( !list[i] ) continue;
			texture = list[i]->texture;
			glt = R_GetTexture( texture );
			if( glt->flags & TF_HAS_ALPHA )
			{
				pglTexEnvi( GL_TEXTURE_ENV, GL_TEXTURE_ENV_MODE, glt->fogParams[3] > DECAL_TRANSPARENT_THRESHOLD ? GL_MODULATE : GL_REPLACE );
				pglBlendFunc( GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA );
			}
			else
			{
				pglTexEnvi( GL_TEXTURE_ENV, GL_TEXTURE_ENV_MODE, GL_REPLACE );
				pglBlendFunc( GL_DST_COLOR, GL_SRC_COLOR );
			}
			GL_Bind( XASH_TEXTURE0, texture );

			for( j = i; j < count; j++ )
			{
				const float	*v;
				int		num, step;

				if( !list[j] || list[j]->texture != texture ) continue;
				v = CZDecals_Shape( list[j], surf, &num, &step );
				list[j] = NULL;
				if( num < 3 || num > CZ_DECAL_VERTS ) continue;
				if( out && verts + num > CZ_DECAL_VERTS )
				{
					glCZMeshTrim( out + verts );
					glCZMeshDraw( out, index, elems );
					out = NULL;
				}
				if( !out )
				{
					index = glCZMeshReserve( CZ_DECAL_VERTS * ( sizeof( *out ) + 3 * sizeof( *index )));
					if( !index ) return;
					out = (void *)( index + CZ_DECAL_VERTS * 3 );
					verts = elems = 0;
				}
				for( k = 2; k < num; k++ )
				{
					index[elems++] = verts;
					index[elems++] = verts + k - 1;
					index[elems++] = verts + k;
				}
				for( k = 0; k < num; k++, verts++, v += step )
				{
					VectorCopy( v, out[verts].pos );
					out[verts].color = 0xffffffff;
					out[verts].uv[0] = v[3];
					out[verts].uv[1] = v[4];
				}
			}
			if( !out ) continue;
			glCZMeshTrim( out + verts );
			glCZMeshDraw( out, index, elems );
		}
	}
}
