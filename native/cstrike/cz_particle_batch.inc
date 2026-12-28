/* Sparks and particles were sent to the GPU one square at a time. They all use
   one texture, so the squares collect in the GPU's buffer and go out together.
   While a batch is open nothing else may draw: call CZ_FlushQuads first. */
extern void *glCZMeshReserve(int bytes);
extern void glCZMeshTrim(const void *end);
extern const unsigned short *glCZQuadIndex(void);	// two triangles for each four corners
extern void glCZMeshDraw(const void *vertices, const unsigned short *indices, int count);

#define CZ_QUADS 256	// up to CZ_PICTURES in picaGL

typedef struct { float pos[3]; uint color; float uv[2]; } czquadvert_t;

static czquadvert_t	*cz_quadVerts;
static int	cz_numQuads, cz_quadTexture;
static qboolean	cz_quadBatch;

static void CZ_FlushQuads( void )
{
	const int	count = cz_numQuads;

	if( !count ) return;
	cz_numQuads = 0;
	glCZMeshTrim( cz_quadVerts + count * 4 );
	GL_SetRenderMode( kRenderTransTexture );
	GL_Bind( XASH_TEXTURE0, cz_quadTexture );
	glCZMeshDraw( cz_quadVerts, glCZQuadIndex(), count * 6 );
}

static czquadvert_t *CZ_AddQuad( int texture, const byte *color, int alpha )
{
	czquadvert_t	*out;
	int		i;

	if( cz_numQuads && ( cz_numQuads == CZ_QUADS || texture != cz_quadTexture )) CZ_FlushQuads();
	if( !cz_numQuads )
	{
		if( !glCZQuadIndex() || !( cz_quadVerts = glCZMeshReserve( CZ_QUADS * 4 * sizeof( *out )))) return NULL;
		cz_quadTexture = texture;
	}
	out = cz_quadVerts + cz_numQuads * 4;
	for( i = 0; i < 4; i++ )
		out[i].color = color[0] | color[1] << 8 | color[2] << 16 | (uint)bound( 0, alpha, 255 ) << 24;
	return out;
}

static void CZ_EndQuad( void )
{
	cz_numQuads++;
	if( !cz_quadBatch ) CZ_FlushQuads();
}

// True when a line, or a point, lies wholly outside one side of the picture.
static qboolean CZ_OutOfView( const float *a, const float *b, float margin )
{
	int	i;

	for( i = 0; i < 4; i++ )
	{
		const float	*n = RI.frustum[i].normal;
		const float	limit = RI.frustum[i].dist - margin;

		if( DotProduct( a, n ) < limit && ( a == b || DotProduct( b, n ) < limit )) return true;
	}
	return false;
}
