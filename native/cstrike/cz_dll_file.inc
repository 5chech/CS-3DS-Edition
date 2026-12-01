/* CS DLL callers release these buffers with COM_FreeFile (free). */
byte *FS_LoadDLLFile( const char *path, int *pLength )
{
	file_t *stream;
	byte *lump = NULL;
	byte *result = NULL;
	fs_offset_t length = 0;
	static unsigned allocationReports;

	if( pLength ) *pLength = 0;
	stream = FS_Open( path, "rb", false );
	if( stream )
		length = FS_FileLength( stream );
	else
	{
		/* WAD lumps use a separate lookup and an engine-owned buffer. */
		lump = W_LoadFile( path, &length, false );
		if( !lump ) return NULL;
	}

	if( length < 0 || length > INT_MAX ) goto cleanup;
	result = malloc( (size_t)length + 1 );
	if( !result )
	{
		if( allocationReports < 8 )
		{
			allocationReports++;
			CZMem_Snapshot( "dll_file_alloc_failed", path, (size_t)length + 1 );
		}
		goto cleanup;
	}
	if( stream && length && FS_Read( stream, result, (size_t)length ) != length )
	{
		free( result );
		result = NULL;
		goto cleanup;
	}
	if( lump ) Q_memcpy( result, lump, length );
	result[length] = 0;
	if( pLength ) *pLength = (int)length;

cleanup:
	if( stream ) FS_Close( stream );
	if( lump ) Mem_Free( lump );
	return result;
}
