/* Handing a finished frame to the GPU, for one eye or for two.

   For the 3D screen the frame is recorded once and its command lists run twice. The vertex
   program adds  eye * (far * w + near)  to the place across the screen, where w is the distance
   in front of the camera. After the division by w that is eye * (far + near / w), half a screen
   being 1. The eye is sent by a small list of its own before the frame's lists, so nothing in a
   frame may write that register. far and near belong to the frame: pglStereoPlace() sets them
   for what is drawn next. 1, -focus is the world, with what is at the distance `focus` on the
   screen; 0, 0 lies on the screen. */
#define CZ_EYE_REGISTER 95	// myconst in cz_vshader.v.pica: 0, 1, eye, 1 / 255
#define CZ_PLACE_REGISTER 14	// movecolor: far and near are the last numbers of the first two
#define CZ_EYE_WORDS 12

static struct { u32 *list, words; } parts[2];
static int numParts;	// of the frame that is being drawn

/* side: 1 left, -1 right, 0 one picture for both. */
static void _writeEye(u32 *list, float side)
{
	union { float f; u32 u; } third;

	third.f = side * pglState->czStereo;
	list[0] = 0x80000000 | CZ_EYE_REGISTER;
	list[1] = GPUCMD_HEADER(0, 0xF, GPUREG_VSH_FLOATUNIFORM_CONFIG);
	list[2] = 0x3B808081;	// 1 / 255
	list[3] = GPUCMD_HEADER(0, 0xF, GPUREG_VSH_FLOATUNIFORM_DATA) | 3 << 20;
	list[4] = third.u;
	list[5] = 0x3F800000;
	list[6] = 0;
	list[7] = 0;
	list[8] = 0x12345678;
	list[9] = GPUCMD_HEADER(0, 0xF, GPUREG_FINALIZE);
	list[10] = list[8];
	list[11] = list[9];
}

/* The colours of the lights in the same registers are only read by draws that set them. */
void _writePlace(float far, float near)
{
	const float place[8] = { far, 0, 0, 0, near, 0, 0, 0 };	// the last component comes first

	_picaUniformFloat(GPU_VERTEX_SHADER, CZ_PLACE_REGISTER, (float*)place, 2);
}

static void _transfer(gfx3dSide_t side)
{
	const bool top = pglState->display == GFX_TOP;

	GX_DisplayTransfer((u32*)pglState->colorBuffer + (top ? 0 : 240*80), GX_BUFFER_DIM(240, top ? 400 : 320),
		(u32*)gfxGetFramebuffer(pglState->display, side, NULL, NULL), GX_BUFFER_DIM(240, top ? 400 : 320),
		GX_TRANSFER_OUT_FORMAT(gfxGetScreenFormat(pglState->display)));
}

static void _submit(bool present)
{
	extern void _queuePresent(uint8_t display, bool stereo);
	static int nextCommandBuffer = 1;
	static u32 *eyes;
	static bool shifted;	// the GPU still has the numbers of one eye
	const bool stereo = pglState->czStereo > 0 && pglState->display == GFX_TOP;
	u32 *list, words;
	int i;

	_queueWaitAndClear();
	_envForget();

	_picaFinalize(true);
	GPUCMD_Split(&list, &words);
	if(numParts < 2)
	{
		parts[numParts].list = list;
		parts[numParts].words = words;
	}
	numParts++;

	if(!eyes) eyes = linearAlloc(2 * CZ_EYE_WORDS * 4);
	if(stereo || shifted)
	{
		_writeEye(eyes, stereo ? 1 : 0);
		_writeEye(eyes + CZ_EYE_WORDS, -1);
	}
	GX_FlushCacheRegions (list, words * 4, (u32 *) __ctru_linear_heap, __ctru_linear_heap_size, NULL, 0);

	if(numParts == 1 && (stereo || shifted))
	{
		GX_ProcessCommandList(eyes, CZ_EYE_WORDS * 4, 0x00);
		shifted = stereo;
	}
	GX_ProcessCommandList(list, words * 4, 0x00);

	if(present)
	{
		// The buffers hold two parts. A longer frame is flat, which does not happen in practice.
		const bool both = stereo && numParts <= 2;

		_transfer(GFX_LEFT);
		if(both)
		{
			GX_ProcessCommandList(eyes + CZ_EYE_WORDS, CZ_EYE_WORDS * 4, 0x00);
			for(i = 0; i < numParts; i++)
				GX_ProcessCommandList(parts[i].list, parts[i].words * 4, 0x00);
			_transfer(GFX_RIGHT);
		}
		_queuePresent(pglState->display, both);
	}

	_queueRun(true);
	// The next frame is recorded over the first part of this one.
	if(present && stereo && numParts == 2) _queueWaitAndClear();
	if(present) numParts = 0;

	GPUCMD_SetBuffer(pglState->commandBuffer[nextCommandBuffer], COMMAND_BUFFER_LENGTH, 0);

	pglState->batchedDraws = 0;
	pglState->czImmediateLayout = 0;
	pglState->geometryBufferOffset = 0;
	pglState->geometryBufferCurrent = nextCommandBuffer;

	nextCommandBuffer = !nextCommandBuffer;
}

void glFlush(void)
{
	_submit(false);
}

void _present(void)
{
	_submit(true);
}

/* A frame that nobody will see. */
void _discard(void)
{
	pglState->czStereo = 0;
	_submit(false);
	_queueWaitAndClear();
	numParts = 0;
}

void glFinish(void)
{
	glFlush();
	_queueWaitAndClear();
}

/* Enough drawn to give the GPU a start. A frame for two eyes has to stay in one piece if it
   can: with two, the next frame waits for the GPU. No single draw needs the last eighth. */
void _batchFull(void)
{
	if(pglState->czStereo > 0 && gpuCmdBufOffset < COMMAND_BUFFER_LENGTH / 8 * 7) return;
	glFlush();
}

/* For the frame that starts now. on: the screen shows a picture per eye. strength 0 draws
   one picture for both. */
void pglStereo(int on, float strength);
void pglStereo(int on, float strength)
{
	if(!pglState) return;
	if((on != 0) != gfxIs3D())
	{
		_queueWaitAndClear();
		gfxSet3D(on != 0);
	}
	pglState->czStereo = on ? strength : 0;
	pglState->czFar = pglState->czNear = 0;
	_writePlace(0, 0);	// each frame: the second eye starts with what the first one left
}

/* How far from its place each eye sees what is drawn from now on, see above. */
void pglStereoPlace(float far, float near);
void pglStereoPlace(float far, float near)
{
	if(!(pglState->czStereo > 0) || (far == pglState->czFar && near == pglState->czNear)) return;
	pglState->czFar = far;
	pglState->czNear = near;
	_writePlace(far, near);
}

/* The screenshot button: what is drawn so far, 24-bit, in the screen's own memory order. */
void pglCZCapture(void *out);
void pglCZCapture(void *out)
{
	glFlush();
	_queueWaitAndClear();
	GX_DisplayTransfer((u32*)pglState->colorBuffer, GX_BUFFER_DIM(240, 400), (u32*)out, GX_BUFFER_DIM(240, 400),
		GX_TRANSFER_OUT_FORMAT(GX_TRANSFER_FMT_RGB8));
	_queueRun(false);
}
