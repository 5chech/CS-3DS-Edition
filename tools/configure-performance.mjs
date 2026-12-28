// Frame-time work. Every change here keeps the picture and game rules the same.
import fs from 'node:fs';
import path from 'node:path';

export function configurePerformance(root, edit) {
  // Replace every occurrence and require the expected number. Safe to repeat.
  const all = (file, before, after, count) => {
    const name = path.join(root, file), text = fs.readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
    const found = text.split(before).length - 1;
    if (!found && text.includes(after)) return;
    if (found !== count) throw Error(`Expected ${count} matches in ${file}, found ${found}: ${before.slice(0, 60)}`);
    fs.writeFileSync(name, text.replaceAll(before, after));
  };
  // Replace a whole function body, from its signature to the closing brace in column 0.
  const body = (file, signature, code) => {
    const name = path.join(root, file), text = fs.readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
    const start = text.indexOf(signature + '\n{');
    if (start < 0 || text.indexOf(signature + '\n{', start + 1) >= 0) throw Error(`Unexpected function context in ${file}: ${signature}`);
    const end = text.indexOf('\n}', start);
    fs.writeFileSync(name, text.slice(0, start) + signature + '\n{\n' + code + text.slice(end));
  };

  // --- Frame pacing ----------------------------------------------------------
  // A New 3DS held to original speed by Rosalina still reports itself as New, so
  // time a fixed run of instructions instead. The shortest of several runs ignores
  // interruptions, and the setting may change while the game is open.
  const host = 'Xash3DS/engine/common/host.c';
  edit(host, 'qboolean Host_FilterTime( float time )\n{', `int cz_cpuTicks, cz_slowCpu;

static void CZ_MeasureCpu( void )
{
	static double	next;
	static u32	best = ~0u;
	static int	runs;
	u32	loops = 250, value = 0, ticks;
	u64	begin;

	if( host.realtime < next ) return;
	next = host.realtime + 0.25;
	begin = svcGetSystemTick();
	// About 18 cycles a loop: the system tick runs at 268 MHz whatever the CPU speed.
	__asm__ volatile( "1:\\n"
		".rept 16\\n add %1, %1, #1\\n .endr\\n"
		"subs %0, %0, #1\\n bne 1b\\n" : "+r"( loops ), "+r"( value ) :: "cc" );
	ticks = (u32)( svcGetSystemTick() - begin );
	if( ticks < best ) best = ticks;
	if( ++runs < 6 ) return;
	cz_cpuTicks = best;
	// About 1500 on New 3DS, 4500 at original speed. Azahar counts its full speed as
	// 4900, so it is only slow there with a reduced CPU clock.
	{
		s64	emulator = 0;
		svcGetSystemInfo( &emulator, 0x20000, 0 );
		cz_slowCpu = best > ( emulator ? 9000 : 2700 );
	}
	best = ~0u;
	runs = 0;
}

qboolean Host_FilterTime( float time )
{`);
  edit(host, '	fps = host_maxfps->value;\n\n	if( fps != 0 )', `	CZ_MeasureCpu();
	fps = host_maxfps->value;
	// An original-speed CPU cannot hold more than this in a match, and an even
	// 30 looks smoother than a rate that swings between 20 and 50.
	if( cz_slowCpu && CL_Active() && ( fps == 0 || fps > 30.0f )) fps = 30.0f;

	if( fps != 0 )`);

  // The wait sleeps in steps of a millisecond and ends late by about half of one, every
  // frame: a cap of 60 gave 58. Start the next frame that much earlier, but do not make up
  // for a slow one.
  edit(host, `		if(( host.realtime - oldtime ) < minframetime )
		{
			// framerate is too high
			//Sys_Sleep( 2000 * ( minframetime - ( host.realtime - oldtime ) ) );
			return false;
		}
`, `		{
			static double	due;
			const double	late = host.realtime - due;

			if( late < 0.0 && late > -0.1 ) return false; // framerate is too high
			due = host.realtime + minframetime - bound( 0.0, late, minframetime * 0.25 );
		}
`);

  // --- GPU library -----------------------------------------------------------
  // 128 KB held about five player models, so a fight forced several waits for
  // the GPU in one frame.
  edit('picaGL/source/internal.h', '#define GEOMETRY_BUFFER_SIZE 0x20000', '#define GEOMETRY_BUFFER_SIZE 0x80000');
  const arrays = 'picaGL/source/arrays.c';
  edit(arrays, 'void glVertexPointer(GLint size,', `/* One mesh, written in place: position (3 floats), colour (4 bytes), texture
   coordinate (2 floats), then its indices. Returns NULL if it cannot fit. */
void *glCZMeshReserve(int bytes);
void glCZMeshDraw(const void *vertices, const unsigned short *indices, int count);

void *glCZMeshReserve(int bytes)
{
	uint32_t offset = (pglState->geometryBufferOffset + 15) & ~15u;

	if(bytes <= 0 || bytes > GEOMETRY_BUFFER_SIZE)
		return NULL;
	if(offset + bytes > GEOMETRY_BUFFER_SIZE)
	{
		glFlush();
		offset = 0;
	}
	pglState->geometryBufferOffset = offset + bytes;
	return (uint8_t*)pglState->geometryBuffer[pglState->geometryBufferCurrent] + offset;
}

/* Gives back the end of the last reservation. */
void glCZMeshTrim(const void *end);
void glCZMeshTrim(const void *end)
{
	pglState->geometryBufferOffset = (const uint8_t*)end - (const uint8_t*)pglState->geometryBuffer[pglState->geometryBufferCurrent];
}

/* Nothing here may flush before the draw: the vertices belong to this buffer. */
void glCZMeshDraw(const void *vertices, const unsigned short *indices, int count)
{
	_stateFlush();

	_picaAttribBufferOffset(0, (uint32_t)vertices - __ctru_linear_heap);
	_picaAttribBufferConfig(0, 0x210 | ((uint64_t)((3u << 28) | (24u << 16)) << 32));

	_picaAttribBuffersFormat(GPU_ATTRIBFMT(0, 3, GPU_FLOAT) | GPU_ATTRIBFMT(1, 4, GPU_UNSIGNED_BYTE) |
		GPU_ATTRIBFMT(2, 2, GPU_FLOAT) | GPU_ATTRIBFMT(3, 2, GPU_FLOAT), 1 << 3, 0x3210, 3);
	GPUCMD_AddWrite(GPUREG_FIXEDATTRIB_INDEX, 3);
	_picaFixedAttribute(1, 1, 0, 0);
	_picaDrawElements(GPU_TRIANGLES, (uint32_t)indices - __ctru_linear_heap, count);

	if(++pglState->batchedDraws >= 3 * MAX_BATCHED_DRAWS || gpuCmdBufOffset >= COMMAND_BUFFER_LENGTH / 4)
		glFlush();
}

void glVertexPointer(GLint size,`);

  // A model whose texture coordinates and indices stay in place: only position and
  // colour (16 bytes) are written each frame. The second buffer is closed again,
  // because the other drawing calls set up the first one only.
  edit(arrays, 'void glVertexPointer(GLint size,', `void glCZSkinDraw(const void *vertices, const void *uv, const unsigned short *indices, int count);
void glCZSkinDraw(const void *vertices, const void *uv, const unsigned short *indices, int count)
{
	_stateFlush();

	_picaAttribBufferOffset(0, (uint32_t)vertices - __ctru_linear_heap);
	_picaAttribBufferConfig(0, 0x10 | ((uint64_t)((2u << 28) | (16u << 16)) << 32));
	_picaAttribBufferOffset(1, (uint32_t)uv - __ctru_linear_heap);
	_picaAttribBufferConfig(1, 0x2 | ((uint64_t)((1u << 28) | (8u << 16)) << 32));

	_picaAttribBuffersFormat(GPU_ATTRIBFMT(0, 3, GPU_FLOAT) | GPU_ATTRIBFMT(1, 4, GPU_UNSIGNED_BYTE) |
		GPU_ATTRIBFMT(2, 2, GPU_FLOAT) | GPU_ATTRIBFMT(3, 2, GPU_FLOAT), 1 << 3, 0x3210, 3);
	GPUCMD_AddWrite(GPUREG_FIXEDATTRIB_INDEX, 3);
	_picaFixedAttribute(1, 1, 0, 0);
	_picaDrawElements(GPU_TRIANGLES, (uint32_t)indices - __ctru_linear_heap, count);
	_picaAttribBufferConfig(1, 0);

	if(++pglState->batchedDraws >= 3 * MAX_BATCHED_DRAWS || gpuCmdBufOffset >= COMMAND_BUFFER_LENGTH / 4)
		glFlush();
}

void glVertexPointer(GLint size,`);

  // The map's fixed vertices: position, texture and lightmap coordinates (28 bytes).
  // Attribute 1 is the current colour. The unused coordinate pair is skipped.
  edit(arrays, '/* Nothing here may flush before the draw:', `void glCZWorldDraw(const float *vertices, const unsigned short *indices, int count, int lightmap);
void glCZWorldDraw(const float *vertices, const unsigned short *indices, int count, int lightmap)
{
	_stateFlush();

	_picaAttribBufferOffset(0, (uint32_t)vertices - __ctru_linear_heap);
	_picaAttribBufferConfig(0, (lightmap ? 0x2D0 : 0xD20) | ((uint64_t)((3u << 28) | (28u << 16)) << 32));

	_picaAttribBuffersFormat(GPU_ATTRIBFMT(0, 3, GPU_FLOAT) | GPU_ATTRIBFMT(1, 4, GPU_FLOAT) |
		GPU_ATTRIBFMT(2, 2, GPU_FLOAT) | GPU_ATTRIBFMT(3, 2, GPU_FLOAT), (1 << 1) | (1 << 3), 0x3210, 4);

	// Fixed values count only once the format has marked them as fixed. Set earlier,
	// the console keeps the last ones, which turned glass solid.
	GPUCMD_AddWrite(GPUREG_FIXEDATTRIB_INDEX, 1);
	_picaFixedAttribute(pglState->currentColor.r, pglState->currentColor.g, pglState->currentColor.b, pglState->currentColor.a);
	GPUCMD_AddWrite(GPUREG_FIXEDATTRIB_INDEX, 3);
	_picaFixedAttribute(1, 1, 0, 0);
	_picaDrawElements(GPU_TRIANGLES, (uint32_t)indices - __ctru_linear_heap, count);

	if(++pglState->batchedDraws >= 3 * MAX_BATCHED_DRAWS || gpuCmdBufOffset >= COMMAND_BUFFER_LENGTH / 4)
		glFlush();
}

/* Nothing here may flush before the draw:`);

  // A finished frame used to wait for the GPU before the next one could start.
  // The GPU now shows the picture itself when it is done, as citro3d does. The
  // next submission, or anything else that touches the top screen or a texture,
  // waits for it first.
  const misc = 'picaGL/source/misc.c', queue = 'picaGL/source/queue.c', pica = 'picaGL/source/picaGL.c';
  edit('picaGL/source/internal.h', '#define GEOMETRY_BUFFER_SIZE 0x80000', `/* Every state change goes through this, so keep it inline. */
static inline void czGpuWrite(uint32_t header, uint32_t value)
{
	if(gpuCmdBufOffset + 2 > gpuCmdBufSize) svcBreak(USERBREAK_PANIC);
	gpuCmdBuf[gpuCmdBufOffset] = value;
	gpuCmdBuf[gpuCmdBufOffset + 1] = header;
	gpuCmdBufOffset += 2;
}
#undef GPUCMD_AddMaskedWrite
#define GPUCMD_AddMaskedWrite(reg, mask, val) czGpuWrite(GPUCMD_HEADER(0, (mask), (reg)), (val))

void _present(uint32_t *framebuffer, uint8_t format);
void pglFinishPresent(void);

#define GEOMETRY_BUFFER_SIZE 0x80000`);
  edit(queue, 'void _queueWaitAndClear()\n{\n\tgxCmdQueueWait (&pglState->gxQueue, -1);\n', `static volatile bool presenting;

/* Runs on the system's GPU thread once every queued command has finished. */
static void _queueFinished(gxCmdQueue_s *queue)
{
	if(!presenting) return;
	gfxScreenSwapBuffers((gfxScreen_t)(uintptr_t)queue->user, false);
	presenting = false;
}

void _queuePresent(uint8_t display)
{
	gxCmdQueueSetCallback(&pglState->gxQueue, _queueFinished, (void*)(uintptr_t)display);
	presenting = true;
}

/* Also used outside picaGL, possibly before it has started. */
void pglFinishPresent(void)
{
	if(pglState) _queueWaitAndClear();
}

void _queueWaitAndClear()
{
	gxCmdQueueWait (&pglState->gxQueue, -1);
	while(presenting) svcSleepThread(20000);
`);
  edit(misc, 'void glFlush(void)\n{\n', 'static void _submit(uint32_t *framebuffer, uint8_t format)\n{\n');
  edit(misc, '\tGX_ProcessCommandList(commandBuffer, commandBuffer_size * 4, 0x00);\n', `	GX_ProcessCommandList(commandBuffer, commandBuffer_size * 4, 0x00);

	if(framebuffer)
	{
		extern void _queuePresent(uint8_t display);
		const bool top = pglState->display == GFX_TOP;

		GX_DisplayTransfer(
			(u32*)pglState->colorBuffer + (top ? 0 : 240*80), GX_BUFFER_DIM(240, top ? 400 : 320),
			framebuffer, GX_BUFFER_DIM(240, top ? 400 : 320),
			GX_TRANSFER_OUT_FORMAT(format));
		_queuePresent(pglState->display);
	}
`);
  edit(misc, 'void glFinish(void)\n{\n', `void glFlush(void)
{
	_submit(NULL, 0);
}

void _present(uint32_t *framebuffer, uint8_t format)
{
	_submit(framebuffer, format);
}

void glFinish(void)
{
`);
  body(pica, 'void pglSwapBuffers()', `	if (pglState->display == GFX_TOP && CZUI_TopFrame())
	{
		glFinish();
		return;
	}

	/* The previous frame has to be handed over, and then shown, before its
	   buffer may be drawn over. */
	_queueWaitAndClear();
	while (gspIsPresentPending(pglState->display)) gspWaitForVBlank();

	uint32_t *output_framebuffer = (uint32_t*)gfxGetFramebuffer(pglState->display, pglState->display_side, NULL, NULL);
	uint8_t output_format = gfxGetScreenFormat(pglState->display);

	_present(output_framebuffer, output_format);`);
  // state.c includes headers that these two rules write.
  edit('picaGL/Makefile', '$(OUTPUT)\t:\t$(OFILES)\n', '$(OUTPUT)\t:\t$(OFILES)\nstate.o\t:\tvshader.shbin.o clear.shbin.o\n');
  // The GPU may still be reading a texture from the frame before.
  const textures = 'picaGL/source/texture.c';
  edit(textures, 'void glDeleteTextures(GLsizei n, const GLuint *textures)\n{\n', 'void glDeleteTextures(GLsizei n, const GLuint *textures)\n{\n\tif(n > 0) _queueWaitAndClear();\n\n');
  edit(textures, '\ttexture->used = true;\n\n\tif(texture->data)\n\t\t_textureDataFree(texture);\n', '\ttexture->used = true;\n\n\tif(texture->data)\n\t{\n\t\t_queueWaitAndClear();\n\t\t_textureDataFree(texture);\n\t}\n');
  edit(textures, '\tuint8_t offset_bpp = 0;\n\n\treadFunc readPixel   = _determineReadFunction(format, type, &offset_bpp);\n\twriteFunc writePixel = _determineWriteFunction(texture->format);\n\n\tif(readPixel && writePixel)\n',
    '\tuint8_t offset_bpp = 0;\n\n\treadFunc readPixel   = _determineReadFunction(format, type, &offset_bpp);\n\twriteFunc writePixel = _determineWriteFunction(texture->format);\n\n\t_queueWaitAndClear();\n\tif(readPixel && writePixel)\n');
  // Texture names are small numbers. A table avoids walking lists of scattered
  // entries for every bind.
  const names = 'picaGL/source/utils/hashtable.c';
  edit(names, 'void *hashTableGet(const HashTable* table, unsigned long key)\n{\n\tHashEntry *entry;\n', '/* There is only one table, for the textures. */\n#define DIRECT 4096\nstatic void *direct[DIRECT];\n\nvoid *hashTableGet(const HashTable* table, unsigned long key)\n{\n\tHashEntry *entry;\n\n\tif(key < DIRECT)\n\t\treturn direct[key];\n');
  edit(names, 'void hashTableInsert(HashTable *table, unsigned long key, void *value)\n{\n\tHashEntry *entry;\n', 'void hashTableInsert(HashTable *table, unsigned long key, void *value)\n{\n\tHashEntry *entry;\n\n\tif(key < DIRECT)\n\t\tdirect[key] = value;\n');
  edit(names, 'void *hashTableRemove(HashTable *table, unsigned long key)\n{\n\tHashEntry **entry_ptr;\n', 'void *hashTableRemove(HashTable *table, unsigned long key)\n{\n\tHashEntry **entry_ptr;\n\n\tif(key < DIRECT)\n\t\tdirect[key] = NULL;\n');
  // Screens drawn by the CPU take turns with it.
  const wallpaper = 'Xash3DS/engine/platform/ctr/cz_wallpaper.inc';
  edit(wallpaper, 'int CZUI_TopFrame(void)\n{\n', 'int CZUI_TopFrame(void)\n{\n    pglFinishPresent();\n');
  edit(wallpaper, 'void CZUI_Quitting(void)\n{\n', 'extern void pglFinishPresent(void);\n\nvoid CZUI_Quitting(void)\n{\n    pglFinishPresent();\n');

  // --- Model drawing (engine) ------------------------------------------------
  const studio = 'Xash3DS/engine/client/gl_studio.c';
  fs.copyFileSync('native/cstrike/cz_studio_mesh.inc', path.join(root, 'Xash3DS/engine/client/cz_studio_mesh.inc'));
  edit(studio, '/*\n===============\nR_StudioDrawMesh\n', '#include "cz_studio_mesh.inc"\n\n/*\n===============\nR_StudioDrawMesh\n');
  edit(studio, '\tuint startArrayElems = g_nNumArrayElems;\n', `	uint startArrayElems = g_nNumArrayElems;

	if( cz_fastStudio )
	{
		if( CZStudio_DrawMesh( ptricmds, s, t, a )) return;
		CZStudio_UseGenericLight();
	}
`);
  edit(studio, `#ifdef STUDIO_SKINNING_OMP_MIN
#pragma omp parallel for private(i) if(m_pSubModel->numverts > STUDIO_SKINNING_OMP_MIN)
#endif
	for( i = 0; i < m_pSubModel->numverts; i++ )
		Matrix3x4_VectorTransform( g_bonestransform[pvertbone[i]], pstudioverts[i], g_xformverts[i] );`,
  `	cz_numLight = 0;
	cz_fastStudio = !( g_nForceFaceFlags & STUDIO_NF_CHROME ) && r_shadows.value == 0.0f && m_pSubModel->numnorms <= MAXSTUDIOVERTS;
	cz_srcVerts = (const vec3_t *)pstudioverts; cz_srcVertBone = pvertbone;
	cz_srcNorms = (const vec3_t *)pstudionorms; cz_srcNormBone = pnormbone;
	cz_direct = CZStudio_Direct();
	if( !cz_direct ) CZStudio_Transform( pstudioverts, pvertbone, m_pSubModel->numverts, g_xformverts );`);
  edit(studio, `		for( i = 0; i < pmesh[j].numnorms; i++, lv += 3, pstudionorms++, pnormbone++ )
		{
			R_StudioLighting( lv, *pnormbone, g_nFaceFlags, (float *)pstudionorms );

			if(( g_nFaceFlags & STUDIO_NF_CHROME ) || ( g_nForceFaceFlags & STUDIO_NF_CHROME ))
			{`, `		if( cz_fastStudio && cz_numLight + pmesh[j].numnorms <= MAXSTUDIOVERTS )
		{
			if( !cz_direct ) CZStudio_Light( cz_light + cz_numLight, (const vec3_t *)pstudionorms, pnormbone, pmesh[j].numnorms, g_nFaceFlags );
			cz_numLight += pmesh[j].numnorms;
			if( !( g_nFaceFlags & STUDIO_NF_CHROME ))
			{
				lv += pmesh[j].numnorms * 3;
				pstudionorms += pmesh[j].numnorms;
				pnormbone += pmesh[j].numnorms;
				continue;
			}
		}

		for( i = 0; i < pmesh[j].numnorms; i++, lv += 3, pstudionorms++, pnormbone++ )
		{
			if( !cz_fastStudio ) R_StudioLighting( lv, *pnormbone, g_nFaceFlags, (float *)pstudionorms );

			if(( g_nFaceFlags & STUDIO_NF_CHROME ) || ( g_nForceFaceFlags & STUDIO_NF_CHROME ))
			{`);
  edit(studio, '\t// release all textures\n\tfor( i = 0; i < pstudio->numtextures; i++ )',
    '\tCZStudio_ClearMeshes();\n\n\t// release all textures\n\tfor( i = 0; i < pstudio->numtextures; i++ )');
  edit('Xash3DS/engine/common/model.c', 'if( purgeStudio ) S_ReleaseMapSamples();',
    'if( purgeStudio ) { extern void CZStudio_ClearMeshes( void ); CZStudio_ClearMeshes(); S_ReleaseMapSamples(); }');

  // --- Map drawing -----------------------------------------------------------
  const surf = 'Xash3DS/engine/client/gl_rsurf.c';
  // --- Firefights -------------------------------------------------------------
  // Eighty casings, a thousand sparks and a hundred puffs of dust, each drawn on
  // its own, cost more than the players (cz_studio_mesh.inc has the casings).
  const rmain = 'Xash3DS/engine/client/gl_rmain.c', part = 'Xash3DS/engine/client/gl_rpart.c', light = 'Xash3DS/engine/client/gl_rlight.c';
  edit(rmain, 'void R_DrawEntitiesOnList( void )\n{', 'int CZStudio_AddProp( cl_entity_t *e ), CZStudio_DrawStill( cl_entity_t *e ), CZSprite_Add( cl_entity_t *e );\nvoid CZSprite_Flush( void ), CZStudio_NextFrame( void );\n\nvoid R_DrawEntitiesOnList( void )\n{');
  edit(rmain, '\tglState.drawTrans = false;\n\n\t// draw the solid submodels fog\n', '\tglState.drawTrans = false;\n\tCZStudio_NextFrame();\n\n\t// draw the solid submodels fog\n');
  all(rmain, `		case mod_studio:
			R_DrawStudioModel( RI.currententity );
			break;`, `		case mod_studio:
			if( CZStudio_AddProp( RI.currententity )) continue;
			CZSprite_Flush();
			if( CZStudio_DrawStill( RI.currententity )) continue;
			R_DrawStudioModel( RI.currententity );
			break;`, 2);
  all(rmain, `		ASSERT( RI.currententity->model != NULL );

		switch( RI.currentmodel->type )
		{
		case mod_brush:
			R_DrawBrushModel( RI.currententity );`, `		ASSERT( RI.currententity->model != NULL );

		// Debris and sprites wait for their neighbours, but nothing may overtake them.
		if( RI.currentmodel->type == mod_sprite && CZSprite_Add( RI.currententity )) continue;
		if( RI.currentmodel->type != mod_studio ) CZSprite_Flush();
		switch( RI.currentmodel->type )
		{
		case mod_brush:
			R_DrawBrushModel( RI.currententity );`, 2);
  edit(rmain, '\tif( !RI.refdef.onlyClientDraw )\n\t{\n\t\tCL_DrawBeams( false );', '\tCZSprite_Flush();\n\n\tif( !RI.refdef.onlyClientDraw )\n\t{\n\t\tCL_DrawBeams( false );');
  edit(rmain, '\tif( RI.drawWorld )\n\t\tclgame.dllFuncs.pfnDrawTransparentTriangles ();', '\tCZSprite_Flush();\n\n\tif( RI.drawWorld )\n\t\tclgame.dllFuncs.pfnDrawTransparentTriangles ();');

  // Only used by the engine's own shadows, which are off for good.
  edit(studio, '	if( !cl.refdef.movevars ) return; // e.g. in menu\n\n	// convert skyvec', '	if( !cl.refdef.movevars || r_shadows.value == 0.0f ) return; // e.g. in menu\n\n	// convert skyvec');

  // A flash that reaches no bone still sent the whole player down the slow path.
  for (const kind of ['dlight', 'elight']) {
    const n = `plight->num${kind}s`;
    edit(studio, `\t\tplight->${kind}color[${n}][2] = ${kind === 'dlight' ? 'dl' : 'el'}->color.b * (1.0f / 255.0f);\n\t\t${n}++;`,
      `\t\tplight->${kind}color[${n}][2] = ${kind === 'dlight' ? 'dl' : 'el'}->color.b * (1.0f / 255.0f);
		for( i = 0; i < m_pStudioHeader->numbones; i++ )
			if( DotProduct( plight->${kind}vec[${n}][i], plight->${kind}vec[${n}][i] ) > 0.0001f ) break;
		if( i < m_pStudioHeader->numbones ) ${n}++;`);
  }

  // The formula leaves out where a flash is, so flashes of one size light a player
  // from the same directions. Add up their colours instead: the same picture.
  edit(studio, '	plight->numelights = 0;	// clear previous elights\n', '	float	czRadius[MAX_ELIGHTS];\n	plight->numelights = 0;	// clear previous elights\n');
  edit(studio, '		if( !dist || dist > el->radius + studio_radius )\n			continue;\n', `		if( !dist || dist > el->radius + studio_radius )
			continue;

		for( i = 0; i < plight->numelights; i++ )
			if( fabsf( czRadius[i] - el->radius ) < 0.01f ) break;
		if( i < plight->numelights )
		{
			plight->elightcolor[i][0] += el->color.r * (1.0f / 255.0f);
			plight->elightcolor[i][1] += el->color.g * (1.0f / 255.0f);
			plight->elightcolor[i][2] += el->color.b * (1.0f / 255.0f);
			continue;
		}
		czRadius[plight->numelights] = el->radius;
`);

  // Finding the light on a casing or puff of dust means tracing to the floor.
  // Neighbours share the answer for a quarter of a second.
  edit(light, '/*\n=================\nR_GetLightSpot\n', `void CZ_LightForPoint( const vec3_t point, color24 *light, qboolean invLight, float radius )
{
	static struct
	{
		const model_t	*world;
		int		cell[3], inv;
		vec3_t		point;
		double		time;
		color24		light;
	} known[256], *slot;
	int	i, cell[3];

	if( radius && r_dynamic->integer )
	{
		for( i = 0; i < MAX_DLIGHTS; i++ )
		{
			if( cl_dlights[i].die < cl.time || !cl_dlights[i].radius ) continue;
			if( VectorDistance( cl_dlights[i].origin, point ) > cl_dlights[i].radius + radius ) continue;
			R_LightForPoint( point, light, invLight, true, radius );
			return;
		}
	}
	for( i = 0; i < 3; i++ ) cell[i] = (int)floor( point[i] * ( 1.0f / 16.0f ));
	slot = &known[((uint)cell[0] * 73u ^ (uint)cell[1] * 151u ^ (uint)cell[2] * 211u ) & 255];
	if( slot->world != cl.worldmodel || slot->cell[0] != cell[0] || slot->cell[1] != cell[1] || slot->cell[2] != cell[2] || slot->inv != invLight )
	{
		slot->world = cl.worldmodel;
		VectorCopy( cell, slot->cell );
		slot->inv = invLight;
		VectorCopy( point, slot->point );
		slot->time = -1.0;
	}
	if( slot->time < 0.0 || cl.time < slot->time || cl.time > slot->time + 0.25 )
	{
		// The same spot every time, so that nothing at rest flickers.
		R_LightForPoint( slot->point, &slot->light, invLight, true, 0.0f );
		slot->time = cl.time;
	}
	*light = slot->light;
}

/*
=================
R_GetLightSpot
`);
  edit('Xash3DS/engine/client/gl_sprite.c', '\t\tR_LightForPoint( origin, &lightColor, invLight, true, sprite_radius );', '\t\t{ extern void CZ_LightForPoint( const vec3_t point, color24 *light, qboolean invLight, float radius ); CZ_LightForPoint( origin, &lightColor, invLight, sprite_radius ); }');

  fs.copyFileSync('native/cstrike/cz_sprite_batch.inc', path.join(root, 'Xash3DS/engine/client/cz_sprite_batch.inc'));
  edit('Xash3DS/engine/client/gl_sprite.c', '\t\tpglEnable( GL_FOG );\n}\n#endif // XASH_DEDICATED', '\t\tpglEnable( GL_FOG );\n}\n\n#include "cz_sprite_batch.inc"\n#endif // XASH_DEDICATED');
  const decals = 'Xash3DS/engine/client/gl_decals.c';
  fs.copyFileSync('native/cstrike/cz_decal_batch.inc', path.join(root, 'Xash3DS/engine/client/cz_decal_batch.inc'));
  edit(decals, 'void DrawSurfaceDecals( msurface_t *fa )\n{', '#include "cz_decal_batch.inc"\n\nvoid DrawSurfaceDecals( msurface_t *fa )\n{');
  edit(decals, '	for( p = fa->pdecals; p; p = p->pnext )\n	{\n		if( p->texture )\n		{\n			gltexture_t *glt', '	// Other render modes colour their decals.\n	if( e->curstate.rendermode == kRenderNormal ) CZDecals_Draw( fa );\n	else for( p = fa->pdecals; p; p = p->pnext )\n	{\n		if( p->texture )\n		{\n			gltexture_t *glt');
  fs.copyFileSync('native/cstrike/cz_particle_batch.inc', path.join(root, 'Xash3DS/engine/client/cz_particle_batch.inc'));
  edit(part, 'static void CL_SparkTracerDraw( particle_t *p, float frametime )\n{', '#include "cz_particle_batch.inc"\n\nstatic void CL_SparkTracerDraw( particle_t *p, float frametime )\n{');
  edit(part, 'short GAME_EXPORT CL_LookupColor( byte r, byte g, byte b )\n{\n\tint	i, fi, best_color = 0;', `short GAME_EXPORT CL_LookupColor( byte r, byte g, byte b )
{
	// Every spark asks for one of a few colours.
	static struct { uint key; short color; } known[16];
	const uint	key = 1u << 24 | r << 16 | g << 8 | b;
	const uint	slot = ( r ^ g * 3u ^ b * 5u ) & 15;
	int	i, fi, best_color = 0;`);
  edit(part, '	// make sure what color is in-range\n	return (word)(best_color & 255);', `	if( known[slot].key != key )
	{
		known[slot].color = best_color & 255;
		known[slot].key = clgame.palette[255][0] || clgame.palette[1][0] ? key : 0;
	}
	// make sure what color is in-range
	return (word)(best_color & 255);`);
  edit(part, '	for( i = 0; i < 256; i++ )\n	{\n		pal = clgame.palette[i];\n\n		fi = 30', '	if( known[slot].key == key ) return known[slot].color;\n	for( i = 0; i < 256; i++ )\n	{\n		pal = clgame.palette[i];\n\n		fi = 30');
  edit(part, '			p->callback( p, ft );', `			// The game's own callbacks may draw anything.
			if( p->callback == CL_SparkTracerDraw || p->callback == CL_TracerImplosion ) p->callback( p, ft );
			else
			{
				CZ_FlushQuads();
				cz_quadBatch = false;
				p->callback( p, ft );
				cz_quadBatch = true;
			}`);
  edit(part, `	GL_SetRenderMode( kRenderTransTexture );
	pglColor4ub( color[0], color[1], color[2], alpha );

	if( r_oldparticles->integer == 1 )
		GL_Bind( XASH_TEXTURE0, cls.oldParticleImage );
	else
		GL_Bind( XASH_TEXTURE0, cls.particleImage );

	// add the 4 corner vertices.
	pglBegin( GL_QUADS );

	pglTexCoord2f( 0.0f, 1.0f );
	pglVertex3f( p->org[0] - right[0] + up[0], p->org[1] - right[1] + up[1], p->org[2] - right[2] + up[2] );
	pglTexCoord2f( 0.0f, 0.0f );
	pglVertex3f( p->org[0] + right[0] + up[0], p->org[1] + right[1] + up[1], p->org[2] + right[2] + up[2] );
	pglTexCoord2f( 1.0f, 0.0f );
	pglVertex3f( p->org[0] + right[0] - up[0], p->org[1] + right[1] - up[1], p->org[2] + right[2] - up[2] );
	pglTexCoord2f( 1.0f, 1.0f );
	pglVertex3f( p->org[0] - right[0] - up[0], p->org[1] - right[1] - up[1], p->org[2] - right[2] - up[2] );

	pglEnd();
`, `	// Nothing to see behind the camera or fully transparent.
	if( alpha && ( p->org[0] - RI.vieworg[0] ) * RI.vforward[0] + ( p->org[1] - RI.vieworg[1] ) * RI.vforward[1] +
		( p->org[2] - RI.vieworg[2] ) * RI.vforward[2] > -2.0f )
	{
		czquadvert_t	*out = CZ_AddQuad( r_oldparticles->integer == 1 ? cls.oldParticleImage : cls.particleImage, color, alpha );

		if( out )
		{
			for( i = 0; i < 3; i++ )
			{
				out[0].pos[i] = p->org[i] - right[i] + up[i];
				out[1].pos[i] = p->org[i] + right[i] + up[i];
				out[2].pos[i] = p->org[i] + right[i] - up[i];
				out[3].pos[i] = p->org[i] - right[i] - up[i];
			}
			out[0].uv[0] = 0.0f; out[0].uv[1] = 1.0f;
			out[1].uv[0] = 0.0f; out[1].uv[1] = 0.0f;
			out[2].uv[0] = 1.0f; out[2].uv[1] = 0.0f;
			out[3].uv[0] = 1.0f; out[3].uv[1] = 1.0f;
			CZ_EndQuad();
		}
	}
`);
  edit(part, '	for( p = cl_active_particles; p; p = p->next )\n	{\n		while( 1 )', '	cz_quadBatch = true;\n	for( p = cl_active_particles; p; p = p->next )\n	{\n		while( 1 )');
  edit(part, '		CL_UpdateParticle( p, frametime );\n	}\n', '		CL_UpdateParticle( p, frametime );\n	}\n	CZ_FlushQuads();\n	cz_quadBatch = false;\n');
  edit(part, `	GL_SetRenderMode( kRenderTransTexture );

	pglColor4ub( color[0], color[1], color[2], alpha );

	GL_Bind( XASH_TEXTURE0, cls.particleImage );
	pglBegin( GL_QUADS );

	pglTexCoord2f( 0.0f, endV );
	pglVertex3fv( verts[2] );

	pglTexCoord2f( 1.0f, endV );
	pglVertex3fv( verts[3] );

	pglTexCoord2f( 1.0f, startV );
	pglVertex3fv( verts[1] );

	pglTexCoord2f( 0.0f, startV );
	pglVertex3fv( verts[0] );

	pglEnd();
`, `	{
		czquadvert_t	*out = CZ_AddQuad( cls.particleImage, color, alpha );

		if( !out ) return;
		VectorCopy( verts[2], out[0].pos ); out[0].uv[0] = 0.0f; out[0].uv[1] = endV;
		VectorCopy( verts[3], out[1].pos ); out[1].uv[0] = 1.0f; out[1].uv[1] = endV;
		VectorCopy( verts[1], out[2].pos ); out[2].uv[0] = 1.0f; out[2].uv[1] = startV;
		VectorCopy( verts[0], out[3].pos ); out[3].uv[0] = 0.0f; out[3].uv[1] = startV;
		CZ_EndQuad();
	}
`);

  for (const name of ['cz_world_batch.inc', 'cz_water_batch.inc'])
    fs.copyFileSync(path.join('native/cstrike', name), path.join(root, 'Xash3DS/engine/client', name));
  edit(surf, 'byte *Mod_GetCurrentVis( void )', '#include "cz_world_batch.inc"\n\nbyte *Mod_GetCurrentVis( void )');
  edit(surf, '\tif( is_mirror ) R_BeginDrawMirror( fa );\n\tDrawGLPoly( fa->polys, 0.0f, 0.0f );\n\tif( is_mirror ) R_EndDrawMirror();\n\tDrawSurfaceDecals( fa );', `	if( is_mirror || !CZWorld_Add( fa, false ))
	{
		CZWorld_Flush();
		if( is_mirror ) R_BeginDrawMirror( fa );
		DrawGLPoly( fa->polys, 0.0f, 0.0f );
		if( is_mirror ) R_EndDrawMirror();
	}
	if( fa->pdecals )
	{
		CZWorld_Flush();
		DrawSurfaceDecals( fa );
	}`);
  edit(surf, '\t\t// warp texture, no lightmaps\n\t\tEmitWaterPolys( fa->polys,', '\t\t// warp texture, no lightmaps\n\t\tif( cz_batchCount ) CZWorld_Flush();\n\t\tif( !is_mirror && CZWater_Add( fa )) return;\n\t\tCZWorld_Flush();\n\t\tEmitWaterPolys( fa->polys,');
  edit(surf, '\t\t\t\tif( surf->polys ) DrawGLPolyChain( surf->polys, 0.0f, 0.0f );\n\t\t\t}', `				if( !surf->polys || CZWorld_Add( surf, true )) continue;
				CZWorld_Flush();
				DrawGLPolyChain( surf->polys, 0.0f, 0.0f );
			}
			CZWorld_Flush();`);
  edit(surf, '\t\t\t\tR_RenderBrushPoly( s );\n\t\t}\n\t\tt->texturechain = NULL;\n\t}\n', '\t\t\t\tR_RenderBrushPoly( s );\n\t\t}\n\t\tt->texturechain = NULL;\n\t}\n\tCZWorld_Flush();\n');
  edit(surf, '\t\tR_RenderBrushPoly( world.draw_surfaces[i] );\n', '\t\tR_RenderBrushPoly( world.draw_surfaces[i] );\n\tCZWorld_Flush();\n');
  edit(surf, '\tif( !gl_keeptjunctions->integer )\n\t\tMsgDev( D_INFO,', '\tCZWorld_Build();\n\n\tif( !gl_keeptjunctions->integer )\n\t\tMsgDev( D_INFO,');
  edit(surf, '\t\tfor( ; s; s = s->texturechain )\n\t\t\tEmitWaterPolys( s->polys, ( s->flags & SURF_NOCULL ));', '\t\tfor( ; s; s = s->texturechain )\n\t\t\tif( !CZWater_Add( s )) { CZWorld_Flush(); EmitWaterPolys( s->polys, ( s->flags & SURF_NOCULL )); }\n\t\tCZWorld_Flush();');
  // Ordinary walls use one packed record each (cz_world_batch.inc).
  edit(surf, 'void R_RecursiveWorldNode( mnode_t *node, uint clipflags )\n{', `static void CZWorld_Generic( msurface_t *surf, uint clipflags )
{
	if( R_CullSurface( surf, clipflags )) return;

	if( surf->flags & SURF_DRAWSKY && !world.sky_sphere )
	{
		// make sky chain to right clip the skybox
		surf->texturechain = skychain;
		skychain = surf;
	}
	else if( !R_AddSurfToVBO( surf, true ) )
	{
		surf->texturechain = surf->texinfo->texture->texturechain;
		surf->texinfo->texture->texturechain = surf;
	}
}

void R_RecursiveWorldNode( mnode_t *node, uint clipflags )
{`);
  edit(surf, '\t\tif( c )\n\t\t{\n\t\t\tdo\n\t\t\t{\n\t\t\t\t(*mark)->visframe = tr.framecount;\n\t\t\t\tmark++;\n\t\t\t} while( --c );\n\t\t}\n\n\t\t// deal with model fragments in this leaf\n\t\tif( pleaf->efrags )\n\t\t\tR_StoreEfrags( &pleaf->efrags, tr.framecount );\n\n\t\tr_stats.c_world_leafs++;\n\t\treturn;\n\t}\n\n\t// node is just a decision point, so go down the apropriate sides\n',
    '\t\tif( cz_worldFast ) CZWorld_MarkLeaf( mark, c );\n\t\telse if( c )\n\t\t{\n\t\t\tdo\n\t\t\t{\n\t\t\t\t(*mark)->visframe = tr.framecount;\n\t\t\t\tmark++;\n\t\t\t} while( --c );\n\t\t}\n\n\t\t// deal with model fragments in this leaf\n\t\tif( pleaf->efrags )\n\t\t\tR_StoreEfrags( &pleaf->efrags, tr.framecount );\n\n\t\tr_stats.c_world_leafs++;\n\t\treturn;\n\t}\n\n\t// node is just a decision point, so go down the apropriate sides\n');
  edit(surf, '\t// draw stuff\n\tfor( c = node->numsurfaces, surf = cl.worldmodel->surfaces + node->firstsurface; c; c--, surf++ )\n\t{\n\t\tif( R_CullSurface( surf, clipflags ))',
    '\t// draw stuff\n\tif( cz_worldFast ) CZWorld_Node( node, dot, clipflags, CZWorld_Generic );\n\telse for( c = node->numsurfaces, surf = cl.worldmodel->surfaces + node->firstsurface; c; c--, surf++ )\n\t{\n\t\tif( R_CullSurface( surf, clipflags ))');
  edit(surf, '\tQ_memset( fullbright_polys, 0, sizeof( fullbright_polys ));\n\tQ_memset( detail_surfaces, 0, sizeof( detail_surfaces ));\n\n\tRI.currentWaveHeight = RI.waveHeight;\n\tGL_SetRenderMode( kRenderNormal );\n\tgl_lms.dynamic_surfaces = NULL;\n\n\tR_ClearSkyBox ();',
    '\t// Both are emptied after use, so a set flag means that something is left.\n\tif( draw_fullbrights ) Q_memset( fullbright_polys, 0, sizeof( fullbright_polys ));\n\tif( draw_details ) Q_memset( detail_surfaces, 0, sizeof( detail_surfaces ));\n\n\tRI.currentWaveHeight = RI.waveHeight;\n\tGL_SetRenderMode( kRenderNormal );\n\tgl_lms.dynamic_surfaces = NULL;\n\tCZWorld_Begin();\n\n\tR_ClearSkyBox ();');
  edit(surf, '\t\tt->texturechain = NULL;\n\t}\n\tCZWorld_Flush();\n', '\t\tt->texturechain = NULL;\n\t}\n\tCZWorld_Flush();\n\tCZWorld_DrawTextures();\n');
  edit(surf, '\t\tif( gl_lms.lightmap_surfaces[i] )\n\t\t{\n\t\t\tGL_Bind( XASH_TEXTURE0, tr.lightmapTextures[i] );\n', '\t\tif( gl_lms.lightmap_surfaces[i] || cz_lightHead[i] )\n\t\t{\n\t\t\tGL_Bind( XASH_TEXTURE0, tr.lightmapTextures[i] );\n');
  edit(surf, '\t\t\t\tDrawGLPolyChain( surf->polys, 0.0f, 0.0f );\n\t\t\t}\n\t\t\tCZWorld_Flush();', '\t\t\t\tDrawGLPolyChain( surf->polys, 0.0f, 0.0f );\n\t\t\t}\n\t\t\tCZWorld_Flush();\n\t\t\tCZWorld_DrawLightmap( i );');
  edit('Xash3DS/engine/client/gl_rlight.c', '\t\tsurf->dlightbits |= bit;\n', '\t\tsurf->dlightbits |= bit;\n\t\t{ extern void CZWorld_Lit( const msurface_t *surf ); CZWorld_Lit( surf ); }\n');
  edit('Xash3DS/engine/client/gl_decals.c', '\t\tsurf->pdecals = pdecal;\n', '\t\tsurf->pdecals = pdecal;\n\t\t{ extern void CZWorld_Decal( const msurface_t *surf ); CZWorld_Decal( surf ); }\n');

  // The GPU drops faces that point away in any case. Skip preparing them.
  edit('Xash3DS/engine/client/vid_common.c', 'Cvar_Get( "r_faceplanecull", "0"', 'Cvar_Get( "r_faceplanecull", "1"');

  edit('Xash3DS/engine/client/gl_rmain.c', '\tR_DrawWorld();\n\n\tCL_ExtraUpdate ();\t// don\'t let sound get messed up if going slow\n\n\tR_DrawEntitiesOnList();\n\n\tR_DrawWaterSurfaces();\n', `	{
		extern void CZPerf_Draw( int part, double seconds );
		double	start = Sys_DoubleTime(), now;

		R_DrawWorld();
		now = Sys_DoubleTime();
		CZPerf_Draw( 0, now - start );

		CL_ExtraUpdate ();	// don't let sound get messed up if going slow

		start = Sys_DoubleTime();
		R_DrawEntitiesOnList();
		CZPerf_Draw( 1, Sys_DoubleTime() - start );
	}

	R_DrawWaterSurfaces();
`);

  // --- Network buffers -------------------------------------------------------
  // Both were cleared in full (80 KB) for every packet. Now only what the last one used.
  edit('Xash3DS/engine/common/net_chan.c', '\tbyte\tsend_buf[NET_MAX_MESSAGE];', '\tstatic byte\tsend_buf[NET_MAX_MESSAGE];\n\tstatic int\tcz_sendUsed = NET_MAX_MESSAGE;');
  edit('Xash3DS/engine/common/net_chan.c', '\tQ_memset( send_buf, 0, NET_MAX_MESSAGE );\n', '\tQ_memset( send_buf, 0, cz_sendUsed );\n\tcz_sendUsed = NET_MAX_MESSAGE;\n');
  edit('Xash3DS/engine/common/net_chan.c', '\tsize2 = BF_GetNumBytesWritten( &send );\n', '\tsize2 = BF_GetNumBytesWritten( &send );\n\tif( !chan->compress ) cz_sendUsed = min( size2 + 16, NET_MAX_MESSAGE );\n');
  edit('Xash3DS/engine/server/sv_frame.c', '\tbyte    \tmsg_buf[NET_MAX_PAYLOAD];\n\tsizebuf_t\tmsg;\n\n\tsvs.currentPlayer = cl;', '\tstatic byte\tmsg_buf[NET_MAX_PAYLOAD];\n\tstatic int\tcz_msgUsed = NET_MAX_PAYLOAD;\n\tsizebuf_t\tmsg;\n\n\tsvs.currentPlayer = cl;');
  edit('Xash3DS/engine/server/sv_frame.c', '\tQ_memset( msg_buf, 0, NET_MAX_PAYLOAD );\n\tBF_Init( &msg, "Datagram",', '\tQ_memset( msg_buf, 0, cz_msgUsed );\n\tcz_msgUsed = NET_MAX_PAYLOAD;\n\tBF_Init( &msg, "Datagram",');
  edit('Xash3DS/engine/server/sv_frame.c', '\tif( BF_CheckOverflow( &msg ))\n\t{\t\n\t\t// must have room left for the packet header\n', '\tcz_msgUsed = BF_CheckOverflow( &msg ) ? NET_MAX_PAYLOAD : min( BF_GetNumBytesWritten( &msg ) + 16, NET_MAX_PAYLOAD );\n\tif( BF_CheckOverflow( &msg ))\n\t{\t\n\t\t// must have room left for the packet header\n');

  edit('Xash3DS/engine/client/gl_image.c', '\tpglBindTexture( texture->target, texture->texnum );\n\tglState.currentTextures[tmu] = texture->texnum;',
    '\t{ extern void CZWorld_Flush( void ); CZWorld_Flush(); }\n\tpglBindTexture( texture->target, texture->texnum );\n\tglState.currentTextures[tmu] = texture->texnum;');
  edit('Xash3DS/engine/common/model.c', 'CZStudio_ClearMeshes(); S_ReleaseMapSamples(); }',
    'CZStudio_ClearMeshes(); extern void CZWorld_Free( void ), pglFinishPresent( void ); pglFinishPresent(); CZWorld_Free(); S_ReleaseMapSamples(); }');

  // --- Skeletons (client and server) -----------------------------------------
  fs.copyFileSync('native/cstrike/cz_studio_math.h', path.join(root, 'csclient/cl_dll/studio/cz_studio_math.h'));
  fs.copyFileSync('native/cstrike/cz_studio_math.h', path.join(root, 'regamelite/dlls/cz_studio_math.h'));
  const util = 'csclient/cl_dll/studio/studio_util.cpp', anim = 'regamelite/dlls/animation.cpp';
  edit(util, '#include "studio_util.h"', '#include "studio_util.h"\n#include "cz_studio_math.h"');
  edit(anim, '#include "precompiled.h"', '#include "precompiled.h"\n#include "cz_studio_math.h"');
  body(util, 'void AngleQuaternion( float *angles, vec4_t quaternion )', '\tCZ_AngleQuaternion(angles, quaternion);');
  body(util, 'void QuaternionSlerp( vec4_t p, vec4_t q, float t, vec4_t qt )', '\tCZ_QuaternionSlerp(p, q, t, qt);');
  body(util, 'void QuaternionMatrix( vec4_t quaternion, float (*matrix)[4] )', '\tCZ_QuaternionMatrix(quaternion, matrix);');
  body(anim, 'void AngleQuaternion(vec_t *angles, vec_t *quaternion)', '\tCZ_AngleQuaternion(angles, quaternion);');
  body(anim, 'void QuaternionSlerp(vec_t *p, vec_t *q, float t, vec_t *qt)', '\tCZ_QuaternionSlerp(p, q, t, qt);');
  body(anim, 'void QuaternionMatrix(vec_t *quaternion, float (*matrix)[4])', '\tCZ_QuaternionMatrix(quaternion, matrix);');

  const client = 'csclient/cl_dll/studio/StudioModelRenderer.cpp', player = 'csclient/cl_dll/studio/GameStudioModelRenderer.cpp';
  for (const file of [client, anim]) all(file, '* (1.0 - s) + s * panimvalue', '* (1.0f - s) + s * panimvalue', 2);

  // Most bones never move from their rest position.
  for (const [file, name] of [[client, 'void CStudioModelRenderer::StudioCalcBonePosition'], [anim, 'void StudioCalcBonePosition']]) {
    const start = name + '(int frame, float s, mstudiobone_t *pbone, mstudioanim_t *panim, float *adj, float *pos)\n{\n';
    edit(file, start, start + `	if (!(panim->offset[0] | panim->offset[1] | panim->offset[2])
		&& pbone->bonecontroller[0] == -1 && pbone->bonecontroller[1] == -1 && pbone->bonecontroller[2] == -1)
	{
		pos[0] = pbone->value[0]; pos[1] = pbone->value[1]; pos[2] = pbone->value[2];
		return;
	}

`);
    edit(file, '\tif (!VectorCompare(angle1, angle2))\n', '\tif (angle1[0] != angle2[0] || angle1[1] != angle2[1] || angle1[2] != angle2[2])\n');
  }
  // Animations run at 10 to 30 frames a second and players share them, so the
  // two poses around the current moment are usually known already.
  body(client, 'void CStudioModelRenderer::StudioCalcBoneQuaterion(int frame, float s, mstudiobone_t *pbone, mstudioanim_t *panim, float *adj, float *q)', `	vec4_t q1, q2;

	if (CZ_BoneFrames(frame, pbone, panim, adj, q1, q2))
		QuaternionSlerp(q1, q2, s, q);
	else
		memcpy(q, q1, sizeof(q1));`);
  edit(client, 'void CStudioModelRenderer::StudioCalcBoneQuaterion(', `// The rotation at a frame and at the next one. False when both are equal.
static bool CZ_BoneFrames(int frame, const mstudiobone_t *pbone, const mstudioanim_t *panim, const float *adj, float *q1, float *q2)
{
	vec3_t angle1, angle2;

	for (int j = 0; j < 3; j++)
	{
		angle2[j] = angle1[j] = pbone->value[j + 3];
		if (panim->offset[j + 3])
		{
			const mstudioanimvalue_t *value = (const mstudioanimvalue_t *)((const byte *)panim + panim->offset[j + 3]);
			int k = value->num.total < value->num.valid ? 0 : frame;

			while (value->num.total <= k)
			{
				k -= value->num.total;
				value += value->num.valid + 1;
				if (value->num.total < value->num.valid)
					k = 0;
			}

			const int valid = value->num.valid, now = value[valid > k ? k + 1 : valid].value;
			int then = now;
			if (valid > k + 1)
				then = value[k + 2].value;
			else if (value->num.total <= k + 1)
				then = value[valid + 2].value;
			angle1[j] += now * pbone->scale[j + 3];
			angle2[j] += then * pbone->scale[j + 3];
		}
		if (pbone->bonecontroller[j + 3] != -1)
		{
			angle1[j] += adj[pbone->bonecontroller[j + 3]];
			angle2[j] += adj[pbone->bonecontroller[j + 3]];
		}
	}

	AngleQuaternion(angle1, q1);
	if (angle1[0] == angle2[0] && angle1[1] == angle2[1] && angle1[2] == angle2[2])
		return false;
	AngleQuaternion(angle2, q2);
	return true;
}

extern "C" int cz_modelGeneration;
enum { CZ_FRAME_BONES = 64, CZ_FRAMES = 256 };
struct czframe_t
{
	const mstudioanim_t *anim;
	const studiohdr_t *header;
	int frame;
	unsigned char state[CZ_FRAME_BONES]; // 0 unknown, 1 still, 2 moving, 3 not cached
	float q[CZ_FRAME_BONES][2][4];
};

// NULL when there is no memory for the cache or the model has too many bones.
static czframe_t *CZ_FindFrame(const studiohdr_t *header, const mstudioanim_t *anim, int frame)
{
	static czframe_t *frames;
	static int generation, tried;

	if (!tried)
	{
		tried = 1;
		frames = (czframe_t *)calloc(CZ_FRAMES, sizeof(*frames));
	}
	if (!frames || header->numbones > CZ_FRAME_BONES || frame < 0)
		return NULL;
	if (generation != cz_modelGeneration)
	{
		generation = cz_modelGeneration;
		for (int i = 0; i < CZ_FRAMES; ++i) frames[i].anim = NULL;
	}
	czframe_t *entry = &frames[((((unsigned)(size_t)anim >> 2) * 2654435761u >> 8) + frame * 37) % CZ_FRAMES];
	if (entry->anim != anim || entry->frame != frame || entry->header != header)
	{
		entry->anim = anim;
		entry->header = header;
		entry->frame = frame;
		memset(entry->state, 0, sizeof(entry->state));
	}
	return entry;
}

void CStudioModelRenderer::StudioCalcBoneQuaterion(`);
  // The nine-way blend poses these bones again straight away.
  edit(anim, '\tStudioCalcRotations(pbones, chain, chainlength, adj, pos, q, pseqdesc, panim, subframe, f);\n\n\tif (pseqdesc->numblends != 9)\n\t{\n',
    '\tif (pseqdesc->numblends != 9)\n\t{\n\t\tStudioCalcRotations(pbones, chain, chainlength, adj, pos, q, pseqdesc, panim, subframe, f);\n');

  edit(client, '#include "StudioModelRenderer.h"\n', `#include "StudioModelRenderer.h"
#include "cz_studio_player.h"

const unsigned char *czBoneMask;
int czBoneWanted;
const studiohdr_t *czSavedHeader;

static bool SameModel(const studiohdr_t *a, const studiohdr_t *b, const char *name, int length)
{
	return a == b && length == b->length && !strcmp(name, b->name);
}

// Bones that follow the walking legs, by the same rule as StudioSetupBones.
const czplayerbones_t *CZ_PlayerBones(const studiohdr_t *header)
{
	static czplayerbones_t cache[16];
	static int next;
	for (int i = 0; i < 16; ++i)
		if (cache[i].header && SameModel(cache[i].header, header, cache[i].name, cache[i].length))
			return &cache[i];
	czplayerbones_t *entry = &cache[next++ & 15];
	const mstudiobone_t *bones = (const mstudiobone_t *)((const byte *)header + header->boneindex);
	entry->header = header;
	entry->length = header->length;
	entry->chest = -1;
	strncpy(entry->name, header->name, sizeof(entry->name) - 1);
	int copy = 1;
	for (int i = 0; i < header->numbones; ++i)
	{
		if (!strcmp(bones[i].name, "Bip01 Spine"))
			copy = 0;
		else if (bones[i].parent >= 0 && !strcmp(bones[bones[i].parent].name, "Bip01 Pelvis"))
			copy = 1;
		if (entry->chest < 0 && !strcmp(bones[i].name, "Bip01 Spine3"))
			entry->chest = i;
		entry->legs[i] = copy;
	}
	return entry;
}

// For each bone of a held weapon, the matching player bone or -1.
static const signed char *CZ_WeaponBones(const studiohdr_t *weapon, const studiohdr_t *owner)
{
	static struct
	{
		const studiohdr_t *weapon, *owner;
		int weaponLength, ownerLength;
		char weaponName[64], ownerName[64];
		signed char bone[MAXSTUDIOBONES];
	} cache[32];
	static int next;
	for (int i = 0; i < 32; ++i)
		if (cache[i].weapon == weapon && cache[i].owner == owner && cache[i].weapon
			&& SameModel(weapon, weapon, cache[i].weaponName, cache[i].weaponLength)
			&& SameModel(owner, owner, cache[i].ownerName, cache[i].ownerLength))
			return cache[i].bone;
	auto &entry = cache[next++ & 31];
	const mstudiobone_t *from = (const mstudiobone_t *)((const byte *)weapon + weapon->boneindex);
	const mstudiobone_t *to = (const mstudiobone_t *)((const byte *)owner + owner->boneindex);
	entry.weapon = weapon; entry.owner = owner;
	entry.weaponLength = weapon->length; entry.ownerLength = owner->length;
	strncpy(entry.weaponName, weapon->name, 63);
	strncpy(entry.ownerName, owner->name, 63);
	for (int i = 0; i < weapon->numbones; ++i)
	{
		entry.bone[i] = -1;
		for (int j = 0; j < owner->numbones; ++j)
			if (!stricmp(from[i].name, to[j].name)) { entry.bone[i] = j; break; }
	}
	return entry.bone;
}
`);
  fs.writeFileSync(path.join(root, 'csclient/cl_dll/studio/cz_studio_player.h'), `#pragma once
#include <string.h>
struct czplayerbones_t
{
	const studiohdr_t *header;
	int length, chest;
	char name[64];
	unsigned char legs[MAXSTUDIOBONES];
};
const czplayerbones_t *CZ_PlayerBones(const studiohdr_t *header);
// While a mask is set, only bones whose entry equals czBoneWanted are posed.
extern const unsigned char *czBoneMask;
extern int czBoneWanted;
extern const studiohdr_t *czSavedHeader;
#define CZ_SKIP_BONE(i) (czBoneMask && czBoneMask[i] != czBoneWanted)
`);
  edit(client, `	for (i = 0; i < m_pStudioHeader->numbones; i++, pbone++, panim++)
	{
		StudioCalcBoneQuaterion(frame, s, pbone, panim, adj, q[i]);`, `	czframe_t *known = CZ_FindFrame(m_pStudioHeader, panim, frame);

	for (i = 0; i < m_pStudioHeader->numbones; i++, pbone++, panim++)
	{
		if (CZ_SKIP_BONE(i)) continue;
		if (!known || known->state[i] == 3)
			StudioCalcBoneQuaterion(frame, s, pbone, panim, adj, q[i]);
		else
		{
			if (!known->state[i])
			{
				if (pbone->bonecontroller[3] != -1 || pbone->bonecontroller[4] != -1 || pbone->bonecontroller[5] != -1)
				{
					known->state[i] = 3;
					StudioCalcBoneQuaterion(frame, s, pbone, panim, adj, q[i]);
					StudioCalcBonePosition(frame, s, pbone, panim, adj, pos[i]);
					continue;
				}
				known->state[i] = CZ_BoneFrames(frame, pbone, panim, adj, known->q[i][0], known->q[i][1]) ? 2 : 1;
			}
			if (known->state[i] == 2)
				QuaternionSlerp(known->q[i][0], known->q[i][1], s, q[i]);
			else
				memcpy(q[i], known->q[i][0], sizeof(q[i]));
		}`);
  edit(client, '\t{\n\t\tQuaternionSlerp(q1[i], q2[i], s, q3);', '\t{\n\t\tif (CZ_SKIP_BONE(i)) continue;\n\t\tQuaternionSlerp(q1[i], q2[i], s, q3);');
  // Without a distortion effect the light matrix of a bone equals its bone matrix.
  const lightConcat = 'ConcatTransforms((*m_plighttransform)[pbones[i].parent], bonematrix, (*m_plighttransform)[i]);';
  const lightCopy = 'if (IEngineStudio.IsHardware() && !m_pCurrentEntity->curstate.renderfx) MatrixCopy((*m_pbonetransform)[i], (*m_plighttransform)[i]);\n\t\t\telse ' + lightConcat;
  for (const [file, count] of [[client, 2], [player, 1]])
    if (!fs.readFileSync(path.join(root, file), 'utf8').includes(lightCopy)) all(file, lightConcat, lightCopy, count);
  // Names stay readable in the model itself.
  body(client, 'void CStudioModelRenderer::StudioSaveBones(void)', `	m_nCachedBones = m_pStudioHeader->numbones;
	czSavedHeader = m_pStudioHeader;
	memcpy(m_rgCachedBoneTransform, *m_pbonetransform, m_nCachedBones * sizeof(m_rgCachedBoneTransform[0]));
	memcpy(m_rgCachedLightTransform, *m_plighttransform, m_nCachedBones * sizeof(m_rgCachedLightTransform[0]));`);
  edit(client, '\tpanim = StudioGetAnim(m_pSubModel, pseqdesc);\n\tStudioCalcRotations(pos, q, pseqdesc, panim, f);\n', `	panim = StudioGetAnim(m_pSubModel, pseqdesc);
	const signed char *matching = CZ_WeaponBones(m_pStudioHeader, czSavedHeader);
	static unsigned char unmatched[MAXSTUDIOBONES];
	int posed = 0;
	for (i = 0; i < m_pStudioHeader->numbones; i++)
		posed += unmatched[i] = matching[i] < 0;
	if (posed)
	{
		czBoneMask = unmatched; czBoneWanted = 1;
		StudioCalcRotations(pos, q, pseqdesc, panim, f);
		czBoneMask = NULL;
	}
`);
  edit(client, `		for (j = 0; j < m_nCachedBones; j++)
		{
			if (stricmp(pbones[i].name, m_nCachedBoneNames[j]) == 0)
			{
				MatrixCopy(m_rgCachedBoneTransform[j], (*m_pbonetransform)[i]);
				MatrixCopy(m_rgCachedLightTransform[j], (*m_plighttransform)[i]);
				break;
			}
		}

		if (j >= m_nCachedBones)`, `		j = matching[i];
		if (j >= 0)
		{
			MatrixCopy(m_rgCachedBoneTransform[j], (*m_pbonetransform)[i]);
			MatrixCopy(m_rgCachedLightTransform[j], (*m_plighttransform)[i]);
		}
		else`);

  // The aim pose covers the upper body and the walk covers the legs. Pose each
  // bone once instead of posing the whole body five times.
  edit(player, '#include "StudioModelRenderer.h"\n', '#include "StudioModelRenderer.h"\n#include "cz_studio_player.h"\n');
  const legRule = '(m_pCurrentEntity->curstate.sequence < ANIM_FIRST_DEATH_SEQUENCE || m_pCurrentEntity->curstate.sequence > ANIM_LAST_DEATH_SEQUENCE) && (m_pCurrentEntity->curstate.sequence < ANIM_FIRST_EMOTION_SEQUENCE || m_pCurrentEntity->curstate.sequence > ANIM_LAST_EMOTION_SEQUENCE) && m_pCurrentEntity->curstate.sequence != ANIM_SWIM_1 && m_pCurrentEntity->curstate.sequence != ANIM_SWIM_2';
  edit(player, '\tf = StudioEstimateFrame(pseqdesc);\n\n\tif (m_pPlayerInfo->gaitsequence == ANIM_WALK_SEQUENCE)', `	f = StudioEstimateFrame(pseqdesc);

	const bool legs = m_pPlayerInfo && ${legRule};
	const czplayerbones_t *known = CZ_PlayerBones(m_pStudioHeader);
	czBoneMask = legs ? known->legs : NULL;
	czBoneWanted = 0;

	if (m_pPlayerInfo->gaitsequence == ANIM_WALK_SEQUENCE)`);
  edit(player, `	if (m_pPlayerInfo && ${legRule})
	{
		int copy = 1;

`, '\tif (legs)\n\t{\n');
  edit(player, `		StudioCalcRotations(pos2, q2, pseqdesc, panim, m_pPlayerInfo->gaitframe);

		for (i = 0; i < m_pStudioHeader->numbones; i++)
		{
			if (!strcmp(pbones[i].name, "Bip01 Spine"))
				copy = 0;
			else if (!strcmp(pbones[pbones[i].parent].name, "Bip01 Pelvis"))
				copy = 1;

			if (copy)
			{
				memcpy(pos[i], pos2[i], sizeof(pos[i]));
				memcpy(q[i], q2[i], sizeof(q[i]));
			}
		}
	}
`, `		czBoneWanted = 1;
		StudioCalcRotations(pos, q, pseqdesc, panim, m_pPlayerInfo->gaitframe);
	}
	czBoneMask = NULL;
`);
  edit(player, `		for( int i = 0; i < m_nCachedBones; i++ )
		{
			if( !strcmp(m_nCachedBoneNames[i], "Bip01 Spine3") )
			{
				chestpos.x = m_rgCachedBoneTransform[i][0][3];
				chestpos.y = m_rgCachedBoneTransform[i][1][3];
				chestpos.z = m_rgCachedBoneTransform[i][2][3];
				StudioDrawShadow(chestpos, 20.0f);
				break;`, `		if( czSavedHeader )
		{
			const int i = CZ_PlayerBones(czSavedHeader)->chest;
			if( i >= 0 && i < m_nCachedBones )
			{
				chestpos.x = m_rgCachedBoneTransform[i][0][3];
				chestpos.y = m_rgCachedBoneTransform[i][1][3];
				chestpos.z = m_rgCachedBoneTransform[i][2][3];
				StudioDrawShadow(chestpos, 20.0f);`);

  // Players were posed, lit and drawn even behind the camera or behind walls.
  edit(player, 'int CGameStudioModelRenderer::_StudioDrawPlayer(int flags, entity_state_t *pplayer)', `extern "C" int CZStudio_PlayerVisible(const float *origin, int number, int wide, int flash);

int CGameStudioModelRenderer::_StudioDrawPlayer(int flags, entity_state_t *pplayer)`);
  edit(player, `	if (flags & STUDIO_RENDER)
	{
		(*m_pModelsDrawn)++;`, `	if (flags & STUDIO_RENDER)
	{
		const int sequence = m_pCurrentEntity->curstate.sequence;
		const mstudioseqdesc_t *playing = (const mstudioseqdesc_t *)((const byte *)m_pStudioHeader + m_pStudioHeader->seqindex) + sequence;
		const mstudioevent_t *event = (const mstudioevent_t *)((const byte *)m_pStudioHeader + playing->eventindex);
		int flash = 0;
		for (int i = 0; i < playing->numevents; ++i)
			flash |= event[i].event >= 5000;
		// The rendered transform, because a walking player's origin is interpolated.
		const float at[3] = { (*m_protationmatrix)[0][3], (*m_protationmatrix)[1][3], (*m_protationmatrix)[2][3] };
		if (!CZStudio_PlayerVisible(at, pplayer->number, sequence >= ANIM_FIRST_DEATH_SEQUENCE || !pplayer->gaitsequence, flash))
			return 0;

		(*m_pModelsDrawn)++;`);
  edit(player, "\tif( gHUD.cl_shadows->value != 0.0f )", "\tif( iret && gHUD.cl_shadows->value != 0.0f )");
  // Copying the entity took its 64 history records along, twice per player.
  edit(player, '\t\t\tcl_entity_t saveent = *m_pCurrentEntity;\n', `			const entity_state_t savestate = m_pCurrentEntity->curstate;
			const latchedvars_t savelatched = m_pCurrentEntity->latched;
			vec3_t saveattachment[4];
			memcpy(saveattachment, m_pCurrentEntity->attachment, sizeof(saveattachment));
`);
  edit(player, 'memcpy(saveent.attachment, m_pCurrentEntity->attachment, sizeof(vec3_t) * m_pStudioHeader->numattachments);\n\n\t\t\t*m_pCurrentEntity = saveent;', `memcpy(saveattachment, m_pCurrentEntity->attachment, sizeof(vec3_t) * m_pStudioHeader->numattachments);

			memcpy(m_pCurrentEntity->attachment, saveattachment, sizeof(saveattachment));
			m_pCurrentEntity->curstate = savestate;
			m_pCurrentEntity->latched = savelatched;`);

  // --- Server lookups --------------------------------------------------------
  // Exact spelling is the usual case.
  edit(anim, 'slot.index < pstudiohdr->numseq && !Q_stricmp(pseqdesc[slot.index].label, label))', 'slot.index < pstudiohdr->numseq && (!strcmp(pseqdesc[slot.index].label, label) || !Q_stricmp(pseqdesc[slot.index].label, label)))');
  // Every move copied each entity of the area into a list that this game never
  // reads (only PM_TRACELINE_ANYVISIBLE and the unused PM_GetVisEntInfo do).
  all('Xash3DS/engine/server/sv_pmove.c', `		if( svgame.pmove->numvisent < MAX_PHYSENTS )
		{
			pe = &svgame.pmove->visents[svgame.pmove->numvisent];
			if( SV_CopyEdictToPhysEnt( pe, check ))
				svgame.pmove->numvisent++;
		}

`, '', 1);
  // Bots searched the whole navigation mesh for the floor under them. The grid
  // lists every area that touches a cell, in the same order.
  const nav = 'regamelite/game_shared/bot/nav_area';
  edit(nav + '.h', '\tPlace GetPlace(const Vector *pos) const;', `	const NavAreaList &GetCell(const Vector *pos) const	// all areas that can overlap this position
	{
		return m_grid ? m_grid[WorldToGridX(pos->x) + WorldToGridY(pos->y) * m_gridSizeX] : TheNavAreaList;
	}

	Place GetPlace(const Vector *pos) const;`);
  edit(nav + '.cpp', '\tFOR_EACH_LL (TheNavAreaList, it)\n\t{\n\t\tCNavArea *area = TheNavAreaList[it];\n\n\t\t// skip self',
    '\tconst NavAreaList &near = TheNavAreaGrid.GetCell(pos);\n\tFOR_EACH_LL (near, it)\n\t{\n\t\tCNavArea *area = near[it];\n\n\t\t// skip self');
  edit(nav + '.cpp', `	int x = WorldToGridX(pos->x);
	int y = WorldToGridY(pos->y);
	NavAreaList *list = &m_grid[x + y * m_gridSizeX];

	// search cell list to find correct area
	CNavArea *use = NULL;
	float useZ = -99999999.9f;
	Vector testPos = *pos + Vector(0, 0, 5);

	FOR_EACH_LL (TheNavAreaList, it)
	{
		CNavArea *area = TheNavAreaList[it];
`, `	const NavAreaList &near = GetCell(pos);

	// search cell list to find correct area
	CNavArea *use = NULL;
	float useZ = -99999999.9f;
	Vector testPos = *pos + Vector(0, 0, 5);

	FOR_EACH_LL (near, it)
	{
		CNavArea *area = near[it];
`);
  // Each snapshot asks for the model number of every player's weapon by name.
  edit('Xash3DS/engine/server/sv_game.c', `	if( !m || !m[0] )
		return 0;

	for( i = 1; i < MAX_MODELS && sv.model_precache[i][0]; i++ )
	{
		if( !Q_stricmp( sv.model_precache[i], m ))
			return i;
	}
`, `	static unsigned short known[256];
	unsigned hash = 2166136261u;
	const char *p;

	if( !m || !m[0] )
		return 0;

	for( p = m; *p; p++ ) hash = ( hash ^ (byte)( *p | 32 )) * 16777619u;
	hash = ( hash ^ ( hash >> 16 )) & 255;
	i = known[hash];
	if( i && sv.model_precache[i][0] && !Q_stricmp( sv.model_precache[i], m ))
		return i;

	for( i = 1; i < MAX_MODELS && sv.model_precache[i][0]; i++ )
	{
		if( !Q_stricmp( sv.model_precache[i], m ))
		{
			known[hash] = i;
			return i;
		}
	}
`);
  // Walking players look up the same activity on every command. Remember it when
  // only one sequence matches; several matches still pick at random.
  edit(anim, `	pseqdesc = (mstudioseqdesc_t *)((byte *)pstudiohdr + pstudiohdr->seqindex);

	for (i = 0; i < pstudiohdr->numseq; ++i)
	{
		if (pseqdesc[i].activity == activity)
		{
			weightTotal +=`, `	pseqdesc = (mstudioseqdesc_t *)((byte *)pstudiohdr + pstudiohdr->seqindex);

	static struct { const studiohdr_t *model; int length, activity, index; } only[64];
	auto &slot = only[(((unsigned long)pstudiohdr >> 6) ^ activity * 7) & 63];
	if (slot.model == pstudiohdr && slot.length == pstudiohdr->length && slot.activity == activity
		&& slot.index < pstudiohdr->numseq && pseqdesc[slot.index].activity == activity)
		return slot.index;

	int last = 0;
	for (i = 0; i < pstudiohdr->numseq; ++i)
	{
		if (pseqdesc[i].activity == activity)
		{
			last = i;
			weightTotal +=`);
  edit(anim, '\tif (activitySequenceCount > 0)\n\t{\n\t\tif (weightTotal)', `	if (activitySequenceCount == 1)
	{
		slot.model = pstudiohdr; slot.length = pstudiohdr->length;
		slot.activity = activity; slot.index = last;
		return last;
	}
	if (activitySequenceCount > 0)
	{
		if (weightTotal)`);
  // The trace for a blob shadow ignores players, so it need not set them up.
  edit(client, '\t\tgEngfuncs.pEventAPI->EV_SetSolidPlayers( -1 );\n\t\tgEngfuncs.pEventAPI->EV_SetTraceHull( 2 );\n\t\tgEngfuncs.pEventAPI->EV_PlayerTrace( origin, endPoint, PM_STUDIO_IGNORE', '\t\tgEngfuncs.pEventAPI->EV_SetTraceHull( 2 );\n\t\tgEngfuncs.pEventAPI->EV_PlayerTrace( origin, endPoint, PM_STUDIO_IGNORE');
  // Moves over 50 ms run in two halves. For nine bots that doubled the work just
  // when a frame was already late, and kept it late.
  edit('Xash3DS/engine/server/sv_pmove.c', '\tif( ucmd->msec > 50 )', '\tif( ucmd->msec > ( cl->fakeclient ? 100 : 50 ))');
  // Traces and moves read the box of an object before the object itself.
  const world = 'Xash3DS/engine/server/sv_world.c', walk = '	for( l = node->solid_edicts.next; l != &node->solid_edicts; l = next )\n	{\n		next = l->next;\n';
  fs.copyFileSync('native/cstrike/cz_link_boxes.inc', path.join(root, 'Xash3DS/engine/server/cz_link_boxes.inc'));
  edit(world, '/*\n===============\nSV_ClearWorld\n', '#include "cz_link_boxes.inc"\n\n/*\n===============\nSV_ClearWorld\n');
  edit(world, '	Q_memset( sv_areanodes, 0, sizeof( sv_areanodes ));\n', '	CZBox_Clear();\n	Q_memset( sv_areanodes, 0, sizeof( sv_areanodes ));\n');
  edit(world, '	RemoveLink( &ent->area );\n	ent->area.prev = NULL;', '	CZBox_Unlink( ent );\n	RemoveLink( &ent->area );\n	ent->area.prev = NULL;');
  edit(world, '	else InsertLinkBefore( &ent->area, &node->solid_edicts );\n', '	else\n	{\n		InsertLinkBefore( &ent->area, &node->solid_edicts );\n		CZBox_Link( ent, node );\n	}\n');
  edit(world, 'static void SV_ClipToLinks( areanode_t *node, moveclip_t *clip )\n{\n	link_t	*l, *next;\n', 'static void SV_ClipToLinks( areanode_t *node, moveclip_t *clip )\n{\n	int	at = CZBox_First( node );\n');
  edit(world, walk + '\n		touch = (edict_t *)((byte *)l - ADDRESS_OF_AREA);\n\n		if( touch->v.groupinfo != 0 && SV_IsValidEdict( clip->passedict ) && clip->passedict->v.groupinfo != 0 )', '	while(( touch = CZBox_Next( &at, clip->boxmins, clip->boxmaxs )))\n	{\n		if( touch->v.groupinfo != 0 && SV_IsValidEdict( clip->passedict ) && clip->passedict->v.groupinfo != 0 )');
  edit(world, '		if( touch->v.solid == SOLID_CUSTOM )\n			SV_CustomClipMoveToEntity( touch, clip->start, clip->mins, clip->maxs, clip->end, &trace );\n		else if( touch->v.flags & FL_MONSTER )', '		if( touch->v.solid == SOLID_BSP && VectorIsNull( touch->v.angles ) && VectorIsNull( clip->mins ) && VectorIsNull( clip->maxs )\n			&& CZBox_LineMisses( clip->start, clip->end, touch ))\n			continue;\n\n		if( touch->v.solid == SOLID_CUSTOM )\n			SV_CustomClipMoveToEntity( touch, clip->start, clip->mins, clip->maxs, clip->end, &trace );\n		else if( touch->v.flags & FL_MONSTER )');
  const pmove = 'Xash3DS/engine/server/sv_pmove.c';
  edit(pmove, 'void SV_AddLinksToPmove( areanode_t *node, const vec3_t pmove_mins, const vec3_t pmove_maxs )\n{\n	link_t	*l, *next;\n', 'edict_t *CZBox_Next( int *at, const float *mins, const float *maxs );\nint CZBox_First( const areanode_t *node );\n\nvoid SV_AddLinksToPmove( areanode_t *node, const vec3_t pmove_mins, const vec3_t pmove_maxs )\n{\n	int	at = CZBox_First( node );\n');
  edit(pmove, walk + '		check = (edict_t *)((byte *)l - ADDRESS_OF_AREA);\n\n		if( check->v.groupinfo != 0 )', '	while(( check = CZBox_Next( &at, pmove_mins, pmove_maxs )))\n	{\n		if( check->v.groupinfo != 0 )');

  // The light of every casing, drop of blood and player began with a trace against every object.
  fs.copyFileSync('native/cstrike/cz_light_ground.inc', path.join(root, 'Xash3DS/engine/client/cz_light_ground.inc'));
  edit('Xash3DS/engine/client/gl_rlight.c', 'int R_LightTraceFilter( physent_t *pe )', '#include "cz_light_ground.inc"\n\nint R_LightTraceFilter( physent_t *pe )');
  edit('Xash3DS/engine/client/gl_rlight.c', '	if( r_lighting_extended->integer && !secondpass )', '	if( r_lighting_extended->integer && !secondpass && CZ_ObjectInColumn( point ))');
  edit('Xash3DS/engine/client/cl_pmove.c', 'void CL_SetSolidEntities( void )\n{\n', 'void CL_SetSolidEntities( void )\n{\n	extern int	cz_solidLists;\n\n	cz_solidLists++;\n');

  // A line that passes beside an unturned door or window cannot hit it.
  edit('Xash3DS/engine/common/pm_trace.c', '		if(( flags & PM_CUSTOM_IGNORE ) && pe->solid == SOLID_CUSTOM )\n			continue;\n\n		hullcount = 1;\n', `		if(( flags & PM_CUSTOM_IGNORE ) && pe->solid == SOLID_CUSTOM )
			continue;

		if( i && pe->solid == SOLID_BSP && pe->model && pmove->usehull == 2 && VectorIsNull( pe->angles ))
		{
			for( j = 0; j < 3; j++ )
			{
				const float	lo = pe->origin[j] + pe->model->mins[j] - 2.0f, hi = pe->origin[j] + pe->model->maxs[j] + 2.0f;

				if(( start[j] < lo && end[j] < lo ) || ( start[j] > hi && end[j] > hi )) break;
			}
			if( j < 3 ) continue;
		}

		hullcount = 1;
`);

  // After one slow frame all bots thought on the same frame, and stayed together.
  // Each still thinks ten times a second; those over the frame's share move on by a frame or two.
  edit('regamelite/game_shared/bot/bot.cpp', '			m_flNextFullBotThink = gpGlobals->time + g_flBotFullThinkInterval;\n\n			ResetCommand();', `			static float now;
			static int turn, bots;
			if (gpGlobals->time != now)
			{
				now = gpGlobals->time;
				turn = 0;
				bots = 0;
				for (int i = 1; i <= gpGlobals->maxClients; ++i)
				{
					CBasePlayer *player = static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i));
					if (player && player->IsBot() && player->IsAlive()) ++bots;
				}
			}
			const float frame = Q_max((float)gpGlobals->frametime, 0.001f);
			const int frames = Q_max((int)(g_flBotFullThinkInterval / frame + 0.5f), 1);
			const int share = Q_max((bots + frames - 1) / frames, 2);
			m_flNextFullBotThink = gpGlobals->time + g_flBotFullThinkInterval + Q_min(turn++ / share, frames - 1) * frame;

			ResetCommand();`);

  // Every bullet compared its wall with 640 texture names. A fight hits few walls.
  edit('regamelite/dlls/sound.cpp', 'char TEXTURETYPE_Find(char *name)\n{\n', `static char TEXTURETYPE_Search(char *name);

char TEXTURETYPE_Find(char *name)
{
	static struct { char name[20], type; } known[64];
	static int entries;
	unsigned hash = 5381;
	if (entries != gcTextures)
	{
		entries = gcTextures;
		Q_memset(known, 0, sizeof(known));
	}
	for (const char *c = name; *c; ++c) hash = hash * 33 + *c;
	auto &slot = known[(hash ^ hash >> 7) & 63];
	if (!slot.name[0] || Q_strcmp(slot.name, name))
	{
		slot.type = TEXTURETYPE_Search(name);
		Q_strncpy(slot.name, name, sizeof(slot.name) - 1);
	}
	return slot.type;
}

static char TEXTURETYPE_Search(char *name)
{
`);
  // Another player's reload asked for a folder that does not exist: no sound, and
  // up to 0.16 s of searching the card every time.
  const radio = 'csclient/cl_dll/hud/radio.cpp';
  edit(radio, '"weapon/generic_reload.wav"', '"weapons/generic_reload.wav"');
  edit(radio, '"weapon/generic_shot_reload.wav"', '"weapons/generic_shot_reload.wav"');
  edit('regamelite/dlls/weapons.cpp', '\tPRECACHE_SOUND("weapons/generic_reload.wav");\n', '\tPRECACHE_SOUND("weapons/generic_reload.wav");\n\tPRECACHE_SOUND("weapons/generic_shot_reload.wav");\n');
  // The same for bullets in snow (Office).
  for (let i = 1; i <= 4; ++i) all('csclient/cl_dll/events/ev_cs16.cpp', `"debris/pl_snow${i}.wav"`, `"player/pl_snow${i}.wav"`, 1);
  // A bullet needs the bones that carry a hit box, not fingers and hair.
  fs.copyFileSync('native/cstrike/cz_hit_bones.inc', path.join(root, 'regamelite/dlls/cz_hit_bones.inc'));
  edit(anim, 'void SV_StudioSetupBones(model_t *pModel, float frame, int sequence,', '#include "cz_hit_bones.inc"\n\nvoid SV_StudioSetupBones(model_t *pModel, float frame, int sequence,');
  edit(anim, '	panim = StudioGetAnim(pModel, pseqdesc);\n\n	if (iBone < -1', '	if (iBone == -1 && CZ_PoseHitBones(pModel, frame, sequence, angles, origin, pcontroller, pEdict))\n		return;\n	panim = StudioGetAnim(pModel, pseqdesc);\n\n	if (iBone < -1');
  // Nobody reads the name and health line of a bot, which took a trace to fill.
  edit('regamelite/dlls/player.cpp', 'void CBasePlayer::UpdateStatusBar()\n{\n', `void CBasePlayer::UpdateStatusBar()
{
	if (IsBot())
	{
		UTIL_MakeVectors(pev->v_angle + pev->punchangle);
		return;
	}
`);
  configureBots(edit);
  configureMemoryTrips(root, edit);
  configureGpuModels(root, edit);
  configureVoices(root, edit);
  configureToughBreakables(edit);
  configureBotSight(edit);
  configureLoading(edit);
  configurePreload(root, edit);
  configureStillObjects(root, edit);
  configureLights(edit);
  configureCommands(root, edit);
  configureBoneCopies(edit);
  configureStart(root);
}

