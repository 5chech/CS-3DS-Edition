#include <limits.h>
static mpg_off_t CZ_MpegDefaultSeek(int fd, mpg_off_t offset, int whence)
{
    off_t result = lseek(fd, (off_t)offset, whence);
    return (result < 0 || result > LONG_MAX) ? -1 : (mpg_off_t)result;
}
