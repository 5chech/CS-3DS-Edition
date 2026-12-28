/* While the menu is idle, brings in what every map needs: the players, weapons and common
   sounds. They stay loaded for the whole session anyway, so this only moves the work. Included
   by common/model.c. */
static const char *const preNames[] = {
#include "cz_preload_files.inc"
};
// how many files may be read before they are loaded; the space they wait in is the real limit
enum { PRE_COUNT = sizeof(preNames) / sizeof(preNames[0]), PRE_AHEAD = 32 };

extern int CZPre_Ask( const char *name, const char *path, unsigned offset, unsigned length, int isList, int gamedir );
extern int CZPre_Ready( const char *name, int isList );
extern void *CZPre_Take( const char *name, int isList, int gamedironly, unsigned *length );
extern void CZPre_End( void );
extern void CZPre_Space( unsigned bytes );
extern void CZPre_Done( const void *data );
extern int FS_CZLocate( const char *name, char *path, unsigned *offset, unsigned *length, int *gamedir, qboolean ask );
extern int FS_CZOpenWad( void );
extern void S_CZPreload( const char *name );
extern int CZDiag_UsesLooseSteamData( void );
extern int CZUI_Moving( void );
extern int Host_CZDecals( void );

static int preNext, preUse, preLoaded, preOver, preTries;

// The first slot belongs to the map.
static void Mod_CZPreload( const char *name )
{
	if( !cm_nummodels ) cm_nummodels = 1;
	Q_strncpy( cm_models[0].name, "-", sizeof( cm_models[0].name ));
	Mod_ForName( name, false );
	cm_models[0].name[0] = '\0';
}

void CZPreload_Stop( void )
{
	if( preOver ) return;
	preOver = true;
	CZDiag_Log( "phase=menu_preload files=%d of=%d", preLoaded, (int)PRE_COUNT );
	CZPre_End();
}

// Once per frame of the menu. quiet: seconds since the last touch or button.
// Reading goes on at full speed on its own thread. Loading what was read happens here and holds
// the game up while it does, so it gives way to the screen: nothing while something slides, only
// sounds while the update check wants the processor, and no players while a bar counts down.
void CZPreload_Frame( double quiet )
{
	const double	started = Sys_DoubleTime();
	char		path[MAX_SYSPATH];
	unsigned		offset, length;
	int		gamedir;
	int		moving;
	double		budget;
	qboolean		opened;

	if( preOver ) return;
	if( !CZDiag_UsesLooseSteamData() || cm_models[0].name[0] )
	{
		CZPreload_Stop();
		return;
	}
	// the largest player takes 2.4 MB: one to load while the next is read
	if( !preNext ) CZPre_Space( 5 * 1024 * 1024 );
	moving = CZUI_Moving();
	// the texture packs first, one a frame: every map looks into each of them
	opened = !moving && quiet > 0.5 && ( FS_CZOpenWad() || Host_CZDecals( ));
	// The menu stands still until something is touched: use most of the frame. It took 25 seconds
	// for everything at one file a frame, and a map started before that had to read the rest.
	budget = !moving && quiet > 1.0 ? 0.024 : 0.006;
	while( !opened && preUse < preNext )
	{
		const char	*name = preNames[preUse];
		const int		ready = CZPre_Ready( name, false );
		const qboolean	sound = !Q_strncmp( name, "sound/", 6 );

		if( ready == 1 ) break;
		if( ready == 2 )
		{
			// a player model takes long enough to be felt under a finger
			if( quiet < ( sound ? 0.1 : 0.5 )) break;
			if( moving == 3 || ( !sound && ( moving == 2 ||
				( moving == 1 && !Q_strncmp( name, "models/player/", 14 ))))) break;
			if( sound ) S_CZPreload( name + 6 );
			else Mod_CZPreload( name );
			preLoaded++;
		}
		void	*rest = CZPre_Take( name, false, false, &length );
		if( rest ) CZPre_Done( rest );	// it was loaded already
		preUse++;
		if( Sys_DoubleTime() - started > budget ) break;
	}
	while( preNext < PRE_COUNT && preNext - preUse < PRE_AHEAD && Sys_DoubleTime() - started < budget + 0.002 )
	{
		const int	where = FS_CZLocate( preNames[preNext], path, &offset, &length, &gamedir, true );

		// The folder is being listed. One that cannot be listed must not hold up the rest.
		if( where < 0 && ++preTries < 600 ) break;
		if( where > 0 && !CZPre_Ask( preNames[preNext], path, offset, length, false, gamedir )) break;
		preTries = 0;
		preNext++;
	}
	if( preUse == PRE_COUNT && !opened && quiet > 0.5 && !moving ) CZPreload_Stop();
}

// A file that this map will need soon.
void CZPreload_Hint( const char *name )
{
	char		path[MAX_SYSPATH];
	unsigned		offset, length;
	int		gamedir;

	if( CZDiag_UsesLooseSteamData() && FS_CZLocate( name, path, &offset, &length, &gamedir, false ) > 0 )
		CZPre_Ask( name, path, offset, length, false, gamedir );
}
