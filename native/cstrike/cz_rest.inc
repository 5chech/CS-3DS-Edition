/* Most objects of a map never do anything: windows, plants, lamps, places where sounds play.
   Piranesi has 500. Each was read four times a frame, several cache lines at a time. What a full
   look at an object found is kept here until something happens to it: it is linked, freed, made or
   removed. One in sixteen gets a full look anyway, so what goes past all that waits 15 frames at most. */
#define CZ_REST_ENTS	2048
#define CZ_REST_FREE	255
#define CZ_VIEW_BYTES	1024

byte		cz_rest[CZ_REST_ENTS];	// movetype + 1: nothing to move or think; CZ_REST_FREE: no object
static uint	cz_unseen[MAX_CLIENTS][CZ_REST_ENTS / 32];	// not in sight of this player
static byte	cz_seenFrom[MAX_CLIENTS][CZ_VIEW_BYTES];	// the leaves in sight for which that holds
static byte	cz_viewKnown[MAX_CLIENTS], cz_viewTurn[MAX_CLIENTS];
static int	cz_views;
static uint	cz_flashed[CZ_REST_ENTS / 32];	// has a muzzle flash to put out
static qboolean	cz_flashesKnown;

static void CZRest_Clear( void )
{
	Q_memset( cz_rest, 0, sizeof( cz_rest ));
	Q_memset( cz_viewKnown, 0, sizeof( cz_viewKnown ));
	cz_views = 0;
	cz_flashesKnown = false;
}

// Something happened to it. The game calls this too.
void CZRest_Wake( const edict_t *ent )
{
	const uint	n = ent - svgame.edicts;
	int		i;

	if( n >= CZ_REST_ENTS ) return;
	cz_rest[n] = 0;
	for( i = 0; i < cz_views; i++ ) cz_unseen[i][n >> 5] &= ~( 1U << ( n & 31 ));
}

// After its turn: would the next ones do anything?
void CZRest_Look( const edict_t *ent, uint n )
{
	if( n >= CZ_REST_ENTS ) return;
	cz_rest[n] = 0;
	if( ent->free ) cz_rest[n] = CZ_REST_FREE;
	else if( ent->v.nextthink <= 0.0f && ( ent->v.movetype == MOVETYPE_NONE || ent->v.movetype == MOVETYPE_PUSH ) &&
		!( ent->v.flags & ( FL_KILLME|FL_ONGROUND|FL_BASEVELOCITY|FL_ALWAYSTHINK )) && VectorIsNull( ent->v.basevelocity ))
		cz_rest[n] = ent->v.movetype + 1;
}

qboolean CZRest_Resting( const edict_t *ent, uint n )
{
	static byte	turn;

	if( !n ) turn++;
	if( n >= CZ_REST_ENTS || !cz_rest[n] || !(( n + turn ) & 15 )) return false;
	if( cz_rest[n] == CZ_REST_FREE ) return true;
	return ent->v.nextthink <= 0.0f && ent->v.movetype == cz_rest[n] - 1;	// one cache line
}

// The objects that this player cannot see from these leaves, as far as known. NULL: look at all of them.
uint *CZRest_Unseen( int client, const byte *pvs )
{
	const int	bytes = ( sv.worldmodel->numleafs + 31 ) >> 3;

	cz_flashesKnown = true;
	if( !pvs || client < 0 || client >= MAX_CLIENTS || bytes > CZ_VIEW_BYTES ) return NULL;
	if( client >= cz_views ) cz_views = client + 1;
	if( !cz_viewKnown[client] || Q_memcmp( cz_seenFrom[client], pvs, bytes ))
	{
		cz_viewKnown[client] = true;
		Q_memcpy( cz_seenFrom[client], pvs, bytes );
		Q_memset( cz_unseen[client], 0, sizeof( cz_unseen[client] ));
	}
	cz_viewTurn[client]++;
	return cz_unseen[client];
}

qboolean CZRest_Skip( const uint *unseen, int client, uint n )
{
	if( n >= CZ_REST_ENTS ) return false;
	if( cz_rest[n] == CZ_REST_FREE ) return true;
	return unseen && ( unseen[n >> 5] >> ( n & 31 ) & 1 ) && (( n + cz_viewTurn[client] ) & 15 );
}

// It was looked at in full and left out, or sent.
void CZRest_Seen( uint *unseen, const edict_t *ent, uint n, byte *pvs, qboolean sent )
{
	extern int pfnCheckVisibility( const edict_t *ent, byte *pset );

	if( !unseen || n >= CZ_REST_ENTS ) return;
	unseen[n >> 5] &= ~( 1U << ( n & 31 ));
	if( sent || n <= (uint)svgame.globals->maxClients ) return;
	if( ent->v.flags & FL_CUSTOMENTITY ) return;	// a beam is in sight when its owner is
	if( ent->v.effects & ( EF_REQUEST_PHS|EF_MERGE_VISIBILITY )) return;
	if( !ent->v.modelindex || !pfnCheckVisibility( ent, pvs )) unseen[n >> 5] |= 1U << ( n & 31 );
}

void CZRest_Flash( const edict_t *ent, uint n )
{
	if(( ent->v.effects & ( EF_MUZZLEFLASH|EF_NOINTERP )) && n < CZ_REST_ENTS ) cz_flashed[n >> 5] |= 1U << ( n & 31 );
}

// Puts out the flashes of this frame. False: nobody was sent anything, so the caller goes through all.
qboolean CZRest_PutOut( void )
{
	uint	i, bits;

	if( !cz_flashesKnown || svgame.numEntities > CZ_REST_ENTS ) return false;
	cz_flashesKnown = false;
	for( i = 1; i <= (uint)svgame.globals->maxClients && i < (uint)svgame.numEntities; i++ )
		if( !svgame.edicts[i].free ) svgame.edicts[i].v.effects &= ~( EF_MUZZLEFLASH|EF_NOINTERP );
	for( i = 0; i < CZ_REST_ENTS / 32; i++ )
	{
		for( bits = cz_flashed[i]; bits; bits &= bits - 1 )
		{
			edict_t	*ent = svgame.edicts + i * 32 + __builtin_ctz( bits );

			if( !ent->free ) ent->v.effects &= ~( EF_MUZZLEFLASH|EF_NOINTERP );
		}
		cz_flashed[i] = 0;
	}
	return true;
}