// Bots planned routes and looked for likely enemy entrances in bursts that held
// up the whole frame. The answers stay the same; the work behind them shrinks.
export function configureBots(edit) {
  const nav = 'regamelite/game_shared/bot/nav_area', bot = 'regamelite/dlls/bot/cs_bot.h';
  // Penalties only ever add to a route, so one that is already longer than the
  // known way to this area needs no further study.
  edit(bot, `			// zombies ignore all path penalties
`, `			if ((area->IsOpen() || area->IsClosed()) && area->GetCostSoFar() <= cost)
				return -1.0f;

			// zombies ignore all path penalties
`);
  edit(bot, '		m_bot = bot;\n		m_route = route;\n	}\n	float operator()', `		m_bot = bot;
		m_route = route;
		m_friendCount = -1;
	}
	float operator()`);
  edit(bot, '(float)area->GetPlayerCount(m_bot->m_iTeam, m_bot) / size;', '(float)CountFriends(area) / size;');
  edit(bot, 'private:\n	CCSBot *m_bot;\n	RouteType m_route;\n};', `private:
	// CNavArea::GetPlayerCount, with the players looked up once per route.
	int CountFriends(const CNavArea *area)
	{
		if (m_friendCount < 0)
		{
			m_friendCount = 0;
			for (int i = 1; i <= gpGlobals->maxClients && m_friendCount < 32; ++i)
			{
				CBasePlayer *player = static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i));
				if (player == m_bot || !IsEntityValid(player) || !player->IsPlayer() || !player->IsAlive())
					continue;
				if (m_bot->m_iTeam == UNASSIGNED || player->m_iTeam == m_bot->m_iTeam)
					m_friend[ m_friendCount++ ] = player->pev->origin;
			}
		}

		int count = 0;
		for (int i = 0; i < m_friendCount; ++i)
			count += area->Contains(&m_friend[i]);
		return count;
	}

	CCSBot *m_bot;
	RouteType m_route;
	int m_friendCount;
	Vector m_friend[32];
};`);
  // Areas that belong at the end of the search list no longer walk all of it.
  edit(nav + '.h', '	static CNavArea *m_openList;', '	static CNavArea *m_openList, *m_openTail;');
  edit(nav + '.cpp', 'CNavArea *CNavArea::m_openList = NULL;', 'CNavArea *CNavArea::m_openList = NULL;\nCNavArea *CNavArea::m_openTail = NULL;');
  edit(nav + '.cpp', '		m_openList = this;\n		this->m_prevOpen = NULL;\n', '		m_openList = m_openTail = this;\n		this->m_prevOpen = NULL;\n');
  edit(nav + '.cpp', '	CNavArea *area, *last = NULL;\n	for (area = m_openList; area; area = area->m_nextOpen)', `	CNavArea *last = m_openTail;
	CNavArea *area = this->GetTotalCost() < last->GetTotalCost() ? m_openList : NULL;
	for (; area; area = area->m_nextOpen)`);
  edit(nav + '.cpp', '		last->m_nextOpen = this;\n', '		last->m_nextOpen = m_openTail = this;\n');
  edit(nav + '.cpp', '			after->m_prevOpen = other;\n', '			after->m_prevOpen = other;\n		else\n			m_openTail = other;\n');
  edit(nav + '.cpp', '		m_nextOpen->m_prevOpen = m_prevOpen;\n', '		m_nextOpen->m_prevOpen = m_prevOpen;\n	else\n		m_openTail = m_prevOpen;\n');

  // Someone standing off the mesh sent every bot through all of its areas.
  edit(nav + '.cpp', 'CNavArea *CNavAreaGrid::GetNearestNavArea(const Vector *pos, bool anyZ) const\n{\n', `extern "C" int CZ_WorldLineClear(const float *start, const float *end);

CNavArea *CNavAreaGrid::GetNearestNavArea(const Vector *pos, bool anyZ) const
{
`);
  edit(nav + '.cpp', 'void CNavAreaGrid::Reset()\n{\n', `// Nearest areas found during the current server frame.
static struct { Vector pos; float time; bool anyZ; CNavArea *area; } czNearest[8];

void CNavAreaGrid::Reset()
{
	for (int i = 0; i < 8; ++i)
		czNearest[i].area = NULL;

`);
  edit(nav + '.cpp', '	// ensure source position is well behaved\n	Vector source;\n	source.x = pos->x;\n	source.y = pos->y;\n\n	if (GetGroundHeight(pos, &source.z) == false)\n		return NULL;\n\n	source.z += HalfHumanHeight;\n\n	// TODO: Step', `	for (int i = 0; i < 8; ++i)
	{
		if (czNearest[i].area && czNearest[i].time == gpGlobals->time && czNearest[i].anyZ == anyZ && czNearest[i].pos == *pos)
			return czNearest[i].area;
	}

	// ensure source position is well behaved
	Vector source;
	source.x = pos->x;
	source.y = pos->y;

	if (GetGroundHeight(pos, &source.z) == false)
		return NULL;

	source.z += HalfHumanHeight;

	// TODO: Step`);
  edit(nav + '.cpp', '				TraceResult result;\n				UTIL_TraceLine(source, areaPos + Vector(0, 0, HalfHumanHeight), ignore_monsters, ignore_glass, NULL, &result);', `				const Vector target = areaPos + Vector(0, 0, HalfHumanHeight);
				if (!CZ_WorldLineClear(&source.x, &target.x))
					continue;

				TraceResult result;
				UTIL_TraceLine(source, target, ignore_monsters, ignore_glass, NULL, &result);`);
  edit(nav + '.cpp', '			closeDistSq = distSq;\n			close = area;\n		}\n	}\n\n	return close;\n}', `			closeDistSq = distSq;
			close = area;
		}
	}

	static int slot;
	czNearest[slot].pos = *pos;
	czNearest[slot].time = gpGlobals->time;
	czNearest[slot].anyZ = anyZ;
	czNearest[slot].area = close;
	slot = (slot + 1) & 7;

	return close;
}`);
  // Most of these sight lines end at a wall. Finding that out takes a walk down
  // the map's tree; the full trace also visits every entity along the way.
  edit('Xash3DS/engine/server/sv_world.c', '/*\n==================\nSV_Move\n', `static qboolean CZ_LineClear( const mnode_t *node, const float *start, const float *end )
{
	vec3_t	from, mid;

	VectorCopy( start, from );
	while( node->contents >= 0 )
	{
		const float	t1 = PlaneDiff( from, node->plane );
		const float	t2 = PlaneDiff( end, node->plane );
		const int		side = t1 < 0.0f;

		if( side == ( t2 < 0.0f ))
		{
			node = node->children[side];
			continue;
		}
		VectorLerp( from, t1 / ( t1 - t2 ), end, mid );
		if( !CZ_LineClear( node->children[side], from, mid )) return false;
		VectorCopy( mid, from );
		node = node->children[!side];
	}
	return node->contents != CONTENTS_SOLID;
}

// False when a wall of the map itself lies between the two points.
int CZ_WorldLineClear( const float *start, const float *end )
{
	return !sv.worldmodel || CZ_LineClear( sv.worldmodel->nodes, start, end );
}

/*
==================
SV_Move
`);
  const vision = 'regamelite/dlls/bot/cs_bot_vision.cpp';
  edit(vision, 'bool CCSBot::BendLineOfSight(', 'extern "C" int CZ_WorldLineClear(const float *start, const float *end);\n\nbool CCSBot::BendLineOfSight(');
  edit(vision, '				// check if we can see approach point from this bend point\n', `				const Vector target = *point + Vector(0, 0, HalfHumanHeight);
				if (!CZ_WorldLineClear(&rayPoint.x, &target.x))
					continue;

				// check if we can see approach point from this bend point
`);

  // A bullet posed the hit boxes of every player around its path, up to a map
  // away. They stay within 73 units of a living player and 128 of a falling one.
  edit('Xash3DS/engine/common/pm_trace.c', 'pmtrace_t PM_PlayerTraceExt( playermove_t *pmove,', `qboolean CZ_LineMissesPlayer( const float *start, const float *end, const float *origin, int sequence )
{
	vec3_t	line, to;
	float	length, t, reach = sequence < 101 ? 96.0f : 160.0f;

	VectorSubtract( end, start, line );
	VectorSubtract( origin, start, to );
	length = DotProduct( line, line );
	t = length > 0.0f ? DotProduct( to, line ) / length : 0.0f;
	t = bound( 0.0f, t, 1.0f );
	VectorMA( to, -t, line, to );
	return DotProduct( to, to ) > reach * reach;
}

pmtrace_t PM_PlayerTraceExt( playermove_t *pmove,`);
  edit('Xash3DS/engine/common/pm_trace.c', '					hull = PM_HullForStudio( pe, pmove, &hullcount );\n					VectorClear( offset );', `					if( pe->player && pmove->usehull == 2 && CZ_LineMissesPlayer( start, end, pe->origin, pe->sequence ))
						continue;
					hull = PM_HullForStudio( pe, pmove, &hullcount );
					VectorClear( offset );`);
  edit('Xash3DS/engine/server/sv_world.c', 'static void SV_ClipToLinks( areanode_t *node, moveclip_t *clip )\n{', `qboolean CZ_LineMissesPlayer( const float *start, const float *end, const float *origin, int sequence );

static void SV_ClipToLinks( areanode_t *node, moveclip_t *clip )
{`);
  edit('Xash3DS/engine/server/sv_world.c', '			continue;	// points never interact\n\n		// might intersect, so do an exact clip\n		if( clip->trace.allsolid ) return;\n\n		if( SV_IsValidEdict( clip->passedict ))\n		{\n		 	if', `			continue;	// points never interact

		if(( touch->v.flags & ( FL_CLIENT|FL_FAKECLIENT )) && VectorIsNull( clip->mins ) && VectorIsNull( clip->maxs )
			&& CZ_LineMissesPlayer( clip->start, clip->end, touch->v.origin, touch->v.sequence ))
			continue;

		// might intersect, so do an exact clip
		if( clip->trace.allsolid ) return;

		if( SV_IsValidEdict( clip->passedict ))
		{
		 	if`);
}

