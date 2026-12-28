/* The score on the top screen. A small pill while you play; it stretches while you are out, the
   round is over or the match is decided, and then shows who won each round. The host's server
   sends everything (cz_lobby.cpp), so a joined player sees the same. Included by cl_view.c. */
#include <math.h>
#include "cz_score_font.h"

#define SC_W 256
#define SC_H 128
#define SC_CLOSED_W 108
#define SC_CLOSED_H 22
#define SC_OPEN_W 224
#define SC_OPEN_H 80

enum { SC_LIVE, SC_ROUND_OVER, SC_MATCH_OVER, SC_RESTARTING };

typedef struct { float r, g, b; } ScoreColor;
static const ScoreColor scInk = { 244, 244, 244 }, scSub = { 155, 154, 144 }, scCT = { 92, 156, 230 },
	scT = { 226, 142, 52 }, scBack = { 9, 10, 11 }, scWhite = { 255, 255, 255 }, scDarkCT = { 8, 20, 40 },
	scDarkT = { 42, 20, 0 };

static struct
{
	int		server;		// cl.servercount when the last message came
	int		known;
	int		rules, ct, t, played, state, out, host, joined, seconds;
	unsigned	history;
	double		stateSince;
} score;

static struct
{
	int		open;		// where the pill is going
	float		from, k;	// 0 closed, 1 open
	double		since;
	int		shown[2], before[2];	// the numbers, and the ones they replace
	double		changed[2];
	int		slot[2];
	double		markAt;		// when the last round's mark appeared
	int		marked;
	unsigned	drawn;
	int		texture;
} pill;

static unsigned char scCanvas[SC_H][SC_W][4];


int CZMatch_Message( const char *name, int size, void *data )
{
	const unsigned char *p = data;

	if( size != 12 || !p || p[0] != 1 || p[1] > 2 ) return 0;
	const int state = p[9] & 3;
	if( !score.known || score.server != cl.servercount )
	{
		const int texture = pill.texture;
		memset( &pill, 0, sizeof( pill ));
		pill.texture = texture;
		pill.shown[0] = pill.before[0] = p[2];
		pill.shown[1] = pill.before[1] = p[3];
		pill.marked = p[4];
		score.state = -1;
	}
	if( state != score.state ) score.stateSince = Sys_DoubleTime();
	score.server = cl.servercount;
	score.known = 1;
	score.rules = p[1]; score.ct = p[2]; score.t = p[3]; score.played = p[4];
	score.history = p[5] | p[6] << 8 | p[7] << 16 | (unsigned)p[8] << 24;
	score.state = state;
	score.out = p[9] >> 2 & 1;
	score.host = p[9] >> 3 & 1;
	score.joined = p[9] >> 4 & 1;
	score.seconds = p[10] | p[11] << 8;
	return 1;
}

static int CZScore_Visible( void )
{
	return score.known && score.joined && cls.state == ca_active && score.server == cl.servercount;
}

/* For the clock and the kill list, which make room for the open pill. */
int CZScore_Expanded( void ) { return CZScore_Visible() && pill.open; }

int CZScore_IsHost( void ) { return score.host; }

/* The lower screen asks: seconds since the match was decided, or -1. */
float CZScore_MatchOver( void )
{
	if( !CZScore_Visible() || score.state != SC_MATCH_OVER ) return -1.0f;
	return (float)( Sys_DoubleTime() - score.stateSince );
}

static float ScoreClamp( double v ) { return v < 0 ? 0 : v > 1 ? 1 : (float)v; }

static void ScorePixel( int x, int y, ScoreColor c, float a )
{
	if( x < 0 || y < 0 || x >= SC_W || y >= SC_H || a <= 0.004f ) return;
	unsigned char *p = scCanvas[y][x];
	const float under = p[3] / 255.0f * ( 1.0f - a ), total = a + under;
	p[0] = (unsigned char)( ( c.r * a + p[0] * under ) / total );
	p[1] = (unsigned char)( ( c.g * a + p[1] * under ) / total );
	p[2] = (unsigned char)( ( c.b * a + p[2] * under ) / total );
	p[3] = (unsigned char)( total * 255.0f + 0.5f );
}

/* A rounded box with soft edges; edge > 0 draws only a line that wide inside it. */
static void ScoreBox( float x, float y, float w, float h, float radius, ScoreColor c, float a, float edge )
{
	if( w <= 0 || h <= 0 || a <= 0 ) return;
	if( radius > h / 2 ) radius = h / 2;
	if( radius > w / 2 ) radius = w / 2;
	for( int py = (int)y; py < y + h + 1; py++ )
		for( int px = (int)x; px < x + w + 1; px++ )
		{
			const float dx = fabsf( px + 0.5f - x - w / 2 ) - ( w / 2 - radius );
			const float dy = fabsf( py + 0.5f - y - h / 2 ) - ( h / 2 - radius );
			const float d = ( dx > 0 && dy > 0 ? sqrtf( dx * dx + dy * dy ) : dx > dy ? dx : dy ) - radius;
			float cover = ScoreClamp( 0.5f - d );
			if( edge > 0 ) cover -= ScoreClamp( 0.5f - d - edge );
			ScorePixel( px, py, c, cover * a );
		}
}

