/* The folders that nearly every check at startup looks into, each listed once. Finding out whether
 * a file is there took an open of about 75 ms on the card, and the same three folders were listed or
 * asked about sixty times before the menu came up. Kept until the first frame, or the first write.
 * Included by common/filesystem.c. */
#include <strings.h>

enum { CZ_NAME_DIRS = 3 };
static const char *const czNameDirs[CZ_NAME_DIRS] = { "", "cstrike/", "valve/" };
static char *czNames[CZ_NAME_DIRS];	/* 'd' or 'f', the name, 0; an empty string ends the list */
static signed char czNamesRead[CZ_NAME_DIRS];	/* 1 read, -1 it cannot be listed */
static qboolean czNamesOver;

/* From here on the game may write, and the usual listings (cz_loose_lookup.inc) take over. */
void CZNames_End(void)
{
	for (int i = 0; i < CZ_NAME_DIRS; ++i) {
		free(czNames[i]);
		czNames[i] = NULL;
		czNamesRead[i] = 0;
	}
	czNamesOver = true;
}

static qboolean CZNames_Load(int index)
{
	if (czNamesRead[index]) return czNamesRead[index] > 0;
	char path[256], *names = NULL;
	size_t used = 0, room = 0;
	snprintf(path, sizeof(path), "%s%s", CZ_RUNTIME_ROOT "/", czNameDirs[index]);
	czNamesRead[index] = -1;
	DIR *stream = opendir(path);
	if (!stream) return false;
	for (;;) {
		errno = 0;
		const struct dirent *entry = readdir(stream);
		const size_t size = entry ? strlen(entry->d_name) + 2 : 1;
		if (!entry && errno) goto failed;
		if (entry && entry->d_type != DT_DIR && entry->d_type != DT_REG) goto failed;
		if (used + size > room) {
			char *grown = (char *)realloc(names, room = room ? room * 2 : 4096);
			if (!grown) goto failed;
			names = grown;
		}
		if (!entry) break;
		names[used] = entry->d_type == DT_DIR ? 'd' : 'f';
		memcpy(names + used + 1, entry->d_name, size - 1);
		used += size;
	}
	closedir(stream);
	names[used] = '\0';
	czNames[index] = names;
	czNamesRead[index] = 1;
	return true;
failed:
	closedir(stream);
	free(names);
	return false;
}

/* The path below the data folder, which is also the working directory. */
static const char *CZNames_Below(const char *path)
{
	static const char root[] = CZ_RUNTIME_ROOT "/";
	if (!strncmp(path, root, sizeof(root) - 1)) path += sizeof(root) - 1;
	while (!strncmp(path, "./", 2)) path += 2;
	return path;
}

/* 0 nothing there, 1 a file, 2 a folder, -1 not known from these listings. */
int CZNames_Kind(const char *path)
{
	char name[256];
	qboolean below = false;
	path = CZNames_Below(path);
	size_t length = strlen(path);
	if (czNamesOver || length >= sizeof(name) || strchr(path, '\\') || strstr(path, "//") || strstr(path, "..")) return -1;
	memcpy(name, path, length + 1);
	if (length && name[length - 1] == '/') name[length - 1] = '\0';
	if (!name[0]) return CZNames_Load(0) ? 2 : -1;
	for (;;) {
		char *slash = strrchr(name, '/');
		const size_t prefix = slash ? (size_t)(slash - name) + 1 : 0;
		if (!slash && strchr(name, ':')) return -1;
		for (int i = 0; i < CZ_NAME_DIRS; ++i) {
			if (strlen(czNameDirs[i]) != prefix || strncasecmp(name, czNameDirs[i], prefix)) continue;
			if (!CZNames_Load(i)) return -1;
			for (const char *entry = czNames[i]; *entry; entry += strlen(entry) + 1)
				if (!strcasecmp(entry + 1, name + prefix))
					return below ? (*entry == 'd' ? -1 : 0) : *entry == 'd' ? 2 : 1;
			/* A listing has no short aliases (NAME~1), and case beyond ASCII is not compared. */
			for (const unsigned char *c = (const unsigned char *)name + prefix; *c; ++c)
				if (*c >= 128 || *c == '~') return -1;
			return 0;
		}
		if (!slash) return -1;
		*slash = '\0';
		below = true;	/* only a missing parent decides it */
	}
}

/* The listing of one of the three, "" for a folder that is not there, NULL when not known. */
static const char *CZNames_List(const char *directory)
{
	const char *below = CZNames_Below(directory);
	if (czNamesOver) return NULL;
	for (int i = 0; i < CZ_NAME_DIRS; ++i)
		if (!strcasecmp(below, czNameDirs[i])) return CZNames_Load(i) ? czNames[i] : NULL;
	const int kind = CZNames_Kind(directory);
	return kind == 0 || kind == 1 ? "" : NULL;
}