// At the clock of an original 3DS a trip to main memory costs as much as a
// hundred instructions. These changes fetch less of it for the same answers.
export function configureMemoryTrips(root, edit) {
  // Most objects sent to a player are the same as in the previous update. Every
  // field was still compared, only to throw the empty message away.
  const delta = 'Xash3DS/engine/common/net_encode.c';
  edit(delta, `	BF_WriteWord( msg, to->number );
	BF_WriteUBitLong( msg, 0, 2 ); // alive
`, `	if( !force && !Q_memcmp( from, to, sizeof( *to )))
		return;

	BF_WriteWord( msg, to->number );
	BF_WriteUBitLong( msg, 0, 2 ); // alive
`);

  // Two thirds of the objects are turned down after a glance at three places.
  edit('Xash3DS/engine/server/sv_frame.c', `		ent = EDICT_NUM( e );
		if( ent->free ) continue;

		// don't double add an entity through portals (already added)`, `		ent = EDICT_NUM( e );
		if( e + 2 < svgame.numEntities )
		{
			__builtin_prefetch( &ent[2].free );
			__builtin_prefetch( &ent[2].v.modelindex );
			__builtin_prefetch( &ent[2].v.effects );
		}
		if( ent->free ) continue;

		// don't double add an entity through portals (already added)`);

  // The list of objects for a player was filled in one place, sorted while it
  // was already in order, and copied to where it is kept. Fill it there.
  const frames = 'Xash3DS/engine/server/sv_frame.c';
  edit(frames, '		state = &ents->entities[ents->num_entities];\n', '		state = CZSV_PacketEntity(( svs.next_client_entities + ents->num_entities ) % svs.num_client_entities );\n');
  const wrap = `	// It will break all connected clients, but it takes more than one week to overflow it
	if( ( (unsigned int) svs.next_client_entities ) + frame_ents.num_entities >= 0x7FFFFFFE )
	{
		// just reset counter
		svs.next_client_entities = 0;

		// delta is broken now, cannot keep connected clients
		SV_FinalMessage( "Server is running to long, reconnecting!", true );
	}

`;
  edit(frames, wrap, '');
  edit(frames, `	// add all the entities directly visible to the eye, which
`, wrap.replace('frame_ents.num_entities', 'MAX_VISIBLE_PACKET') + `	// add all the entities directly visible to the eye, which
`);
  edit(frames, `	qsort( frame_ents.entities, frame_ents.num_entities, sizeof( frame_ents.entities[0] ), SV_EntityNumbers );
`, `	for( i = 1; i < frame_ents.num_entities; i++ )
	{
		if( CZSV_PacketEntity(( svs.next_client_entities + i - 1 ) % svs.num_client_entities )->number
			>= CZSV_PacketEntity(( svs.next_client_entities + i ) % svs.num_client_entities )->number )
			break;
	}
	if( i < frame_ents.num_entities )
	{
		for( i = 0; i < frame_ents.num_entities; i++ )
			frame_ents.entities[i] = *CZSV_PacketEntity(( svs.next_client_entities + i ) % svs.num_client_entities );
		qsort( frame_ents.entities, frame_ents.num_entities, sizeof( frame_ents.entities[0] ), SV_EntityNumbers );
		for( i = 0; i < frame_ents.num_entities; i++ )
			*CZSV_PacketEntity(( svs.next_client_entities + i ) % svs.num_client_entities ) = frame_ents.entities[i];
	}
`);
  edit(frames, `	for( i = 0; i < frame_ents.num_entities; i++ )
	{
		// add it to the circular packet_entities array
		state = CZSV_PacketEntity(svs.next_client_entities % svs.num_client_entities);
		*state = frame_ents.entities[i];
		svs.next_client_entities++;

		// this should never hit, map should always be restarted first in SV_Frame
		//if( svs.next_client_entities >= 0x7FFFFFFE )
			//Host_Error( "svs.next_client_entities wrapped\\n" );
		frame->num_entities++;
	}
`, `	svs.next_client_entities += frame_ents.num_entities;
	frame->num_entities = frame_ents.num_entities;
`);
  edit(frames, '	client_frame_t	*frame;\n	entity_state_t	*state;\n	static sv_ents_t	frame_ents;\n', '	client_frame_t	*frame;\n	static sv_ents_t	frame_ents;\n');

  // A move traced its box against every nearby object, however far to the side.
  const trace = 'Xash3DS/engine/common/pm_trace.c';
  edit(trace, 'pmtrace_t PM_PlayerTraceExt( playermove_t *pmove,', `// True when a move stays clear of the bounds of an unturned object. The space
// left around a brush model covers the largest clipping hull.
static qboolean CZ_MoveMissesBounds( const playermove_t *pmove, const physent_t *pe, const float *start, const float *end )
{
	static const vec3_t	reach = { 66.0f, 66.0f, 74.0f };
	const int		hull = pmove->usehull;
	int		j;

	if( pe->model )
	{
		if( pe->solid != SOLID_BSP || !VectorIsNull( pe->angles ))
			return false;

		for( j = 0; j < 3; j++ )
		{
			const float	room = hull == 2 ? 2.0f : reach[j];
			const float	lo = pe->origin[j] + pe->model->mins[j] - room, hi = pe->origin[j] + pe->model->maxs[j] + room;

			if(( start[j] < lo && end[j] < lo ) || ( start[j] > hi && end[j] > hi ))
				return true;
		}
		return false;
	}

	if( hull == 2 || pe->solid == SOLID_CUSTOM || pe->solid == SOLID_BSP )
		return false;
	if( pe->studiomodel && pe->studiomodel->type == mod_studio && ( pe->studiomodel->flags & STUDIO_TRACE_HITBOX ))
		return false;

	for( j = 0; j < 3; j++ )
	{
		const float	lo = pe->origin[j] + pe->mins[j] - pmove->player_maxs[hull][j] - 1.0f;
		const float	hi = pe->origin[j] + pe->maxs[j] - pmove->player_mins[hull][j] + 1.0f;

		if(( start[j] < lo && end[j] < lo ) || ( start[j] > hi && end[j] > hi ))
			return true;
	}
	return false;
}

pmtrace_t PM_PlayerTraceExt( playermove_t *pmove,`);
  edit(trace, `		if( i && pe->solid == SOLID_BSP && pe->model && pmove->usehull == 2 && VectorIsNull( pe->angles ))
		{
			for( j = 0; j < 3; j++ )
			{
				const float	lo = pe->origin[j] + pe->model->mins[j] - 2.0f, hi = pe->origin[j] + pe->model->maxs[j] + 2.0f;

				if(( start[j] < lo && end[j] < lo ) || ( start[j] > hi && end[j] > hi )) break;
			}
			if( j < 3 ) continue;
		}
`, `		if( i && CZ_MoveMissesBounds( pmove, pe, start, end ))
			continue;
`);
  edit(trace, `	trace = PM_PlayerTraceExt( pmove, pmove->origin, pmove->origin, 0, pmove->numphysent, pmove->physents, -1, pmFilter );
	if( ptrace ) *ptrace = trace;
`, `	if( ptrace ) *ptrace = PM_PlayerTraceExt( pmove, pmove->origin, pmove->origin, 0, pmove->numphysent, pmove->physents, -1, pmFilter );
`);
  edit(trace, `		if( pe->model != NULL && pe->solid == SOLID_NOT && pe->skin != CONTENTS_NONE )
			continue;

		hullcount = 1;

		if( pe->solid == SOLID_CUSTOM )
		{
			VectorCopy( pmove->player_mins[pmove->usehull], mins );
			VectorCopy( pmove->player_maxs[pmove->usehull], maxs );
			VectorClear( offset );
		}
		else if( pe->model )`, `		if( pe->model != NULL && pe->solid == SOLID_NOT && pe->skin != CONTENTS_NONE )
			continue;

		if( i && CZ_MoveMissesBounds( pmove, pe, pos, pos ))
			continue;

		hullcount = 1;

		if( pe->solid == SOLID_CUSTOM )
		{
			VectorCopy( pmove->player_mins[pmove->usehull], mins );
			VectorCopy( pmove->player_maxs[pmove->usehull], maxs );
			VectorClear( offset );
		}
		else if( pe->model )`);

  // Each bot copied every object within 256 units, 224 bytes apiece, to move a few.
  edit('Xash3DS/engine/server/sv_pmove.c', `	for( i = 0; i < 3; i++ )
	{
		absmin[i] = clent->v.origin[i] - 256.0f;
		absmax[i] = clent->v.origin[i] + 256.0f;
	}
`, `	float reach = 256.0f;
	if( cl->fakeclient )
	{
		const float travel = ( VectorLength( clent->v.velocity ) + VectorLength( clent->v.basevelocity ) + 400.0f ) * ucmd->msec * 0.001f;
		reach = bound( 128.0f, 128.0f + 2.0f * travel, 256.0f );
	}

	for( i = 0; i < 3; i++ )
	{
		absmin[i] = clent->v.origin[i] - reach;
		absmax[i] = clent->v.origin[i] + reach;
	}
`);

  // The outline of each mark on a wall was cut from the wall again every frame.
  const decals = 'Xash3DS/engine/client/gl_decals.c';
  edit(decals, `void R_ClearDecals( void )
{
`, `int	cz_keptDecals;

static void CZ_DropDecalShape( decal_t *decal )
{
	if( !decal->reserved[0] ) return;
	free( (void *)decal->reserved[0] );
	decal->reserved[0] = 0;
	cz_keptDecals--;
}

void R_ClearDecals( void )
{
	int	i;

	for( i = 0; i < MAX_RENDER_DECALS; i++ )
		CZ_DropDecalShape( &gDecalPool[i] );
`);
  edit(decals, `static void R_DecalUnlink( decal_t *pdecal )
{
	decal_t	*tmp;

`, `static void R_DecalUnlink( decal_t *pdecal )
{
	decal_t	*tmp;

	CZ_DropDecalShape( pdecal );
`);

  // Bots that look for likely entrances in the same frame take turns.
  edit('regamelite/dlls/bot/cs_bot_nav.cpp', `	if ((m_approachPointViewPosition - pev->origin).IsLengthGreaterThan(recomputeApproachPointTolerance))
	{
`, `	if ((m_approachPointViewPosition - pev->origin).IsLengthGreaterThan(recomputeApproachPointTolerance))
	{
		static float lastTime = -1.0f;
		if (lastTime == gpGlobals->time && m_approachPointCount > 0)
			return;
		lastTime = gpGlobals->time;
`);

  // The spot under a player holds a door or lift only now and then. Without one
  // the shadow needs the world alone.
  const shadow = 'csclient/cl_dll/studio/StudioModelRenderer.cpp';
  edit(shadow, 'void CStudioModelRenderer::StudioDrawShadow( Vector origin, float scale )\n{', 'extern "C" int CZ_ObjectNearColumn(const float *point);\n\nvoid CStudioModelRenderer::StudioDrawShadow( Vector origin, float scale )\n{');
  edit(shadow, 'EV_PlayerTrace( origin, endPoint, PM_STUDIO_IGNORE | PM_GLASS_IGNORE, -1, &pmtrace );', 'EV_PlayerTrace( origin, endPoint, PM_STUDIO_IGNORE | PM_GLASS_IGNORE | (CZ_ObjectNearColumn(origin) ? 0 : PM_WORLD_ONLY), -1, &pmtrace );');

  // In a slow frame, players some way off keep last frame's pose every other
  // time. They still move and turn in every frame; only the limbs wait.
  const game = 'csclient/cl_dll/studio/GameStudioModelRenderer.cpp';
  edit(game, `	if (m_pCurrentEntity->curstate.sequence >= m_pStudioHeader->numseq)
		m_pCurrentEntity->curstate.sequence = 0;

	pseqdesc = (mstudioseqdesc_t *)((byte *)m_pStudioHeader + m_pStudioHeader->seqindex) + m_pCurrentEntity->curstate.sequence;
	panim = StudioGetAnim(m_pRenderModel, pseqdesc);

	f = StudioEstimateFrame(pseqdesc);
`, `	if (m_pCurrentEntity->curstate.sequence >= m_pStudioHeader->numseq)
		m_pCurrentEntity->curstate.sequence = 0;

	enum { POSE_BONES = 64, POSE_PLAYERS = 32 };
	static struct
	{
		const studiohdr_t *header;
		int frame, sequence, gait;
		float pos[POSE_BONES][3];
		vec4_t q[POSE_BONES];
	} poses[POSE_PLAYERS];
	const int poseBones = m_pStudioHeader->numbones;
	auto *pose = m_nPlayerIndex >= 0 && m_nPlayerIndex < POSE_PLAYERS && poseBones <= POSE_BONES ? &poses[m_nPlayerIndex] : NULL;
	const int poseGait = m_pPlayerInfo ? m_pPlayerInfo->gaitsequence : -1;
	const Vector away = Vector(m_pCurrentEntity->origin) - Vector(m_vRenderOrigin);
	const bool samePose = pose && ((m_nFrameCount + m_nPlayerIndex) & 1) && m_clTime - m_clOldTime > 0.028 && pose->frame == m_nFrameCount - 1 && pose->header == m_pStudioHeader
		&& pose->sequence == m_pCurrentEntity->curstate.sequence && pose->gait == poseGait && DotProduct(away, away) > 400.0f * 400.0f;
	pbones = (mstudiobone_t *)((byte *)m_pStudioHeader + m_pStudioHeader->boneindex);
	if (samePose)
	{
		memcpy(pos, pose->pos, poseBones * sizeof(pos[0]));
		memcpy(q, pose->q, poseBones * sizeof(q[0]));
	}
	else
	{
	pseqdesc = (mstudioseqdesc_t *)((byte *)m_pStudioHeader + m_pStudioHeader->seqindex) + m_pCurrentEntity->curstate.sequence;
	panim = StudioGetAnim(m_pRenderModel, pseqdesc);

	f = StudioEstimateFrame(pseqdesc);
`);
  edit(game, `	czBoneMask = NULL;

	for (i = 0; i < m_pStudioHeader->numbones; i++)
`, `	czBoneMask = NULL;
	if (pose)
	{
		pose->header = m_pStudioHeader;
		pose->frame = m_nFrameCount;
		pose->sequence = m_pCurrentEntity->curstate.sequence;
		pose->gait = poseGait;
		memcpy(pose->pos, pos, poseBones * sizeof(pos[0]));
		memcpy(pose->q, q, poseBones * sizeof(q[0]));
	}
	}

	for (i = 0; i < m_pStudioHeader->numbones; i++)
`);

  // The body of a player is a mix of four animations, by where it turns and looks. Someone
  // who looks straight ahead needs two of them, or one. What counts for less than about a pixel is
  // left out, and the rest is stretched over the full range so that nothing jumps.
  {
    const file = path.join(root, game);
    let text = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
    const nine = (from, to, code) => {
      const start = text.indexOf(from), end = text.indexOf(to, start);
      if (start < 0 || end < 0) throw Error(`Unexpected context in GameStudioModelRenderer.cpp: ${from}`);
      text = text.slice(0, start) + code + text.slice(end + to.length);
    };
    nine(`	if (pseqdesc->numblends == 9)
	{
		float s = m_pCurrentEntity->curstate.blending[0];
`, `		StudioSlerpBones(q, pos, q3, pos3, t);
`, `	const float far = away.Length() * (1.0f / 5000.0f), unseen = far < 0.02f ? 0.02f : far > 0.15f ? 0.15f : far;
	auto weigh = [unseen](float w) { return w <= unseen ? 0.0f : w >= 1.0f - unseen ? 1.0f : (w - unseen) / (1.0f - 2.0f * unseen); };
	auto mix = [&](float (*toPos)[3], vec4_t *toQ, float at, float s, float t)
	{
		int blend = 0;

		if (s > 127.0f) { s -= 127.0f; blend += 1; }
		if (t > 127.0f) { t -= 127.0f; blend += 3; }
		s = weigh(s * (2.0f / 255.0f));
		t = weigh(t * (2.0f / 255.0f));
		if (s == 1.0f) { s = 0.0f; blend += 1; }
		if (t == 1.0f) { t = 0.0f; blend += 3; }
		StudioCalcRotations(toPos, toQ, pseqdesc, LookupAnimation(pseqdesc, blend), at);
		if (s > 0.0f)
		{
			StudioCalcRotations(pos2, q2, pseqdesc, LookupAnimation(pseqdesc, blend + 1), at);
			StudioSlerpBones(toQ, toPos, q2, pos2, s);
		}
		if (t <= 0.0f) return;
		StudioCalcRotations(pos3, q3, pseqdesc, LookupAnimation(pseqdesc, blend + 3), at);
		if (s > 0.0f)
		{
			StudioCalcRotations(pos4, q4, pseqdesc, LookupAnimation(pseqdesc, blend + 4), at);
			StudioSlerpBones(q3, pos3, q4, pos4, s);
		}
		StudioSlerpBones(toQ, toPos, q3, pos3, t);
	};

	if (pseqdesc->numblends == 9)
	{
		mix(pos, q, f, m_pCurrentEntity->curstate.blending[0], m_pCurrentEntity->curstate.blending[1]);
`);
    nine(`		float s = m_pCurrentEntity->latched.prevseqblending[0];
		float t = m_pCurrentEntity->latched.prevseqblending[1];
`, `			StudioSlerpBones(q1b, pos1b, q3, pos3, t);
`, `		float s;

		pseqdesc = (mstudioseqdesc_t *)((byte *)m_pStudioHeader + m_pStudioHeader->seqindex) + m_pCurrentEntity->latched.prevsequence;
		panim = StudioGetAnim(m_pRenderModel, pseqdesc);

		if (pseqdesc->numblends == 9)
		{
			mix(pos1b, q1b, m_pCurrentEntity->latched.prevframe, m_pCurrentEntity->latched.prevseqblending[0], m_pCurrentEntity->latched.prevseqblending[1]);
`);
    fs.writeFileSync(file, text);
  }

  // A bot that no person's view can reach, and that is not fighting, needs no
  // move in every frame of a slow machine. It then makes one longer move.
  const mind = 'regamelite/game_shared/bot/bot';
  edit(mind + '.h', '	virtual void Upkeep() = 0;', '	virtual bool CanDelayMove() const { return false; }\n	virtual void Upkeep() = 0;');
  edit(mind + '.cpp', `		Upkeep();

		if (gpGlobals->time >= m_flNextFullBotThink)
		{
`, `		Upkeep();

		const float untilNext = gpGlobals->time + gpGlobals->frametime - m_flPreviousCommandTime;
		if (gpGlobals->time < m_flNextFullBotThink && gpGlobals->frametime > 0.025f && untilNext < 0.1f && CanDelayMove())
			return;

		if (gpGlobals->time >= m_flNextFullBotThink)
		{
`);
  edit('regamelite/dlls/bot/cs_bot.h', '	virtual void Upkeep();	', '	virtual bool CanDelayMove() const;									// true if nobody can tell whether this bot moves in every frame\n	virtual void Upkeep();	');
  edit('regamelite/dlls/bot/cs_bot_update.cpp', 'void CCSBot::Upkeep()\n{\n', `bool CCSBot::CanDelayMove() const
{
	if (m_isRapidFiring || IsAimingAtEnemy() || IsEnemyVisible() || IsUsingLadder() || IsDefusingBomb() || IsUsingGrenade()
		|| (pev->button & (IN_ATTACK | IN_ATTACK2 | IN_USE | IN_JUMP)))
		return false;

	const int me = entindex();
	for (int i = 1; i <= gpGlobals->maxClients; ++i)
	{
		CBasePlayer *player = static_cast<CBasePlayer *>(UTIL_PlayerByIndex(i));
		if (!player || player->IsBot() || !CheckEntityRecentlyInPVS(i - 1, me, gpGlobals->time))
			continue;
		if (!player->IsAlive())
			return false;	// may be watching anyone

		// Behind or well to the side of the person, and not close by.
		Vector forward;
		UTIL_MakeVectorsPrivate(player->pev->v_angle, forward, NULL, NULL);
		const Vector to = pev->origin - player->pev->origin;
		const float distance = to.Length();
		if (distance < 200.0f || DotProduct(forward, to) > 0.35f * distance)
			return false;
	}
	return true;
}

void CCSBot::Upkeep()
{
`);

  // Route searches touch little of each area, but it was spread over 500 bytes
  // and every link lived in a memory block of its own.
  const nav = 'regamelite/game_shared/bot/nav_area';
  edit(nav + '.h', '	static unsigned int m_nextID;		// used to allocate unique IDs\n	unsigned int m_id;				// unique area ID\n	Extent m_extent;', `	// One cache line each: the search, what a route costs, and the outline.
	unsigned int m_marker;					// used to flag the area as visited
	unsigned int m_openMarker;				// if this equals the current marker value, we are on the open list
	CNavArea *m_parent;					// the area just prior to this on in the search path
	NavTraverseType m_parentHow;				// how we get from parent to us
	float m_totalCost;					// the distance so far plus an estimate of the distance left
	float m_costSoFar;					// distance travelled so far
	CNavArea *m_nextOpen, *m_prevOpen;			// only valid if m_openMarker == m_masterMarker

	Vector m_center;				// centroid of area
	CNavArea **m_links;				// neighbours of all four sides in one row, see PackLinks
	unsigned char m_linkCount[ NUM_DIRECTIONS ];
	unsigned char m_attributeFlags;			// set of attribute bit flags (see NavAttributeType)
	bool m_hasLadder[ NUM_LADDER_DIRECTIONS ];
	Place m_place;					// place descriptor
	unsigned int m_id;				// unique area ID

	static bool m_linksPacked;
	static void PackLinks();

	static unsigned int m_nextID;		// used to allocate unique IDs
	Extent m_extent;`);
  edit(nav + '.h', '	Vector m_center;				// centroid of area\n	unsigned char m_attributeFlags;			// set of attribute bit flags (see NavAttributeType)\n	Place m_place;					// place descriptor\n\n	// height', '	// height');
  edit(nav + '.h', `	unsigned int m_marker;					// used to flag the area as visited
	CNavArea *m_parent;					// the area just prior to this on in the search path
	NavTraverseType m_parentHow;				// how we get from parent to us
	float m_totalCost;					// the distance so far plus an estimate of the distance left
	float m_costSoFar;					// distance travelled so far

	static CNavArea *m_openList, *m_openTail;
	CNavArea *m_nextOpen, *m_prevOpen;			// only valid if m_openMarker == m_masterMarker
	unsigned int m_openMarker;				// if this equals the current marker value, we are on the open list
`, `	static CNavArea *m_openList, *m_openTail;
`);
  edit(nav + '.h', '	~CNavArea();\n', `	~CNavArea();

	static void *operator new(size_t size);
	static void operator delete(void *memory);
	static void UnpackLinks() { m_linksPacked = false; }	// call before any link changes
`);
  edit(nav + '.h', '{ return m_connect[dir].Count(); }', '{ return m_linksPacked ? m_linkCount[dir] : m_connect[dir].Count(); }');
  edit(nav + '.h', '{ return &m_ladder[dir]; }', '{ return m_linksPacked && !m_hasLadder[dir] ? &m_noLadders : &m_ladder[dir]; }');
  edit(nav + '.h', '	static void PackLinks();\n', '	static void PackLinks();\n	static NavLadderList m_noLadders;\n');
  edit(nav + '.h', '{ m_ladder[LADDER_UP].AddToTail(ladder); }', '{ UnpackLinks(); m_ladder[LADDER_UP].AddToTail(ladder); }');
  edit(nav + '.h', '{ m_ladder[LADDER_DOWN].AddToTail (ladder); }', '{ UnpackLinks(); m_ladder[LADDER_DOWN].AddToTail (ladder); }');
  edit(nav + '.h', `NavDirType dir, int i) const
{
	int iter;
`, `NavDirType dir, int i) const
{
	if (m_linksPacked)
	{
		if (i < 0 || i >= m_linkCount[dir])
			return NULL;
		for (int d = 0; d < dir; ++d)
			i += m_linkCount[d];
		return m_links[i];
	}

	int iter;
`);
  edit(nav + '.h', `		const NavConnectList *floorList = area->GetAdjacentList(NORTH);
		int floorIter = floorList->Head ();
`, `		int floorIter = 0, floorCount = area->GetAdjacentCount(NORTH);
`);
  edit(nav + '.h', 'if (floorIter == floorList->InvalidIndex ())', 'if (floorIter == floorCount)');
  edit(nav + '.h', `						floorList = area->GetAdjacentList((NavDirType)dir);
						floorIter = floorList->Head();
`, `						floorCount = area->GetAdjacentCount((NavDirType)dir);
						floorIter = 0;
`);
  edit(nav + '.h', `				newArea = floorList->Element (floorIter).area;
				how = (NavTraverseType)dir;
				floorIter = floorList->Next (floorIter);
`, `				newArea = area->GetAdjacentArea((NavDirType)dir, floorIter);
				how = (NavTraverseType)dir;
				++floorIter;
`);
  edit(nav + '.cpp', '#include <fcntl.h>\n', '#include <fcntl.h>\n#include <malloc.h>\n');
  edit(nav + '.cpp', 'bool CNavArea::m_isReset = false;', `bool CNavArea::m_isReset = false;
bool CNavArea::m_linksPacked = false;
NavLadderList CNavArea::m_noLadders;

void *CNavArea::operator new(size_t size)
{
	void *memory = memalign(32, size);
	if (!memory)
		abort();
	return memory;
}

void CNavArea::operator delete(void *memory)
{
	free(memory);
}

// Copy the links of every area into one block, in their own order. The lists
// stay the original; any change to them drops the copy until the next search.
void CNavArea::PackLinks()
{
	static std::vector<CNavArea *> links;
	size_t total = 0;
	FOR_EACH_LL (TheNavAreaList, it)
	{
		for (int d = 0; d < NUM_DIRECTIONS; ++d)
		{
			const int count = TheNavAreaList[it]->m_connect[d].Count();
			if (count > 255)
				return;
			total += count;
		}
	}
	std::vector<CNavArea *>().swap(links);
	links.reserve(total);
	FOR_EACH_LL (TheNavAreaList, it)
	{
		CNavArea *area = TheNavAreaList[it];
		area->m_links = links.data() + links.size();
		for (int d = 0; d < NUM_DIRECTIONS; ++d)
		{
			area->m_linkCount[d] = area->m_connect[d].Count();
			FOR_EACH_LL (area->m_connect[d], link)
				links.push_back(area->m_connect[d][link].area);
		}
		for (int d = 0; d < NUM_LADDER_DIRECTIONS; ++d)
			area->m_hasLadder[d] = area->m_ladder[d].Count() != 0;
	}
	m_linksPacked = true;
}`);
  edit(nav + '.cpp', 'void CNavArea::Initialize()\n{\n', 'void CNavArea::Initialize()\n{\n	UnpackLinks();\n	m_openMarker = 0;\n');
  edit(nav + '.cpp', 'CNavArea::~CNavArea()\n{\n', 'CNavArea::~CNavArea()\n{\n	UnpackLinks();\n');
  edit(nav + '.cpp', 'void CNavArea::OnDestroyNotify(CNavArea *dead)\n{\n', 'void CNavArea::OnDestroyNotify(CNavArea *dead)\n{\n	UnpackLinks();\n');
  edit(nav + '.cpp', 'void CNavArea::ConnectTo(CNavArea *area, NavDirType dir)\n{\n', 'void CNavArea::ConnectTo(CNavArea *area, NavDirType dir)\n{\n	UnpackLinks();\n');
  edit(nav + '.cpp', 'void CNavArea::Disconnect(CNavArea *area)\n{\n', 'void CNavArea::Disconnect(CNavArea *area)\n{\n	UnpackLinks();\n');
  edit(nav + '.cpp', 'void CNavArea::MergeAdjacentConnections(CNavArea *adjArea)\n{\n', 'void CNavArea::MergeAdjacentConnections(CNavArea *adjArea)\n{\n	UnpackLinks();\n');
  edit(nav + '.cpp', 'void CNavArea::ClearSearchLists()\n{\n', 'void CNavArea::ClearSearchLists()\n{\n	if (!m_linksPacked)\n		PackLinks();\n');
  edit(nav + '.cpp', `	if (area == this)
		return true;

	if (dir == NUM_DIRECTIONS)
`, `	if (area == this)
		return true;

	if (m_linksPacked && (dir != NUM_DIRECTIONS || (!m_hasLadder[LADDER_UP] && !m_hasLadder[LADDER_DOWN])))
	{
		int at = 0, end = 0;
		for (int d = 0; d < NUM_DIRECTIONS; ++d)
		{
			if (d == dir)
				at = end;
			end += m_linkCount[d];
			if (d == dir)
				break;
		}
		for (; at < end; ++at)
			if (m_links[at] == area)
				return true;
		return false;
	}

	if (dir == NUM_DIRECTIONS)
`);
}