static void ScoreFont( int size, const ScoreGlyph **glyphs, const unsigned char **bits )
{
	switch( size )
	{
	case 8: *glyphs = scoreGlyphs8; *bits = scoreBits8; break;
	case 11: *glyphs = scoreGlyphs11; *bits = scoreBits11; break;
	case 14: *glyphs = scoreGlyphs14; *bits = scoreBits14; break;
	default: *glyphs = scoreGlyphs17; *bits = scoreBits17; break;
	}
}

static int ScoreWidth( int size, const char *s )
{
	const ScoreGlyph *glyphs; const unsigned char *bits;
	int width = 0;

	ScoreFont( size, &glyphs, &bits );
	for( ; *s; s++ )
		if( *s >= 32 && *s < 127 ) width += glyphs[*s - 32].advance;
	return width;
}

/* Centred on x, capitals and figures centred on y. top and bottom cut it off. */
static void ScoreText( float x, float y, int size, const char *s, ScoreColor c, float a, int top, int bottom )
{
	const ScoreGlyph *glyphs; const unsigned char *bits;
	int at = (int)floorf( x - ScoreWidth( size, s ) / 2.0f + 0.5f );

	if( a <= 0 ) return;
	ScoreFont( size, &glyphs, &bits );
	const int base = (int)floorf( y - glyphs['0' - 32].top / 2.0f + 0.5f );
	for( ; *s; s++ )
	{
		if( *s < 32 || *s >= 127 ) continue;
		const ScoreGlyph *g = &glyphs[*s - 32];
		for( int gy = 0; gy < g->h; gy++ )
		{
			const int py = base + g->top + gy;
			if( py < top || py >= bottom ) continue;
			for( int gx = 0; gx < g->w; gx++ )
				ScorePixel( at + g->left + gx, py, c, bits[g->at + gy * g->w + gx] / 255.0f * a );
		}
		at += g->advance;
	}
}

/* A score: it slides up when it changes, and runs like a slot machine back to nothing when the
   match starts again. */
static void ScoreNumber( int side, float x, float y, int size, double now )
{
	const int h = size + 3, top = (int)( y - h / 2.0f ), bottom = top + h;
	const double took = now - pill.changed[side], length = pill.slot[side] ? 1.1 : 0.42;
	char text[12];

	if( took >= length || !pill.changed[side] )
	{
		snprintf( text, sizeof( text ), "%d", pill.shown[side] );
		ScoreText( x, y, size, text, scInk, 1, 0, SC_H );
		return;
	}
	const float p = (float)( took / length );
	if( pill.slot[side] )
	{
		const int count = 12;	// figures that run past
		const float eased = 1.0f - ( 1 - p ) * ( 1 - p ) * ( 1 - p ), at = eased * count;
		for( int i = (int)at; i <= (int)at + 1 && i <= count; i++ )
		{
			const int value = i == 0 ? pill.before[side] : i == count ? pill.shown[side] : ( pill.before[side] + i ) % 10;
			const float py = y + ( i - at ) * h;
			snprintf( text, sizeof( text ), "%d", value );
			ScoreText( x, py, size, text, scInk, 1, top, bottom );
			if( p < 0.6f ) ScoreText( x, py + 3, size, text, scInk, 0.3f, top, bottom ); // the blur of speed
		}
		return;
	}
	// past the place a little, then back
	const float q = p - 1, eased = 1 + q * q * q * 2.6f + q * q * 1.6f;
	snprintf( text, sizeof( text ), "%d", pill.before[side] );
	ScoreText( x, y - eased * h, size, text, scInk, 1 - p, top - 2, bottom );
	snprintf( text, sizeof( text ), "%d", pill.shown[side] );
	ScoreText( x, y + ( 1 - eased ) * h, size, text, scInk, ScoreClamp( p * 2 ), top, bottom + 2 );
}

static void ScoreMarkPlace( int i, int count, float cx, float *x )
{
	const int half = score.rules == 1 ? 4 : 0;
	const float width = count * 6 - 1 + half;
	*x = floorf( cx - width / 2 ) + i * 6 + ( half && i >= 15 ? half : 0 );
}

