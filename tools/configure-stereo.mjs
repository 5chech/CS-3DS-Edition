// Stereoscopic 3D on the top screen. The frame is recorded once and the GPU draws it
// twice (native/cstrike/cz_present.inc); native/cstrike/cz_stereo.inc places things in depth.
import fs from 'node:fs';
import path from 'node:path';

export function configureStereo(root, edit) {
  const read = file => fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
  // Replace from the start of `from` up to the start of `to`.
  const span = (file, from, to, code) => {
    const text = read(file), start = text.indexOf(from), end = text.indexOf(to, start);
    if (start < 0 || end < 0 || text.indexOf(from, start + 1) >= 0) throw Error(`Unexpected context in ${file}: ${from}`);
    fs.writeFileSync(path.join(root, file), text.slice(0, start) + code + text.slice(end));
  };

  // --- picaGL ----------------------------------------------------------------
  const internal = 'picaGL/source/internal.h', misc = 'picaGL/source/misc.c', queue = 'picaGL/source/queue.c';
  const state = 'picaGL/source/state.c', pica = 'picaGL/source/picaGL.c', arrays = 'picaGL/source/arrays.c';
  fs.copyFileSync('native/cstrike/cz_present.inc', path.join(root, 'picaGL/source/cz_present.inc'));
  edit(internal, '	bool czSkinProjection;	// still to be sent\n', '	bool czSkinProjection;	// still to be sent\n	float czStereo, czFar, czNear;	// see cz_present.inc\n');
  edit(internal, 'void _present(uint32_t *framebuffer, uint8_t format);\n', `void _present(void);
void _discard(void);
void _batchFull(void);
void _envForget(void);
void _writePlace(float far, float near);
`);
  span(misc, 'static void _submit(uint32_t *framebuffer, uint8_t format)\n{', 'void glViewport(', '#include "cz_present.inc"\n\n');

  // The clear used a program of its own. Changing programs reloads the constants, and with
  // them the place of the eye, so it now is an ordinary quad that neither eye moves.
  span(misc, '	shaderProgramUse(&pglState->clearShader);\n\n	uint32_t write_mask', '	uint32_t write_mask', '');
  span(misc, '	_picaUniformFloat(GPU_VERTEX_SHADER, 0, (float*)&pglState->clearColor, 1);\n', '	pglState->changes = STATE_ALL_CHANGE;', `	matrix4x4 place;
	matrix4x4_zeros(&place);
	place.row[0].x = place.row[1].y = place.row[2].z = place.row[3].w = 1.0f;
	_picaUniformFloat(GPU_VERTEX_SHADER, 0, (float*)&place, 4);
	if(pglState->czStereo > 0) _writePlace(0, 0);

	_picaAttribBuffersFormat(0, 0xFFFF, 0x210, 3);
	_picaImmediateBegin(GPU_TRIANGLE_STRIP);

	for(int i = 0; i < 4; i++)
	{
		_picaFixedAttribute(i & 2 ? 1.0f : -1.0f, i & 1 ? -1.0f : 1.0f, pglState->clearDepth, 1.0f);
		_picaFixedAttribute(pglState->clearColor.a, pglState->clearColor.g, pglState->clearColor.b, pglState->clearColor.r);
		_picaFixedAttribute(0, 0, 0, 0);
	}

	_picaImmediateEnd();
	if(pglState->czStereo > 0) _writePlace(pglState->czFar, pglState->czNear);

`);
  for (const file of ['picaGL/source/immediate.c', arrays]) {
    const text = read(file), old = 'if(++pglState->batchedDraws >= 3 * MAX_BATCHED_DRAWS || gpuCmdBufOffset >= COMMAND_BUFFER_LENGTH / 4)\n		glFlush();';
    if (!text.includes(old)) throw Error(`No batch limit in ${file}`);
    fs.writeFileSync(path.join(root, file), text.replaceAll(old, old.replace('glFlush();', '_batchFull();')));
  }

  edit(queue, '	if(!presenting) return;\n	gfxScreenSwapBuffers((gfxScreen_t)(uintptr_t)queue->user, false);\n', `	gpuTicks += svcGetSystemTick() - gpuStarted;
	if(!presenting) return;
	gfxScreenSwapBuffers((gfxScreen_t)((uintptr_t)queue->user & 1), ((uintptr_t)queue->user & 2) != 0);
`);
  edit(queue, 'static volatile bool presenting;\n', `static volatile bool presenting;
static u64 gpuStarted;
static volatile u64 gpuTicks;

/* Time the GPU has worked since the start. */
double pglGpuSeconds(void);
double pglGpuSeconds(void) { return (double)gpuTicks / SYSCLOCK_ARM11; }
`);
  edit(queue, 'void _queuePresent(uint8_t display)\n{\n	gxCmdQueueSetCallback(&pglState->gxQueue, _queueFinished, (void*)(uintptr_t)display);',
    'void _queuePresent(uint8_t display, bool stereo)\n{\n	gxCmdQueueSetCallback(&pglState->gxQueue, _queueFinished, (void*)(uintptr_t)(display | (stereo ? 2 : 0)));');
  edit(queue, '	gxCmdQueueRun(&pglState->gxQueue);\n	\n', '	gpuStarted = svcGetSystemTick();\n	gxCmdQueueRun(&pglState->gxQueue);\n	\n');
  edit(pica, '		glFinish();\n		return;\n', '		_discard();\n		return;\n');
  span(pica, '	uint32_t *output_framebuffer = ', '}\n\nvoid pglSelectScreen', '	_present();\n');

  // Models send the registers that hold the place in depth along with their lights. The GPU
  // forgets them on the HOME menu, and starts without.
  edit(arrays, `		if(i >= light->numMoving) _skinVector(&writer, 0, 0, 0, 0);
		else _skinVector(&writer, light->moving[i][0], light->moving[i][1], light->moving[i][2], 0);
`, `		const float place = i == 0 ? pglState->czFar : i == 1 ? pglState->czNear : 0;

		if(i >= light->numMoving) _skinVector(&writer, 0, 0, 0, place);
		else _skinVector(&writer, light->moving[i][0], light->moving[i][1], light->moving[i][2], place);
`);
  edit(state, '	pglState->depthmapNear 	= 1.0f;\n', '	_writePlace(0, 0);\n	pglState->depthmapNear 	= 1.0f;\n');
  edit(pica, '			shaderProgramUse(&pglState->basicShader);\n', '			shaderProgramUse(&pglState->basicShader);\n			_writePlace(pglState->czFar, pglState->czNear);\n');

  // --- Engine ----------------------------------------------------------------
  const rmain = 'Xash3DS/engine/client/gl_rmain.c', draw = 'Xash3DS/engine/client/gl_draw.c', studio = 'Xash3DS/engine/client/gl_studio.c';
  fs.copyFileSync('native/cstrike/cz_stereo.inc', path.join(root, 'Xash3DS/engine/client/cz_stereo.inc'));
  edit(rmain, '/*\n===============\nR_SetupFrustum\n===============\n*/\n', '#include "cz_stereo.inc"\n\n/*\n===============\nR_SetupFrustum\n===============\n*/\n');
  edit(rmain, `	vec3_t	farPoint;
	int	i;

	// 0 - left`, `	vec3_t	farPoint;
	float	fov = RI.refdef.fov_x, outward;
	int	i;

	// 0 - left`);
  edit(rmain, '	// rotate RI.vforward right by FOV_X/2 degrees\n', '	CZStereo_WidenFrustum( &fov, &outward );\n\n	// rotate RI.vforward right by FOV_X/2 degrees\n');
  edit(rmain, 'RI.cull_vforward, -( 90 - RI.refdef.fov_x / 2 ));', 'RI.cull_vforward, -( 90 - fov / 2 ));');
  edit(rmain, 'RI.cull_vforward, 90 - RI.refdef.fov_x / 2 );', 'RI.cull_vforward, 90 - fov / 2 );');
  edit(rmain, `		RI.frustum[i].dist = DotProduct( RI.cullorigin, RI.frustum[i].normal );
		RI.frustum[i].signbits = SignbitsForPlane( RI.frustum[i].normal );
	}

	VectorMA(`, `		RI.frustum[i].dist = DotProduct( RI.cullorigin, RI.frustum[i].normal );
		if( i < 2 ) RI.frustum[i].dist -= outward;
		RI.frustum[i].signbits = SignbitsForPlane( RI.frustum[i].normal );
	}

	VectorMA(`);
  edit(rmain, '	glConfig.softwareGammaUpdate = false;	// in case of possible fails\n', '	glConfig.softwareGammaUpdate = false;	// in case of possible fails\n	CZStereo_BeginFrame();\n');
  edit(rmain, '	R_DrawWaterSurfaces();\n\n	R_EndGL();\n', '	R_DrawWaterSurfaces();\n	cz_stereoReady = true;\n	CZStereo_LookNear();\n\n	R_EndGL();\n');
  edit(draw, '		// set 2D virtual screen size\n', '		CZStereo_Hud( true );\n\n		// set 2D virtual screen size\n');
  edit(draw, '		glState.in2DMode = false;\n\n		pglMatrixMode( GL_PROJECTION );\n', '		glState.in2DMode = false;\n		CZStereo_Hud( false );\n\n		pglMatrixMode( GL_PROJECTION );\n');
  edit(draw, '/*\n===============\nR_Set2DMode\n===============\n*/\n', 'extern void CZStereo_Hud( int on );\n\n/*\n===============\nR_Set2DMode\n===============\n*/\n');
  edit(studio, '	pStudioDraw->StudioDrawModel( STUDIO_RENDER );\n\n	// restore depth range\n', `	{
		extern void CZStereo_Weapon( int on );

		CZStereo_Weapon( true );
		pStudioDraw->StudioDrawModel( STUDIO_RENDER );
		CZStereo_Weapon( false );
	}

	// restore depth range
`);

  // The flash belongs to the muzzle of the weapon in hand, so it goes to the same depth.
  const tent = 'Xash3DS/engine/client/cl_tent.c', sprites = 'Xash3DS/engine/client/cz_sprite_batch.inc';
  edit(tent, '	pTemp->die = cl.time + 0.01; // die at next frame\n', `	pTemp->die = cl.time + 0.01; // die at next frame
	pTemp->entity.curstate.iuser4 = (const byte *)pos >= (const byte *)clgame.viewent.attachment &&
		(const byte *)pos < (const byte *)clgame.viewent.attachment + sizeof( clgame.viewent.attachment );
`);
  edit(sprites, '	if( state->rendermode == kRenderTransAdd ) kind = 2;\n', '	if( state->rendermode == kRenderTransAdd ) kind = state->iuser4 == 1 && e->index <= 0 && CZStereo_Active() ? 3 : 2;\n');
  edit(sprites, '   2  additive (light only adds up, in any order) */\n', '   2  additive (light only adds up, in any order)\n   3  the same, at the muzzle of the weapon in hand while the screen is in 3D */\nextern void CZStereo_Weapon( int on );\nextern int CZStereo_Active( void );\n');
  edit(sprites, '	qboolean	used[3] = { false, false, false };\n', '	qboolean	used[4] = { false, false, false, false };\n');
  edit(sprites, '	for( i = 0; i < 3; i++ )\n	{\n		if( i == 2 ) CZStudio_DrawProps();\n', '	for( i = 0; i < 4; i++ )\n	{\n		if( i == 2 ) CZStudio_DrawProps();\n');
  edit(sprites, 'i == 2 ? GL_ONE : GL_ONE_MINUS_SRC_ALPHA );\n		if( i == 2 ) pglDisable( GL_ALPHA_TEST );\n', 'i >= 2 ? GL_ONE : GL_ONE_MINUS_SRC_ALPHA );\n		if( i >= 2 ) pglDisable( GL_ALPHA_TEST );\n');
  edit(sprites, '		CZSprite_DrawKind( i );\n', '		if( i == 3 ) CZStereo_Weapon( true );\n		CZSprite_DrawKind( i );\n		if( i == 3 ) CZStereo_Weapon( false );\n');

  // The crosshair lies on what it points at.
  const ammo = 'csclient/cl_dll/hud/ammo.cpp';
  edit(ammo, 'extern "C" void CZUI_SetScopeWeapon(int capable);\n', 'extern "C" void CZUI_SetScopeWeapon(int capable);\nextern "C" void CZStereo_Crosshair(int on);\n');
  edit(ammo, '		DrawCrosshair(flTime);\n', '	{\n		CZStereo_Crosshair(1);\n		DrawCrosshair(flTime);\n		CZStereo_Crosshair(0);\n	}\n');

  // It is filled from a texture of 1x1, below the smallest size the GPU defines (8x8): Azahar
  // drew nothing at all.
  edit('Xash3DS/engine/client/gl_image.c', `	r_image.width = r_image.height = 1;
	r_image.buffer = data2D;
	r_image.flags = IMAGE_HAS_COLOR;
	r_image.type = PF_RGB_24;
	r_image.size = r_image.width * r_image.height * 3;

	*flags = TF_NOPICMIP|TF_UNCOMPRESSED;

	data2D[0] = data2D[1] = data2D[2] = color;
`, `	r_image.width = r_image.height = 8;
	r_image.buffer = data2D;
	r_image.flags = IMAGE_HAS_COLOR;
	r_image.type = PF_RGB_24;
	r_image.size = r_image.width * r_image.height * 3;

	*flags = TF_NOPICMIP|TF_UNCOMPRESSED;

	memset( data2D, color, r_image.size );
`);

  // Pictures of the menu are the same for both eyes.
  const wallpaper = 'Xash3DS/engine/platform/ctr/cz_wallpaper.inc', text = read(wallpaper);
  const lines = text.split('\n').flatMap(line => /^\s*uint16_t \*p ?= ?\(uint16_t\*\)gfxGetFramebuffer\(GFX_TOP,/.test(line) ? [line.match(/^\s*/)[0] + 'gfxSet3D(false);', line] : [line]);
  if (lines.length !== text.split('\n').length + 3) throw Error('Check the pictures of the top screen');
  fs.writeFileSync(path.join(root, wallpaper), lines.join('\n'));
}
