/* Blood, sparks and dust in a firefight are hundreds of sprites with about ten
   textures. Neighbours in the drawing order wait here and go out together, one
   draw per texture. Three kinds, drawn in this order:
   0  lit and solid (they write depth, so their order does not matter)
   1  the same, fading out
   2  additive (light only adds up, in any order) */
extern void *glCZMeshReserve(int bytes);
extern void glCZMeshDraw(const void *vertices, const unsigned short *indices, int count);
void CZ_LightForPoint( const vec3_t point, color24 *light, qboolean invLight, float radius );
void CZStudio_DrawProps( void );

#define CZ_SPRITES	512
#define CZ_SPRITE_GROUPS	64

typedef struct
{
	const mspriteframe_t	*frame;
	vec3_t	origin, right, up;	// axes include the scale
	uint	color;
	short	next;
} czsprite_t;

static czsprite_t	cz_sprites[CZ_SPRITES];
static struct { int texture, kind; short first, count; } cz_spriteGroups[CZ_SPRITE_GROUPS];
static int	cz_numSprites, cz_numSpriteGroups;

static void CZSprite_DrawKind( int kind )
{
	int	i, j, n;

	for( i = 0; i < cz_numSpriteGroups; i++ )
	{
		const int		count = cz_spriteGroups[i].count;
		struct { float pos[3]; uint color; float uv[2]; } *out;
		unsigned short	*index;

		if( cz_spriteGroups[i].kind != kind ) continue;
		GL_Bind( XASH_TEXTURE0, cz_spriteGroups[i].texture );
		out = glCZMeshReserve( count * ( 4 * sizeof( *out ) + 6 * sizeof( *index )));
		if( !out ) continue;
		index = (unsigned short *)( out + count * 4 );
		for( j = cz_spriteGroups[i].first, n = 0; j >= 0; j = cz_sprites[j].next, n++ )
		{
			const czsprite_t	*s = &cz_sprites[j];
			int		k, axis;

			for( k = 0; k < 4; k++, out++ )
			{
				const float	x = k < 2 ? s->frame->left : s->frame->right;
				const float	y = k == 1 || k == 2 ? s->frame->up : s->frame->down;

				for( axis = 0; axis < 3; axis++ )
					out->pos[axis] = s->origin[axis] + s->right[axis] * x + s->up[axis] * y;
				out->color = s->color;
				out->uv[0] = k < 2 ? 0.0f : 1.0f;
				out->uv[1] = k == 1 || k == 2 ? 0.0f : 1.0f;
			}
			index[n*6+0] = n * 4; index[n*6+1] = n * 4 + 1; index[n*6+2] = n * 4 + 2;
			index[n*6+3] = n * 4; index[n*6+4] = n * 4 + 2; index[n*6+5] = n * 4 + 3;
		}
		glCZMeshDraw( out - count * 4, index, count * 6 );
	}
}

// Everything that waits, debris included.
void CZSprite_Flush( void )
{
	qboolean	used[3] = { false, false, false };
	int	i;

	if( !cz_numSprites )
	{
		CZStudio_DrawProps();
		return;
	}
	for( i = 0; i < cz_numSpriteGroups; i++ ) used[cz_spriteGroups[i].kind] = true;

	for( i = 0; i < 3; i++ )
	{
		if( i == 2 ) CZStudio_DrawProps();
		if( !used[i] ) continue;
		GL_Cull( GL_NONE );
		pglTexEnvi( GL_TEXTURE_ENV, GL_TEXTURE_ENV_MODE, GL_MODULATE );
		pglEnable( GL_BLEND );
		pglBlendFunc( GL_SRC_ALPHA, i == 2 ? GL_ONE : GL_ONE_MINUS_SRC_ALPHA );
		if( i == 2 ) pglDisable( GL_ALPHA_TEST );
		else
		{
			pglEnable( GL_ALPHA_TEST );
			if( i == 0 ) pglAlphaFunc( GL_GEQUAL, 0.5f );
			else pglAlphaFunc( GL_GREATER, 0.0f );
		}
		pglDepthMask( i == 0 ? GL_TRUE : GL_FALSE );
		CZSprite_DrawKind( i );
		pglDepthMask( GL_FALSE );
		pglDisable( GL_ALPHA_TEST );
		pglDisable( GL_BLEND );
		pglTexEnvi( GL_TEXTURE_ENV, GL_TEXTURE_ENV_MODE, GL_REPLACE );
		pglColor4ub( 255, 255, 255, 255 );
		GL_Cull( GL_FRONT );
	}
	cz_numSprites = cz_numSpriteGroups = 0;
}

