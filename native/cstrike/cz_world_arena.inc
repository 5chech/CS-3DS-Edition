/* Map-owned blocks retain normal zone headers, sentinels and pool accounting. */
typedef struct cz_world_block_s {
 size_t size;
 struct cz_world_block_s *prev, *next, *freePrev, *freeNext;
 unsigned available;
} cz_world_block_t;
static byte *czWorldStorage;
static cz_world_block_t *czWorldFree;
static size_t czWorldLive, czWorldPeak;
#define CZ_WORLD_BYTES (14u * 1024u * 1024u)
static void CZWorld_Unlink(cz_world_block_t *b) {
 if(b->freePrev) b->freePrev->freeNext=b->freeNext; else czWorldFree=b->freeNext;
 if(b->freeNext) b->freeNext->freePrev=b->freePrev;
 b->freePrev=b->freeNext=NULL;
}
static void CZWorld_Link(cz_world_block_t *b) {
 b->available=1; b->freePrev=NULL; b->freeNext=czWorldFree;
 if(czWorldFree) czWorldFree->freePrev=b;
 czWorldFree=b;
}
void CZMem_WorldPool(byte *pool) {
 ((mempool_t *)pool)->worldStorage=true;
 if(!czWorldStorage) {
  czWorldStorage=malloc(CZ_WORLD_BYTES);
  if(!czWorldStorage) Sys_Error("Cannot reserve map geometry storage");
  cz_world_block_t *b=(void *)czWorldStorage;
  memset(b,0,sizeof(*b)); b->size=CZ_WORLD_BYTES-sizeof(*b); CZWorld_Link(b);
 }
 CZDiag_Log("phase=world_arena_begin live=%lu peak=%lu capacity=%u",(unsigned long)czWorldLive,(unsigned long)czWorldPeak,CZ_WORLD_BYTES);
}
static void *CZWorld_Alloc(size_t bytes) {
 if(bytes>SIZE_MAX-7) return NULL;
 bytes=(bytes+7)&~(size_t)7;
 cz_world_block_t *best=NULL;
 for(cz_world_block_t *candidate=czWorldFree;candidate;candidate=candidate->freeNext)
  if(candidate->size>=bytes && (!best || candidate->size<best->size)) best=candidate;
 if(best) {
  cz_world_block_t *b=best;
  CZWorld_Unlink(b); b->available=0;
  if(b->size>=bytes+sizeof(*b)+8) {
   cz_world_block_t *tail=(void *)((byte *)(b+1)+bytes);
   memset(tail,0,sizeof(*tail)); tail->size=b->size-bytes-sizeof(*b);
   tail->prev=b; tail->next=b->next; if(tail->next) tail->next->prev=tail;
   b->next=tail; b->size=bytes; CZWorld_Link(tail);
  }
  czWorldLive+=b->size+sizeof(*b); if(czWorldLive>czWorldPeak) czWorldPeak=czWorldLive;
  return b+1;
 }
 CZDiag_Log("phase=world_arena_full request=%lu live=%lu peak=%lu",(unsigned long)bytes,(unsigned long)czWorldLive,(unsigned long)czWorldPeak);
 return NULL;
}
static qboolean CZWorld_Owns(void *p) {
 return czWorldStorage && (uintptr_t)p>(uintptr_t)czWorldStorage && (uintptr_t)p<(uintptr_t)czWorldStorage+CZ_WORLD_BYTES;
}
static void CZWorld_Free(void *p) {
 cz_world_block_t *b=(cz_world_block_t *)p-1;
 if(b->available) Sys_Error("Map geometry double free");
 czWorldLive-=b->size+sizeof(*b);
 if(b->next && b->next->available) {
  cz_world_block_t *n=b->next; CZWorld_Unlink(n);
  b->size+=sizeof(*n)+n->size; b->next=n->next; if(b->next) b->next->prev=b;
 }
 if(b->prev && b->prev->available) {
  cz_world_block_t *n=b->prev; CZWorld_Unlink(n);
  n->size+=sizeof(*b)+b->size; n->next=b->next; if(n->next) n->next->prev=n; b=n;
 }
 CZWorld_Link(b);
 if(!czWorldLive) CZDiag_Log("phase=world_arena_empty peak=%lu capacity=%u",(unsigned long)czWorldPeak,CZ_WORLD_BYTES);
}
void CZMem_EndWorld(void) {
 if(czWorldLive) Sys_Error("Live geometry after model shutdown");
 free(czWorldStorage); czWorldStorage=NULL; czWorldFree=NULL; czWorldPeak=0;
}