/* Everything but the pulsing mark, into the canvas. open: how far it has opened, t: seconds since. */
static void ScoreRender( double now, float k, float inside, double t )
{
	const float w = SC_CLOSED_W + ( SC_OPEN_W - SC_CLOSED_W ) * k;
	const float h = SC_CLOSED_H + ( SC_OPEN_H - SC_CLOSED_H ) * k;
	const float cx = SC_W / 2, grow = ScoreClamp( k );
	const float row = 11 + 4 * grow;
	const int big = grow > 0.5f;
	const int endless = !score.rules, total = score.rules == 1 ? 30 : 15;
	char text[48];

	memset( scCanvas, 0, sizeof( scCanvas ) );
	ScoreBox( cx - w / 2, 0, w, h, 11 + 2 * grow, scBack, 0.88f, 0 );
	ScoreBox( cx - w / 2, 0, w, h, 11 + 2 * grow, scWhite, 0.16f, 1 );

	// CT 1 | 3 T
	const float tag = 39 + 43 * grow, number = 15 + 35 * grow;
	const float tw = 18 + 14 * grow, th = 13 + 4 * grow;
	ScoreBox( cx - tag - tw / 2, row - th / 2, tw, th, 4, scCT, 1, 0 );
	ScoreBox( cx + tag - tw / 2, row - th / 2, tw, th, 4, scT, 1, 0 );
	ScoreText( cx - tag, row, big ? 11 : 8, "CT", scDarkCT, 1, 0, SC_H );
	ScoreText( cx + tag, row, big ? 11 : 8, "T", scDarkT, 1, 0, SC_H );
	ScoreNumber( 0, cx - number, row, big ? 17 : 14, now );
	ScoreNumber( 1, cx + number, row, big ? 17 : 14, now );
	ScoreBox( cx - 1, row - 5, 2, 10, 0, scWhite, 0.2f * ( 1 - ScoreClamp( grow * 3 ) ), 0 );
	if( inside <= 0 ) return;

	snprintf( text, sizeof( text ), "%d:%02d", score.seconds / 60, score.seconds % 60 );
	ScoreText( cx, row, 11, text, scInk, inside, 0, SC_H );

	// who won each round; the current one is added over the top so that it can fade in and out
	const int count = total, first = endless && score.played > 14 ? score.played - 14 : 0;
	const int closing = !pill.open;
	for( int i = 0; i < count; i++ )
	{
		const int round = first + i;
		const float a = closing ? inside : (float)ScoreClamp( ( t - 0.18 - i * 0.011 ) / 0.2 );
		float x, winner = 0;
		ScoreMarkPlace( i, count, cx, &x );
		if( round < ( score.state == SC_RESTARTING ? 0 : score.played ))
		{
			const int terrorist = score.history >> ( round & 31 ) & 1;
			winner = round == score.played - 1 && pill.markAt ? ScoreClamp( ( now - pill.markAt ) / 0.6 ) : 1;
			if( winner < 1 ) ScoreBox( x, 31, 5, 8, 2, scWhite, 0.14f * a, 0 );
			ScoreBox( x, 31, 5, 8, 2, terrorist ? scT : scCT, a * winner, 0 );
		}
		else ScoreBox( x, 31, 5, 8, 2, scWhite, 0.14f * a, 0 );
	}

	if( score.state >= SC_MATCH_OVER )
	{
		const char *winner = score.ct == score.t ? "Match drawn" : score.ct > score.t ?
			"Counter-Terrorist wins" : "Terrorist wins";
		ScoreText( cx, 53, 8, "MATCH OVER", scSub, inside, 0, SC_H );
		ScoreText( cx, 67, 14, winner, score.ct == score.t ? scInk : score.ct > score.t ? scCT : scT, inside, 0, SC_H );
		return;
	}
	if( endless )
	{
		ScoreText( cx, 55, 8, "ROUND", scSub, inside, 0, SC_H );
		snprintf( text, sizeof( text ), "%d", score.played + ( score.state == SC_ROUND_OVER ? 0 : 1 ) );
		ScoreText( cx, 68, 11, text, scInk, inside, 0, SC_H );
		return;
	}
	// the round being played, or the one just finished
	const int current = score.played + ( score.state == SC_ROUND_OVER ? 0 : 1 );
	const char *const labels[3] = { "ROUND", "REMAINING", "TO WIN" };
	for( int i = 0; i < 3; i++ )
	{
		const float x = cx + ( i - 1 ) * 68;
		ScoreText( x, 55, 8, labels[i], scSub, inside, 0, SC_H );
		if( i == 0 ) snprintf( text, sizeof( text ), "%d / %d", current, total );
		else snprintf( text, sizeof( text ), "%d", i == 1 ? total - score.played : score.rules == 1 ? 16 : 8 );
		ScoreText( x, 68, 11, text, scInk, inside, 0, SC_H );
		if( i ) ScoreBox( x - 34, 50, 1, 24, 0, scWhite, 0.16f * inside, 0 );
	}
}