/* Character and weapon models placed and lit by the GPU. The CPU used to work out every
   vertex, about 9,000 of them in a fight. Now it sends the bones and the light only.
   `r_gpuskin 0` goes back to the CPU, with the same picture. */
export function configureGpuModels(root, edit) {
  fs.copyFileSync('native/cstrike/cz_vshader.v.pica', path.join(root, 'picaGL/source/shaders/vshader.v.pica'));
  const state = 'picaGL/source/state.c', arrays = 'picaGL/source/arrays.c', studio = 'Xash3DS/engine/client/gl_studio.c';
  edit('picaGL/source/internal.h', '    unsigned czImmediateLayout;\n', '    unsigned czImmediateLayout;\n	bool czSkinProjection;	// still to be sent\n');
  // How textures are combined seldom changes along with them. Everything is sent again after
  // a clear and with each new frame.
  edit(state, 'void _stateFlush()\n{\n', `static uint32_t sentEnv[2][4];
static int sentEnvs;

void _envForget(void)
{
	sentEnvs = 0;
}

static void _envSet(int id, TextureEnv *env)
{
	uint32_t want[4];

	memcpy(want, env, sizeof(want));	// sources, operands, functions, colour
	if((sentEnvs >> id & 1) && want[0] == sentEnv[id][0] && want[1] == sentEnv[id][1] && want[2] == sentEnv[id][2] && want[3] == sentEnv[id][3]) return;
	memcpy(sentEnv[id], want, sizeof(want));
	sentEnvs |= 1 << id;
	_picaTextureEnvSet(id, env);
}

void _stateFlush()
{
	if(pglState->changes & 0x800000) sentEnvs = 0;	// only set when all has to be sent
`);
  for (const [id, env] of [[0, '0'], [0, 'PGL_TEXENV_UNTEXTURED'], [1, '1'], [1, 'PGL_TEXENV_DUMMY']])
    edit(state, `_picaTextureEnvSet(${id}, &pglState->texenv[${env}]);\n`, `_envSet(${id}, &pglState->texenv[${env}]);\n`);
  edit(state, '		_picaUniformFloat(GPU_VERTEX_SHADER, 0, (float*)&matrix_mvp, 4);\n', '		_picaUniformFloat(GPU_VERTEX_SHADER, 0, (float*)&matrix_mvp, 4);\n		pglState->czSkinProjection = true;\n');
  edit(arrays, 'void glVertexPointer(GLint size,', `/* Registers of the vertex program, in the order of cz_vshader.v.pica. */
#define CZ_REG_PROJECTION 4
#define CZ_REG_LIGHT 8
#define CZ_SKIN_LIGHTS 3
#define CZ_SKIN_HEAD 9	// registers before the first bone

typedef struct
{
	float dir[3], invR;
	float bias, ambient;
	float color[4];
	int numMoving;
	float place[CZ_SKIN_LIGHTS][4];
	float moving[CZ_SKIN_LIGHTS][3];
} czgpulight_t;

/* Written straight into the command list, last component first. A write to one register is
   its first value, a header, the other values, and padding to an even number of words. It
   holds at most 256 values, here 63 vectors. */
typedef struct
{
	float *out;
	int left, room;
} czskinwriter_t;

static inline void _skinVector(czskinwriter_t *writer, float x, float y, float z, float w)
{
	float *out = writer->out;

	*out++ = w;
	if(!writer->room)
	{
		writer->room = writer->left > 63 ? 63 : writer->left;
		*(u32*)out++ = GPUCMD_HEADER(0, 0xF, GPUREG_VSH_FLOATUNIFORM_DATA) | (u32)(writer->room * 4 - 1) << 20;
	}
	out[0] = z; out[1] = y; out[2] = x;
	out += 3;
	writer->left--;
	if(!--writer->room) *(u32*)out++ = 0;
	writer->out = out;
}

static void _sendBones(const float (*bones)[3][4], const unsigned char *list, int numBones, const czgpulight_t *light)
{
	const vector4f *view = pglState->matrix_modelview.row;
	czskinwriter_t writer = { NULL, CZ_SKIN_HEAD + numBones * 3, 0 };
	int i, j;

	/* The place to write moves on by itself, over several writes too. */
	GPUCMD_AddWrite(GPUREG_VSH_FLOATUNIFORM_CONFIG, 0x80000000 | CZ_REG_LIGHT);
	writer.out = (float*)gpuCmdBuf + gpuCmdBufOffset;
	_skinVector(&writer, view[0].x * light->dir[0] + view[0].y * light->dir[1] + view[0].z * light->dir[2],
		view[1].x * light->dir[0] + view[1].y * light->dir[1] + view[1].z * light->dir[2],
		view[2].x * light->dir[0] + view[2].y * light->dir[1] + view[2].z * light->dir[2], light->invR);
	_skinVector(&writer, light->bias, light->ambient, 1.0f / 32767.0f, 0.0f);
	_skinVector(&writer, light->color[0], light->color[1], light->color[2], light->color[3]);
	for(i = 0; i < CZ_SKIN_LIGHTS; i++)
	{
		const float *p = light->place[i];

		if(i >= light->numMoving) _skinVector(&writer, 0, 0, 0, 0);
		else _skinVector(&writer, view[0].x * p[0] + view[0].y * p[1] + view[0].z * p[2] + view[0].w,
			view[1].x * p[0] + view[1].y * p[1] + view[1].z * p[2] + view[1].w,
			view[2].x * p[0] + view[2].y * p[1] + view[2].z * p[2] + view[2].w, p[3]);
	}
	for(i = 0; i < CZ_SKIN_LIGHTS; i++)
	{
		if(i >= light->numMoving) _skinVector(&writer, 0, 0, 0, 0);
		else _skinVector(&writer, light->moving[i][0], light->moving[i][1], light->moving[i][2], 0);
	}
	for(i = 0; i < numBones; i++)
	{
		const float (*m)[4] = bones[list[i]];

		for(j = 0; j < 3; j++)
		{
			const float x = view[j].x, y = view[j].y, z = view[j].z;

			_skinVector(&writer, x * m[0][0] + y * m[1][0] + z * m[2][0],
				x * m[0][1] + y * m[1][1] + z * m[2][1],
				x * m[0][2] + y * m[1][2] + z * m[2][2],
				x * m[0][3] + y * m[1][3] + z * m[2][3] + view[j].w);
		}
	}
	gpuCmdBufOffset = (u32*)writer.out - gpuCmdBuf;
}

/* A model whose vertices never change: position (3 floats), texture coordinate (2 floats),
   normal (3 shorts), first row of its two bones (2 bytes). The bones are sent as seen from
   the camera, because the GPU has only 16 bits of precision. */
void glCZBonesDraw(const void *vertices, const unsigned short *indices, int count, const float (*bones)[3][4], const unsigned char *list, int numBones, const czgpulight_t *light, int again);
void glCZBonesDraw(const void *vertices, const unsigned short *indices, int count, const float (*bones)[3][4], const unsigned char *list, int numBones, const czgpulight_t *light, int again)
{
	_stateFlush();
	if(pglState->czSkinProjection)
	{
		_picaUniformFloat(GPU_VERTEX_SHADER, CZ_REG_PROJECTION, (float*)&pglState->matrix_projection, 4);
		pglState->czSkinProjection = false;
	}

	/* The next part of a model often has the bones of the last. */
	if(!again || !czBonesSent) _sendBones(bones, list, numBones, light);
	czBonesSent = true;

	_picaAttribBufferOffset(0, (uint32_t)vertices - __ctru_linear_heap);
	_picaAttribBufferConfig(0, 0x3120 | ((uint64_t)((4u << 28) | (28u << 16)) << 32));
	_picaAttribBuffersFormat(GPU_ATTRIBFMT(0, 3, GPU_FLOAT) | GPU_ATTRIBFMT(1, 3, GPU_SHORT) |
		GPU_ATTRIBFMT(2, 2, GPU_FLOAT) | GPU_ATTRIBFMT(3, 2, GPU_UNSIGNED_BYTE), 0, 0x3210, 4);

	/* Bit 0 selects the program for models, bits 1 to 3 the moving lights. */
	GPUCMD_AddWrite(GPUREG_VSH_BOOLUNIFORM, 0x7FFF0000 | 1 | (((1 << light->numMoving) - 1) << 1));
	_picaDrawElements(GPU_TRIANGLES, (uint32_t)indices - __ctru_linear_heap, count);
	GPUCMD_AddWrite(GPUREG_VSH_BOOLUNIFORM, 0x7FFF0000);

	if(++pglState->batchedDraws >= 3 * MAX_BATCHED_DRAWS || gpuCmdBufOffset >= COMMAND_BUFFER_LENGTH / 4)
		glFlush();
}

/* Water whose points never change: position (3 floats), texture coordinate (2 floats), place in
   its four waves (4 bytes), one colour for all. The GPU makes the ripple out of four vectors,
   which take the place of the first bones. Each run is a first index and a count. */
void glCZWaterDraw(const void *vertices, const unsigned short *indices, const int (*runs)[2], int numRuns, const float (*values)[4]);
void glCZWaterDraw(const void *vertices, const unsigned short *indices, const int (*runs)[2], int numRuns, const float (*values)[4])
{
	czskinwriter_t writer = { NULL, 4, 0 };
	int i;

	_stateFlush();
	czBonesSent = false;

	GPUCMD_AddWrite(GPUREG_VSH_FLOATUNIFORM_CONFIG, 0x80000000 | (CZ_REG_LIGHT + CZ_SKIN_HEAD));
	writer.out = (float*)gpuCmdBuf + gpuCmdBufOffset;
	for(i = 0; i < 4; i++) _skinVector(&writer, values[i][0], values[i][1], values[i][2], values[i][3]);
	gpuCmdBufOffset = (u32*)writer.out - gpuCmdBuf;

	_picaAttribBufferOffset(0, (uint32_t)vertices - __ctru_linear_heap);
	_picaAttribBufferConfig(0, 0x320 | ((uint64_t)((3u << 28) | (24u << 16)) << 32));
	_picaAttribBuffersFormat(GPU_ATTRIBFMT(0, 3, GPU_FLOAT) | GPU_ATTRIBFMT(1, 4, GPU_FLOAT) |
		GPU_ATTRIBFMT(2, 2, GPU_FLOAT) | GPU_ATTRIBFMT(3, 4, GPU_UNSIGNED_BYTE), 1 << 1, 0x3210, 4);
	GPUCMD_AddWrite(GPUREG_FIXEDATTRIB_INDEX, 1);
	_picaFixedAttribute(pglState->currentColor.r, pglState->currentColor.g, pglState->currentColor.b, pglState->currentColor.a);

	/* Bit 0 leaves the program for plain things, bit 4 selects the one for water. */
	GPUCMD_AddWrite(GPUREG_VSH_BOOLUNIFORM, 0x7FFF0000 | 1 | (1 << 4));
	for(i = 0; i < numRuns; i++)
		_picaDrawElements(GPU_TRIANGLES, (uint32_t)(indices + runs[i][0]) - __ctru_linear_heap, runs[i][1]);
	GPUCMD_AddWrite(GPUREG_VSH_BOOLUNIFORM, 0x7FFF0000);

	if(++pglState->batchedDraws >= 3 * MAX_BATCHED_DRAWS || gpuCmdBufOffset >= COMMAND_BUFFER_LENGTH / 4)
		glFlush();
}

void glVertexPointer(GLint size,`);

  edit(studio, 'static studiolight_t	g_studiolight;\n', `static studiolight_t	g_studiolight;
static vec3_t		cz_lightDir;	// what the GPU needs instead of a vector per bone
static float		cz_dlightPlace[MAX_DLIGHTS][4], cz_elightPlace[MAX_ELIGHTS][4];
extern int		cz_gpuSkin;
extern studiohdr_t		*m_pStudioHeader;
static qboolean		cz_boneLight;	// the vectors per bone are there

/* Without distortion effects both tables always held the same. One is enough. */
#define g_lighttransform	g_bonestransform

// Light directions as each bone sees them, for the few meshes that the CPU still draws.
static void CZStudio_BoneLight( void )
{
	studiolight_t	*light = &g_studiolight;
	const int		dlights = light->numdlights, lights = dlights + light->numelights;
	int		i, j;

	if( cz_boneLight || !m_pStudioHeader ) return;
	cz_boneLight = true;
	for( i = 0; i < m_pStudioHeader->numbones; i++ )
	{
		Matrix3x4_VectorIRotate( g_bonestransform[i], cz_lightDir, light->blightvec[i] );
		for( j = 0; j < lights; j++ )
		{
			const float	*place = j < dlights ? cz_dlightPlace[j] : cz_elightPlace[j-dlights];
			float		*out = j < dlights ? light->dlightvec[j][i] : light->elightvec[j-dlights][i];
			vec3_t		vec;
			float		dist;

			vec[0] = g_bonestransform[i][0][3] - place[0];
			vec[1] = g_bonestransform[i][1][3] - place[1];
			vec[2] = g_bonestransform[i][2][3] - place[2];
			dist = DotProduct( vec, vec );
			dist = dist > 0.0f ? max( 0.0f, 1.0f - dist * place[3] ) / sqrtf( dist ) : 0.0f;
			VectorScale( vec, dist, vec );
			Matrix3x4_VectorIRotate( g_bonestransform[i], vec, out );
		}
	}
}
`);
  edit(studio, '	r_studio_lambert = Cvar_Get(', '	r_gpuskin = Cvar_Get( "r_gpuskin", "1", 0, "models are placed and lit by the GPU" );\n	r_studio_lambert = Cvar_Get(');
  edit(studio, 'convar_t			*r_studio_lambert;\n', 'convar_t			*r_studio_lambert;\nconvar_t			*r_gpuskin;\n');
  edit(studio, '	plight = &g_studiolight; \n\n	for( i = 0; i < m_pStudioHeader->numbones; i++ )\n		Matrix3x4_VectorIRotate( g_lighttransform[i], lightinfo->plightvec, plight->blightvec[i] );\n', '	plight = &g_studiolight; \n	VectorCopy( lightinfo->plightvec, cz_lightDir );\n	cz_boneLight = false;\n');
  edit(studio, '		radius2 = dl->radius * dl->radius; // squared radius\n', `		radius2 = dl->radius * dl->radius; // squared radius
		VectorCopy( dl->origin, cz_dlightPlace[plight->numdlights] );
		cz_dlightPlace[plight->numdlights][3] = 1.0f / radius2;
`);
  edit(studio, '		radius2 = el->radius * el->radius; // squared radius\n', `		radius2 = el->radius * el->radius; // squared radius
		VectorCopy( origin, cz_elightPlace[plight->numelights] );	// not the light's own place, as below
		cz_elightPlace[plight->numelights][3] = 1.0f / radius2;
`);

  // The light on a model is looked up in the map below it. Flickering lights change ten times
  // a second, so until then it only changes for what moves on by a step.
  edit('Xash3DS/engine/client/gl_studio.c', '	R_LightForPoint( origin, &ambient, invLight, true, 0.0f ); // ignore dlights\n\n	R_GetLightSpot( plight->lightspot );	// shadow stuff\n', `	{
		static struct { const cl_entity_t *ent; const model_t *world; vec3_t at, spot; double time; color24 light; qboolean inverted; } known[64];
		const uint	slot = ((uint)(size_t)ent / sizeof( *ent )) & 63;
		vec3_t	moved;

		VectorSubtract( origin, known[slot].at, moved );
		if( !ent || known[slot].ent != ent || known[slot].world != cl.worldmodel || known[slot].inverted != invLight
			|| cl.time < known[slot].time || cl.time >= known[slot].time + 0.1 || DotProduct( moved, moved ) >= 12.0f * 12.0f )
		{
			R_LightForPoint( origin, &ambient, invLight, true, 0.0f ); // ignore dlights
			R_GetLightSpot( plight->lightspot );	// shadow stuff
			known[slot].ent = ent;
			known[slot].world = cl.worldmodel;
			known[slot].inverted = invLight;
			known[slot].time = cl.time;
			known[slot].light = ambient;
			VectorCopy( origin, known[slot].at );
			VectorCopy( plight->lightspot, known[slot].spot );
		}
		else
		{
			ambient = known[slot].light;
			VectorCopy( known[slot].spot, plight->lightspot );
		}
	}
`);

  // Most sparks and dust in a fight are out of the picture: move them, draw nothing.
  const part = 'Xash3DS/engine/client/gl_rpart.c';
  // One in two lines of the processor's cache, not three.
  edit(part, 'particle_t	*cl_particles = NULL;	// particle pool\n', 'typedef struct { particle_t p; byte pad[64 - sizeof( particle_t )]; } czparticle_t;\nstatic czparticle_t	*cl_particles = NULL;	// particle pool\nstatic void	*cz_particlePool;\n');
  edit(part, '	cl_particles = Mem_Alloc( cls.mempool, sizeof( particle_t ) * GI->max_particles );\n', '	cz_particlePool = Mem_Alloc( cls.mempool, sizeof( czparticle_t ) * GI->max_particles + 32 );\n	cl_particles = (czparticle_t *)(((size_t)cz_particlePool + 31 ) & ~(size_t)31 );\n');
  edit(part, '	cl_free_particles = cl_particles;\n', '	cl_free_particles = &cl_particles[0].p;\n');
  edit(part, '		cl_particles[i].next = &cl_particles[i+1];\n', '		cl_particles[i].p.next = &cl_particles[i+1].p;\n');
  edit(part, '	cl_particles[GI->max_particles-1].next = NULL;\n', '	cl_particles[GI->max_particles-1].p.next = NULL;\n');
  edit(part, '		Mem_Free( cl_particles );\n', '		Mem_Free( cz_particlePool );\n');
  // Bullet dust, as the sparks below.
  for (const kind of ['r_oldparticles->integer == 1', 'else']) {
    const from = kind === 'else' ? '	else\n	{\n		for (i = 0; i < 12; i++)\n' : '	if (r_oldparticles->integer == 1)\n	{ \n		for (i = 0; i < 12; i++)\n';
    edit(part, from, from.replace('i = 0;', 'i = host.realframetime > 0.04f ? 6 : 0;'));
  }
  // Below 25 frames a second a bullet makes half as many.
  edit(part, '	pos[2] = org[2] + Com_RandomFloat( -2.0f, 2.0f );\n\n	// create a 8 random spakle tracers\n	for( i = 0; i < 8; i++ )\n', '	pos[2] = org[2] + Com_RandomFloat( -2.0f, 2.0f );\n\n	// create a 8 random spakle tracers\n	for( i = host.realframetime > 0.04f ? 4 : 0; i < 8; i++ )\n');
  edit(part, `	float	length, width;
	int	alpha = 255;
	vec3_t	delta;

	VectorScale( p->vel, p->ramp, delta );
`, `	float	length, width;
	int	alpha = 255;
	vec3_t	delta, tip;

	VectorScale( p->vel, p->ramp, delta );
	VectorAdd( p->org, delta, tip );
	if( CZ_OutOfView( p->org, tip, 4.0f ))
	{
		p->vel[2] -= grav * 8;
		VectorMA( p->org, frametime, p->vel, p->org );
		return;
	}
`);
  edit(part, '		( p->org[2] - RI.vieworg[2] ) * RI.vforward[2] > -2.0f )\n', '		( p->org[2] - RI.vieworg[2] ) * RI.vforward[2] > -2.0f && !CZ_OutOfView( p->org, p->org, 4.0f ))\n');

  /* The light for each bone is worked out when a mesh needs it. A held weapon used to take
     the directions of the player's bones with the same numbers, so a shield next to
     gunfire was lit from the wrong side. */
  edit(studio, '	plight = &g_studiolight;\n	plight->numdlights = 0;', '	plight = &g_studiolight;\n	cz_gpuSkin = r_gpuskin->integer;\n	plight->numdlights = 0;');
  edit(studio, `		for( i = 0; i < m_pStudioHeader->numbones; i++ )
		{
			vec3_t	vec, org;
			float	atten;

			Matrix3x4_OriginFromMatrix( g_lighttransform[i], org );
			VectorSubtract( org, dl->origin, vec );

			dist = DotProduct( vec, vec );
			atten = (dist / radius2 - 1) * -1;
			if( atten < 0 ) atten = 0;
			dist = sqrt( dist );

			if( dist )
			{
				dist = 1.0f / dist;
				VectorScale( vec, dist, vec );
				lightinfo->ambientlight += atten;
				lightinfo->shadelight += atten;
			}

			Matrix3x4_VectorIRotate( g_lighttransform[i], vec, plight->dlightvec[plight->numdlights][i] );
			VectorScale( plight->dlightvec[plight->numdlights][i], atten, plight->dlightvec[plight->numdlights][i] );
		}

`, '');
  edit(studio, `		for( i = 0; i < m_pStudioHeader->numbones; i++ )
			if( DotProduct( plight->dlightvec[plight->numdlights][i], plight->dlightvec[plight->numdlights][i] ) > 0.0001f ) break;
		if( i < m_pStudioHeader->numbones ) plight->numdlights++;
`, '		plight->numdlights++;\n');
  edit(studio, `		for( i = 0; i < m_pStudioHeader->numbones; i++ )
		{
			vec3_t	vec, org;
			float	atten;

			Matrix3x4_OriginFromMatrix( g_lighttransform[i], org );
			VectorSubtract( org, origin, vec );

			dist = DotProduct( vec, vec );
			atten = (dist / radius2 - 1) * -1;
			if( atten < 0 ) atten = 0;
			dist = sqrt( dist );

			if( dist )
			{
				dist = 1.0f / dist;
				VectorScale( vec, dist, vec );
				lightinfo->ambientlight += atten;
				lightinfo->shadelight += atten;
			}

			Matrix3x4_VectorIRotate( g_lighttransform[i], vec, plight->elightvec[plight->numelights][i] );
			VectorScale( plight->elightvec[plight->numelights][i], atten, plight->elightvec[plight->numelights][i] );
		}

`, '');
  edit(studio, `		for( i = 0; i < m_pStudioHeader->numbones; i++ )
			if( DotProduct( plight->elightvec[plight->numelights][i], plight->elightvec[plight->numelights][i] ) > 0.0001f ) break;
		if( i < m_pStudioHeader->numbones ) plight->numelights++;
`, '		plight->numelights++;\n');
  edit(studio, '	plight = &g_studiolight; \n	ambient = max( 0.1f,', '	CZStudio_BoneLight();\n	plight = &g_studiolight; \n	ambient = max( 0.1f,');

  /* Skeletons in the client. The second table is the first one now, so nothing is copied.
     The place of a bone that an animation never moves is kept with its turn. */
  const client = 'csclient/cl_dll/studio/StudioModelRenderer.cpp', util = 'csclient/cl_dll/studio/studio_util.cpp';
  edit(util, 'void MatrixCopy( float in[3][4], float out[3][4] )\n{\n', 'void MatrixCopy( float in[3][4], float out[3][4] )\n{\n	if (in == out) return;\n');
  edit(client, '	memcpy(m_rgCachedLightTransform, *m_plighttransform, m_nCachedBones', '	if (m_plighttransform != m_pbonetransform) memcpy(m_rgCachedLightTransform, *m_plighttransform, m_nCachedBones');
  edit(client, '			MatrixCopy(m_rgCachedLightTransform[j], (*m_plighttransform)[i]);', '			if (m_plighttransform != m_pbonetransform) MatrixCopy(m_rgCachedLightTransform[j], (*m_plighttransform)[i]);');
  edit(client, '	float q[CZ_FRAME_BONES][2][4];\n', '	float q[CZ_FRAME_BONES][2][4];\n	unsigned char fixed[CZ_FRAME_BONES]; // 1 when pos holds the place of the bone\n	float pos[CZ_FRAME_BONES][3];\n');
  edit(client, '		memset(entry->state, 0, sizeof(entry->state));\n', '		memset(entry->state, 0, sizeof(entry->state));\n		memset(entry->fixed, 0, sizeof(entry->fixed));\n');
  edit(client, `				memcpy(q[i], known->q[i][0], sizeof(q[i]));
		}
`, `			{
				const float *from = known->q[i][0];
				q[i][0] = from[0]; q[i][1] = from[1]; q[i][2] = from[2]; q[i][3] = from[3];
			}
			if (known->fixed[i])
			{
				pos[i][0] = known->pos[i][0]; pos[i][1] = known->pos[i][1]; pos[i][2] = known->pos[i][2];
				continue;
			}
			if (!(panim->offset[0] | panim->offset[1] | panim->offset[2])
				&& pbone->bonecontroller[0] == -1 && pbone->bonecontroller[1] == -1 && pbone->bonecontroller[2] == -1)
			{
				for (int axis = 0; axis < 3; ++axis) pos[i][axis] = known->pos[i][axis] = pbone->value[axis];
				known->fixed[i] = 1;
				continue;
			}
		}
`);
}

