/* Mixing sounds. Same sums as the loops of the engine, which took about a tenth of the
   processor at original speed: every sample went through two tables of 32 KB, and the result
   through four more passes. S_Mix* add to pairs of 32 bits, so nothing clips on the way.

   A volume is 0 to 255. For sounds of 8 bits its lowest bit is dropped, as the tables did.
   Positions are 28 bits of fraction in the engine, moved up to 32 here so that the carry
   gives the next sample. */

/* out += in[i] * volume, for a whole step of 1. volumes: left, right << 16 */
void CZMix8Plain( int *out, const byte *in, int count, uint volumes );
/* The same at any speed. frac and step: 32 bits of fraction */
void CZMix8( int *out, const byte *in, int count, uint volumes, uint frac, uint stepInt, uint stepFrac );
/* out += ( in[i] * volume ) >> 8, at any speed. left and right: volume << 8 */
void CZMix16( int *out, const short *in, int count, uint left, uint right, uint frac, uint stepInt, uint stepFrac );
/* ( in * gain ) >> 8 cut to 16 bits, left and right in one word. count is even */
void CZMixOut( uint *out, const int *in, int count, int gain );

__asm__(
"	.text\n	.arm\n	.align 5\n"
"	.global CZMix8Plain\n	.type CZMix8Plain, %function\n"
"CZMix8Plain:\n"
"	push {r4-r9, lr}\n"
"	subs r2, r2, #4\n"
"	blt 2f\n"
"1:	ldrsb r8, [r1], #1\n"
"	ldrsb r9, [r1], #1\n"
"	ldmia r0, {r4-r7}\n"
"	smlabb r4, r8, r3, r4\n"
"	smlabt r5, r8, r3, r5\n"
"	smlabb r6, r9, r3, r6\n"
"	smlabt r7, r9, r3, r7\n"
"	ldrsb r8, [r1], #1\n"
"	ldrsb r9, [r1], #1\n"
"	stmia r0!, {r4-r7}\n"
"	ldmia r0, {r4-r7}\n"
"	pld [r1, #32]\n"
"	smlabb r4, r8, r3, r4\n"
"	smlabt r5, r8, r3, r5\n"
"	smlabb r6, r9, r3, r6\n"
"	smlabt r7, r9, r3, r7\n"
"	subs r2, r2, #4\n"
"	stmia r0!, {r4-r7}\n"
"	bge 1b\n"
"2:	adds r2, r2, #4\n"
"	popeq {r4-r9, pc}\n"
"3:	ldrsb r8, [r1], #1\n"
"	ldmia r0, {r4, r5}\n"
"	subs r2, r2, #1\n"
"	smlabb r4, r8, r3, r4\n"
"	smlabt r5, r8, r3, r5\n"
"	stmia r0!, {r4, r5}\n"
"	bne 3b\n"
"	pop {r4-r9, pc}\n"
"	.size CZMix8Plain, . - CZMix8Plain\n"

"	.global CZMix8\n	.type CZMix8, %function\n"
"CZMix8:\n"
"	push {r4-r12, lr}\n"
"	ldr r12, [sp, #40]\n"
"	ldr r10, [sp, #44]\n"
"	ldr r11, [sp, #48]\n"
"	subs r2, r2, #4\n"
"	blt 2f\n"
"1:	ldrsb r8, [r1]\n"
"	adds r12, r12, r11\n"
"	adc r1, r1, r10\n"
"	ldrsb r9, [r1]\n"
"	adds r12, r12, r11\n"
"	adc r1, r1, r10\n"
"	ldmia r0, {r4-r7}\n"
"	smlabb r4, r8, r3, r4\n"
"	smlabt r5, r8, r3, r5\n"
"	ldrsb r8, [r1]\n"
"	smlabb r6, r9, r3, r6\n"
"	smlabt r7, r9, r3, r7\n"
"	adds r12, r12, r11\n"
"	adc r1, r1, r10\n"
"	ldrsb r9, [r1]\n"
"	stmia r0!, {r4-r7}\n"
"	adds r12, r12, r11\n"
"	adc r1, r1, r10\n"
"	ldmia r0, {r4-r7}\n"
"	pld [r1, #32]\n"
"	smlabb r4, r8, r3, r4\n"
"	smlabt r5, r8, r3, r5\n"
"	smlabb r6, r9, r3, r6\n"
"	smlabt r7, r9, r3, r7\n"
"	subs r2, r2, #4\n"
"	stmia r0!, {r4-r7}\n"
"	bge 1b\n"
"2:	adds r2, r2, #4\n"
"	popeq {r4-r12, pc}\n"
"3:	ldrsb r8, [r1]\n"
"	ldmia r0, {r4, r5}\n"
"	adds r12, r12, r11\n"
"	adc r1, r1, r10\n"
"	smlabb r4, r8, r3, r4\n"
"	smlabt r5, r8, r3, r5\n"
"	subs r2, r2, #1\n"
"	stmia r0!, {r4, r5}\n"
"	bne 3b\n"
"	pop {r4-r12, pc}\n"
"	.size CZMix8, . - CZMix8\n"

"	.global CZMix16\n	.type CZMix16, %function\n"
"CZMix16:\n"
"	push {r4-r12, lr}\n"
"	ldr r9, [sp, #40]\n"
"	ldr r12, [sp, #44]\n"
"	ldr r10, [sp, #48]\n"
"	ldr r11, [sp, #52]\n"
"	mov r7, #0\n"
"	cmp r2, #0\n"
"	pople {r4-r12, pc}\n"
"1:	add r8, r1, r7, lsl #1\n"
"	ldrsh r6, [r8]\n"
"	ldmia r0, {r4, r5}\n"
"	adds r12, r12, r11\n"
"	adc r7, r7, r10\n"
"	smlawb r4, r3, r6, r4\n"
"	smlawb r5, r9, r6, r5\n"
"	pld [r8, #32]\n"
"	subs r2, r2, #1\n"
"	stmia r0!, {r4, r5}\n"
"	bne 1b\n"
"	pop {r4-r12, pc}\n"
"	.size CZMix16, . - CZMix16\n"

"	.global CZMixOut\n	.type CZMixOut, %function\n"
"CZMixOut:\n"
"	cmp r2, #0\n"
"	bxle lr\n"
"	push {r4-r7, lr}\n"
"1:	ldmia r1!, {r4-r7}\n"
"	pld [r1, #32]\n"
"	mul r4, r3, r4\n"
"	mul r5, r3, r5\n"
"	mul r6, r3, r6\n"
"	mul r7, r3, r7\n"
"	ssat r4, #16, r4, asr #8\n"
"	ssat r5, #16, r5, asr #8\n"
"	ssat r6, #16, r6, asr #8\n"
"	ssat r7, #16, r7, asr #8\n"
"	pkhbt r4, r4, r5, lsl #16\n"
"	pkhbt r6, r6, r7, lsl #16\n"
"	subs r2, r2, #2\n"
"	stmia r0!, {r4, r6}\n"
"	bgt 1b\n"
"	pop {r4-r7, pc}\n"
"	.size CZMixOut, . - CZMixOut\n"
);

