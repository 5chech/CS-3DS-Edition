"""screen-hook.py <prepared tree>: throwaway. Once a second, what both screens show (and the right eye, if the
top one is in 3D) goes to sdmc:/3ds/cz3ds/shots/screen-<second>-{top,right,bottom}.raw. Also works in menus and
while loading, as long as frames are run. screens.py makes a sheet of them."""
import sys,pathlib
p=pathlib.Path(sys.argv[1])/'Xash3DS/engine/common/host.c'; s=p.read_text(encoding='latin1'); a='void Host_Frame( float time )\n{\n'
assert s.count(a)==1
s=s.replace(a,'''static void CZScreens( void )
{
	static u16 copy[400 * 240];
	static double next; static int n;
	GSPGPU_CaptureInfo info;
	int i;

	if( Sys_DoubleTime() < next ) return;
	next = Sys_DoubleTime() + 1.0;
	if( R_FAILED( GSPGPU_ImportDisplayCaptureInfo( &info ))) return;
	for( i = 0; i < 3; i++ )
	{
		static const char *const names[3] = { "top", "right", "bottom" };
		const GSPGPU_CaptureInfoEntry *e = &info.screencapture[i == 2];
		const void *from = i == 1 ? e->framebuf1_vaddr : e->framebuf0_vaddr;
		const int size = ( i == 2 ? 320 : 400 ) * 240 * 2;
		char name[96]; FILE *f;

		if( !from || ( i == 1 && !( e->format & 0x20 )) || ( e->format & 7 ) != 2 ) continue;
		GSPGPU_InvalidateDataCache( from, size );
		memcpy( copy, from, size );
		snprintf( name, sizeof( name ), "sdmc:/3ds/cz3ds/shots/screen-%03d-%s.raw", n, names[i] );
		if(( f = fopen( name, "wb" ))) { fwrite( copy, 1, size, f ); fclose( f ); }
	}
	n++;
}

'''+a+'	CZScreens();\n',1)
if '#include <3ds.h>' not in s: s='#include <3ds.h>\n'+s
p.write_text(s,encoding='latin1',newline='\n')
