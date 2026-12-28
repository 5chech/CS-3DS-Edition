/* Stereoscopic 3D: where things stand in depth. picaGL draws the second eye by itself
   (cz_present.inc), so the scene costs the processor nothing extra.

   Each eye sees something at distance d moved by  strength * (1 - plane / d). What is nearer
   than `plane` comes out of the screen. Texts of the HUD lie on the screen, the crosshair at
   the distance it points at, or aiming would show it twice. */
extern void pglStereo( int on, float strength );
extern void pglStereoPlace( float far, float near );
extern float CZCS_StereoSlider( void );

// Coming out of the screen strains the eyes far sooner than going into it. Up to this strength
// everything grows with the slider; beyond it only what lies behind the screen does.
#define CZ_STEREO_NEAR 0.04f

static convar_t	*cz_stereoDepth, *cz_stereoFocus, *cz_stereoGun;
static float	cz_stereoStrength, cz_stereoPlane = 48.0f, cz_stereoAim = 1.0f / 256.0f;
static qboolean	cz_stereoReady;	// a view of this map has been drawn
static double	cz_stereoTime;
static float	cz_stereoNearest = 4096.0f;	// what is right before the eyes, see CZStereo_LookNear

// How far ahead of the camera the line to `end` is blocked, as a part of its length.
static float CZStereo_Clear( vec3_t end )
{
	pmtrace_t	tr = CL_TraceLine( RI.vieworg, end, PM_STUDIO_BOX|PM_GLASS_IGNORE );

	// Watching through the eyes of another player starts inside of them.
	if( tr.startsolid || tr.allsolid ) tr = CL_TraceLine( RI.vieworg, end, PM_WORLD_ONLY );
	return tr.startsolid || tr.allsolid ? 1.0f : tr.fraction;
}

// How near a box in view is to the eyes.
static float CZStereo_BoxDistance( const vec3_t mins, const vec3_t maxs )
{
	float	ahead = 0.0f, sum = 0.0f;
	int	i;

	for( i = 0; i < 3; i++ )
	{
		const float a = mins[i] - RI.vieworg[i], b = maxs[i] - RI.vieworg[i];
		const float d = a > 0.0f ? a : b < 0.0f ? b : 0.0f;

		ahead += RI.vforward[i] * ( RI.vforward[i] > 0.0f ? b : a );
		sum += d * d;
	}
	return ahead < 4.0f ? 4096.0f : sqrt( sum );	// behind the eyes
}

// The lines of sight in CZStereo_Aim miss players at their sides, and scenery one can walk
// through, like bushes. Run after the scene is drawn, for the next frame.
static void CZStereo_LookNear( void )
{
	float	nearest = 4096.0f;
	int	list, i, k;

	if( cz_stereoStrength <= 0.0f || !RI.drawWorld ) return;
	for( list = 0; list < 2; list++ )
	{
		cl_entity_t	**entities = list ? tr.trans_entities : tr.solid_entities;
		const int	count = list ? tr.num_trans_entities : tr.num_solid_entities;

		for( i = 0; i < count; i++ )
		{
			const cl_entity_t	*e = entities[i];
			const model_t	*mod = e->model;
			vec3_t		mins, maxs;

			if( !mod ) continue;
			if( e->player )
			{
				VectorSet( mins, e->origin[0] - 14.0f, e->origin[1] - 14.0f, e->origin[2] - 36.0f );
				VectorSet( maxs, e->origin[0] + 14.0f, e->origin[1] + 14.0f, e->origin[2] + 36.0f );
				nearest = min( nearest, CZStereo_BoxDistance( mins, maxs ));
				continue;
			}
			if( mod->type != mod_brush || e->curstate.solid != SOLID_NOT || !VectorIsNull( e->angles )) continue;
			VectorAdd( e->origin, mod->mins, mins );
			VectorAdd( e->origin, mod->maxs, maxs );
			if( CZStereo_BoxDistance( mins, maxs ) > 48.0f ) continue;

			// Many bushes can be one object, so ask each of its faces.
			for( k = 0; k < mod->nummodelsurfaces; k++ )
			{
				msurface_t		*surf = &mod->surfaces[mod->firstmodelsurface + k];
				const mextrasurf_t	*info = SURF_INFO( surf, mod );

				VectorAdd( e->origin, info->mins, mins );
				VectorAdd( e->origin, info->maxs, maxs );
				nearest = min( nearest, CZStereo_BoxDistance( mins, maxs ));
			}
		}
	}
	cz_stereoNearest = nearest;
}

