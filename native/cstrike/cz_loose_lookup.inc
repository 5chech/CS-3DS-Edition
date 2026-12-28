/* Cached directory listings for loose FAT files. Opening a file on the SD card
 * is far slower than reading it, so existence checks are answered from one
 * listing per directory. FAT names are case-insensitive. Writes, renames and
 * removals made through the engine correct the listings they change. */
#include <stdint.h>
#include <stdlib.h>

extern int CZDiag_UsesLooseSteamData(void);
extern unsigned long long CZIO_Now(void);
extern void CZIO_Listed(unsigned long long started);
extern void *CZPre_Take(const char *name, int isList, int gamedironly, unsigned *length);

enum { CZ_LOOSE_DIRS = 128 };
typedef enum { CZ_LOOSE_UNKNOWN, CZ_LOOSE_ABSENT, CZ_LOOSE_FILE, CZ_LOOSE_DIR } czLooseResult_t;

static struct {
	char path[MAX_SYSPATH];
	uint64_t *names;	/* sorted hashes; bit 0 marks a directory */
	unsigned count;
	qboolean listed;	/* read from the card, unlike a folder below a missing one */
} czLooseDirs[CZ_LOOSE_DIRS];
static unsigned czLooseNext;
static unsigned czLooseWrites;	/* a listing asked for before a write is out of date */
static qboolean czLooseAsk;	/* name the missing listing instead of reading it */
static char czLooseWanted[MAX_SYSPATH];

static void CZLoose_Drop(unsigned slot)
{
	free(czLooseDirs[slot].names);
	czLooseDirs[slot].names = NULL;
	czLooseDirs[slot].count = 0;
	czLooseDirs[slot].listed = false;
	czLooseDirs[slot].path[0] = '\0';
}

/* The oldest entry that costs nothing to work out again. Missing folders outnumber the real ones
 * three to one, and by the third map they had pushed out listings of about 100 ms each. */
static unsigned CZLoose_Slot(void)
{
	for (unsigned i = 0; i < CZ_LOOSE_DIRS; ++i) {
		const unsigned slot = czLooseNext++ % CZ_LOOSE_DIRS;
		if (!czLooseDirs[slot].listed) return slot;
	}
	return czLooseNext++ % CZ_LOOSE_DIRS;
}

static void CZLoose_Clear(void)
{
	++czLooseWrites;
	for (unsigned i = 0; i < CZ_LOOSE_DIRS; ++i)
		CZLoose_Drop(i);
	czLooseNext = 0;
}

/* Called before the engine writes, renames or deletes a file. The game never
 * writes into its asset folders, so their listings survive a config save;
 * listing the large model folders again stalls a frame. */
static qboolean CZLoose_IsAssetPath(const char *path)
{
	return strstr(path, "models/") || strstr(path, "sprites/") ||
		strstr(path, "sound/") || strstr(path, "gfx/");
}

static void CZLoose_Written(void);

static void CZLoose_Forget(const char *written)
{
	CZLoose_Written();
	if (CZLoose_IsAssetPath(written)) {
		CZLoose_Clear();
		return;
	}
	for (unsigned i = 0; i < CZ_LOOSE_DIRS; ++i)
		if (!CZLoose_IsAssetPath(czLooseDirs[i].path))
			CZLoose_Drop(i);
}

static uint64_t CZLoose_Hash(const char *name)
{
	uint64_t hash = 14695981039346656037ULL;
	for (const unsigned char *p = (const unsigned char *)name; *p; ++p) {
		unsigned c = *p;
		if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
		hash = (hash ^ c) * 1099511628211ULL;
	}
	return hash & ~1ULL;
}

static int CZLoose_Compare(const void *a, const void *b)
{
	const uint64_t x = *(const uint64_t *)a & ~1ULL, y = *(const uint64_t *)b & ~1ULL;
	return x < y ? -1 : x > y;
}

static czLooseResult_t CZLoose_Lookup(const char *path);
static void CZ_ForgetTexts(void);

/* What was read at startup no longer holds once the game has written something. */
static qboolean czStartOver;
static void CZLoose_Written(void)
{
	++czLooseWrites;
	if (!czStartOver) CZNames_End();
	czStartOver = true;
	CZ_ForgetTexts();
}