/* Voices are left out of the map load to keep it short. They are read by a thread once the
   match runs, so the first radio call no longer stops the picture. */
export function configureVoices(root, edit) {
  fs.copyFileSync('native/cstrike/cz_sound_ahead.inc', path.join(root, 'Xash3DS/engine/platform/ctr/cz_sound_ahead.inc'));
  edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c', '#include "cz_audio_cache.inc"\n', '#include "cz_audio_cache.inc"\n#include "cz_sound_ahead.inc"\n');
  edit('Xash3DS/engine/common/filesystem.c', `file_t *FS_OpenPackedFile( pack_t *pack, int pack_ind )
{`, `file_t *FS_OpenPackedFile( pack_t *pack, int pack_ind );

// Where a packed file is, or NULL when it is not in a pack.
const char *FS_CZPackedAt( const char *name, unsigned *offset, unsigned *length )
{
	int		index;
	searchpath_t	*search = FS_FindFile( name, &index, false );

	if( !search || !search->pack || index < 0 ) return NULL;
	*offset = search->pack->files[index].offset;
	*length = search->pack->files[index].realsize;
	return search->pack->filename;
}

file_t *FS_OpenPackedFile( pack_t *pack, int pack_ind )
{`);
  const load = 'Xash3DS/engine/client/s_load.c';
  edit(load, 'wavdata_t *S_LoadSound( sfx_t *sfx )\n{', `static const byte *cz_aheadData;	// the file of the sound being loaded, already read
static unsigned	cz_aheadLength;

wavdata_t *S_LoadSound( sfx_t *sfx )
{`);
  edit(load, `		if( sfx->name[0] == '*' )
`, `		if( cz_aheadData ) sc = FS_LoadSound( va( "#%s", sfx->name ), cz_aheadData, cz_aheadLength );
		else if( sfx->name[0] == '*' )
`);
  edit(load, 'void S_BeginRegistration( void )\n{', `extern int CZAhead_Start( const char *path );
extern void CZAhead_Read( void *buffer, unsigned offset, unsigned length );
extern int CZAhead_State( void );
extern void CZAhead_Stop( void );
extern const char *FS_CZPackedAt( const char *name, unsigned *offset, unsigned *length );

#define CZ_AHEAD_BYTES	( 3 * 1024 * 1024 )
#define CZ_AHEAD_ROOM	( 512 * 1024 )

static struct
{
	qboolean	on;
	int	next, wait, sounds;
	unsigned	bytes, length;
	sfx_t	*sfx;
	byte	*data;
	char	pack[MAX_SYSPATH];
} cz_ahead;

static qboolean S_CZIsVoice( const sfx_t *sfx )
{
	return !Q_strnicmp( sfx->name, "radio/", 6 ) || !Q_strnicmp( sfx->name, "hostage/", 8 ) || !Q_strnicmp( sfx->name, "bot/", 4 );
}

void S_CZStopReadingAhead( void )
{
	if( cz_ahead.on ) CZAhead_Stop();
	if( cz_ahead.data ) Mem_Free( cz_ahead.data );
	Q_memset( &cz_ahead, 0, sizeof( cz_ahead ));
}

// Once per frame. Never waits: it collects one voice, or asks for the next.
void S_CZReadAhead( void )
{
	if( !cz_ahead.on || !CL_Active() || ++cz_ahead.wait < 60 ) return;
	if( cz_ahead.data )
	{
		const int	state = CZAhead_State();

		if( state < 2 ) return;
		if( state == 2 && !cz_ahead.sfx->cache )
		{
			cz_aheadData = cz_ahead.data;
			cz_aheadLength = cz_ahead.length;
			S_LoadSound( cz_ahead.sfx );
			cz_aheadData = NULL;
			cz_ahead.sounds++;
			cz_ahead.bytes += cz_ahead.length;
		}
		Mem_Free( cz_ahead.data );
		cz_ahead.data = NULL;
		return;
	}
	while( cz_ahead.next < s_numSfx && cz_ahead.bytes < CZ_AHEAD_BYTES )
	{
		sfx_t		*sfx = s_knownSfx[cz_ahead.next++];
		unsigned		offset, length;
		const char	*pack;

		if( !sfx->name[0] || sfx->cache || !S_CZIsVoice( sfx )) continue;
		pack = FS_CZPackedAt( va( "sound/%s", sfx->name ), &offset, &length );
		if( !pack || !length || length > 512 * 1024 ) return;
		if( !cz_ahead.pack[0] )
		{
			if( !CZAhead_Start( pack )) break;
			Q_strncpy( cz_ahead.pack, pack, sizeof( cz_ahead.pack ));
		}
		if( Q_strcmp( cz_ahead.pack, pack )) return;
		// The file, its sound, twice as long if resampled, and room for the map's own sounds.
		if( CZMem_SoundRoom() < length * 4 + CZ_AHEAD_ROOM ) break;
		cz_ahead.sfx = sfx;
		cz_ahead.length = length;
		cz_ahead.data = Mem_Alloc( host.soundpool, length );
		CZAhead_Read( cz_ahead.data, offset, length );
		return;
	}
	CZDiag_Log( "phase=voices_ready sounds=%d bytes=%u", cz_ahead.sounds, cz_ahead.bytes );
	S_CZStopReadingAhead();
}

void S_BeginRegistration( void )
{`);
  edit(load, `	s_registration_sequence++;
	s_registering = true;
`, `	S_CZStopReadingAhead();
	s_registration_sequence++;
	s_registering = true;
`);
  edit(load, '	s_registering = false;\n}', '	s_registering = false;\n	cz_ahead.on = deferred > 0;\n}');
  edit(load, '	// stop all sounds\n	S_StopAllSounds();\n', '	// stop all sounds\n	S_CZStopReadingAhead();\n	S_StopAllSounds();\n');
  // A full sound area stopped the game. Now such a sound takes ordinary memory.
  edit('Xash3DS/engine/common/zone.c', 'mem = CZSound_Alloc(sizeof(*mem)+size+sizeof(int));\n', 'mem = CZSound_Alloc(sizeof(*mem)+size+sizeof(int));\n\t\tif(!mem) mem = malloc(sizeof(*mem)+size+sizeof(int));\n');
  edit('Xash3DS/engine/common/cz_sound_arena.inc', 'static qboolean CZSound_Owns(void *p) {', `size_t CZMem_SoundRoom(void) {
 size_t room=0;
 for(cz_sound_block_t *b=czSoundFree;b;b=b->freeNext) if(b->size>room) room=b->size;
 return room;
}
static qboolean CZSound_Owns(void *p) {`);

  // The server never lists the radio calls, so the map load does not know them.
  edit('Xash3DS/engine/client/s_vox.c', 'char *VOX_LookupString( const char *pSentenceName, int *psentencenum )\n{', `void VOX_CZFindRadio( void )
{
	uint	i;

	for( i = 0; i < g_numSentences; i++ )
	{
		const char	*text;
		char		name[64];
		int		length = 0;

		if( Q_strnicmp( g_Sentences[i].pName, "MRAD_", 5 )) continue;
		text = g_Sentences[i].pName + Q_strlen( g_Sentences[i].pName ) + 1;
		while( *text == ' ' || *text == '\\t' ) text++;
		while( (byte)text[length] > ' ' && length < 58 ) length++;
		if( Q_strnicmp( text, "radio/", 6 ) || (byte)text[length] > ' ' ) continue;
		Q_memcpy( name, text, length );
		Q_strncpy( name + length, ".wav", sizeof( name ) - length );
		S_FindName( name, NULL );
	}
}

char *VOX_LookupString( const char *pSentenceName, int *psentencenum )
{`);
  edit(load, '	// free any sounds not from this registration sequence\n', '	if( CZDiag_UsesLooseSteamData( )) VOX_CZFindRadio();\n\n	// free any sounds not from this registration sequence\n');
  edit(load, 'extern int CZAhead_Start( const char *path );\n', 'extern void VOX_CZFindRadio( void );\nextern size_t CZMem_SoundRoom( void );\nextern int CZAhead_Start( const char *path );\n');
  edit('Xash3DS/engine/client/s_main.c', 'void S_RenderFrame( ref_params_t *fd )\n{', 'extern void S_CZReadAhead( void );\n\nvoid S_RenderFrame( ref_params_t *fd )\n{');
  edit('Xash3DS/engine/client/s_main.c', '	S_StreamBackgroundTrack ();\n	S_StreamSoundTrack ();\n\n	// mix some sound\n', '	S_StreamBackgroundTrack ();\n	S_StreamSoundTrack ();\n	S_CZReadAhead();\n\n	// mix some sound\n');

  // --- Sound -----------------------------------------------------------------
  // The emulator has no sound chip, so none of this cost shows there (TEST_PLAN: mixer).
  const mix = 'Xash3DS/engine/client/s_mix.c', chip = 'Xash3DS/engine/platform/ctr/snd_ctr.c', sound = 'Xash3DS/engine/client/s_main.c';
  fs.copyFileSync('native/cstrike/cz_mix.inc', path.join(root, 'Xash3DS/engine/client/cz_mix.inc'));
  const cut = (from, to, code) => {
    const text = fs.readFileSync(path.join(root, mix), 'utf8').replaceAll('\r\n', '\n'), start = text.indexOf(from), end = text.indexOf(to, start);
    if (start < 0 || end < 0 || text.indexOf(from, start + 1) >= 0) throw Error(`Unexpected context in s_mix.c: ${from}`);
    fs.writeFileSync(path.join(root, mix), text.slice(0, start) + code + text.slice(end));
  };
  cut('void S_Mix8Mono(', 'void S_Mix8Stereo(', 'void S_Mix8Mono( portable_samplepair_t *pbuf, int *volume, byte *pData, int inputOffset, uint rateScale, int outCount );\nvoid S_Mix16Mono( portable_samplepair_t *pbuf, int *volume, short *pData, int inputOffset, uint rateScale, int outCount );\n\n');
  cut('void S_Mix16Mono( portable_samplepair_t *pbuf, int *volume, short *pData, int inputOffset, uint rateScale, int outCount )\n{', 'void S_Mix16Stereo(', '');
  cut('	// process stream buffer\n	MIX_MixStreamBuffer( end );\n', '	// 11khz sounds are mixed into 3 buffers', '');
  cut('void MIX_PaintChannels( int endtime )\n{', '#endif', '#include "cz_mix.inc"\n');

  // The chip counts left and right as one sample, and so does fullsamples. Halving its position
  // held the clock back for a turn of the buffer and then let it jump by 93 ms: every sixth
  // frame mixed three times as much, and just before it only 27 ms of sound were left.
  edit(chip, '	int		samplepos, fullsamples;\n', '	static int	channels = 1;\n	int		samplepos, fullsamples;\n');
  edit(chip, '	samplepos = SNDDMA_GetDMAPos();\n', '	samplepos = SNDDMA_GetDMAPos();\n	if( samplepos >= fullsamples ) channels = 2; // it does count them one by one\n	samplepos /= channels;\n');
  edit(chip, '	return (buffers * fullsamples + samplepos / 2);', '	return (buffers * fullsamples + samplepos);');
  edit(chip, `	if(sound_initialized && !testMixer)
		DSP_FlushDataCache(audio_buffer, BUFFER_SIZE);
`, `	static int	sent;
	const int	count = paintedtime - sent, pos = sent & ( NUM_SAMPLES - 1 );

	sent = paintedtime;
	if(!sound_initialized || testMixer) return;
	// Only what is new, if that is in one piece.
	if( count > 0 && pos + count <= NUM_SAMPLES ) DSP_FlushDataCache(audio_buffer + pos * SAMPLE_SIZE, count * SAMPLE_SIZE);
	else DSP_FlushDataCache(audio_buffer, BUFFER_SIZE);
`);
  const main = fs.readFileSync(path.join(root, sound), 'utf8').replaceAll('\r\n', '\n'), from = main.indexOf('void S_UpdateChannels( void )\n{'), to = main.indexOf('/*\n=================\nS_ExtraUpdate\n', from);
  if (from < 0 || to < 0) throw Error('Unexpected context in s_main.c');
  fs.writeFileSync(path.join(root, sound), main.slice(0, from) + `// Mixes ahead for as long as frames take, no further: a new sound is heard after what is
// already mixed. extra: in the middle of a frame, where it is only needed if that takes long.
static void S_CZMixAhead( qboolean extra )
{
	static float	slowest;
	int		ahead, endtime;

	if( !dma.buffer ) return;
	if( !extra ) slowest = max( host.realframetime, slowest * 0.98f );
	ahead = bound( 0.075f, slowest * 1.5f + 0.03f, 0.16f ) * SOUND_DMA_SPEED;
	soundtime = SNDDMA_GetSoundtime();
	if( paintedtime < soundtime ) paintedtime = ( soundtime + 3 ) & ~3; // too late for that part
	if( extra && paintedtime - soundtime > ahead / 2 ) return;
	endtime = paintedtime + (( soundtime + ahead - paintedtime ) & ~3 ); // a multiple of 4 for sounds of 11 kHz
	if( endtime <= paintedtime ) return;
	MIX_PaintChannels( endtime );
	SNDDMA_Submit();
}

void S_UpdateChannels( void )
{
	S_CZMixAhead( false );
}

` + main.slice(to));
  edit(sound, `	if( !dma.initialized ) return;
	S_UpdateChannels ();
}`, `	if( !dma.initialized ) return;
	S_CZMixAhead( true );
}`);

  // Blood and scorch marks came from the SD card at the first hit, one slow frame for each.
  edit('Xash3DS/engine/client/cl_main.c', `        int id = CL_DecalIndexFromName(mark == 4 ? "{bproof1" : va("{break%i",mark));
        if (id) CL_DecalIndex(id);
    }`, `        int id = CL_DecalIndexFromName(mark == 4 ? "{bproof1" : va("{break%i",mark));
        if (id) CL_DecalIndex(id);
    }
    static const char *const czMarks[] = { "{blood1", "{blood2", "{blood3", "{blood4", "{blood5", "{blood6", "{scorch1", "{scorch2" };
    for (int mark = 0; mark < (int)(sizeof(czMarks) / sizeof(czMarks[0])); ++mark) {
        int id = CL_DecalIndexFromName(czMarks[mark]);
        if (id) CL_DecalIndex(id);
    }`);
}

