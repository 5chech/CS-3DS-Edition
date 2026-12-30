/* The menu language, and text drawing for it. The English phrase is the key: it is swapped for the
 * chosen language where it is drawn and measured. The console font has ASCII; the other letters are
 * made here, from one of its letters with a mark, or from a shape of their own (cz_lang_data.h).
 * Included by cz_touch_ui.c. */
#include "cz_lang_data.h"

static int czLanguage;

/* A name of the language list, or English. */
static void CZLang_Set(const char *code)
{
    czLanguage=0;
    for (int i=1; i<CZ_LANGUAGES; ++i) if (!strcasecmp(code,czLanguageCode[i])) czLanguage=i;
}

static int CZLang_Find(const char *english)
{
    int low=0, high=(int)(sizeof(czPhrases)/sizeof(czPhrases[0]))-1;
    while (low<=high) {
        const int middle=(low+high)/2, order=strcmp(english,czPhrases[middle][0]);
        if (!order) return middle;
        if (order<0) high=middle-1; else low=middle+1;
    }
    return -1;
}

/* The length of %d, %s, %.3f and the like, 0 for anything else. */
static int CZLang_Spec(const char *s)
{
    int n=1;
    if (*s!='%') return 0;
    while (s[n]=='.' || s[n]=='l' || (s[n]>='0' && s[n]<='9')) ++n;
    return s[n]=='d' || s[n]=='s' || s[n]=='f' ? n+1 : 0;
}

/* Text that was put together from a phrase such as "%d players max": the parts that were filled in
 * are found again and filled into the translation, which holds them in the same order. */
static int CZLang_Fill(const char *text, const char *pattern, const char *translated, char *out, size_t room)
{
    const char *part[4];
    int size[4], parts=0;
    while (*pattern) {
        const int spec=CZLang_Spec(pattern);
        if (!spec) {
            if (*text++!=*pattern++) return 0;
            continue;
        }
        if (parts==4) return 0;
        const char kind=pattern[spec-1], next=pattern[spec+0];
        const char *start=text;
        if (kind=='s') {
            const char *end=next ? strchr(text,next) : text+strlen(text);
            if (!end) return 0;
            text=end;
        } else {
            while ((*text>='0' && *text<='9') || *text=='-' || (kind=='f' && *text=='.')) ++text;
            if (text==start) return 0;
        }
        part[parts]=start;
        size[parts++]=(int)(text-start);
        pattern+=spec;
    }
    if (*text) return 0;
    size_t used=0;
    int which=0;
    while (*translated && used+1<room) {
        const int spec=CZLang_Spec(translated);
        if (spec && which<parts) {
            const size_t n=(size_t)size[which]<room-1-used ? (size_t)size[which] : room-1-used;
            memcpy(out+used,part[which++],n);
            used+=n;
            translated+=spec;
        } else out[used++]=*translated++;
    }
    out[used]=0;
    return 1;
}

/* The text in the chosen language; text that is no phrase comes back as it is. */
static const char *CZLang_Text(const char *english)
{
    static char made[8][192];
    static int slot;
    if (!czLanguage || !english || !*english) return english;
    const int found=CZLang_Find(english);
    if (found>=0) return czPhrases[found][czLanguage];
    static short patterns[24];
    static int patternCount=-1;
    if (patternCount<0) {
        patternCount=0;
        for (int i=0; i<(int)(sizeof(czPhrases)/sizeof(czPhrases[0])) && patternCount<24; ++i)
            if (strchr(czPhrases[i][0],'%')) patterns[patternCount++]=(short)i;
    }
    for (int i=0; i<patternCount; ++i) {
        const char *const *phrase=czPhrases[patterns[i]];
        if (CZLang_Fill(english,phrase[0],phrase[czLanguage],made[slot],sizeof(made[0]))) {
            const char *result=made[slot];
            slot=(slot+1)&7;
            return result;
        }
    }
    return english;
}

/* A phrase in one language whatever the menu's, or the English when it is no phrase. */
static const char *CZLang_In(const char *english, int language)
{
    const int found=CZLang_Find(english);
    return found>=0 ? czPhrases[found][language] : english;
}

/* One character of UTF-8, moving past it. */
static unsigned CZText_Next(const char **s)
{
    const unsigned char *p=(const unsigned char *)*s;
    unsigned code=*p++;
    if (code>=0xc0) {
        int more=code>=0xf0 ? 3 : code>=0xe0 ? 2 : 1;
        code&=0x3f>>more;
        while (more-- && (*p&0xc0)==0x80) code=code<<6 | (*p++&0x3f);
    }
    *s=(const char *)p;
    return code;
}

