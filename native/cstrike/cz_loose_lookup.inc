/* A bounded directory filter for loose FAT files. Possible matches still use the
 * normal filesystem check, so directory entries and hash collisions are harmless. */
extern int CZDiag_UsesLooseSteamData(void);

enum { CZ_LOOSE_DIRS = 128, CZ_LOOSE_WORDS = 128 };
static struct {
	char path[MAX_SYSPATH];
	unsigned bits[CZ_LOOSE_WORDS];
} czLooseDirs[CZ_LOOSE_DIRS];
static unsigned czLooseNext;

static void CZLoose_Clear(void)
{
	for (unsigned i = 0; i < CZ_LOOSE_DIRS; ++i)
		czLooseDirs[i].path[0] = '\0';
	czLooseNext = 0;
}

static unsigned CZLoose_Hash(const char *name)
{
	unsigned hash = 2166136261u;
	for (const unsigned char *p = (const unsigned char *)name; *p; ++p) {
		unsigned c = *p;
		if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
		hash = (hash ^ c) * 16777619u;
	}
	return hash;
}

static qboolean CZLoose_MayExist(const char *path)
{
	if (!CZDiag_UsesLooseSteamData()) return true;
	const char *slash = strrchr(path, '/');
	if (!slash || !slash[1] || strchr(path, '\\') || strstr(path, "/../")) return true;
	for (const unsigned char *name = (const unsigned char *)slash + 1; *name; ++name)
		if (*name >= 128 || *name == '~') return true;
	size_t prefix = slash - path + 1;
	if (prefix >= sizeof(czLooseDirs[0].path)) return true;

	unsigned slot;
	for (slot = 0; slot < CZ_LOOSE_DIRS; ++slot) {
		if (!strncmp(czLooseDirs[slot].path, path, prefix) && !czLooseDirs[slot].path[prefix])
			break;
	}
	if (slot == CZ_LOOSE_DIRS) {
		char directory[MAX_SYSPATH];
		memcpy(directory, path, prefix - 1);
		directory[prefix - 1] = '\0';

		/* A missing ancestor rules out every file below it. This is common
		 * for BSP WAD paths that name a desktop-only texture archive. */
		qboolean parentMayExist = !directory[0] || directory[prefix - 2] == ':' ||
			CZLoose_MayExist(directory);
		directory[prefix - 1] = '/';
		directory[prefix] = '\0';

		slot = czLooseNext++ % CZ_LOOSE_DIRS;
		czLooseDirs[slot].path[0] = '\0';
		memset(czLooseDirs[slot].bits, 0, sizeof(czLooseDirs[slot].bits));

		DIR *stream = parentMayExist ? opendir(directory) : NULL;
		if (stream) {
			struct dirent *entry;
			int readError;
			do {
				errno = 0;
				entry = readdir(stream);
				readError = errno;
				if (entry) {
					unsigned bit = CZLoose_Hash(entry->d_name) % (CZ_LOOSE_WORDS * 32);
					czLooseDirs[slot].bits[bit / 32] |= 1u << (bit % 32);
				}
			} while (entry);
			closedir(stream);
			if (readError) return true;
		} else if (parentMayExist && errno != ENOENT && errno != ENOTDIR) {
			struct stat info;
			{
				/* libctru can return a generic error for a .wad file
				 * opened as a directory. Check the file without its slash. */
				directory[prefix - 1] = '\0';
				int result = stat(directory, &info);
				directory[prefix - 1] = '/';
				if (result != 0 || S_ISDIR(info.st_mode)) return true;
			}
		}
		memcpy(czLooseDirs[slot].path, directory, prefix + 1);
	}
	unsigned bit = CZLoose_Hash(slash + 1) % (CZ_LOOSE_WORDS * 32);
	return (czLooseDirs[slot].bits[bit / 32] & (1u << (bit % 32))) != 0;
}

