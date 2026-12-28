/* Mixes two finished lower screens into a third. Both are 320x240 RGB565 in the framebuffer's own
   order: a column of 240 pixels, bottom row first, then the next column. Nothing here reads video
   memory, allocates or calls the system, so tests/ui-anim-arm.py can drive it. */
#ifndef CZ_UI_BLEND_H
#define CZ_UI_BLEND_H
#include <stdint.h>
#include <string.h>

enum { UI_NONE, UI_SLIDE, UI_TAB, UI_WIPE, UI_FADE, UI_OPEN, UI_CLOSE, UI_DARK };
#define UI_INK 0x10a2u /* RGB8_to_565(19,20,18), the menu background */

/* a is 0..32: 0 gives from, 32 gives to. */
static inline uint16_t UiMix(uint16_t from, uint16_t to, unsigned a)
{
    const uint32_t mask=0x07e0f81fu;
    uint32_t f=(from|((uint32_t)from<<16))&mask, t=(to|((uint32_t)to<<16))&mask;
    uint32_t m=((((t-f)*a)>>5)+f)&mask;
    return (uint16_t)(m|(m>>16));
}

/* out[i] = mix(from[i], to[i], a). The two are usually equal, which costs a compare. */
static inline void UiRun(uint16_t *out, const uint16_t *from, const uint16_t *to, int count, unsigned a)
{
    for (int i=0;i<count;++i) out[i]=from[i]==to[i] ? to[i] : UiMix(from[i],to[i],a);
}

static inline int UiRound(float value) { return (int)(value<0 ? value-0.5f : value+0.5f); }

/* u is the eased position, 0..1. dir is 1 forwards and -1 back. out may be from, not to. */
static void UiCompose(uint16_t *out, const uint16_t *from, const uint16_t *to, int kind, int dir, float u)
{
    const unsigned a=(unsigned)UiRound(u*32);
    if (kind==UI_SLIDE) {
        /* Cards on a stack. Forwards, the new page is laid on from the right; back, the top one
           is drawn off to the right, and the page under it has not moved. */
        const int edge=UiRound(320*(dir>0 ? 1-u : u));
        const uint16_t *top=dir>0 ? to : from, *under=dir>0 ? from : to;
        // Right to left: the top page is only read from columns not yet written.
        for (int x=319;x>=0;--x)
            memmove(out+x*240,x>=edge ? top+(x-edge)*240 : under+x*240,240*2);
    } else if (kind==UI_TAB) {
        /* Title and tabs (above y=64) cross-fade in place; the page below glides in. */
        const int offset=UiRound(dir*12*(1-u));
        for (int x=0;x<320;++x) {
            const int source=x-offset;
            if (source>=0 && source<320) UiRun(out+x*240,from+x*240,to+source*240,176,a);
            else memmove(out+x*240,from+x*240,176*2);
            UiRun(out+x*240+176,from+x*240+176,to+x*240+176,64,a);
        }
    } else if (kind==UI_WIPE) {
        /* The grid is x 12..308, y 40..224, so rows 16..200 of a column. */
        const int width=UiRound(296*u), left=dir>0 ? 12 : 308-width;
        for (int x=0;x<320;++x) {
            const uint16_t *grid=x<12 || x>=308 || (x>=left && x<left+width) ? to : from;
            memcpy(out+x*240,to+x*240,16*2);
            memmove(out+x*240+16,grid+x*240+16,184*2);
            UiRun(out+x*240+200,from+x*240+200,to+x*240+200,40,a);
        }
    } else if (kind==UI_OPEN || kind==UI_CLOSE) {
        /* The panel rises 9 px into place, or sinks by as much and fades. */
        const int open=kind==UI_OPEN, offset=UiRound(9*(open ? 1-u : u));
        const uint16_t *still=open ? from : to, *panel=open ? to : from;
        const unsigned alpha=open ? a : 32-a;
        for (int x=0;x<320;++x) {
            UiRun(out+x*240,still+x*240,panel+x*240+offset,240-offset,alpha);
            memmove(out+x*240+240-offset,still+x*240+240-offset,offset*2);
        }
    } else if (kind==UI_DARK) {
        const int leaving=u<0.5f;
        const uint16_t *view=leaving ? from : to;
        const unsigned alpha=(unsigned)UiRound((leaving ? 1-2*u : 2*u-1)*32);
        for (int i=0;i<320*240;++i) out[i]=view[i]==UI_INK ? UI_INK : UiMix(UI_INK,view[i],alpha);
    } else if (kind==UI_FADE) {
        UiRun(out,from,to,320*240,a);
    } else memcpy(out,to,320*240*2);
}

#endif