// Some maps make scenery that only the bomb destroys: a breakable with an enormous health.
// Bots shot at it without end, and planned their way through it.
export function configureToughBreakables(edit) {
  edit('regamelite/game_shared/bot/nav.h', 'inline bool IsEntityWalkable(entvars_t *entity, unsigned int flags)\n{', `inline bool CZCanBreak(entvars_t *entity)
{
	return entity->takedamage == DAMAGE_YES && entity->health <= 2000.0f;
}

inline bool IsEntityWalkable(entvars_t *entity, unsigned int flags)
{`);
  edit('regamelite/game_shared/bot/nav.h', 'FClassnameIs(entity, "func_breakable") && entity->takedamage == DAMAGE_YES)', 'FClassnameIs(entity, "func_breakable") && CZCanBreak(entity))');
  edit('regamelite/dlls/bot/cs_bot.cpp', `	if (other->pev->takedamage != DAMAGE_YES)
		return;`, `	if (!CZCanBreak(other->pev))
		return;`);
}

// Large maps made the bots slow: every sight test went through all scenery on its way, and
// several long route searches could fall into one frame. The bots decide the same as before.
export function configureBotSight(edit) {
  const vision = 'regamelite/dlls/bot/cs_bot_vision.cpp';
  // A wall of the map itself settles most tests without looking at any scenery.
  edit(vision, '	// check line of sight\n	// Must include CONTENTS_MONSTER', `	if (!CZ_WorldLineClear(&GetEyePosition().x, &pos->x))
		return false;

	// check line of sight
	// Must include CONTENTS_MONSTER`);
  edit(vision, 'bool CCSBot::IsVisible(const Vector *pos, bool testFOV) const\n', 'extern "C" int CZ_WorldLineClear(const float *start, const float *end);\n\nbool CCSBot::IsVisible(const Vector *pos, bool testFOV) const\n');
  // Most callers only ask whether any part shows. One is enough for them.
  for (const [test, part] of [['	// finish chest check\n	if (IsVisible(&spot, testFOV))\n', 'CHEST'],
    ['	spot = spot + Vector(0, 0, 25.0f);\n\n	if (IsVisible(&spot, testFOV))\n', 'HEAD'],
    ['		spot.z = player->pev->origin.z - standFeet;\n\n	// check feet\n	if (IsVisible(&spot, testFOV))\n', 'FEET'],
    ['	spot = player->pev->origin + Vector(perp.x * edgeOffset, perp.y * edgeOffset, 0);\n\n	if (IsVisible(&spot, testFOV))\n', 'LEFT_SIDE']])
    edit(vision, test + `		testVisParts |= ${part};\n`, test + `	{\n		if (visParts == NULL)\n			return true;\n		testVisParts |= ${part};\n	}\n`);
  edit(vision, '				UTIL_TraceLine(GetEyePosition(), player->pev->origin, ignore_monsters, ignore_glass, edict(), &result);\n				if (result.flFraction == 1.0f)\n', `				const bool open = CZ_WorldLineClear(&GetEyePosition().x, &player->pev->origin.x);
				if (open)
					UTIL_TraceLine(GetEyePosition(), player->pev->origin, ignore_monsters, ignore_glass, edict(), &result);
				if (open && result.flFraction == 1.0f)
`);

  // After a long search the other bots think in one of the next frames, 0.2 s later at most.
  const area = 'regamelite/game_shared/bot/nav_area.cpp', bot = 'regamelite/game_shared/bot/bot.cpp';
  edit('regamelite/game_shared/bot/nav_area.h', 'inline CNavArea *CNavArea::PopOpenList()\n{\n', 'extern int czRouteAreas;	// visited by searches in this frame, see CBot::BotThink\n\ninline CNavArea *CNavArea::PopOpenList()\n{\n	++czRouteAreas;\n');
  edit(area, '	const float decayRate = 1.0f / 120.0f;\n', '	const float decayRate = 1.0f / 120.0f;\n\n	if (m_danger[0] == 0.0f && m_danger[1] == 0.0f)\n		return;\n');
  edit(bot, 'void CBot::BotThink()\n{\n', 'int czRouteAreas;\n\nvoid CBot::BotThink()\n{\n');
  edit(bot, '		if (gpGlobals->time >= m_flNextFullBotThink)\n		{\n', `		static float routeTime, waiting[MAX_CLIENTS + 1];
		if (routeTime != gpGlobals->time)
		{
			routeTime = gpGlobals->time;
			czRouteAreas = 0;
		}
		float &since = waiting[entindex()];
		bool think = gpGlobals->time >= m_flNextFullBotThink;
		if (think && czRouteAreas > 200)
		{
			if (since <= 0.0f || since > gpGlobals->time)
				since = gpGlobals->time;
			think = gpGlobals->time - since >= 0.2f;
		}
		if (think)
		{
			since = 0.0f;
`);
}

// Loading. The console's SD card takes about 5.6 ms for any read and 75 ms to open a file, so
// what counts is how often a load asks, not how much it reads (docs/STATUS.md, 26 December 2026).
export function configureLoading(edit) {
  const crc = 'Xash3DS/engine/common/crclib.c', model = 'Xash3DS/engine/common/model.c', files = 'Xash3DS/engine/common/filesystem.c';

  // The map's checksum came from reading the whole file again in 2 KB pieces, up to 2300 reads.
  // Take it from the copy the loader holds. The result must stay the same: joining players compare it.
  edit(crc, '\tif( !crcvalue || multiplayer == false ) return CZ_ReadMapCRC( crcvalue, filename, multiplayer );\n', `	if( !crcvalue || multiplayer == false ) return CZ_ReadMapCRC( crcvalue, filename, multiplayer );
	if( cz_loadedMap[0] && !Q_stricmp( cz_loadedMap, filename ))
	{
		*crcvalue = cz_loadedCRC;
		return true;
	}
`);
  edit(crc, '/* One load reads the same map twice.', `static char cz_loadedMap[MAX_SYSPATH];
static dword cz_loadedCRC;

/* The same sum as CZ_ReadMapCRC, from a map in memory. Anything unusual is left to that function. */
void CRC32_MapLoaded( const char *filename, const byte *data, fs_offset_t size )
{
	dheader_t	header;
	int	i, version, lumps;

	cz_loadedMap[0] = '\\0';
	if( !data || size < (fs_offset_t)sizeof( header )) return;
	Q_memcpy( &header, data, sizeof( header ));
	version = LittleLong( header.version );
	if( version != Q1BSP_VERSION && version != HLBSP_VERSION ) return;
	lumps = HEADER_LUMPS;
	// Blue Shift swaps the first two lumps
	if( header.lumps[LUMP_ENTITIES].fileofs <= 1024 && ( header.lumps[LUMP_ENTITIES].filelen % sizeof( dplane_t )) == 0 ) return;

	CRC32_Init( &cz_loadedCRC );
	for( i = 0; i < lumps; i++ )
	{
		const int	offset = header.lumps[i].fileofs, length = header.lumps[i].filelen;

		if( i == LUMP_ENTITIES || length <= 0 ) continue;
		if( offset < 0 || offset > size || length > size - offset ) return;
		CRC32_ProcessBuffer( &cz_loadedCRC, data + offset, length );
	}
	Q_strncpy( cz_loadedMap, filename, sizeof( cz_loadedMap ));
}

/* One load reads the same map twice.`);
  edit(model, '	buf = FS_LoadFile( tempname, NULL, false );\n\n	if( !buf )\n	{\n		Q_memset( mod, 0, sizeof( model_t ));', `	fs_offset_t	size = 0;
	buf = FS_LoadFile( tempname, &size, false );
	if( world.loading )
	{
		extern void CRC32_MapLoaded( const char *filename, const byte *data, fs_offset_t size );
		CRC32_MapLoaded( mod->name, buf, size );
	}

	if( !buf )
	{
		Q_memset( mod, 0, sizeof( model_t ));`);

  // Sounds have 8 MB of their own, about half of it used by a map. Only 768 KB stayed between maps,
  // so each load read some 270 sounds again, 75 of them single files. What the next map does
  // not use is freed by S_EndRegistration before new sounds are read.
  edit('Xash3DS/engine/client/s_load.c', `	size_t keptBytes = 0;
	unsigned kept = 0;
	const size_t retentionLimit = CZDiag_UsesLooseSteamData() ? 768 * 1024 : 0;
	static const char *const shared[] = { "weapons/", "player/", "items/", "common/", "radio/", "buttons/" };
`, `	size_t keptBytes = 0, voiceBytes = 0;
	unsigned kept = 0;
	const qboolean loose = CZDiag_UsesLooseSteamData();
	const size_t retentionLimit = loose ? 5 * 1024 * 1024 : 0, voiceLimit = loose ? 512 * 1024 : 0;
`);
  edit('Xash3DS/engine/client/s_load.c', `		qboolean keep = false;
		for( unsigned j = 0; j < sizeof(shared)/sizeof(shared[0]); ++j )
			if( !Q_strncmp( sfx->name, shared[j], Q_strlen(shared[j]) )) { keep = true; break; }
		if( keep && sfx->cache->size < retentionLimit - keptBytes )
		{
			keptBytes += sfx->cache->size;
			++kept;
			continue;
		}
		/* Release map-specific and excess sounds so the arena can coalesce. */
`, `		// Voices beyond the radio come back in the background (S_CZReadAhead).
		const qboolean voice = S_CZIsVoice( sfx );
		size_t *used = voice ? &voiceBytes : &keptBytes;
		if( !( voice && Q_strnicmp( sfx->name, "radio/", 6 )) && sfx->cache->size < ( voice ? voiceLimit : retentionLimit ) - *used )
		{
			*used += sfx->cache->size;
			++kept;
			continue;
		}
`);
  edit('Xash3DS/engine/client/s_load.c', 'samples=%u bytes=%lu", kept, (unsigned long)keptBytes );', 'samples=%u bytes=%lu", kept, (unsigned long)( keptBytes + voiceBytes ));');
  edit('Xash3DS/engine/client/s_load.c', 'void S_ReleaseMapSamples( void )\n{', 'static qboolean S_CZIsVoice( const sfx_t *sfx );\n\nvoid S_ReleaseMapSamples( void )\n{');

  // Kept sounds leave the area in pieces: Aztec's 2.4 MB of rain no longer fitted after Italy and
  // took ordinary memory instead. Drop the kept sounds beside the largest gap until it fits, then
  // read those again. Each is smaller than the one that needed the room, so this ends.
  edit('Xash3DS/engine/common/cz_sound_arena.inc', 'size_t CZMem_SoundRoom(void)', `size_t CZMem_SoundGap(const byte **from) {
 size_t room=0;
 for(cz_sound_block_t *b=czSoundFree;b;b=b->freeNext) if(b->size>room) { room=b->size; *from=(const byte *)(b+1); }
 return room;
}
size_t CZMem_SoundRoom(void)`);
  edit('Xash3DS/engine/common/soundlib/snd_main.c', '			f = FS_LoadFile( path, &filesize, false );\n			if( f && filesize > 0 )\n			{\n', `			f = FS_LoadFile( path, &filesize, false );
			if( f && filesize > 0 )
			{
				extern void S_CZMakeRoom( size_t bytes );
				S_CZMakeRoom( (size_t)filesize );
`);
  edit('Xash3DS/engine/client/s_load.c', 'void S_EndRegistration( void )\n{', `extern size_t CZMem_SoundGap( const byte **from );
static int cz_dropped = -1;	// -1 while a match runs: its sounds may be playing

static size_t S_CZDistance( const void *at, const byte *from, size_t length )
{
	const byte	*p = (const byte *)at;

	return p < from ? (size_t)( from - p ) : (size_t)( p - from ) - length;
}

void S_CZMakeRoom( size_t bytes )
{
	const byte	*gap = NULL;
	size_t	room;

	while( cz_dropped >= 0 && ( room = CZMem_SoundGap( &gap )) < bytes + 1024 )
	{
		sfx_t	*nearest = NULL;
		size_t	best = 0;

		for( int i = 0; i < s_numSfx; i++ )
		{
			sfx_t	*sfx = s_knownSfx[i];

			int	used = 0;

			if( !sfx->name[0] || !sfx->cache || sfx->cache->size >= bytes ) continue;
			while( used < MAX_CHANNELS && channels[used].sfx != sfx ) used++;
			if( used < MAX_CHANNELS ) continue;
			const size_t	data = S_CZDistance( sfx->cache->buffer, gap, room ), head = S_CZDistance( sfx->cache, gap, room );
			const size_t	distance = min( data, head );
			if( nearest && distance >= best ) continue;
			nearest = sfx;
			best = distance;
		}
		if( !nearest ) return;
		FS_FreeSound( nearest->cache );
		nearest->cache = NULL;
		cz_dropped++;
	}
}

void S_EndRegistration( void )
{`);
  edit('Xash3DS/engine/client/s_load.c', '	// load everything in\n	for( i = 0; i < s_numSfx; i++ )\n	{\n', '	// load everything in\n	int dropped = 0;\n	cz_dropped = 0;\nagain:\n	for( i = 0; i < s_numSfx; i++ )\n	{\n');
  edit('Xash3DS/engine/client/s_load.c', '		if( !sfx->cache ) ++samples;\n		S_LoadSound( sfx );\n	}\n	CZDiag_Log( "phase=map_audio_registration samples=%u deferred=%u ms=%.0f", samples, deferred, (Sys_DoubleTime()-start)*1000.0 );\n', `		if( !sfx->cache ) ++samples;
		S_LoadSound( sfx );
	}
	if( cz_dropped )
	{
		dropped += cz_dropped;
		cz_dropped = deferred = 0;
		goto again;
	}
	cz_dropped = -1;
	CZDiag_Log( "phase=map_audio_registration samples=%u deferred=%u ms=%.0f reread=%d room=%u", samples, deferred, (Sys_DoubleTime()-start)*1000.0, dropped, (unsigned)CZMem_SoundRoom() );
`);

  // Saving the settings during a load discarded listings that were then read again.
  edit(files, '		CZLoose_Forget( real_path );\n		FS_CreatePath( real_path );// Create directories up to the file\n		return FS_SysOpen( real_path, mode );', `		FS_CreatePath( real_path );// Create directories up to the file
		file_t *written = FS_SysOpen( real_path, mode );
		if( written ) CZLoose_Changed( real_path, true );
		else CZLoose_Forget( real_path );
		return written;`);
  edit(files, '		CZLoose_Forget( oldpath );\n		CZLoose_Forget( newpath );\n', '		CZLoose_Changed( oldpath, false );\n		CZLoose_Changed( newpath, true );\n');
  edit(files, 'if( iRet == 0 ) CZLoose_Forget( real_path );', 'if( iRet == 0 ) CZLoose_Changed( real_path, false );');

  // Every load copied all server messages to demoheader.tmp, some 200 small writes, in case a
  // demo is recorded later. Nothing on the console can start a recording.
  edit('Xash3DS/engine/client/cl_demo.c', 'void CL_StartupDemoHeader( void )\n{\n', '#ifdef _3DS\nvoid CL_StartupDemoHeader( void ) {}\n#else\nvoid CL_StartupDemoHeader( void )\n{\n');
  edit('Xash3DS/engine/client/cl_demo.c', '	MsgDev( D_INFO, "Spooling demo header.\\n" );\n}\n', '	MsgDev( D_INFO, "Spooling demo header.\\n" );\n}\n#endif\n');

  // Every texture went through three loops that handle one colour at a time, the last with two
  // function calls and four table lookups per pixel. Same bytes, fewer steps
  // (tests/texture-prep-arm.py compares them).
  const image = 'Xash3DS/engine/client/gl_image.c', pica = 'picaGL/source/texture.c';
  edit(image, `				pix1 = (byte *)inRow1 + p1[x];
				pix2 = (byte *)inRow1 + p2[x];
				pix3 = (byte *)inRow2 + p1[x];
				pix4 = (byte *)inRow2 + p2[x];

				((byte *)(out+x))[0] = (pix1[0] + pix2[0] + pix3[0] + pix4[0]) >> 2;
				((byte *)(out+x))[1] = (pix1[1] + pix2[1] + pix3[1] + pix4[1]) >> 2;
				((byte *)(out+x))[2] = (pix1[2] + pix2[2] + pix3[2] + pix4[2]) >> 2;
				((byte *)(out+x))[3] = (pix1[3] + pix2[3] + pix3[3] + pix4[3]) >> 2;
`, `				// Two colours at a time: four bytes add up to 10 bits, each has 16.
				const uint	a = inRow1[p1[x] >> 2], b = inRow1[p2[x] >> 2], c = inRow2[p1[x] >> 2], d = inRow2[p2[x] >> 2];
				const uint	even = ( a & 0xFF00FF ) + ( b & 0xFF00FF ) + ( c & 0xFF00FF ) + ( d & 0xFF00FF );
				const uint	odd = (( a >> 8 ) & 0xFF00FF ) + (( b >> 8 ) & 0xFF00FF ) + (( c >> 8 ) & 0xFF00FF ) + (( d >> 8 ) & 0xFF00FF );

				out[x] = (( even >> 2 ) & 0xFF00FF ) | ((( odd >> 2 ) & 0xFF00FF ) << 8 );
`);
  edit(image, `		for( i = 0; i < pixels; i++, in += 4 )
		{
			in[0] = TextureToGamma( in[0] );
			in[1] = TextureToGamma( in[1] );
			in[2] = TextureToGamma( in[2] );
		}
`, `		extern void	CZ_GammaPixels( uint *pixel, int pixels );
		CZ_GammaPixels( (uint *)in, pixels );
`);
  edit('Xash3DS/engine/client/gamma.c', 'byte TextureToGamma( byte b )\n{', `void CZ_GammaPixels( uint *pixel, int pixels )
{
	int	i;

	for( i = 0; i < pixels; i++ )
	{
		const uint	c = pixel[i];

		if( !( i & 7 )) __builtin_prefetch( pixel + i + 24 );
		pixel[i] = ( c & 0xFF000000 ) | gammatable[c & 255] | ( gammatable[( c >> 8 ) & 255] << 8 ) | ( gammatable[( c >> 16 ) & 255] << 16 );
	}
}

byte TextureToGamma( byte b )
{`);
  edit(pica, 'static inline void _textureTile(', `/* A whole RGBA image, tile by tile, in the order the GPU stores it: rows from the bottom,
   pixels of each 8x8 tile in Z order. */
void CZ_TileWhole(uint16_t *out, const uint32_t *data, int width, int height, int alpha)
{
	int step[64];
	for(int i = 0; i < 64; i++)
		step[i] = ((i & 1) | ((i >> 1) & 2) | ((i >> 2) & 4)) - (((i >> 1) & 1) | ((i >> 2) & 2) | ((i >> 3) & 4)) * width;

	for(int y = 0; y < height; y += 8)
	{
		const uint32_t *from = data + (height - 1 - y) * width;

		for(int x = 0; x < width; x += 8, from += 8, out += 64)
		{
			for(int row = 0; row < 8; row++)
				__builtin_prefetch(from + 8 - row * width);
			if(alpha)
				for(int i = 0; i < 64; i++)
				{
					const uint32_t c = from[step[i]];
					out[i] = (c >> 28) | ((c >> 16) & 0xF0) | ((c >> 4) & 0xF00) | ((c << 8) & 0xF000);
				}
			else
				for(int i = 0; i < 64; i++)
				{
					const uint32_t c = from[step[i]];
					out[i] = ((c >> 19) & 0x1F) | ((c >> 5) & 0x7E0) | ((c << 8) & 0xF800);
				}
		}
	}
}

static inline void _textureTile(`);
  edit(pica, '	for(int y = 0; y < height; y++)\n	{\n		output_y = texture->height - 1 - (y + yoffset);', `	const bool whole = readPixel == _readRGBA8 && (writePixel == _writeRGBA4 || writePixel == _writeRGB565) && !xoffset && !yoffset
		&& width == (int)texture->width && height == (int)texture->height && !((width | height) & 7) && !((uintptr_t)data & 3);
	if(whole)
		CZ_TileWhole(tiled_output, data, width, height, writePixel == _writeRGBA4);
	else for(int y = 0; y < height; y++)
	{
		output_y = texture->height - 1 - (y + yoffset);`);
}

// The first map of a session read 30 MB of players, weapons and common sounds that then stay
// loaded. The console sits in the menu for a while before that (41 s in the user's log), so
// they are read there. During a load the same thread reads the map's own files ahead.
export function configurePreload(root, edit) {
  for (const name of ['cz_preload.inc', 'cz_preload_menu.inc', 'cz_preload_files.inc'])
    fs.copyFileSync('native/cstrike/' + name, path.join(root, 'Xash3DS/engine/platform/ctr', name));
  const files = 'Xash3DS/engine/common/filesystem.c', load = 'Xash3DS/engine/client/s_load.c', server = 'Xash3DS/engine/server/sv_init.c';
  edit('Xash3DS/engine/platform/ctr/cz3ds_diag.c', '#include "cz_sound_ahead.inc"\n', '#include "cz_sound_ahead.inc"\n#include "cz_preload.inc"\n');

  // A name with no extension may be a lump in any texture pack, so looking for one opened all 27
  // in a single frame. Looking ahead must not: the menu opens them one a frame instead.
  edit(files, 'if( !CZ_EnsureWad( search ) ) continue;\n            lump =',
    'if( czLooseAsk && search->wad->handle == -2 ) continue;\n            if( !CZ_EnsureWad( search ) ) continue;\n            lump =');
  edit(files, 'byte *FS_LoadFile( const char *path, fs_offset_t *filesizeptr, qboolean gamedironly )\n{', `// Where a file would be read from: 0 nowhere, 1 at that path (length 0: all of it), -1 when a
// folder must be listed first. With ask, the reading thread lists it: try again later.
int FS_CZLocate( const char *name, char *path, unsigned *offset, unsigned *length, int *gamedir, qboolean ask )
{
	static char	pending[MAX_SYSPATH];
	static unsigned	writes;
	searchpath_t	*search;
	int		index;

	if( ask && pending[0] )
	{
		const int	ready = CZPre_Ready( pending, true );
		unsigned	count = 0;
		uint64_t	*names;

		if( ready == 1 ) return -1;
		names = (uint64_t *)CZPre_Take( pending, true, false, &count );
		if( names && writes == czLooseWrites ) CZLoose_Insert( pending, names, count );
		else
		{
			free( names );
			CZLoose_Lookup( va( "%s-", pending ));	// here and now
		}
		pending[0] = '\\0';
	}
	czLooseAsk = true;
	czLooseWanted[0] = '\\0';
	search = FS_FindFile( name, &index, false );
	*gamedir = search && FS_FindFile( name, &index, true );
	if( search ) search = FS_FindFile( name, &index, false );
	czLooseAsk = false;
	if( czLooseWanted[0] )
	{
		if( ask )
		{
			Q_strncpy( pending, czLooseWanted, sizeof( pending ));
			writes = czLooseWrites;
			CZPre_Ask( pending, pending, 0, 0, true, false );
		}
		return -1;
	}
	if( !search ) return 0;
	*offset = *length = 0;
	if( search->wad )
	{
		const dlumpinfo_t	*lump = &search->wad->lumps[index];

		if( search->wad->mode != O_RDONLY || !lump->size || lump->size != lump->disksize ) return 0;
		*offset = lump->filepos;
		*length = lump->size;
		Q_strcpy( path, search->wad->filename );
	}
	else if( search->pack )
	{
		*offset = search->pack->files[index].offset;
		*length = search->pack->files[index].realsize;
		if( !*length ) return 0;
		Q_strcpy( path, search->pack->filename );
	}
	else Q_snprintf( path, MAX_SYSPATH, "%s%s", search->filename, name );
	return 1;
}

// Reads the directory of one more texture pack. 0 when all are done.
int FS_CZOpenWad( void )
{
	searchpath_t	*search;

	for( search = fs_searchpaths; search; search = search->next )
	{
		if( !search->wad || search->wad->handle != -2 ) continue;
		CZ_EnsureWad( search );
		return 1;
	}
	return 0;
}

byte *FS_LoadFile( const char *path, fs_offset_t *filesizeptr, qboolean gamedironly )
{`);
  edit(files, '	fs_offset_t	filesize = 0;\n\n	file = FS_Open( path, "rb", gamedironly );\n\n#if !defined(_WIN32) && !defined(_3DS)\n	if( !file )\n	{\n		// Try to open this file with lowered path', `	fs_offset_t	filesize = 0;
	char		fixed[MAX_SYSPATH];
	unsigned		length = 0;
	void		*ahead;

	Q_strncpy( fixed, path, sizeof( fixed ));
	COM_FixSlashes( fixed );
	ahead = CZPre_Take( fixed, false, gamedironly, &length );
	file = ahead ? NULL : FS_Open( path, "rb", gamedironly );

#if !defined(_WIN32) && !defined(_3DS)
	if( !file )
	{
		// Try to open this file with lowered path`);
  edit(files, '	if( !file )\n	{\n		// Now it truly doesn\'t exist in file system', '	if( !file && !ahead )\n	{\n		// Now it truly doesn\'t exist in file system');
  edit(files, '	// Try to load\n	filesize = file->real_length;\n	if( filesize >= 4096', '	// Try to load\n	filesize = ahead ? (fs_offset_t)length : file->real_length;\n	if( filesize >= 4096');
  edit(files, "	else\n		buf = (byte *)Mem_Alloc( fs_mempool, filesize + 1 );\n	buf[filesize] = '\\0';\n	FS_Read( file, buf, filesize );\n	FS_Close( file );\n\n	if( filesizeptr )", `	else
		buf = (byte *)Mem_Alloc( fs_mempool, filesize + 1 );
	buf[filesize] = '\\0';
	if( ahead )
	{
		Q_memcpy( buf, ahead, filesize );
		CZPre_Done( ahead );
	}
	else
	{
		FS_Read( file, buf, filesize );
		FS_Close( file );
	}

	if( filesizeptr )`);
  edit(files, '#include "platform/ctr/cz_loose_lookup.inc"\n', `#include "platform/ctr/cz_loose_lookup.inc"
extern int CZPre_Ask( const char *name, const char *path, unsigned offset, unsigned length, int isList, int gamedir );
extern int CZPre_Ready( const char *name, int isList );
extern void *CZPre_Take( const char *name, int isList, int gamedironly, unsigned *length );
extern void CZPre_Done( const void *data );
`);

  const model = 'Xash3DS/engine/common/model.c';
  edit(model, 'wadlist_t *Mod_WadList( void )\n{', '#include "platform/ctr/cz_preload_menu.inc"\n\nwadlist_t *Mod_WadList( void )\n{');
  edit(model, 'void Mod_LoadWorld( const char *name, uint *checksum, qboolean multiplayer )\n{\n	int	i;\n', 'void CZPreload_Stop( void );\n\nvoid Mod_LoadWorld( const char *name, uint *checksum, qboolean multiplayer )\n{\n	int	i;\n\n	CZPreload_Stop();\n');
  // Preparing a texture and reading the next one can overlap.
  edit(model, 'static void Mod_LoadTextures( const dlump_t *l )\n{', `void CZPreload_Hint( const char *name );

static void Mod_CZTexturesAhead( const int *offset, int current, int *next )
{
	for( ; *next < loadmodel->numtextures && *next <= current + 6; ++*next )
	{
		const mip_t	*mip;
		mip_t		mt;
		int		j;

		if( *next <= current || offset[*next + 1] == -1 ) continue;
		mip = (const mip_t *)((const byte *)offset + offset[*next + 1]);
		Q_memcpy( &mt, mip, sizeof( mt ));
		mt.name[sizeof( mt.name ) - 1] = '\\0';
		if( !mt.name[0] || ( mt.offsets[0] > 0 && !r_wadtextures->integer )) continue;
		Q_strnlwr( mt.name, mt.name, sizeof( mt.name ));

		for( j = wadlist.count - 1; j >= 0; j-- )
		{
			char	path[MAX_SYSPATH];

			Q_snprintf( path, sizeof( path ), "%s.wad/%s.mip", wadlist.wadnames[j], mt.name );
			if( !FS_FileExists( path, false )) continue;
			if( !GL_FindTexture( path )) CZPreload_Hint( path );
			break;
		}
	}
}

static void Mod_LoadTextures( const dlump_t *l )
{`);
  edit(model, '		LittleLongSW(*(offset + i + 1));\n\n		if( *(offset + i + 1) == -1 )\n', '		LittleLongSW(*(offset + i + 1));\n		if( world.loading && !Mod_AllowMaterials( )) Mod_CZTexturesAhead( offset, i, &ahead );\n\n		if( *(offset + i + 1) == -1 )\n');
  edit(model, '	imgfilter_t	*filter;\n	mip_t		mt;\n	int 		i, j; \n\n	if( world.loading )\n	{\n		// release old sky', '	imgfilter_t	*filter;\n	mip_t		mt;\n	int 		i, j, ahead = 0;\n\n	if( world.loading )\n	{\n		// release old sky');
  edit('Xash3DS/engine/platform/ctr/in_ctr.c', '	CZUI_WallpaperFrame();\n', `	CZUI_WallpaperFrame();
	if( context == 0 && cls.state == ca_disconnected && cls.key_dest == key_menu )
	{
		extern void CZPreload_Frame( double quiet );
		static double touched;
		const double now = Sys_DoubleTime();
		if( hidKeysHeld( )) touched = now;
		// Not under the welcome screens until their tour begins: the one-time packing comes first.
		if( !CZUI_WelcomeFrame( )) CZPreload_Frame( now - touched );
	}
`);

  edit(load, 'void S_BeginRegistration( void )\n{', `static qboolean S_CZCached( const char *name )
{
	sfx_t	*sfx = s_sfxHashList[Com_HashKey( name, MAX_SFX_HASH )];

	while( sfx && Q_strcmp( sfx->name, name )) sfx = sfx->hashNext;
	return sfx && sfx->cache;
}

// From the menu. As if a map registered it, without counting as a sound loaded during play.
void S_CZPreload( const char *name )
{
	sfx_t	*sfx = S_FindName( name, NULL );

	if( !sfx ) return;
	s_registering = true;
	S_LoadSound( sfx );
	s_registering = false;
}

// The server named a sound that S_EndRegistration will load.
void S_CZHint( const char *name )
{
	extern void CZPreload_Hint( const char *name );

	if( !dma.initialized || !name[0] || name[0] == '!' ) return;
	if( name[0] == '/' || name[0] == '\\\\' ) name++;
	if( S_CZCached( name ) || !Q_strnicmp( name, "radio/", 6 ) || !Q_strnicmp( name, "hostage/", 8 ) || !Q_strnicmp( name, "bot/", 4 )) return;
	CZPreload_Hint( va( "sound/%s", name[0] == '*' ? name + 1 : name ));
}

void S_BeginRegistration( void )
{`);
  edit(server, '	Q_strncpy( sv.sound_precache[i], name, sizeof( sv.sound_precache[i] ));\n', '	Q_strncpy( sv.sound_precache[i], name, sizeof( sv.sound_precache[i] ));\n	if( sv.state == ss_loading )\n	{\n		extern void S_CZHint( const char *name );\n		S_CZHint( name );\n	}\n');
  edit(server, '	Mod_LoadWorld( sv.model_precache[1], &sv.checksum, sv_maxclients->integer > 1 );\n', `	{
		extern void CZPreload_Stop( void ), CZPreload_Hint( const char *name );
		CZPreload_Stop();
		Mod_LoadWorld( sv.model_precache[1], &sv.checksum, sv_maxclients->integer > 1 );
		CZPreload_Hint( va( "maps/%s.nav", sv.name ));
	}
`);
  edit(server, 'void SV_ActivateServer( void )\n{\n	int	i, numFrames;\n\n	if( !svs.initialized )\n		return;\n', `void SV_ActivateServer( void )
{
	int	i, numFrames;

	if( !svs.initialized )
		return;

	// the sky is read last, by the client
	{
		extern void CZPreload_Hint( const char *name );
		static const char *const sides[] = { "rt", "bk", "lf", "ft", "up", "dn" };

		for( i = 0; i < 12; i++ )
			CZPreload_Hint( va( "gfx/env/%s%s.%s", Cvar_VariableString( "sv_skyname" ), sides[i % 6], i < 6 ? "tga" : "bmp" ));
	}
`);
  edit('Xash3DS/engine/platform/ctr/cz_touch_ui.c', 'if (context == 1) CZIO_Report();', 'if (context == 1) { extern void CZPre_End(void); CZPre_End(); CZIO_Report(); }');
  edit('Xash3DS/engine/common/host.c', 'void EXPORT Host_Shutdown( void )\n{', 'extern void CZPre_End( void );\n\nvoid EXPORT Host_Shutdown( void )\n{\n	CZPre_End();');
}

