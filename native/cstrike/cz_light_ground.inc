/* Is there a brush object above or below this point? Its light comes from that object
   then. Asking used to mean a full trace against every door and window on the map. */
int	cz_solidLists;	// counts CL_SetSolidEntities

static qboolean CZ_ObjectInColumn( const float *point )
{
	static struct { float x0, y0, x1, y1; } box[MAX_PHYSENTS];
	static int	count, built = -1;
	int		i;

	if( built != cz_solidLists )
	{
		built = cz_solidLists;
		for( count = i = 0; i < clgame.pmove->numphysent; i++ )
		{
			const physent_t	*pe = &clgame.pmove->physents[i];

			if( pe->solid != SOLID_BSP || pe->info == 0 ) continue;
			if( !pe->model || !VectorIsNull( pe->angles ))
			{
				box[count].x0 = box[count].y0 = -1e9f;
				box[count].x1 = box[count].y1 = 1e9f;
			}
			else
			{
				box[count].x0 = pe->origin[0] + pe->model->mins[0] - 2.0f;
				box[count].y0 = pe->origin[1] + pe->model->mins[1] - 2.0f;
				box[count].x1 = pe->origin[0] + pe->model->maxs[0] + 2.0f;
				box[count].y1 = pe->origin[1] + pe->model->maxs[1] + 2.0f;
			}
			count++;
		}
	}
	for( i = 0; i < count; i++ )
		if( point[0] >= box[i].x0 && point[0] <= box[i].x1 && point[1] >= box[i].y0 && point[1] <= box[i].y1 )
			return true;
	return false;
}

int CZ_ObjectNearColumn( const float *point )
{
	return CZ_ObjectInColumn( point );
}
