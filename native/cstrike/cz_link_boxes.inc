/* Bounding boxes of everything in the solid lists, one cache line each. A trace or a
   player move used to read four or five lines of every door, window and prop near it
   only to find that most are out of reach. Same lists in the same order as the engine's. */
typedef struct
{
	vec3_t	mins, maxs;
	short	next, prev;	// numbers of entities, then of area nodes; -1: not linked
	int	pad;
} czlinkbox_t;

static czlinkbox_t	*cz_boxes;
static int	cz_boxEnts;

#define CZ_BOX_NODE( node )	( cz_boxEnts + (int)(( node ) - sv_areanodes ))

static void CZBox_Clear( void )
{
	static byte	*memory;
	int		i;

	if( cz_boxEnts != GI->max_edicts )
	{
		if( memory ) Mem_Free( memory );
		cz_boxEnts = GI->max_edicts;
		memory = Mem_Alloc( host.mempool, ( cz_boxEnts + AREA_NODES + 1 ) * sizeof( czlinkbox_t ));
		cz_boxes = (czlinkbox_t *)(((size_t)memory + 31 ) & ~31 );
	}
	for( i = 0; i < cz_boxEnts; i++ ) cz_boxes[i].next = cz_boxes[i].prev = -1;
	for( ; i < cz_boxEnts + AREA_NODES; i++ ) cz_boxes[i].next = cz_boxes[i].prev = i;
}

static void CZBox_Unlink( edict_t *ent )
{
	czlinkbox_t	*box = cz_boxes + ( ent - svgame.edicts );

	if( box->next < 0 ) return;
	cz_boxes[box->next].prev = box->prev;
	cz_boxes[box->prev].next = box->next;
	box->next = box->prev = -1;
}

static void CZBox_Link( edict_t *ent, areanode_t *node )
{
	const int		n = ent - svgame.edicts, head = CZ_BOX_NODE( node );
	czlinkbox_t	*box = cz_boxes + n;

	VectorCopy( ent->v.absmin, box->mins );
	VectorCopy( ent->v.absmax, box->maxs );
	box->next = head;
	box->prev = cz_boxes[head].prev;
	cz_boxes[box->prev].next = n;
	cz_boxes[head].prev = n;
}

/* The next entity whose box touches the area, from entry *at on. NULL at the end of the node's list. */
edict_t *CZBox_Next( int *at, const float *mins, const float *maxs )
{
	int	n = *at;

	while( n < cz_boxEnts )
	{
		const czlinkbox_t	*box = cz_boxes + n;

		*at = box->next;
		// Players are tested where they are shown to the mover, by the caller.
		if(( n && n <= svgame.globals->maxClients ) || BoundsIntersect( mins, maxs, box->mins, box->maxs ))
			return svgame.edicts + n;
		n = *at;
	}
	return NULL;
}

int CZBox_First( const areanode_t *node )
{
	return cz_boxes[CZ_BOX_NODE( node )].next;
}

/* A line that passes beside an unturned door or window cannot hit it. */
static qboolean CZBox_LineMisses( const float *start, const float *end, const edict_t *ent )
{
	float	half[3], mid[3], d[3], a[3];
	int	i;

	for( i = 0; i < 3; i++ )
	{
		half[i] = ( ent->v.absmax[i] - ent->v.absmin[i] ) * 0.5f + 1.0f;
		d[i] = ( end[i] - start[i] ) * 0.5f;
		mid[i] = start[i] + d[i] - ( ent->v.absmax[i] + ent->v.absmin[i] ) * 0.5f;
		a[i] = fabsf( d[i] );
		if( fabsf( mid[i] ) > half[i] + a[i] ) return true;
	}
	if( fabsf( mid[1] * d[2] - mid[2] * d[1] ) > half[1] * a[2] + half[2] * a[1] ) return true;
	if( fabsf( mid[2] * d[0] - mid[0] * d[2] ) > half[2] * a[0] + half[0] * a[2] ) return true;
	return fabsf( mid[0] * d[1] - mid[1] * d[0] ) > half[0] * a[1] + half[1] * a[0];
}
