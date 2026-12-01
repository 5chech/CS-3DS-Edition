/* Match libmpg's 32-bit callback ABI explicitly; engine offsets are 64-bit. */
#include <limits.h>
static ssize_t CZ_MpegRead(void *handle, void *buffer, size_t bytes)
{
    fs_offset_t result = FS_Read((file_t *)handle, buffer, bytes);
    return (result < 0 || result > INT_MAX) ? -1 : (ssize_t)result;
}
static long CZ_MpegSeek(void *handle, long offset, int whence)
{
    return (long)FS_Seek((file_t *)handle, (fs_offset_t)offset, whence);
}