/* One file was written (present) or removed. Correct the listing of its folder. A save
 * used to discard eight listings, each about 100 ms to read again while a map loads.
 * Whatever is not plain, such as a folder that is new, is still discarded. */
static void CZLoose_Changed(const char *path, qboolean present)
{
	CZLoose_Written();
	const char *slash = strrchr(path, '/');
	if (!slash || !slash[1] || CZLoose_IsAssetPath(path) || strchr(path, '\\') || strstr(path, "//") || strstr(path, "/../")) {
		CZLoose_Forget(path);
		return;
	}
	const size_t prefix = slash - path + 1;
	for (unsigned i = 0; i < CZ_LOOSE_DIRS; ++i) {
		const size_t length = strlen(czLooseDirs[i].path);
		if (!length) continue;
		if (strstr(czLooseDirs[i].path, "//")) { CZLoose_Drop(i); continue; }
		if (length > prefix || strncasecmp(czLooseDirs[i].path, path, length)) continue;
		if (!czLooseDirs[i].count) { CZLoose_Drop(i); continue; }

		/* The name below this folder: the file itself, or the folder leading to it. */
		char name[MAX_SYSPATH];
		const char *end = strchr(path + length, '/');
		const size_t size = end ? (size_t)(end - path - length) : strlen(path + length);
		if (size >= sizeof(name)) { CZLoose_Drop(i); continue; }
		memcpy(name, path + length, size);
		name[size] = '\0';
		const uint64_t wanted = CZLoose_Hash(name);
		uint64_t *names = czLooseDirs[i].names;
		const uint64_t *found = (const uint64_t *)bsearch(&wanted, names, czLooseDirs[i].count, sizeof(wanted), CZLoose_Compare);
		if (end) {
			if (!found) CZLoose_Drop(i);
			continue;
		}
		if (present == (found != NULL)) continue;
		if (!present) {
			const unsigned at = found - names;
			memmove(names + at, names + at + 1, (--czLooseDirs[i].count - at) * sizeof(*names));
			if (!czLooseDirs[i].count) CZLoose_Drop(i);
			continue;
		}
		names = (uint64_t *)realloc(names, (czLooseDirs[i].count + 1) * sizeof(*names));
		if (!names) { CZLoose_Drop(i); continue; }
		czLooseDirs[i].names = names;
		unsigned at = czLooseDirs[i].count++;
		while (at && names[at - 1] > wanted) { names[at] = names[at - 1]; --at; }
		names[at] = wanted;
	}
}

/* Returns false when the directory cannot be listed reliably. */
static qboolean CZLoose_List(const char *directory, uint64_t **names, unsigned *count)
{
	const char *known = CZNames_List(directory);
	if (known) {
		unsigned entries = 0;
		*names = NULL;
		*count = 0;
		for (const char *entry = known; *entry; entry += strlen(entry) + 1) ++entries;
		if (!entries) return true;
		*names = (uint64_t *)malloc(entries * sizeof(**names));
		if (!*names) return false;
		for (const char *entry = known; *entry; entry += strlen(entry) + 1)
			(*names)[(*count)++] = CZLoose_Hash(entry + 1) | (*entry == 'd');
		qsort(*names, *count, sizeof(**names), CZLoose_Compare);
		return true;
	}
	DIR *stream = opendir(directory);
	*names = NULL;
	*count = 0;
	if (!stream) {
		if (errno == ENOENT || errno == ENOTDIR) return true;
		/* libctru can return a generic error for a .wad file opened as a
		 * directory. A regular file has nothing below it. */
		struct stat info;
		char plain[MAX_SYSPATH];
		size_t length = strlen(directory);
		if (!length || length >= sizeof(plain)) return false;
		memcpy(plain, directory, length + 1);
		if (plain[length - 1] == '/') plain[length - 1] = '\0';
		return stat(plain, &info) == 0 && !S_ISDIR(info.st_mode);
	}
	unsigned capacity = 0;
	struct dirent *entry;
	for (;;) {
		errno = 0;
		entry = readdir(stream);
		if (!entry) break;
		if (*count == capacity) {
			capacity = capacity ? capacity * 2 : 64;
			uint64_t *grown = (uint64_t *)realloc(*names, capacity * sizeof(**names));
			if (!grown) goto failed;
			*names = grown;
		}
		(*names)[(*count)++] = CZLoose_Hash(entry->d_name) | (entry->d_type == DT_DIR);
		if (entry->d_type != DT_DIR && entry->d_type != DT_REG) goto failed;
	}
	if (errno) goto failed;
	closedir(stream);
	if (*count) qsort(*names, *count, sizeof(**names), CZLoose_Compare);
	return true;
failed:
	closedir(stream);
	free(*names);
	*names = NULL;
	*count = 0;
	return false;
}