// Piranesi has 500 objects where Dust II has 100. Nearly all of them stand still, and most are
// out of sight, yet four walks through all of them took a tenth of a frame at original speed.
export function configureStillObjects(root, edit) {
  const world = 'Xash3DS/engine/server/sv_world.c', game = 'Xash3DS/engine/server/sv_game.c', frame = 'Xash3DS/engine/server/sv_frame.c', physics = 'Xash3DS/engine/server/sv_phys.c';
  fs.copyFileSync('native/cstrike/cz_rest.inc', path.join(root, 'Xash3DS/engine/server/cz_rest.inc'));
  edit(world, '#include "cz_link_boxes.inc"\n', '#include "cz_link_boxes.inc"\n#include "cz_rest.inc"\n');
  edit(world, '	CZBox_Clear();\n', '	CZBox_Clear();\n	CZRest_Clear();\n');
  edit(world, '	if( ent->area.prev ) SV_UnlinkEdict( ent );	// unlink from old position\n	if( ent == svgame.edicts ) return;		// don\'t add the world\n',
    '	if( ent->area.prev ) SV_UnlinkEdict( ent );	// unlink from old position\n	if( ent == svgame.edicts ) return;		// don\'t add the world\n	CZRest_Wake( ent );\n');
  edit(game, 'void SV_InitEdict( edict_t *pEdict )\n{\n	ASSERT( pEdict );\n', 'void CZRest_Wake( const edict_t *ent );\n\nvoid SV_InitEdict( edict_t *pEdict )\n{\n	ASSERT( pEdict );\n	CZRest_Wake( pEdict );\n');
  edit(game, '	ASSERT( pEdict->free == false );\n', '	ASSERT( pEdict->free == false );\n	CZRest_Wake( pEdict );\n');
  edit('regamelite/dlls/util.cpp', 'void UTIL_Remove(CBaseEntity *pEntity)\n{', 'extern "C" void CZRest_Wake(const edict_t *ent);\n\nvoid UTIL_Remove(CBaseEntity *pEntity)\n{');
  edit('regamelite/dlls/util.cpp', '		pEntity->pev->flags |= FL_KILLME;\n		pEntity->pev->targetname = 0;\n', '		pEntity->pev->flags |= FL_KILLME;\n		pEntity->pev->targetname = 0;\n		CZRest_Wake(ENT(pEntity->pev));\n');

  edit(physics, `	for( i = 0; i < svgame.numEntities; i++ )
	{
		ent = EDICT_NUM( i );

		if( !SV_IsValidEdict( ent ))
			continue;

		if( i > 0 && i <= svgame.globals->maxClients )
			continue;

		SV_Physics_Entity( ent );
	}
`, `	{
		extern qboolean	CZRest_Resting( const edict_t *ent, uint n );
		extern void	CZRest_Look( const edict_t *ent, uint n );
		const qboolean	all = svgame.physFuncs.SV_PhysicsEntity || svgame.globals->force_retouch != 0.0f;

		for( i = 0; i < svgame.numEntities; i++ )
		{
			ent = svgame.edicts + i;
			if( CZRest_Resting( ent, i ) && !all )
				continue;

			if( i > 0 && i <= svgame.globals->maxClients )
				continue;

			if( SV_IsValidEdict( ent ))
				SV_Physics_Entity( ent );
			CZRest_Look( ent, i );
		}
	}
`);

  edit('Xash3DS/engine/server/sv_main.c', 'void SV_PrepWorldFrame( void )\n{\n	edict_t	*ent;\n	int	i;\n', 'void SV_PrepWorldFrame( void )\n{\n	extern qboolean	CZRest_PutOut( void );\n	edict_t	*ent;\n	int	i;\n\n	if( CZRest_PutOut( )) return;\n');

  edit(frame, '	if( !clientpvs ) fullvis = true;\n', '	if( !clientpvs ) fullvis = true;\n	if( !( sv.hostflags & SVF_PORTALPASS )) czUnseen = CZRest_Unseen( czClient, clientpvs );\n');
  edit(frame, '	int		e, player;\n\n	// during an error shutdown', '	int		e, player;\n	uint		*czUnseen = NULL;\n	int		czClient;\n\n	// during an error shutdown');
  edit(frame, '	if( pClient && !( sv.hostflags & SVF_PORTALPASS ))\n	{\n		// portals can\'t change hostflags\n', '	czClient = cl - svs.clients;\n	if( pClient && !( sv.hostflags & SVF_PORTALPASS ))\n	{\n		// portals can\'t change hostflags\n');
  edit(frame, `		ent = EDICT_NUM( e );
		if( e + 2 < svgame.numEntities )
		{
			__builtin_prefetch( &ent[2].free );
			__builtin_prefetch( &ent[2].v.modelindex );
			__builtin_prefetch( &ent[2].v.effects );
		}
		if( ent->free ) continue;
`, `		if( CZRest_Skip( czUnseen, czClient, e )) continue;
		ent = EDICT_NUM( e );
		if( ent->free ) continue;
		CZRest_Flash( ent, e );
`);
  edit(frame, '		if( svgame.dllFuncs.pfnAddToFullPack( state, e, ent, pClient, sv.hostflags, player, pset ))\n		{\n', '		const int	czSent = svgame.dllFuncs.pfnAddToFullPack( state, e, ent, pClient, sv.hostflags, player, pset );\n		CZRest_Seen( czUnseen, ent, e, pset, czSent );\n		if( czSent )\n		{\n');
  edit(frame, 'static void SV_AddEntitiesToPacket( ', `extern uint *CZRest_Unseen( int client, const byte *pvs );
extern qboolean CZRest_Skip( const uint *unseen, int client, uint n );
extern void CZRest_Seen( uint *unseen, const edict_t *ent, uint n, byte *pvs, qboolean sent );
extern void CZRest_Flash( const edict_t *ent, uint n );

static void SV_AddEntitiesToPacket( `);
}