/* Bytes of s without its last character. */
static int CZText_Shorter(const char *s, int length)
{
    while (length>0 && (s[--length]&0xc0)==0x80) {}
    return length;
}

/* A character as columns, one bit a row from two rows above the line to one below the cell.
 * Returns their number, 0 for a space, -1 for a character that cannot be shown. Narrow drops one
 * of every two equal columns, which thins the upright strokes and keeps the shape. */
static int CZText_Columns(unsigned code, int narrow, uint16_t columns[8])
{
    const ConsoleFont *font=&consoleGetDefault()->font;
    uint8_t rows[11]={0};
    unsigned letter=code;
    if (code==0xa3) letter=0x9c;
    else if (code>=128) {
        int low=0, high=(int)(sizeof(czGlyphs)/sizeof(czGlyphs[0]))-1;
        letter=0;
        while (low<=high) {
            const int middle=(low+high)/2;
            if (czGlyphs[middle].code==code) {
                letter=czGlyphs[middle].letter;
                for (int r=0; r<11; ++r) rows[r]=czGlyphs[middle].rows[r];
                break;
            }
            if (code<czGlyphs[middle].code) high=middle-1; else low=middle+1;
        }
        if (low>high) return -1;
    }
    if (letter) {
        const int at=(int)letter-font->asciiOffset;
        if (at<0 || at>=font->numChars) return -1;
        for (int r=0; r<8; ++r) rows[2+r]|=font->gfx[at*8+r];
    }
    int mask=0, count=0;
    for (int r=0; r<11; ++r) mask|=rows[r];
    if (!mask) return 0;
    int left=0, right=7, halved=0;
    while (!(mask&(0x80>>left))) ++left;
    while (!(mask&(0x80>>right))) --right;
    for (int c=left; c<=right; ++c) {
        uint16_t column=0;
        for (int r=0; r<11; ++r) if (rows[r]&(0x80>>c)) column|=(uint16_t)(1u<<r);
        if (narrow && column && count && columns[count-1]==column && !halved) { halved=1; continue; }
        halved=0;
        columns[count++]=column;
    }
    return count;
}

static int CZText_Measure(const char *s, int narrow)
{
    uint16_t columns[8];
    int width=0;
    while (*s) {
        const int n=CZText_Columns(CZText_Next(&s),narrow,columns);
        if (n<0) continue;
        width+=n ? n+1 : narrow ? 3 : 4;
    }
    return width;
}

/* Draws text that is already in its language. */
static int CZText_Draw(uint16_t *p, int x, int y, int width, const char *s, uint16_t color, int narrow)
{
    uint16_t columns[8];
    const int end=x+width;
    while (*s) {
        const int n=CZText_Columns(CZText_Next(&s),narrow,columns);
        if (n<0) continue;
        if (!n) { x+=narrow ? 3 : 4; continue; }
        if (x+n-1>=end) break;
        for (int c=0; c<n; ++c)
            for (int r=0; r<11; ++r)
                if ((columns[c]&(1u<<r)) && y+r-2>=0 && y+r-2<240) p[(x+c)*240+239-(y+r-2)]=color;
        x+=n+1;
    }
    return x;
}

/* Text wider than even narrow letters is drawn smaller, down to this size in hundredths. */
enum { CZ_SMALLEST=62, CZ_WIDEST=400 };

/* s with narrow letters, shrunk by scale/256 across and a little less down, each pixel weighted
 * by how much of it the letter covers. */