// What the crosshair points at, and where the screen lies: not behind something near, which
// would stand far out of it. The view is the one of the frame before.
static void CZStereo_Aim( float step )
{
	static float	beside[2] = { 256.0f, 256.0f };
	static int	side;
	const float	edge = 230.0f * tan( RI.refdef.fov_x * ( M_PI / 360.0f ));
	vec3_t		end;
	float		dist, plane;

	VectorMA( RI.vieworg, 4096.0f, RI.vforward, end );
	dist = max( 16.0f, CZStereo_Clear( end ) * 4096.0f );
	cz_stereoAim += ( 1.0f / dist - cz_stereoAim ) * min( 1.0f, step * 14.0f );

	// The left and the right edge of the picture take turns.
	side ^= 1;
	VectorMA( RI.vieworg, 256.0f, RI.vforward, end );
	VectorMA( end, side ? edge : -edge, RI.vright, end );
	beside[side] = CZStereo_Clear( end ) * 256.0f;

	plane = min( dist * 0.75f, min( beside[0], beside[1] ) * ( 1.0f + min( 0.75f, CZ_STEREO_NEAR / cz_stereoStrength )));
	plane = min( plane, cz_stereoNearest * 1.3f );
	plane = bound( 20.0f, plane, max( 20.0f, cz_stereoFocus->value ));
	cz_stereoPlane += ( plane - cz_stereoPlane ) * min( 1.0f, step * ( cz_stereoNearest < cz_stereoPlane ? 8.0f : 4.0f ));
}

static void CZStereo_BeginFrame( void )
{
	const float	step = bound( 0.0f, host.realtime - cz_stereoTime, 0.1f );
	const float	slider = cls.state == ca_active && cl.video_prepped ? CZCS_StereoSlider() : 0.0f;
	float	want, close;

	cz_stereoTime = host.realtime;
	if( !cz_stereoDepth )
	{
		cz_stereoDepth = Cvar_Get( "cz_stereo_depth", "0.075", 0, "3D: how far the horizon moves per eye with the slider up, half a screen is 1" );
		cz_stereoFocus = Cvar_Get( "cz_stereo_focus", "48", 0, "3D: distance that lies on the screen" );
		cz_stereoGun = Cvar_Get( "cz_stereo_gun", "12", 0, "3D: the part of the weapon that lies on the screen" );
	}
	if( slider <= 0.0f )
	{
		cz_stereoStrength = 0.0f;
		cz_stereoNearest = 4096.0f;
		cz_stereoReady = false;
		pglStereo( 0, 0.0f );
		return;
	}
	// A scope is one eye on a flat picture, and its lines have to be exact.
	// The lower part of the slider is gentle, the upper part goes much further.
	want = slider * ( CZ_STEREO_NEAR + ( cz_stereoDepth->value - CZ_STEREO_NEAR ) * slider * slider );
	want *= bound( 0.0f, ( cl.scr_fov - 40.0f ) * 0.1f, 1.0f );
	// Something right before the eyes would stand so far out of the screen that the eyes see it
	// twice: less depth for as long as it is there.
	close = max( 4.0f, cz_stereoNearest );
	if( close < cz_stereoPlane ) want = min( want, CZ_STEREO_NEAR / ( cz_stereoPlane / close - 1.0f ));
	cz_stereoStrength += bound( step * -0.5f, want - cz_stereoStrength, step * 0.12f );
	if( cz_stereoStrength < 0.0005f && want <= 0.0f ) cz_stereoStrength = 0.0f;
	if( cz_stereoReady && cl.worldmodel && cz_stereoStrength > 0.0f ) CZStereo_Aim( step );
	pglStereo( 1, cz_stereoStrength );
	pglStereoPlace( 1.0f, -cz_stereoPlane );
}

// Both eyes together see a little more at the sides than one.
static void CZStereo_WidenFrustum( float *fov, float *outward )
{
	const float	side = tan( *fov * ( M_PI / 360.0f ));

	*outward = 0.0f;
	if( cz_stereoStrength <= 0.0f ) return;
	*fov = atan( side * ( 1.0f + cz_stereoStrength )) * ( 360.0f / M_PI );
	*outward = cz_stereoStrength * cz_stereoPlane * side * cos( *fov * ( M_PI / 360.0f ));
}

// The weapon in hand, and the flash at its muzzle. It keeps the depth of the lower strength:
// more would put its near end right before the eyes.
void CZStereo_Weapon( int on )
{
	const float	part = min( 1.0f, CZ_STEREO_NEAR / max( cz_stereoStrength, 0.001f ));

	if( on ) pglStereoPlace( part, -part * cz_stereoGun->value );
	else pglStereoPlace( 1.0f, -cz_stereoPlane );
}
int CZStereo_Active( void ) { return cz_stereoStrength > 0.0f; }

void CZStereo_Hud( int on )
{
	if( on ) pglStereoPlace( 0.0f, 0.0f );
	else pglStereoPlace( 1.0f, -cz_stereoPlane );
}

void CZStereo_Crosshair( int on )
{
	pglStereoPlace( 0.0f, on ? 1.0f - cz_stereoPlane * cz_stereoAim : 0.0f );
}