static czLooseResult_t CZLoose_Lookup(const char *path)
{
	if (!CZDiag_UsesLooseSteamData()) return CZ_LOOSE_UNKNOWN;
	const char *slash = strrchr(path, '/');
	if (!slash || !slash[1] || strchr(path, '\\') || strstr(path, "/../")) return CZ_LOOSE_UNKNOWN;
	size_t prefix = slash - path + 1;
	if (prefix >= sizeof(czLooseDirs[0].path)) return CZ_LOOSE_UNKNOWN;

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
		qboolean parentMissing = false;
		if (directory[0] && directory[prefix - 2] != ':') {
			const czLooseResult_t parent = CZLoose_Lookup(directory);
			if (czLooseAsk && czLooseWanted[0]) return CZ_LOOSE_ABSENT;
			parentMissing = parent == CZ_LOOSE_ABSENT || parent == CZ_LOOSE_FILE;
		}
		directory[prefix - 1] = '/';
		directory[prefix] = '\0';

		uint64_t *names = NULL;
		unsigned count = 0;
		if (!parentMissing && czLooseAsk) {
			strcpy(czLooseWanted, directory);
			return CZ_LOOSE_ABSENT;
		}
		if (!parentMissing) {
			/* The reading thread lists some folders while the game starts. */
			if (!czStartOver) names = (uint64_t *)CZPre_Take(directory, true, false, &count);
			if (names) qsort(names, count, sizeof(*names), CZLoose_Compare);
			else {
				const unsigned long long started = CZIO_Now();
				const qboolean listed = CZLoose_List(directory, &names, &count);
				CZIO_Listed(started);
				if (!listed) return CZ_LOOSE_UNKNOWN;
			}
		}

		slot = CZLoose_Slot();
		CZLoose_Drop(slot);
		memcpy(czLooseDirs[slot].path, directory, prefix + 1);
		czLooseDirs[slot].names = names;
		czLooseDirs[slot].count = count;
		czLooseDirs[slot].listed = !parentMissing;
	}
	if (!czLooseDirs[slot].count) return CZ_LOOSE_ABSENT;
	const uint64_t wanted = CZLoose_Hash(slash + 1);
	const uint64_t *found = (const uint64_t *)bsearch(&wanted, czLooseDirs[slot].names,
		czLooseDirs[slot].count, sizeof(wanted), CZLoose_Compare);
	if (!found) {
		/* A listing holds long names only. Leave FAT short aliases (NAME~1) and
		 * names outside ASCII to the real open. GoldSrc texture names use '~'
		 * freely, so only '~' followed by a digit can be an alias. */
		for (const unsigned char *name = (const unsigned char *)slash + 1; *name; ++name)
			if (*name >= 128 || (*name == '~' && name[1] >= '0' && name[1] <= '9'))
				return CZ_LOOSE_UNKNOWN;
		return CZ_LOOSE_ABSENT;
	}
	return (*found & 1) ? CZ_LOOSE_DIR : CZ_LOOSE_FILE;
}

unsigned long long CZLoose_HashName(const char *name) { return CZLoose_Hash(name); }

/* A listing that the reading thread made. */
static void CZLoose_Insert(const char *directory, uint64_t *names, unsigned count)
{
	const unsigned slot = CZLoose_Slot();
	CZLoose_Drop(slot);
	qsort(names, count, sizeof(*names), CZLoose_Compare);
	strcpy(czLooseDirs[slot].path, directory);
	czLooseDirs[slot].names = names;
	czLooseDirs[slot].count = count;
	czLooseDirs[slot].listed = true;
}