static void CZScore_Draw( void )
{
	const double now = Sys_DoubleTime();

	if( !CZScore_Visible() ) return;

	const int open = score.out || score.state != SC_LIVE;
	if( open != pill.open )
	{
		pill.open = open;
		pill.from = pill.k;
		pill.since = now;
	}
	const double t = now - pill.since;
	const float p = ScoreClamp( t / 0.5 ), q = p - 1;
	// out: a little past and back. in: straight.
	const float eased = open ? 1 + q * q * q * 2.4f + q * q * 1.4f : 1 + q * q * q;
	pill.k = pill.from + ( ( open ? 1.0f : 0.0f ) - pill.from ) * eased;
	const float inside = open ? ScoreClamp( ( t - 0.18 ) / 0.3 ) : ScoreClamp( 1 - t / 0.22 ) * ( pill.from > 0.5f );

	// A score changes where it can be seen: once the pill is open.
	const int restarting = score.state == SC_RESTARTING; // back to nothing as it starts again
	const int target[2] = { restarting ? 0 : score.ct, restarting ? 0 : score.t };
	for( int i = 0; i < 2; i++ )
	{
		if( pill.shown[i] == target[i] || ( open && t < 0.45 ) ) continue;
		pill.before[i] = pill.shown[i];
		pill.shown[i] = target[i];
		pill.changed[i] = now;
		pill.slot[i] = restarting;
	}
	if( pill.marked != score.played )
	{
		pill.markAt = score.played > pill.marked && ( !open || t >= 0.45 ) ? now : pill.markAt;
		if( !open || t >= 0.45 ) pill.marked = score.played;
	}

	// Draw it again only when something in it moves or has changed.
	const int moving = t < 1.0 || now - pill.changed[0] < 1.2 || now - pill.changed[1] < 1.2 || now - pill.markAt < 0.7;
	unsigned stamp = 2166136261u;
	const unsigned parts[] = { score.rules, score.ct, score.t, score.played, score.history, score.state,
		open, pill.shown[0], pill.shown[1], open ? score.seconds : 0 };
	for( unsigned i = 0; i < sizeof( parts ) / sizeof( *parts ); i++ ) stamp = ( stamp ^ parts[i] ) * 16777619u;

	if( !pill.texture )
	{
		rgbdata_t pic;
		memset( &pic, 0, sizeof( pic ) );
		memset( scCanvas, 0, sizeof( scCanvas ) );
		pic.width = SC_W; pic.height = SC_H; pic.depth = 1;
		pic.type = PF_RGBA_32; pic.flags = IMAGE_HAS_ALPHA;
		pic.buffer = (byte *)scCanvas; pic.size = sizeof( scCanvas );
		pill.texture = GL_LoadTextureInternal( "*czscore", &pic, TF_NEAREST | TF_CLAMP | TF_NOMIPMAP, false );
		if( !pill.texture ) return;
		GL_Bind( XASH_TEXTURE0, pill.texture );
		pglTexImage2D( GL_TEXTURE_2D, 0, GL_RGBA, SC_W, SC_H, 0, GL_RGBA, GL_UNSIGNED_BYTE, scCanvas );
		pill.drawn = 0;
	}
	if( moving || stamp != pill.drawn )
	{
		pill.drawn = stamp;
		ScoreRender( now, pill.k, inside, t );
		GL_Bind( XASH_TEXTURE0, pill.texture );
		pglTexSubImage2D( GL_TEXTURE_2D, 0, 0, 0, SC_W, SC_H, GL_RGBA, GL_UNSIGNED_BYTE, scCanvas );
	}

	const float left = ( glState.width - SC_W ) / 2, top = 3;
	GL_SetRenderMode( kRenderTransTexture );
	pglColor4ub( 255, 255, 255, 255 );
	R_DrawStretchPic( left, top, SC_W, SC_H, 0, 0, 1, 1, pill.texture );

	// the round being played: a plain fade in and out
	const int total = score.rules == 1 ? 30 : 15;
	const int index = !score.rules && score.played > 14 ? 14 : score.played;
	if( open && inside > 0 && score.state == SC_LIVE && index < total )
	{
		float x;
		const float a = inside * ( 0.3f + 0.7f * ( 0.5f + 0.5f * (float)sin( now * M_PI ) ) );
		ScoreMarkPlace( index, total, SC_W / 2, &x );
		GL_SetRenderMode( kRenderTransTexture );
		pglColor4ub( 255, 211, 90, (byte)( a * 255 ) );
		R_DrawStretchPic( left + x, top + 32, 5, 6, 0, 0, 1, 1, tr.whiteTexture );
		R_DrawStretchPic( left + x + 1, top + 31, 3, 8, 0, 0, 1, 1, tr.whiteTexture );
		pglColor4ub( 255, 255, 255, 255 );
	}
}
