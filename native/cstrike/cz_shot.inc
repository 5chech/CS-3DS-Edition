/* The screenshot button (D-pad up, kept at the user's request): the top screen with and without
   what is drawn over the world, both from the same frame. Included by cl_view.c. */
#include <3ds.h>
#include <sys/stat.h>

int czShotWanted;
extern void pglCZCapture( void *out );
#define CZ_SHOT_BYTES ( 400 * 240 * 3 )
static unsigned char *czShot[2];

static void CZShot_Capture( int i )
{
	if( !czShot[i] ) czShot[i] = linearAlloc( CZ_SHOT_BYTES );
	if( !czShot[i] ) return;
	pglCZCapture( czShot[i] );
	GSPGPU_InvalidateDataCache( czShot[i], CZ_SHOT_BYTES );
}

static void CZShot_Write( const char *path, const unsigned char *from )
{
	static unsigned char row[400 * 3];
	unsigned char head[54] = { 'B', 'M' };
	const unsigned int numbers[][2] = { {2, 54 + CZ_SHOT_BYTES}, {10, 54}, {14, 40}, {18, 400}, {22, 240}, {34, CZ_SHOT_BYTES} };
	FILE *f = fopen( path, "wb" );

	if( !f ) return;
	for( int i = 0; i < 6; i++ ) memcpy( head + numbers[i][0], &numbers[i][1], 4 );
	head[26] = 1; head[28] = 24;
	fwrite( head, 1, sizeof( head ), f );
	for( int y = 0; y < 240; y++ )
	{
		for( int x = 0; x < 400; x++ ) memcpy( row + x * 3, from + ( x * 240 + y ) * 3, 3 );
		fwrite( row, 1, sizeof( row ), f );
	}
	fclose( f );
}

static void CZShot_Save( void )
{
	static int number = 1;
	char path[128];

	if( !czShot[0] || !czShot[1] ) return;
	mkdir( "sdmc:/3ds/cz3ds/screenshots", 0777 );
	for( ; number < 1000; number++ )
	{
		snprintf( path, sizeof( path ), "sdmc:/3ds/cz3ds/screenshots/shot-%03d-ui.bmp", number );
		FILE *f = fopen( path, "rb" );
		if( !f ) break;
		fclose( f );
	}
	CZShot_Write( path, czShot[1] );
	snprintf( path, sizeof( path ), "sdmc:/3ds/cz3ds/screenshots/shot-%03d-clean.bmp", number );
	CZShot_Write( path, czShot[0] );
}