static void CZSprite_Queue( const mspriteframe_t *frame, int kind, const vec3_t origin, const vec3_t right, const vec3_t up, const float *color, float alpha )
{
	czsprite_t	*s = &cz_sprites[cz_numSprites];
	int	i;

	for( i = 0; i < cz_numSpriteGroups; i++ )
		if( cz_spriteGroups[i].texture == frame->gl_texturenum && cz_spriteGroups[i].kind == kind ) break;
	if( i == cz_numSpriteGroups )
	{
		cz_numSpriteGroups++;
		cz_spriteGroups[i].texture = frame->gl_texturenum;
		cz_spriteGroups[i].kind = kind;
		cz_spriteGroups[i].first = -1;
		cz_spriteGroups[i].count = 0;
	}
	s->frame = frame;
	VectorCopy( origin, s->origin );
	VectorCopy( right, s->right );
	VectorCopy( up, s->up );
	s->color = (uint)( color[0] * 255.0f ) | (uint)( color[1] * 255.0f ) << 8 | (uint)( color[2] * 255.0f ) << 16 |
		(uint)bound( 0.0f, alpha * 255.0f, 255.0f ) << 24;
	s->next = cz_spriteGroups[i].first;
	cz_spriteGroups[i].first = cz_numSprites++;
	cz_spriteGroups[i].count++;
}

// False when the sprite has to be drawn the usual way.
int CZSprite_Add( cl_entity_t *e )
{
	const entity_state_t	*state = &e->curstate;
	const msprite_t	*sprite = e->model->cache.data;
	mspriteframe_t	*frame, *old;
	vec3_t		origin, right, up, color;
	float		scale = state->scale, lerp, alpha;
	int		i, kind, amount = state->renderamt;

	if( !sprite || !glState.drawTrans || RI.params || RI.fogCustom ) return false;
	if( sprite->type != SPR_FWD_PARALLEL && sprite->type != SPR_FWD_PARALLEL_ORIENTED ) return false;
	if( state->rendermode == kRenderTransAdd ) kind = 2;
	else if( state->rendermode == kRenderTransTexture && sprite->texFormat == SPR_ALPHTEST )
		kind = R_SpriteHasLightmap( e, sprite->texFormat ) ? 0 : 1;
	else return false;

	VectorCopy( e->origin, origin );
	if( state->aiment > 0 && state->movetype == MOVETYPE_FOLLOW )
	{
		cl_entity_t	*parent = CL_GetEntityByIndex( state->aiment );

		if( parent && parent->model )
		{
			if( parent->model->type == mod_studio && state->body > 0 )
				VectorCopy( parent->attachment[bound( 1, state->body, MAXSTUDIOATTACHMENTS ) - 1], origin );
			else VectorCopy( parent->origin, origin );
		}
	}
	if( R_CullSpriteModel( e, origin )) return true;
	if( cz_numSprites + 2 > CZ_SPRITES || cz_numSpriteGroups + 2 > CZ_SPRITE_GROUPS ) CZSprite_Flush();
	r_stats.c_sprite_models_drawn++;

	color[0] = state->rendercolor.r * ( 1.0f / 255.0f );
	color[1] = state->rendercolor.g * ( 1.0f / 255.0f );
	color[2] = state->rendercolor.b * ( 1.0f / 255.0f );
	if( kind == 0 )
	{
		color24	light;

		CZ_LightForPoint( origin, &light, ( state->effects & EF_INVLIGHT ) ? true : false, sprite_radius );
		color[0] *= light.r * ( 1.0f / 255.0f );
		color[1] *= light.g * ( 1.0f / 255.0f );
		color[2] *= light.b * ( 1.0f / 255.0f );
	}
	lerp = bound( 0.0f, R_GetSpriteFrameInterpolant( e, &old, &frame ), 1.0f );

	if( e->angles[ROLL] != 0.0f || sprite->type == SPR_FWD_PARALLEL_ORIENTED )
	{
		float	sr, cr;

		SinCos( e->angles[ROLL] * ( M_PI2 / 360.0f ), &sr, &cr );
		for( i = 0; i < 3; i++ )
		{
			right[i] = ( RI.vright[i] * cr + RI.vup[i] * sr ) * scale;
			up[i] = ( RI.vright[i] * -sr + RI.vup[i] * cr ) * scale;
		}
	}
	else
	{
		VectorScale( RI.vright, scale, right );
		VectorScale( RI.vup, scale, up );
	}

	alpha = amount * ( 1.0f / 255.0f );
	if( old == frame ) lerp = 1.0f;
	else if( lerp < 1.0f ) CZSprite_Queue( old, kind, origin, right, up, color, alpha * ( 1.0f - lerp ));
	if( lerp > 0.0f ) CZSprite_Queue( frame, kind, origin, right, up, color, alpha * lerp );
	return true;
}