static int CZText_Small(uint16_t *p, int x, int y, int width, const char *s, uint16_t color, int scale)
{
    static uint16_t cover[CZ_WIDEST][12];
    const int down=scale<200 ? 200 : scale;
    if (width>CZ_WIDEST) width=CZ_WIDEST;
    memset(cover,0,width*sizeof(cover[0]));
    uint16_t columns[8];
    int at=0;
    while (*s) {
        const int n=CZText_Columns(CZText_Next(&s),1,columns);
        if (n<0) continue;
        if (!n) { at+=3; continue; }
        for (int c=0;c<n;++c)
            for (int r=0;r<11;++r) {
                if (!(columns[c]&(1u<<r))) continue;
                // Rows are counted from two above the line; they shrink about the middle of a capital.
                const int left=(at+c)*scale, right=left+scale;
                const int top=(11*256/2)+((r*2-11)*down)/2, bottom=top+down;
                for (int px=left>>8;px<=(right-1)>>8 && px<width;++px) {
                    const int across=(right<(px+1)<<8 ? right : (px+1)<<8)-(left>px<<8 ? left : px<<8);
                    for (int py=top>>8;py<=(bottom-1)>>8 && py<12;++py) {
                        const int tall=(bottom<(py+1)<<8 ? bottom : (py+1)<<8)-(top>py<<8 ? top : py<<8);
                        cover[px][py]+=(uint16_t)(across*tall>>8);
                    }
                }
            }
        at+=n+1;
    }
    for (int px=0;px<width;++px)
        for (int py=0;py<12;++py) {
            int amount=cover[px][py]*5/4;
            const int row=y+py-2;
            if (!amount || row<0 || row>=240) continue;
            if (amount>256) amount=256;
            uint16_t *pixel=&p[(x+px)*240+239-row];
            const int old=*pixel;
            const int red=(old>>11)+((((color>>11)-(old>>11))*amount)>>8);
            const int green=((old>>5)&63)+(((((color>>5)&63)-((old>>5)&63))*amount)>>8);
            const int blue=(old&31)+((((color&31)-(old&31))*amount)>>8);
            *pixel=(uint16_t)(red<<11 | green<<5 | blue);
        }
    return x+(at*scale>>8);
}

static int TextWidth(const char *s)
{
    return CZText_Measure(CZLang_Text(s),0);
}

/* The width the text takes where this much is allowed: narrower or smaller letters when the usual
 * ones are too wide. */
static int TextWidthIn(const char *s, int allowed)
{
    s=CZLang_Text(s);
    const int width=CZText_Measure(s,0);
    if (width-1<=allowed) return width;
    const int narrow=CZText_Measure(s,1);
    return narrow-1>allowed && narrow*CZ_SMALLEST<=(allowed+1)*100 ? allowed+1 : narrow;
}

/* Text too wide for narrow letters is made smaller; what still does not fit is cut, with dots. */
static int FitVerbatim(uint16_t *p, int x, int y, int width, const char *s, uint16_t color)
{
    char fitted[192];
    int length=(int)strlen(s);
    if (length>(int)sizeof(fitted)-4) length=CZText_Shorter(s,(int)sizeof(fitted)-3);
    memcpy(fitted,s,length);
    fitted[length]=0;
    const int narrow=CZText_Measure(fitted,0)-1>width;
    const int thin=narrow ? CZText_Measure(fitted,1) : 0;
    if (thin-1>width) {
        if (thin*CZ_SMALLEST<=(width+1)*100) return CZText_Small(p,x,y,width,fitted,color,(width+1)*256/thin);
        while (length && CZText_Measure(fitted,1)+CZText_Measure("...",1)-1>width) {
            length=CZText_Shorter(fitted,length);
            fitted[length]=0;
        }
        strcpy(fitted+length,"...");
    }
    return CZText_Draw(p,x,y,width,fitted,color,narrow);
}

static void FitLabel(uint16_t *p, int x, int y, int width, const char *s, uint16_t color)
{
    FitVerbatim(p,x,y,width,CZLang_Text(s),color);
}

/* Proportional advance keeps stock menu titles and prices readable on 320 pixels. Where there is
 * only room for a few characters they are cut off; longer text is made to fit. */
static int Label(uint16_t *p, int x, int y, int width, const char *s, uint16_t color)
{
    s=CZLang_Text(s);
    if (width>=16) return FitVerbatim(p,x,y,width,s,color);
    return CZText_Draw(p,x,y,width,s,color,CZText_Measure(s,0)-1>width);
}

/* A phrase over as many lines as it needs, broken between words. Returns the line after it. */
static int CZText_Wrap(uint16_t *p, int x, int y, int width, const char *english, uint16_t color)
{
    const char *s=CZLang_Text(english);
    while (*s) {
        char line[200];
        int fit=0, n=0;
        while (s[n] && n<(int)sizeof(line)-1) {
            line[n]=s[n];
            ++n;
            if (s[n] && s[n]!=' ') continue;
            line[n]=0;
            if (CZText_Measure(line,0)-1>width) break;
            fit=n;
        }
        if (!fit) fit=n;
        memcpy(line,s,fit);
        line[fit]=0;
        FitVerbatim(p,x,y,width,line,color);
        s+=fit;
        while (*s==' ') ++s;
        y+=13;
    }
    return y;
}
