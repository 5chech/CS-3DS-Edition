/* The match's buttons and sticks, through the chosen layout (cz_controls.c). Included by in_ctr.c. */
static uint32_t czTaken;     // buttons held since a menu took their press: no use to the match
static uint32_t czUseButton; // the button that is now planting or using

static const uint32_t czInputButtons[CZI_SELECT + 1] = { 0, KEY_A, KEY_B, KEY_X, KEY_Y, KEY_L, KEY_R,
	KEY_ZL, KEY_ZR, KEY_DUP, KEY_DDOWN, KEY_DLEFT, KEY_DRIGHT, KEY_SELECT };

static int CZInput_Of( uint32_t button )
{
	for( int i = CZI_A; i <= CZI_SELECT; i++ )
		if( czInputButtons[i] == button ) return i;
	return CZI_NONE;
}

/* Moving and looking, from the sticks or from buttons, to the engine's four joystick axes. */
static void CZInput_Axes( int circleX, int circleY, int stickX, int stickY )
{
	const float push[CZI_COUNT] = {
		[CZI_CPAD_UP] = circleY > 0 ? circleY : 0, [CZI_CPAD_DOWN] = circleY < 0 ? -circleY : 0,
		[CZI_CPAD_LEFT] = circleX < 0 ? -circleX : 0, [CZI_CPAD_RIGHT] = circleX > 0 ? circleX : 0,
		[CZI_CSTICK_UP] = stickY > 0 ? stickY : 0, [CZI_CSTICK_DOWN] = stickY < 0 ? -stickY : 0,
		[CZI_CSTICK_LEFT] = stickX < 0 ? -stickX : 0, [CZI_CSTICK_RIGHT] = stickX > 0 ? stickX : 0 };
	float axis[8] = { 0 };
	const int match = cls.key_dest == key_game && cls.state == ca_active;
	const uint32_t held = match ? hidKeysHeld() & ~czTaken : 0;
	static double lookSince;
	int looking = 0;

	for( int i = CZI_A; i <= CZI_SELECT; i++ )
	{
		const int action = held & czInputButtons[i] ? CZCS_InputAction( i ) : -1;
		if( action >= CZA_LOOK_UP && action <= CZA_LOOK_RIGHT ) looking = 1;
	}
	if( !looking ) lookSince = 0;
	else if( !lookSince ) lookSince = Sys_DoubleTime();
	// A button looks gently at first, for aiming, and reaches a stick's full turn in a quarter second.
	const float turn = looking ? 60.0f + 80.0f * bound( 0.0, ( Sys_DoubleTime() - lookSince ) / 0.25, 1.0 ) : 0.0f;

	for( int i = CZI_A; i < CZI_COUNT; i++ )
	{
		const int action = CZCS_InputAction( i );
		if( action < 0 || action > CZA_LOOK_RIGHT ) continue;
		if( i > CZI_SELECT ) axis[action] += push[i];
		else if( held & czInputButtons[i] ) axis[action] += action >= CZA_LOOK_UP ? turn : 156.0f;
	}

	Joy_AxisMotionEvent( 0, 0, (int)bound( -180.0f, axis[CZA_MOVE_RIGHT] - axis[CZA_MOVE_LEFT], 180.0f ) * 180 );
	Joy_AxisMotionEvent( 0, 1, (int)bound( -180.0f, axis[CZA_MOVE_UP] - axis[CZA_MOVE_DOWN], 180.0f ) * -180 );
	Joy_AxisMotionEvent( 0, 2, (int)bound( -180.0f, axis[CZA_LOOK_RIGHT] - axis[CZA_LOOK_LEFT], 180.0f ) * -180 );
	Joy_AxisMotionEvent( 0, 3, (int)bound( -180.0f, axis[CZA_LOOK_UP] - axis[CZA_LOOK_DOWN], 180.0f ) * 180 );
}

/* A button pressed in a match: the key it holds down, or -1 for none. */
static int CZInput_Press( uint32_t button, int ordinary )
{
	int key = CZCS_InputKey( CZInput_Of( button ));

	// Watching after a death: A and X would change the view, which is not right yet; L and R do it.
	if( button == KEY_A || button == KEY_X )
	{
		extern int czcs_client_CZCS_Watching( void );	// the build prefixes the client's names
		if( czcs_client_CZCS_Watching()) return -1;
	}

	if( czUseButton == button ) czUseButton = 0;
	if( key == CZ_KEY_DEFAULT ) return ordinary;
	if( key == CZ_KEY_USE )
	{
		czUseButton = button;
		if( CZUI_PlantReady()) return K_MOUSE1; // with the bomb out it fires, so holding it plants
		CZUI_ScopeTap();
		return 'e';
	}
	if( key == 'b' ) CZUI_Wake();
	return key != CZ_KEY_NONE ? key : -1;
}