__attribute__(( noinline )) void S_Mix8Mono( portable_samplepair_t *pbuf, int *volume, byte *pData, int inputOffset, uint rateScale, int outCount )
{
	const uint	volumes = ( volume[0] & ~1 ) | ( volume[1] & ~1 ) << 16;

	if( rateScale == FIX( 1 )) CZMix8Plain( &pbuf->left, pData, outCount, volumes );
	else CZMix8( &pbuf->left, pData, outCount, volumes, inputOffset << ( 32 - FIX_BITS ), FIX_INTPART( rateScale ), rateScale << ( 32 - FIX_BITS ));
}

__attribute__(( noinline )) void S_Mix16Mono( portable_samplepair_t *pbuf, int *volume, short *pData, int inputOffset, uint rateScale, int outCount )
{
	CZMix16( &pbuf->left, pData, outCount, volume[0] << 8, volume[1] << 8,
		rateScale == FIX( 1 ) ? 0 : inputOffset << ( 32 - FIX_BITS ), FIX_INTPART( rateScale ), rateScale << ( 32 - FIX_BITS ));
}

// Everything that plays, up to endtime, into the buffer the sound chip reads. Without music
// one pass over the mix is enough.
void MIX_PaintChannels( int endtime )
{
	const int	size = dma.samples >> 1;

	CheckNewDspPresets();

	while( paintedtime < endtime )
	{
		// both ends are multiples of 4, and so is the size of the buffer
		const int	pos = paintedtime & ( size - 1 );
		const int	count = min( min( endtime - paintedtime, PAINTBUFFER_SIZE ), size - pos );
		const int	end = paintedtime + count, gain = 256 * S_GetMasterVolume();
		uint	*out = (uint *)dma.buffer + pos;

		memset( roombuffer, 0, ( count + 1 ) * sizeof( portable_samplepair_t ));
		MIX_UpsampleAllPaintbuffers( end, count );
		DSP_Process( idsp_room, roombuffer, count );

		if( !s_listener.paused && s_rawend >= paintedtime )
		{
			const int	music = 256 * S_GetMusicVolume();
			int	i;

			MIX_MixStreamBuffer( end );
			for( i = 0; i < count; i++ )
			{
				roombuffer[i].left = (( roombuffer[i].left * gain ) >> 8 ) + (( streambuffer[i].left * music ) >> 8 );
				roombuffer[i].right = (( roombuffer[i].right * gain ) >> 8 ) + (( streambuffer[i].right * music ) >> 8 );
			}
			CZMixOut( out, &roombuffer->left, count, 256 );
		}
		else CZMixOut( out, &roombuffer->left, count, gain );

		if( s_reverse_channels->integer )
		{
			int	i;

			for( i = 0; i < count; i++ ) out[i] = out[i] << 16 | out[i] >> 16;
		}
		paintedtime = end;
	}
}