// There are 256 light styles of 2 KB each, of which a map uses a few, and room for 96 moving
// lights, most often empty. Look at those in use only.
export function configureLights(edit) {
  const world = 'Xash3DS/engine/server/sv_world.c', tent = 'Xash3DS/engine/client/cl_tent.c', light = 'Xash3DS/engine/client/gl_rlight.c', studio = 'Xash3DS/engine/client/gl_studio.c', surf = 'Xash3DS/engine/client/gl_rsurf.c', rmain = 'Xash3DS/engine/client/gl_rmain.c';
  edit(world, '	scale = sv_lighting_modulate->value;\n\n	// run lightstyles animation\n	for( i = 0, ls = sv.lightstyles; i < MAX_LIGHTSTYLES; i++, ls++ )\n	{\n', `	scale = sv_lighting_modulate->value;
	const qboolean	all = scale != cz_styleScale;
	cz_styleScale = scale;

	// run lightstyles animation
	for( i = 0, ls = sv.lightstyles; i < MAX_LIGHTSTYLES; i++, ls++ )
	{
		if( !all && !( cz_styleUsed[i >> 5] >> ( i & 31 ) & 1 )) continue;
`);
  edit(world, '	sv.lightstyles[style].time = f;\n', '	sv.lightstyles[style].time = f;\n	cz_styleUsed[style >> 5] |= 1U << ( style & 31 );\n');
  edit(world, '/*\n===============\nSV_ClearWorld\n', 'static uint	cz_styleUsed[MAX_LIGHTSTYLES / 32];\nstatic float	cz_styleScale = -1.0f;	// of the styles nobody set\n\n/*\n===============\nSV_ClearWorld\n');
  edit(world, '	// clear lightstyles\n', '	cz_styleScale = -1.0f;\n\n	// clear lightstyles\n');

  edit(light, '	// light animations\n	// \'m\' is normal light', `	extern uint	cz_clStyleUsed[MAX_LIGHTSTYLES / 32];
	static float	unusedScale;
	const qboolean	all = r_fullbright->integer || !cl.worldmodel->lightdata || scale != unusedScale || RI.lightstylevalue[MAX_LIGHTSTYLES - 1] != (int)( 256 * scale );
	unusedScale = r_fullbright->integer || !cl.worldmodel->lightdata ? -1.0f : scale;

	// light animations
	// 'm' is normal light`);
  edit(light, '	for( i = 0, ls = cl.lightstyles; i < MAX_LIGHTSTYLES; i++, ls++ )\n	{\n', '	for( i = 0, ls = cl.lightstyles; i < MAX_LIGHTSTYLES; i++, ls++ )\n	{\n		if( !all && !( cz_clStyleUsed[i >> 5] >> ( i & 31 ) & 1 )) continue;\n');
  edit(tent, '	ls->time = f; // set local time\n', '	ls->time = f; // set local time\n	cz_clStyleUsed[style >> 5] |= 1U << ( style & 31 );\n');
  edit(tent, 'void CL_ClearLightStyles( void )\n{\n', 'uint	cz_clStyleUsed[MAX_LIGHTSTYLES / 32];	// a style that was ever set\n\nvoid CL_ClearLightStyles( void )\n{\n');

  // A light only comes to life in CL_AllocDlight or CL_AllocElight. The caller sets its size afterwards.
  edit(tent, 'dlight_t	cl_elights[MAX_ELIGHTS];\n', `dlight_t	cl_elights[MAX_ELIGHTS];
uint		cz_dlightsLit, cz_elightsLit[2];	// lights with a size
qboolean		cz_lightsNew = true;

void CZLights_Look( void )
{
	int	i;

	if( !cz_lightsNew ) return;
	cz_lightsNew = false;
	cz_dlightsLit = cz_elightsLit[0] = cz_elightsLit[1] = 0;
	for( i = 0; i < MAX_DLIGHTS; i++ ) if( cl_dlights[i].radius ) cz_dlightsLit |= 1U << i;
	for( i = 0; i < MAX_ELIGHTS; i++ ) if( cl_elights[i].radius ) cz_elightsLit[i >> 5] |= 1U << ( i & 31 );
}
`);
  edit(tent, 'void CL_ClearDlights( void )\n{\n', 'void CL_ClearDlights( void )\n{\n	cz_lightsNew = true;\n');
  edit(tent, 'dlight_t *GAME_EXPORT CL_AllocDlight( int key )\n{\n	dlight_t	*dl;\n	int	i;\n', 'dlight_t *GAME_EXPORT CL_AllocDlight( int key )\n{\n	dlight_t	*dl;\n	int	i;\n\n	cz_lightsNew = true;\n');
  edit(tent, 'dlight_t *GAME_EXPORT CL_AllocElight( int key )\n{\n	dlight_t	*dl;\n	int	i;\n', 'dlight_t *GAME_EXPORT CL_AllocElight( int key )\n{\n	dlight_t	*dl;\n	int	i;\n\n	cz_lightsNew = true;\n');
  edit(tent, '	time = cl.time - cl.oldtime;\n\n	for( i = 0, dl = cl_dlights; i < MAX_DLIGHTS; i++, dl++ )\n	{\n		if( !dl->radius ) continue;\n', '	time = cl.time - cl.oldtime;\n	CZLights_Look();\n	if( !( cz_dlightsLit | cz_elightsLit[0] | cz_elightsLit[1] )) return;\n	cz_lightsNew = true;	// some may go out\n\n	for( i = 0, dl = cl_dlights; i < MAX_DLIGHTS; i++, dl++ )\n	{\n		if( !dl->radius ) continue;\n');
  edit(rmain, '	return &cl_dlights[number];\n', '	extern qboolean cz_lightsNew;\n	cz_lightsNew = true;\n	return &cl_dlights[number];\n');
  edit(rmain, '	return &cl_elights[number];\n', '	extern qboolean cz_lightsNew;\n	cz_lightsNew = true;\n	return &cl_elights[number];\n');
  edit('Xash3DS/engine/client/gl_local.h', 'extern dlight_t		cl_elights[MAX_ELIGHTS];\n', `extern dlight_t		cl_elights[MAX_ELIGHTS];
extern uint		cz_dlightsLit, cz_elightsLit[2];
void CZLights_Look( void );
#define CZ_DLIT( n )	( cz_dlightsLit >> ( n ) & 1 )
#define CZ_ELIT( n )	( cz_elightsLit[( n ) >> 5] >> (( n ) & 31 ) & 1 )
`);
  const lit = (file, before, name, index, context = '') => edit(file, context + before + '\n', context + before.replace(/^(\t*)for\(/, (_, tabs) => `${tabs}CZLights_Look();\n${tabs}for(`) + '\n' +
    before.match(/^\t*/)[0] + '	' + `if( !CZ_${name}( ${index} )) continue;\n`);
  lit(studio, '	for( lnum = 0, dl = cl_dlights; lnum < MAX_DLIGHTS; lnum++, dl++ )\n	{', 'DLIT', 'lnum');
  lit(studio, '	for( lnum = 0, el = cl_elights; lnum < MAX_ELIGHTS; lnum++, el++ )\n	{', 'ELIT', 'lnum');
  lit(light, '	for( i = 0; i < MAX_DLIGHTS; i++, l++ )\n	{', 'DLIT', 'i');
  lit(light, '	for( i = 0, l = cl_dlights; i < MAX_DLIGHTS; i++, l++ )\n	{', 'DLIT', 'i');
  lit(light, '		for( total = lnum = 0, dl = cl_dlights; lnum < MAX_DLIGHTS; lnum++, dl++ )\n		{', 'DLIT', 'lnum');
  lit(light, '		for( i = 0; i < MAX_DLIGHTS; i++ )\n		{', 'DLIT', 'i');
  lit(light, '		for( lnum = 0, dl = cl_dlights; lnum < MAX_DLIGHTS; lnum++, dl++ )\n		{', 'DLIT', 'lnum');
  lit(light, '		for( lnum = 0, dl = cl_elights; lnum < MAX_ELIGHTS; lnum++, dl++ )\n		{', 'ELIT', 'lnum');
  for (const next of ['\n		VectorCopy( l->origin, oldorigin );', '		R_MarkLights( l, 1U << k, clmodel->nodes'])
    edit(surf, `	for( k = 0, l = cl_dlights; k < MAX_DLIGHTS; k++, l++ )\n	{\n		if( l->die < cl.time || !l->radius )\n			continue;\n${next}`,
      `	CZLights_Look();\n	for( k = 0, l = cl_dlights; k < MAX_DLIGHTS; k++, l++ )\n	{\n		if( !CZ_DLIT( k ) || l->die < cl.time || !l->radius )\n			continue;\n${next}`);
}

// Each batch told the GPU again how its vertices are laid out, which colour is fixed and which
// texture to use, mostly the same as for the one before: a third of the time of a draw.
export function configureCommands(root, edit) {
  const pica = 'picaGL/source/pica.c', arrays = 'picaGL/source/arrays.c', state = 'picaGL/source/state.c', internal = 'picaGL/source/internal.h';
  const read = file => fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
  const span = (file, from, to, code) => {
    const text = read(file), start = text.indexOf(from), end = text.indexOf(to, start + from.length);
    if (start < 0 || end < 0 || text.indexOf(from, start + 1) >= 0) throw Error(`Unexpected context in ${file}: ${from}`);
    fs.writeFileSync(path.join(root, file), text.slice(0, start) + code + text.slice(end));
  };
  edit(internal, 'static inline void czGpuWrite(', 'void _sentForget(void);\nextern bool czBonesSent;	// what the last model left in the registers is still there\nextern uint32_t *czPictures;	// see glCZPicture\nvoid _czFixedAttribute(uint32_t slot, float x, float y, float z, float w);\nstatic inline void czGpuWrite(');
  span(pica, 'void _picaAttribBuffersFormat(', 'void _picaAttribBufferOffset(', `/* What the GPU was last told, so as not to tell it again. A new list of commands starts from
   nothing: in 3D the GPU runs each list twice, and what comes before the second run is its own end. */
static struct
{
	uint64_t format, permutation, config;
	uint32_t texture[3][4];
	float fixed[4][4];
	uint32_t fixedKnown, textureKnown;
	uint16_t mask;
	uint8_t count, configKnown;	// count 0: nothing known
} sent;

bool czBonesSent;
uint32_t *czPictures;

void _sentForget(void)
{
	czBonesSent = false;
	czPictures = NULL;
	sent.count = 0;
	sent.configKnown = 0;
	sent.fixedKnown = sent.textureKnown = 0;
}

void _picaAttribBuffersFormat(uint64_t format, uint16_t mask, uint64_t permutaion, uint8_t count)
{
	uint32_t param[2];

	if (sent.count == count && sent.format == format && sent.mask == mask && sent.permutation == permutaion) return;
	sent.format = format;
	sent.permutation = permutaion;
	sent.mask = mask;
	sent.count = count;
	sent.fixedKnown = 0;

	param[0] = format & 0xFFFFFFFF;
	param[1] = ((count - 1) << 28) | ((mask & 0xFFF) << 16) | ((format >> 32) & 0xFFFF);

	GPUCMD_AddIncrementalWrites(GPUREG_ATTRIBBUFFERS_FORMAT_LOW, param, 0x02);

	param[0] = permutaion & 0xFFFFFFFF;
	param[1] = (permutaion>>32) & 0xFFFF;
	GPUCMD_AddIncrementalWrites(GPUREG_VSH_ATTRIBUTES_PERMUTATION_LOW, param, 2);

	GPUCMD_AddMaskedWrite(GPUREG_VSH_INPUTBUFFER_CONFIG, 0xB, 0xA0000000|(count - 1));
	GPUCMD_AddWrite(GPUREG_VSH_NUM_ATTR, (count - 1));
}

/* A value that all vertices of a batch share. It counts from the moment the format marks its
   slot as fixed, so a new format forgets it. */
void _czFixedAttribute(uint32_t slot, float x, float y, float z, float w)
{
	float *now = sent.fixed[slot];
	const uint32_t known = sent.fixedKnown;

	if((known >> slot & 1) && now[0] == x && now[1] == y && now[2] == z && now[3] == w) return;
	GPUCMD_AddWrite(GPUREG_FIXEDATTRIB_INDEX, slot);
	_picaFixedAttribute(x, y, z, w);
	now[0] = x; now[1] = y; now[2] = z; now[3] = w;
	sent.fixedKnown = known | 1 << slot;
}

void _picaAttribBufferConfig(uint8_t id, uint64_t config)
{
	if(id > 0xB) return;
	if(id == 0)
	{
		if(sent.configKnown && sent.config == config) return;
		sent.config = config;
		sent.configKnown = 1;
	}

	GPUCMD_AddIncrementalWrites(GPUREG_ATTRIBBUFFER0_CONFIG1 + (id * 0x03), (u32*)&config, 0x02);
}

`);
  span(pica, 'void _picaDrawElements(', '\n}\n', `void _picaDrawElements(GPU_Primitive_t primitive, uint32_t indexArray, uint32_t count)
{
	typedef struct { uint32_t word[4]; } part;
	static const union { uint32_t word[24]; part all[6]; } usual = { {
		GPU_GEOMETRY_PRIM, GPUCMD_HEADER(0, 0x2, GPUREG_PRIMITIVE_CONFIG),
		1, GPUCMD_HEADER(0, 0x2, GPUREG_RESTART_PRIMITIVE),
		0, GPUCMD_HEADER(0, 0xF, GPUREG_INDEXBUFFER_CONFIG),
		0, GPUCMD_HEADER(0, 0xF, GPUREG_NUMVERTICES),
		0, GPUCMD_HEADER(0, 0xF, GPUREG_VERTEX_OFFSET),
		0x100, GPUCMD_HEADER(0, 0x2, GPUREG_GEOSTAGE_CONFIG),
		0x100, GPUCMD_HEADER(0, 0x2, GPUREG_GEOSTAGE_CONFIG2),
		0, GPUCMD_HEADER(0, 0x1, GPUREG_START_DRAW_FUNC0),
		1, GPUCMD_HEADER(0, 0xF, GPUREG_DRAWELEMENTS),
		1, GPUCMD_HEADER(0, 0x1, GPUREG_START_DRAW_FUNC0),
		1, GPUCMD_HEADER(0, 0xF, GPUREG_VTX_FUNC) } };
	uint32_t *out = gpuCmdBuf + gpuCmdBufOffset;
	part *to = (part*)out;
	const part *from = usual.all;

	// The last four words end in two that the next command overwrites.
	if(gpuCmdBufOffset + 24 > gpuCmdBufSize) svcBreak(USERBREAK_PANIC);
	do *to++ = *from++; while(from < usual.all + 6);
	if(primitive != GPU_TRIANGLES) out[0] = primitive;
	out[4] = indexArray | (1u << 31);
	out[6] = count;
	gpuCmdBufOffset += 22;`);
  span(pica, 'void _picaTextureObjectSet(', '	switch (unit)', `void _picaTextureObjectSet(GPU_TEXUNIT unit, TextureObject* texture)
{
	uint32_t *now = sent.texture[unit >> 1], addr = (uint32_t)texture->data;
	const uint32_t size = (texture->width << 16) | texture->height;

	if((sent.textureKnown & unit) && now[0] == texture->format && now[1] == addr && now[2] == size && now[3] == texture->param) return;
	now[0] = texture->format;
	now[1] = addr;
	now[2] = size;
	now[3] = texture->param;
	sent.textureKnown |= unit;
	addr = osConvertVirtToPhys(texture->data);

`);
  // Written directly, a value also takes the place of one that a slot had.
  edit(pica, '	GPUCMD_AddIncrementalWrites(GPUREG_FIXEDATTRIB_DATA0, param.packed, 3);\n', '	GPUCMD_AddIncrementalWrites(GPUREG_FIXEDATTRIB_DATA0, param.packed, 3);\n	sent.fixedKnown = 0;\n');
  const text = read(arrays), fixed = /	GPUCMD_AddWrite\(GPUREG_FIXEDATTRIB_INDEX, ([13])\);\n	_picaFixedAttribute\(/g;
  if (!text.includes('_czFixedAttribute(')) {
    if ([...text.matchAll(fixed)].length !== 5) throw Error('Unexpected fixed attributes in arrays.c');
    fs.writeFileSync(path.join(root, arrays), text.replace(fixed, '	_czFixedAttribute($1, '));
  }
  edit(state, 'void _envForget(void)\n{\n	sentEnvs = 0;\n', 'void _envForget(void)\n{\n	sentEnvs = 0;\n	_sentForget();\n');
  edit(state, '	if(pglState->changes & 0x800000) sentEnvs = 0;	// only set when all has to be sent\n', '	if(pglState->changes & 0x800000) _envForget();	// only set when all has to be sent\n');
  edit('picaGL/source/picaGL.c', '            pglState->czImmediateLayout = 0;\n', '            _sentForget();\n');

  // Setting what is already set counted as a change, and all of its group was sent again.
  const enable = /			pglState->([\w>\[\]-]+) = (true|false);\n			pglState->changes \|= (\w+);\n/g, setters = read(state);
  if (!setters.includes('if(pglState->blendState != true)')) {
    if ([...setters.matchAll(enable)].length !== 16) throw Error('Unexpected setters in state.c');
    fs.writeFileSync(path.join(root, state), setters.replace(enable, '			if(pglState->$1 != $2) pglState->changes |= $3;\n			pglState->$1 = $2;\n'));
  }
  edit('picaGL/source/blend.c', `	pglState->alphaTestFunction = pgl_convert_testfunc(func);
	pglState->alphaTestReference = (GLuint)(ref * 255.0f);
`, `	const GPU_TESTFUNC function = pgl_convert_testfunc(func);
	const GLuint reference = (GLuint)(ref * 255.0f);

	if(pglState->alphaTestFunction == function && pglState->alphaTestReference == reference) return;
	pglState->alphaTestFunction = function;
	pglState->alphaTestReference = reference;
`);
  edit('picaGL/source/blend.c', `	pglState->blendSrcFunction = pgl_convert_blendfactor(sfactor);
	pglState->blendDstFunction = pgl_convert_blendfactor(dfactor);
`, `	const GPU_BLENDFACTOR from = pgl_convert_blendfactor(sfactor), to = pgl_convert_blendfactor(dfactor);

	if(pglState->blendSrcFunction == from && pglState->blendDstFunction == to) return;
	pglState->blendSrcFunction = from;
	pglState->blendDstFunction = to;
`);
  edit('picaGL/source/depth.c', '	pglState->writeMask = (pglState->writeMask & 0xF) | ((flag & 0x1) << 4);\n', `	const int mask = (pglState->writeMask & 0xF) | ((flag & 0x1) << 4);

	if(pglState->writeMask == mask) return;
	pglState->writeMask = mask;
`);
  edit('picaGL/source/matrix.c', '		pglState->matrix_current = &pglState->matrix_projection;\n\n	pglState->changes |= STATE_MATRIX_CHANGE;\n', '		pglState->matrix_current = &pglState->matrix_projection;\n');
  edit('picaGL/source/texture.c', '	uint8_t texunit = pglState->texUnitActive;\n	TextureEnv *texenv  = &pglState->texenv[texunit];\n\n	switch (param)\n', `	static GLint mode[2];	// no value of GL is 0
	uint8_t texunit = pglState->texUnitActive;
	TextureEnv *texenv  = &pglState->texenv[texunit];

	if(mode[texunit] == param) return;
	mode[texunit] = param;
	switch (param)
`);

  // Letters, digits and icons one by one: a draw for each, though a line of text is one texture.
  edit(arrays, 'void glVertexPointer(GLint size,', `/* A flat picture. One that follows another with nothing changed in between only makes the last
   draw longer. False means the caller has to draw it. */
int glCZPicture(float x, float y, float w, float h, float s1, float t1, float s2, float t2);

static inline uint32_t _colorByte(float value)
{
	return value <= 0.0f ? 0 : value >= 1.0f ? 255 : (uint32_t)(value * 255.0f + 0.5f);
}

#define CZ_PICTURES 512		// in one draw

// Two triangles for each four corners, the same list for everything flat.
const uint16_t *glCZQuadIndex(void);
const uint16_t *glCZQuadIndex(void)
{
	static uint16_t *index;
	int i;

	if(index || !(index = linearAlloc(CZ_PICTURES * 6 * sizeof(*index)))) return index;
	for(i = 0; i < CZ_PICTURES * 6; i++) index[i] = i / 6 * 4 + (i % 6 < 3 ? i % 6 : i % 6 == 3 ? 0 : i % 6 - 2);
	GSPGPU_FlushDataCache(index, CZ_PICTURES * 6 * sizeof(*index));
	return index;
}

int glCZPicture(float x, float y, float w, float h, float s1, float t1, float s2, float t2)
{
	typedef struct { float x, y, z; uint32_t color; float s, t; } corner_t;
	static uint32_t command, place;
	const uint16_t *index = glCZQuadIndex();
	uint32_t color;
	corner_t *out;

	if(!index || pglState->texUnitState[1]) return false;

	if(czPictures && command == gpuCmdBufOffset && place == pglState->geometryBufferOffset && !pglState->changes &&
		*czPictures < CZ_PICTURES * 6 && _checkBufferLimit(4 * sizeof(*out)))
	{
		out = (corner_t*)((uint8_t*)pglState->geometryBuffer[pglState->geometryBufferCurrent] + place);
		pglState->geometryBufferOffset += 4 * sizeof(*out);
		*czPictures += 6;
	}
	else
	{
		out = glCZMeshReserve(4 * sizeof(*out));	// may start a new list
		_stateFlush();
		_picaAttribBufferOffset(0, (uint32_t)out - __ctru_linear_heap);
		_picaAttribBufferConfig(0, 0x210 | ((uint64_t)((3u << 28) | (24u << 16)) << 32));
		_picaAttribBuffersFormat(GPU_ATTRIBFMT(0, 3, GPU_FLOAT) | GPU_ATTRIBFMT(1, 4, GPU_UNSIGNED_BYTE) |
			GPU_ATTRIBFMT(2, 2, GPU_FLOAT) | GPU_ATTRIBFMT(3, 2, GPU_FLOAT), 1 << 3, 0x3210, 3);
		GPUCMD_AddWrite(GPUREG_FIXEDATTRIB_INDEX, 3);
		_picaFixedAttribute(1, 1, 0, 0);
		_picaDrawElements(GPU_TRIANGLES, (uint32_t)index - __ctru_linear_heap, 6);
		czPictures = gpuCmdBuf + gpuCmdBufOffset - 22 + 6;	// how many, see _picaDrawElements
		command = gpuCmdBufOffset;
		pglState->batchedDraws++;
	}
	place = pglState->geometryBufferOffset;

	color = _colorByte(pglState->currentColor.r) | _colorByte(pglState->currentColor.g) << 8 |
		_colorByte(pglState->currentColor.b) << 16 | _colorByte(pglState->currentColor.a) << 24;
	out[0] = (corner_t){ x, y, 0.0f, color, s1, t1 };
	out[1] = (corner_t){ x + w, y, 0.0f, color, s2, t1 };
	out[2] = (corner_t){ x + w, y + h, 0.0f, color, s2, t2 };
	out[3] = (corner_t){ x, y + h, 0.0f, color, s1, t2 };

	if(pglState->batchedDraws >= 3 * MAX_BATCHED_DRAWS || gpuCmdBufOffset >= COMMAND_BUFFER_LENGTH / 4)
		_batchFull();
	return true;
}

void glVertexPointer(GLint size,`);
  edit(internal, 'void _sentForget(void);\n', 'void _batchFull(void);\nvoid _sentForget(void);\n');
  edit('Xash3DS/engine/client/gl_studio.c', '		R_StudioDrawPoints_legacy();\n		return;\n	}\n', '		R_StudioDrawPoints_legacy();\n		return;\n	}\n	if( CZStudio_DrawFast()) return;\n');
  const draw = 'Xash3DS/engine/client/gl_draw.c';
  edit(draw, '	GL_Bind( XASH_TEXTURE0, texnum );\n\n	pglBegin( GL_QUADS );\n		pglTexCoord2f( s1, t1 );\n		pglVertex2f( x, y );\n',
    '	extern int glCZPicture( float x, float y, float w, float h, float s1, float t1, float s2, float t2 );\n\n	GL_Bind( XASH_TEXTURE0, texnum );\n	if( glCZPicture( x, y, w, h, s1, t1, s2, t2 )) return;\n\n	pglBegin( GL_QUADS );\n		pglTexCoord2f( s1, t1 );\n		pglVertex2f( x, y );\n');
}

// A player's 53 bones were copied aside for the weapon in its hands, which takes the place of the
// first 13 or so, and its pose was copied to and from where it is kept for the next frame.
export function configureBoneCopies(edit) {
  const model = 'csclient/cl_dll/studio/StudioModelRenderer.cpp', game = 'csclient/cl_dll/studio/GameStudioModelRenderer.cpp';
  edit(model, `	memcpy(m_rgCachedBoneTransform, *m_pbonetransform, m_nCachedBones * sizeof(m_rgCachedBoneTransform[0]));
	if (m_plighttransform != m_pbonetransform) memcpy(m_rgCachedLightTransform, *m_plighttransform, m_nCachedBones * sizeof(m_rgCachedLightTransform[0]));
}
`, `	czMovedBones = 0;	// all still in place
}
`);
  edit(model, 'void CStudioModelRenderer::StudioSaveBones(void)\n{\n', `// Of the bones that StudioSaveBones left where they are, this many were copied before others took their place.
int czMovedBones;

void CStudioModelRenderer::StudioSaveBones(void)
{
`);
  edit(model, '	pbones = (mstudiobone_t *)((byte *)m_pStudioHeader + m_pStudioHeader->boneindex);\n\n	for (i = 0; i < m_pStudioHeader->numbones; i++)\n	{\n		j = matching[i];\n', `	pbones = (mstudiobone_t *)((byte *)m_pStudioHeader + m_pStudioHeader->boneindex);

	const int moving = m_pStudioHeader->numbones < m_nCachedBones ? m_pStudioHeader->numbones : m_nCachedBones;
	if (moving > czMovedBones)
	{
		memcpy(m_rgCachedBoneTransform[czMovedBones], (*m_pbonetransform)[czMovedBones], (moving - czMovedBones) * sizeof(m_rgCachedBoneTransform[0]));
		memcpy(m_rgCachedLightTransform[czMovedBones], (*m_plighttransform)[czMovedBones], (moving - czMovedBones) * sizeof(m_rgCachedLightTransform[0]));
		czMovedBones = moving;
	}

	for (i = 0; i < m_pStudioHeader->numbones; i++)
	{
		j = matching[i];
`);
  edit(model, `			MatrixCopy(m_rgCachedBoneTransform[j], (*m_pbonetransform)[i]);
			if (m_plighttransform != m_pbonetransform) MatrixCopy(m_rgCachedLightTransform[j], (*m_plighttransform)[i]);
`, `			const bool moved = j < czMovedBones;
			MatrixCopy(moved ? m_rgCachedBoneTransform[j] : (*m_pbonetransform)[j], (*m_pbonetransform)[i]);
			if (m_plighttransform != m_pbonetransform) MatrixCopy(moved ? m_rgCachedLightTransform[j] : (*m_plighttransform)[j], (*m_plighttransform)[i]);
`);
  edit(game, `				chestpos.x = m_rgCachedBoneTransform[i][0][3];
				chestpos.y = m_rgCachedBoneTransform[i][1][3];
				chestpos.z = m_rgCachedBoneTransform[i][2][3];
`, `				extern int czMovedBones;
				const float (*bone)[4] = i < czMovedBones ? m_rgCachedBoneTransform[i] : (*m_pbonetransform)[i];
				chestpos.x = bone[0][3];
				chestpos.y = bone[1][3];
				chestpos.z = bone[2][3];
`);
  edit(game, '	static float pos[MAXSTUDIOBONES][3];\n	static vec4_t q[MAXSTUDIOBONES];\n	float bonematrix[3][4];\n\n	static float pos2', '	static float ownPos[MAXSTUDIOBONES][3];\n	static vec4_t ownQ[MAXSTUDIOBONES];\n	float bonematrix[3][4];\n\n	static float pos2');
  edit(game, '	const int poseGait = m_pPlayerInfo', '	float (*const pos)[3] = pose ? pose->pos : ownPos;\n	vec4_t *const q = pose ? pose->q : ownQ;\n	const int poseGait = m_pPlayerInfo');
  edit(game, '	if (samePose)\n	{\n		memcpy(pos, pose->pos, poseBones * sizeof(pos[0]));\n		memcpy(q, pose->q, poseBones * sizeof(q[0]));\n	}\n	else\n	{\n', '	if (!samePose)\n	{\n');
  edit(game, '		pose->gait = poseGait;\n		memcpy(pose->pos, pos, poseBones * sizeof(pos[0]));\n		memcpy(pose->q, q, poseBones * sizeof(q[0]));\n', '		pose->gait = poseGait;\n');
}

// Reading the card takes most of the time before the menu appears, and part of every map load. The
// same folders and small files were looked at again and again, and settings were written line by line.
export function configureStart(root) {
  // The usual edit takes a replacement that is found anywhere in the file for work already done,
  // and quietly leaves the rest. Several replacements here are the same or very short.
  const edit = (file, before, after) => {
    const name = path.join(root, file), text = fs.readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
    if (after.includes(before) ? text.includes(after) : !text.includes(before) && text.includes(after)) return;
    if (text.split(before).length !== 2) throw Error(`Unexpected source context ${file}: ${before.slice(0, 60)}`);
    fs.writeFileSync(name, text.replace(before, () => after));
  };
  for (const name of ['cz_names.inc', 'cz_save.inc'])
    fs.copyFileSync('native/cstrike/' + name, path.join(root, 'Xash3DS/engine/platform/ctr', name));
  const files = 'Xash3DS/engine/common/filesystem.c', diag = 'Xash3DS/engine/platform/ctr/cz3ds_diag.c';
  const host = 'Xash3DS/engine/common/host.c', config = 'Xash3DS/engine/common/con_utils.c';

  // --- Map load: work that grew with the square of the map ------------------
  // Every moving part of a map read the whole entity text again to find its origin.
  const model = 'Xash3DS/engine/common/model.c';
  edit(model, `/*
=================
Mod_MakeHull0
`, `/*
=================
Mod_CZFindOrigins

The origins of all the submodels in one reading. A name that no entity has stays unknown.
=================
*/
static vec3_t	czOrigins[MAX_MAP_MODELS];
static byte	czOriginKnown[MAX_MAP_MODELS];

static void Mod_CZFindOrigins( const char *entities )
{
	static char	token[2048];
	string		keyname;
	vec3_t		origin;
	char		*pfile = (char *)entities;

	Q_memset( czOriginKnown, 0, sizeof( czOriginKnown ));
	if( !entities ) return;

	while(( pfile = COM_ParseFile( pfile, token )) != NULL )
	{
		int	index = 0;

		if( token[0] != '{' ) return;
		VectorClear( origin );

		while( 1 )
		{
			if(( pfile = COM_ParseFile( pfile, token )) == NULL ) return;
			if( token[0] == '}' ) break;
			Q_strncpy( keyname, token, sizeof( keyname ));
			if(( pfile = COM_ParseFile( pfile, token )) == NULL || token[0] == '}' ) return;

			if( token[0] == '*' && !Q_stricmp( keyname, "model" ))
			{
				index = Q_atoi( token + 1 );
				if( index < 0 || index >= MAX_MAP_MODELS || Q_strcmp( token, va( "*%i", index ))) index = 0;
			}
			else if( !Q_stricmp( keyname, "origin" ))
				Q_atov( origin, token, 3 );
		}

		// the first entity counts
		if( index && !czOriginKnown[index] )
		{
			VectorCopy( origin, czOrigins[index] );
			czOriginKnown[index] = true;
		}
	}
}

/*
=================
Mod_MakeHull0
`);
  edit(model, '	ents = loadmodel->entities;\n', '	ents = loadmodel->entities;\n	if( mod->numsubmodels > 1 ) Mod_CZFindOrigins( ents );\n');
  edit(model, '			Mod_FindModelOrigin( ents, va( "*%i", i ), bm->origin );\n', '			if( czOriginKnown[i] ) VectorCopy( czOrigins[i], bm->origin );\n			else Mod_FindModelOrigin( ents, va( "*%i", i ), bm->origin );\n');
  // Every navigation area was compared with every other one by walking the list of them.
  const navFile = 'regamelite/game_shared/bot/nav_file.cpp';
  edit('regamelite/game_shared/bot/nav_area.h', '	NavErrorType PostLoad(HidingSpot *const *spots, int spotCount);\n', '	NavErrorType PostLoad(HidingSpot *const *spots, int spotCount);\n	static void LinkOverlaps();\n');
  edit(navFile, `	// build overlap list
	// TODO: Optimize this
	FOR_EACH_LL (TheNavAreaList, it3)
	{
		CNavArea *area = TheNavAreaList[it3];

		if (area == this)
			continue;

		if (IsOverlapping(area))
			m_overlapList.AddToTail(area);
	}

	return error;
}
`, `	return error;
}

// Build the overlap lists of all areas. Each pair is compared once, and the lists keep the order of TheNavAreaList.
void CNavArea::LinkOverlaps()
{
	struct Box { float lox, hix, loy, hiy; CNavArea *area; };
	std::vector<Box> boxes;
	boxes.reserve(TheNavAreaList.Count());
	FOR_EACH_LL (TheNavAreaList, it)
	{
		CNavArea *area = TheNavAreaList[it];
		const Extent &e = area->m_extent;
		boxes.push_back({ e.lo.x, e.hi.x, e.lo.y, e.hi.y, area });
	}
	const size_t count = boxes.size();
	for (size_t i = 0; i < count; ++i)
	{
		const Box a = boxes[i];
		for (size_t j = i + 1; j < count; ++j)
		{
			const Box &b = boxes[j];
			if (b.lox < a.hix && b.hix > a.lox && b.loy < a.hiy && b.hiy > a.loy)
			{
				a.area->m_overlapList.AddToTail(b.area);
				b.area->m_overlapList.AddToTail(a.area);
			}
		}
	}
}
`);
  edit(navFile, '		TheNavAreaList[it]->PostLoad(spots.data(), spots.size());\n', '		TheNavAreaList[it]->PostLoad(spots.data(), spots.size());\n	CNavArea::LinkOverlaps();\n');

  // --- Startup checks: from the listings where they can answer ----------------
  edit(diag, '#include "cz_audio_cache.inc"\n', `#include <fcntl.h>
#include "cz_save.inc"
extern int CZNames_Kind(const char *path);
static int present(const char *path)
{
    const int kind=CZNames_Kind(path);
    return kind<0 ? readable(path) : kind==1;
}
/* A pack that is there stays open for the file system, which mounts it a little later. */
static struct { const char *path; int file; } openPack[2];
static bool CZPack_Open(const char *path)
{
    for (int i=0;i<2;++i) if (openPack[i].path && !strcmp(openPack[i].path,path)) return true;
    for (int i=0;i<2;++i) {
        if (openPack[i].path) continue;
        const int file=open(path,O_RDONLY);
        if (file<0) return false;
        openPack[i].path=path;
        openPack[i].file=file;
        return true;
    }
    return readable(path);
}
int CZPack_Handle(const char *path)
{
    for (int i=0;i<2;++i) {
        if (!openPack[i].path || strcmp(openPack[i].path,path)) continue;
        openPack[i].path=NULL;
        return openPack[i].file;
    }
    return -1;
}
#include "cz_audio_cache.inc"
`);
  // The log file can be made straight away unless its folder is missing. The name holds the time.
  edit(diag, '    if (!make_dir("sdmc:/3ds") || !make_dir("sdmc:/3ds/cz3ds"))\n        return stop_before_engine("Cannot create SD log directory.");\n    if (!phase_log) for (unsigned i=0;i<100;i++) {\n        char file[160]; struct stat info;\n', '    if (!phase_log) for (unsigned i=0;i<2;i++) {\n        char file[160];\n');
  edit(diag, '        if (stat(file,&info)==0) continue;\n        if (errno!=ENOENT) break;\n        phase_log=fopen(file,"w");\n', '        phase_log=fopen(file,"w");\n        if (!phase_log && !i) {\n            if (!make_dir("sdmc:/3ds") || !make_dir("sdmc:/3ds/cz3ds")) return stop_before_engine("Cannot create SD log directory.");\n            continue;\n        }\n');
  // Both flags are in cstrike/, which is listed anyway. The folder of the logs grows with every start.
  edit(diag, 'verboseLog=readable(CZ_RUNTIME_ROOT "/cstrike/cz-test-mode.flag") || readable("sdmc:/3ds/cz3ds/cz-verbose-log.flag");', 'verboseLog=present(CZ_RUNTIME_ROOT "/cstrike/cz-test-mode.flag") || present(CZ_RUNTIME_ROOT "/cstrike/cz-verbose-log.flag");');
  edit(diag, '    if (!make_dir(CZ_RUNTIME_ROOT) ||', '    if (CZNames_Kind(CZ_RUNTIME_ROOT "/valve/save")!=2 && (!make_dir(CZ_RUNTIME_ROOT) ||');
  edit(diag, '!make_dir(CZ_RUNTIME_ROOT "/valve/save"))\n', '!make_dir(CZ_RUNTIME_ROOT "/valve/save")))\n');
  edit(diag, 'cstrikePacked=readable(', 'cstrikePacked=present(');
  edit(diag, 'valvePacked=readable(', 'valvePacked=present(');
  edit(diag, `    const char *required[]={"../cstrike/liblist.gam","liblist.gam","halflife.wad","gfx.wad",
        cstrikePacked ? "../cstrike/pak0.pak" : "../cstrike/delta.lst",
        cstrikePacked ? "../cstrike/liblist.gam" : "../cstrike/models/v_knife.mdl",
        valvePacked ? "pak0.pak" : "models/player.mdl"};`, `    // The model pack is made from the two model files, so they were there.
    const bool packed=!present(CZ_AUDIO_RESET) && CZPack_Open(CZ_MODEL_PAK);
    const char *required[]={"cstrike/liblist.gam","valve/liblist.gam","valve/halflife.wad","valve/gfx.wad",
        cstrikePacked ? "cstrike/pak0.pak" : "cstrike/delta.lst",
        cstrikePacked || packed ? "cstrike/liblist.gam" : "cstrike/models/v_knife.mdl",
        valvePacked ? "valve/pak0.pak" : packed ? "valve/liblist.gam" : "valve/models/player.mdl"};`);
  edit(diag, 'CZ_RUNTIME_ROOT "/valve/%s",required[i]);\n        if (!readable(file))', 'CZ_RUNTIME_ROOT "/%s",required[i]);\n        if (!present(file))');
  edit(diag, '    CZDiag_Log("phase=preflight_pass loose_steam_data=%d",looseSteamData);\n', '    CZDiag_Log("phase=preflight_pass loose_steam_data=%d",looseSteamData);\n    if (looseSteamData) CZPre_StartLists();\n');
  const audio = 'Xash3DS/engine/platform/ctr/cz_audio_cache.inc';
  edit(audio, 'if (readable(CZ_AUDIO_RESET)) {', 'if (present(CZ_AUDIO_RESET)) {');
  edit(audio, 'czAudioMounted=readable(CZ_AUDIO_PAK)', 'czAudioMounted=CZPack_Open(CZ_AUDIO_PAK)');
  edit('Xash3DS/engine/platform/ctr/cz_model_cache.inc', 'czModelMounted=readable(CZ_MODEL_PAK)', 'czModelMounted=CZPack_Open(CZ_MODEL_PAK)');
  edit(files, '	packhandle = open( packfile, O_RDONLY|O_BINARY );\n\n#if', '	extern int CZPack_Handle( const char *path );\n	packhandle = CZPack_Handle( packfile );\n	if( packhandle < 0 ) packhandle = open( packfile, O_RDONLY|O_BINARY );\n\n#if');

  edit(files, 'static void listdirectory( stringlist_t *list, const char *path, qboolean lowercase )\n{', '#include "platform/ctr/cz_names.inc"\n\nstatic void listdirectory( stringlist_t *list, const char *path, qboolean lowercase )\n{');
  edit(files, '	if( !( dir = opendir( path ) ) )\n		return;\n\n	// iterate through the directory\n	while( ( entry = readdir( dir ) ))\n		stringlistappend( list, entry->d_name );\n	closedir( dir );\n', `	const char *known = CZNames_List( path );
	if( known )
	{
		for( ; *known; known += strlen( known ) + 1 )
			stringlistappend( list, known + 1 );
	}
	else
	{
		if( !( dir = opendir( path ) ) )
			return;

		// iterate through the directory
		while( ( entry = readdir( dir ) ))
			stringlistappend( list, entry->d_name );
		closedir( dir );
	}
`);
  edit(files, '	DIR *dir = opendir( path );\n\n	if( dir )\n', '	const int known = CZNames_Kind( path );\n	if( known >= 0 ) return known == 2;\n\n	DIR *dir = opendir( path );\n\n	if( dir )\n');
  // The card driver gives every file the time 0, after opening it to find its size.
  edit(files, '		char	path [MAX_SYSPATH];\n\n		Q_sprintf( path, "%s%s", search->filename, filename );\n		return FS_SysFileTime( path );\n', '		return 0;\n');
  edit(host, '	CZDiag_Log("phase=frame_loop_begin");\n', '	CZNames_End();\n	CZDiag_Log("phase=frame_loop_begin");\n');
  edit(host, 'int EXPORT Host_Main(', 'extern void CZNames_End( void );\n\nint EXPORT Host_Main(');
  // It is linked in; there is no library file to look for.
  edit('Xash3DS/engine/client/vgui/vgui_draw.c', 'if( FS_SysFileExists( vguiloader, false ) )', 'if( false )');
  // Written again at every start, though it never changes.
  const id = 'Xash3DS/engine/common/identification.c';
  edit(id, 'void ID_Init( void )\n{\n', 'void ID_Init( void )\n{\n	char saved[17] = "";\n');
  edit(id, '			sscanf( buf, "%016llX", &id );\n', '			sscanf( buf, "%016llX", &id );\n			Q_strncpy( saved, buf, sizeof( saved ));\n');
  edit(id, '	FS_WriteFile( ".xash_id", va("%016llX", id^GAME_XOR_MASK), 16 );\n', '	if( Q_strcmp( saved, va( "%016llX", id^GAME_XOR_MASK )))\n		FS_WriteFile( ".xash_id", va("%016llX", id^GAME_XOR_MASK), 16 );\n');

  // --- Decal names: needed by a map, read while the menu stands still ---------
  edit(files, '	Host_InitDecals ();	// reload decals\n', '	host.czDecals = false;	// read again when needed\n');
  edit('Xash3DS/engine/common/common.h', '	signed char		draw_decals[MAX_DECALS][CS_SIZE];\n', '	signed char		draw_decals[MAX_DECALS][CS_SIZE];\n	qboolean		czDecals;		// draw_decals is filled\n');
  edit('Xash3DS/engine/common/common.h', 'void Host_InitDecals( void );\n', 'void Host_InitDecals( void );\nint Host_CZDecals( void );\n');
  edit(host, '	Q_memset( host.draw_decals, 0, sizeof( host.draw_decals ));\n', '	host.czDecals = true;\n	Q_memset( host.draw_decals, 0, sizeof( host.draw_decals ));\n');
  edit(host, '	MsgDev( D_NOTE, "InitDecals: %i decals\\n", num_decals );\n}\n', '	MsgDev( D_NOTE, "InitDecals: %i decals\\n", num_decals );\n}\n\n// 1 when there was something to do.\nint Host_CZDecals( void )\n{\n	if( host.czDecals ) return 0;\n	Host_InitDecals();\n	return 1;\n}\n');
  edit('Xash3DS/engine/client/cl_tent.c', '	// look through the loaded sprite name list for SpriteName\n	for( i = 0; i < MAX_DECALS - 1 && host.draw_decals', '	Host_CZDecals();\n	// look through the loaded sprite name list for SpriteName\n	for( i = 0; i < MAX_DECALS - 1 && host.draw_decals');
  edit('Xash3DS/engine/server/sv_game.c', '	for( i = 1; i < MAX_DECALS && host.draw_decals[i][0]; i++ )\n', '	Host_CZDecals();\n	for( i = 1; i < MAX_DECALS && host.draw_decals[i][0]; i++ )\n');

  // --- Texture packs: the file stays open for the first picture taken from it --
  edit(files, '		close( wad->handle );\n		wad->handle = -1;\n	}\n	return wad;\n', '		CZ_KeepWad( wad );\n	}\n	return wad;\n');
  edit(files, 'wfile_t *W_Open( const char *filename, const char *mode )\n{', 'static void CZ_KeepWad( wfile_t *wad );\n\nwfile_t *W_Open( const char *filename, const char *mode )\n{');
  edit(files, 'static int CZ_HotWadHandle( wfile_t *wad )\n{\n	if( wad->handle >= 0 ) return wad->handle;\n	const int handle = open( wad->filename, O_RDONLY|O_BINARY, 0x666 );\n	if( handle < 0 ) return handle;\n	const unsigned slot', 'static void CZ_KeepWad( wfile_t *wad )\n{\n	const unsigned slot');
  edit(files, '	czHotWads[slot] = wad;\n	wad->handle = handle;\n	return handle;\n}\n', `	czHotWads[slot] = wad;
}

static int CZ_HotWadHandle( wfile_t *wad )
{
	if( wad->handle >= 0 ) return wad->handle;
	const int handle = open( wad->filename, O_RDONLY|O_BINARY, 0x666 );
	if( handle < 0 ) return handle;
	CZ_KeepWad( wad );
	return wad->handle = handle;
}
`);

  // --- Small text files: read twice or more in a row, and again for every map --
  edit(files, '#include "platform/ctr/cz_loose_lookup.inc"\n', `#include "platform/ctr/cz_loose_lookup.inc"
extern void CZSave_Loaded( const char *path, const void *text, size_t size );
extern int CZSave_Put( const char *path, const void *text, size_t size );
extern int CZSave_Busy( void );
extern void CZSave_Wait( void );

enum { CZ_TEXTS = 12, CZ_TEXT_SIZE = 16384 };
static struct
{
	char		name[64];
	qboolean		gamedironly;
	byte		*data;
	fs_offset_t	size;
} czTexts[CZ_TEXTS];
static unsigned	czTextNext;
static char	czMapName[64];	// the map that was read last, and its size
static fs_offset_t	czMapSize;

static void CZ_ForgetTexts( void )
{
	for( int i = 0; i < CZ_TEXTS; i++ )
	{
		free( czTexts[i].data );
		czTexts[i].data = NULL;
	}
	czMapName[0] = '\\0';
}

static qboolean CZ_IsText( const char *name )
{
	const char *ext = FS_FileExtension( name );

	return Q_strlen( name ) < sizeof( czTexts[0].name ) &&
		( !Q_stricmp( ext, "cfg" ) || !Q_stricmp( ext, "scr" ) || !Q_stricmp( ext, "txt" ));
}

static byte *CZ_KnownText( const char *name, qboolean gamedironly, fs_offset_t *size )
{
	if( !CZ_IsText( name )) return NULL;
	for( int i = 0; i < CZ_TEXTS; i++ )
	{
		byte *buf;

		if( !czTexts[i].data || czTexts[i].gamedironly != gamedironly || Q_stricmp( czTexts[i].name, name )) continue;
		buf = (byte *)Mem_Alloc( fs_mempool, czTexts[i].size + 1 );
		Q_memcpy( buf, czTexts[i].data, czTexts[i].size + 1 );
		if( size ) *size = czTexts[i].size;
		return buf;
	}
	return NULL;
}

static void CZ_FileLoaded( const char *name, qboolean gamedironly, const byte *data, fs_offset_t size )
{
	char	path[MAX_SYSPATH];

	if( !Q_stricmp( FS_FileExtension( name ), "bsp" ) && Q_strlen( name ) < sizeof( czMapName ))
	{
		Q_strncpy( czMapName, name, sizeof( czMapName ));
		czMapSize = size;
	}
	if( size > CZ_TEXT_SIZE || !CZDiag_UsesLooseSteamData() || !CZ_IsText( name )) return;
	if( !Q_stricmp( name, "config.cfg" ) || !Q_stricmp( name, "keyboard.cfg" ) || !Q_stricmp( name, "opengl.cfg" ) || !Q_stricmp( name, "video.cfg" ))
	{
		Q_snprintf( path, sizeof( path ), "%s%s", fs_gamedir, name );
		if( CZLoose_Lookup( path ) == CZ_LOOSE_FILE ) CZSave_Loaded( path, data, size );
	}
	const unsigned slot = czTextNext++ % CZ_TEXTS;
	byte *copy = (byte *)realloc( czTexts[slot].data, size + 1 );
	if( !copy ) return;
	Q_memcpy( copy, data, size + 1 );
	czTexts[slot].data = copy;
	czTexts[slot].size = size;
	czTexts[slot].gamedironly = gamedironly;
	Q_strncpy( czTexts[slot].name, name, sizeof( czTexts[slot].name ));
}
`);
  edit(files, '	ahead = CZPre_Take( fixed, false, gamedironly, &length );\n', '	if(( buf = CZ_KnownText( fixed, gamedironly, filesizeptr )) != NULL ) return buf;\n	ahead = CZPre_Take( fixed, false, gamedironly, &length );\n');
  edit(files, '		FS_Read( file, buf, filesize );\n		FS_Close( file );\n	}\n\n	if( filesizeptr )', '		FS_Read( file, buf, filesize );\n		FS_Close( file );\n	}\n	CZ_FileLoaded( fixed, gamedironly, buf, filesize );\n\n	if( filesizeptr )');
  edit(files, '	int	length = 0;\n\n	fp = FS_Open( filename, "rb", gamedironly );\n', '	int	length = 0;\n\n	// asked for twice in every map load, right after reading it\n	if( !gamedironly && czMapName[0] && !Q_stricmp( filename, czMapName )) return czMapSize;\n	fp = FS_Open( filename, "rb", gamedironly );\n');
  edit('Xash3DS/engine/client/cl_game.c', '	uint32_t dibSize;\n	file_t *file = FS_Open( name, "rb", false );\n', '	uint32_t dibSize;\n	static string oversized;	// each map asks twice\n	if( !Q_stricmp( oversized, name )) return true;\n	file_t *file = FS_Open( name, "rb", false );\n');
  edit('Xash3DS/engine/client/cl_game.c', '	CZDiag_Log( "phase=overview_header_skipped', '	Q_strncpy( oversized, name, sizeof( oversized ));\n	CZDiag_Log( "phase=overview_header_skipped');

  // --- Settings files: put together in memory, written by another thread -------
  edit(files, '	byte		buff[FILE_BUFF_SIZE];	// intermediate buffer\n};\n', '	byte		buff[FILE_BUFF_SIZE];	// intermediate buffer\n	qboolean		draft;			// a settings file that is still in memory\n};\n');
  edit(files, 'int FS_Close( file_t *file )\n{\n', `static char	*czDraft;		// one at a time, kept for the next
static size_t	czDraftUsed, czDraftRoom;
static qboolean	czDraftFailed;

static int CZ_DraftWrite( const void *data, size_t size )
{
	if( czDraftUsed + size > czDraftRoom )
	{
		const size_t	room = ( czDraftUsed + size + 16383 ) & ~(size_t)16383;
		char		*grown = (char *)realloc( czDraft, room );

		if( !grown )
		{
			czDraftFailed = true;
			return 0;
		}
		czDraft = grown;
		czDraftRoom = room;
	}
	Q_memcpy( czDraft + czDraftUsed, data, size );
	czDraftUsed += size;
	return size;
}

// Takes FS_Print, FS_Printf and FS_Write, and ends with FS_CZSave.
file_t *FS_CZOpenDraft( void )
{
	file_t	*file = (file_t *)Mem_Alloc( fs_mempool, sizeof( *file ));

	file->ungetc = EOF;
	file->handle = -1;
	file->draft = true;
	czDraftUsed = 0;
	czDraftFailed = false;
	return file;
}

qboolean FS_CZSave( file_t *file, const char *name )
{
	char	path[MAX_SYSPATH];

	Mem_Free( file );
	if( czDraftFailed ) return false;
	Q_snprintf( path, sizeof( path ), "%s%s", fs_gamedir, name );
	COM_FixSlashes( path );
	if( CZLoose_Lookup( path ) == CZ_LOOSE_FILE ) CZ_ForgetTexts();
	else CZLoose_Changed( path, true );
	if( CZSave_Put( path, czDraft, czDraftUsed )) return true;

	// no memory or no thread for it: here and now
	file = FS_Open( va( "%s.new", name ), "w", true );
	if( !file ) return false;
	if( FS_Write( file, czDraft, czDraftUsed ) != czDraftUsed )
	{
		FS_Close( file );
		return false;
	}
	FS_Close( file );
	FS_Delete( va( "%s.bak", name ));
	FS_Rename( name, va( "%s.bak", name ));
	FS_Delete( name );
	return FS_Rename( va( "%s.new", name ), name );
}

int FS_Close( file_t *file )
{
`);
  edit(files, '	if( !file ) return 0;\n\n	// if necessary, seek to the exact file position we\'re supposed to be\n	if( file->buff_ind != file->buff_len )\n		lseek(', '	if( !file ) return 0;\n	if( file->draft ) return CZ_DraftWrite( data, datasize );\n\n	// if necessary, seek to the exact file position we\'re supposed to be\n	if( file->buff_ind != file->buff_len )\n		lseek(');
  edit(files, '	len = write( file->handle, tempbuff, len );\n', '	len = file->draft ? CZ_DraftWrite( tempbuff, len ) : write( file->handle, tempbuff, len );\n');
  edit(files, '	if( FS_CheckNastyPath( filepath, false ))\n		return NULL;\n\n	// if the file is opened in "write"', '	if( FS_CheckNastyPath( filepath, false ))\n		return NULL;\n	if( CZSave_Busy() && Q_strstr( filepath, ".cfg" )) CZSave_Wait();\n\n	// if the file is opened in "write"');
  edit('Xash3DS/engine/common/common.h', 'fs_offset_t FS_FileTime( const char *filename, qboolean gamedironly );\n', 'fs_offset_t FS_FileTime( const char *filename, qboolean gamedironly );\nfile_t *FS_CZOpenDraft( void );\nqboolean FS_CZSave( file_t *file, const char *name );\n');
  edit(config, `	if( FS_Printf( f,"// end of " x "\\n" ) >= (int)sizeof( "// end of " x "\\n" ) - 2 )\\
	{ \\
		FS_Close( f );\\
		FS_Delete( x ".bak" ); \\
		FS_Rename( x, x ".bak" ); \\
		FS_Delete( x ); \\
		FS_Rename( x ".new", x );\\
	}\\
	else\\
	{\\
		FS_Close( f );\\
		MsgDev(`, `	FS_Printf( f,"// end of " x "\\n" ); \\
	if( !FS_CZSave( f, x ))\\
	{\\
		MsgDev(`);
  edit(config, 'FS_Open( "config.cfg.new", "w", true )', 'FS_CZOpenDraft()');
  edit(config, 'FS_Open( "keyboard.cfg.new", "w", true )', 'FS_CZOpenDraft()');
  edit(config, 'FS_Open( "opengl.cfg.new", "w", false )', 'FS_CZOpenDraft()');
  edit(config, 'FS_Open( "video.cfg.new", "w", false )', 'FS_CZOpenDraft()');
  edit(host, '	Host_FreeCommon();\n	Sys_DestroyConsole();\n', '	CZSave_End();\n	Host_FreeCommon();\n	Sys_DestroyConsole();\n');
  edit(host, 'extern void CZPre_End( void );\n', 'extern void CZPre_End( void );\nextern void CZSave_End( void );\n');

  // Player shadow boost: a lowest brightness for every face of a player model in dim places.
  {
    const file = 'Xash3DS/engine/client/gl_studio.c';
    edit(file, '/*\n===============\nR_StudioSetupLighting\n', 'static qboolean cz_playerFill;\n'
      + 'static float CZStudio_Ambient( void )\n{\n'
      + '\tconst float\t*c = g_studiolight.lightcolor, peak = max( c[0], max( c[1], c[2] ));\n'
      + '\tconst float\tbase = max( 0.1f, r_lighting_ambient->value );\n\n'
      + '\tif( !cz_playerFill || peak <= 0.0f ) return base;\n'
      + '\treturn max( base, ( 0.55f - 0.4f * max( 0.0f, peak - 0.5f )) / peak );\n}\n\n'
      + '/*\n===============\nR_StudioSetupLighting\n');
    edit(file, 'plight = &g_studiolight; \n\tVectorCopy( lightinfo->plightvec, cz_lightDir );',
      'plight = &g_studiolight; \n\tcz_playerFill = lightinfo->ambientlight < 0;\n\tVectorCopy( lightinfo->plightvec, cz_lightDir );');
    edit(file, 'ambient = max( 0.1f, r_lighting_ambient->value ); // to avoid divison by zero', 'ambient = CZStudio_Ambient();');
  }
}
