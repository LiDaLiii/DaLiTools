/* hook14.c - universal text-replacement engine (LunaHook-style inline hooks).
 *
 * Three layers, all inline-hooked via MinHook (no per-app IAT work):
 *   1. GDI/user32 text family (works for ANY classic app):
 *      TextOutW/A, ExtTextOutW/A, DrawTextW/A, DrawTextExW/A,
 *      GetTextExtentPoint32W/A, GetTextExtentExPointW/A (remeasure translated)
 *      ExtTextOutW ETO_GLYPH_INDEX: glyphs restored to chars via g2c map.
 *   2. Qt6Core QCoreApplication::translate (inline on export address).
 *   3. Qt6Gui QPainter::drawText x4 overloads (inline on export address).
 *   4. DirectWrite/D2D (vtable patch on factory/render-target objects):
 *      DWriteCreateFactory/D2D1CreateFactory exports -> patch
 *      IDWriteFactory::CreateTextLayout(18)/CreateGdiCompatibleTextLayout(19),
 *      ID2D1Factory RT-creators(13-16) -> ID2D1RenderTarget::DrawText(27).
 *
 * Replacement: replace.tsv (en TAB zh, UTF-8, \n \t \\ escapes), exact match
 * first, then ellipsis-ellipsis prefix match ("Mater..." -> Material).
 * Misses logged to hooked14_<pid>.log ([T] translate, [D] drawText, [G] gdi).
 *
 * Build: gcc -shared -O2 -Wall -o dali_hook14.dll hook14.c \
 *        minhook_src/buffer.c minhook_src/hook.c minhook_src/trampoline.c \
 *        minhook_src/hde/hde32.c minhook_src/hde/hde64.c -lgdi32
 */
#include <windows.h>
#include <string.h>
#include <stdio.h>
#include "include/MinHook.h"

/* ---------------- Qt symbols ---------------- */
#define SYM_TRANSLATE "?translate@QCoreApplication@@SA?AVQString@@PEBD00H@Z"
#define SYM_FROMUTF8  "?fromUtf8@QString@@SA?AV1@PEBD_J@Z"
#define SYM_UTF16     "?utf16@QString@@QEBAPEBGXZ"
#define SYM_QSTR_CLEAR "?clear@QString@@QEAAXXZ"
static const char *SYM_DRAW[4] = {
    "?drawText@QPainter@@QEAAXAEBVQRect@@HAEBVQString@@PEAV2@@Z",
    "?drawText@QPainter@@QEAAXAEBVQRectF@@AEBVQString@@AEBVQTextOption@@@Z",
    "?drawText@QPainter@@QEAAXAEBVQRectF@@HAEBVQString@@PEAV2@@Z",
    "?drawText@QPainter@@QEAAXHHHHHAEBVQString@@PEAVQRect@@@Z"
};

typedef void *(*PFN_Translate)(void *ret, const char *ctx, const char *src, const char *disamb, int n);
typedef void *(*PFN_FromUtf8)(void *ret, const char *s, long long n);
typedef const unsigned short *(*PFN_Utf16)(const void *self);
typedef void (*PFN_Clear)(void *self);
typedef void (*PFN_DrawRectFlag)(void *painter, const void *r, int flags, const void *text, void *br);
typedef void (*PFN_DrawRectFOpt)(void *painter, const void *r, const void *text, const void *opt);
typedef void (*PFN_DrawRectFFlag)(void *painter, const void *r, int flags, const void *text, void *br);
typedef void (*PFN_DrawXYWH)(void *painter, int x, int y, int w, int h, int flags, const void *text, void *br);

static PFN_Translate g_real_tr = NULL;
static PFN_FromUtf8 g_fromutf8 = NULL;
static PFN_Utf16 g_utf16 = NULL;
static PFN_Clear g_clear = NULL;
static PFN_DrawRectFlag g_draw0 = NULL;
static PFN_DrawRectFOpt  g_draw1 = NULL;
static PFN_DrawRectFFlag g_draw2 = NULL;
static PFN_DrawXYWH      g_draw3 = NULL;

/* GDI trampolines */
static BOOL (WINAPI *g_toutW)(HDC, int, int, LPCWSTR, int) = NULL;
static BOOL (WINAPI *g_toutA)(HDC, int, int, LPCSTR, int) = NULL;
static BOOL (WINAPI *g_etoW)(HDC, int, int, UINT, const RECT *, LPCWSTR, UINT, const INT *) = NULL;
static BOOL (WINAPI *g_etoA)(HDC, int, int, UINT, const RECT *, LPCSTR, UINT, const INT *) = NULL;
static int  (WINAPI *g_dtW)(HDC, LPWSTR, int, LPRECT, UINT) = NULL;
static int  (WINAPI *g_dtA)(HDC, LPSTR, int, LPRECT, UINT) = NULL;
static int  (WINAPI *g_dtxW)(HDC, LPWSTR, int, LPRECT, UINT, DRAWTEXTPARAMS *) = NULL;
static int  (WINAPI *g_dtxA)(HDC, LPSTR, int, LPRECT, UINT, DRAWTEXTPARAMS *) = NULL;
static BOOL (WINAPI *g_extW)(HDC, LPCWSTR, int, LPSIZE) = NULL;
static BOOL (WINAPI *g_extA)(HDC, LPCSTR, int, LPSIZE) = NULL;
static BOOL (WINAPI *g_extexW)(HDC, LPCWSTR, int, int, LPINT, LPINT, LPSIZE) = NULL;

static HMODULE g_self = NULL;
static CRITICAL_SECTION g_lock;
static HANDLE g_logf = INVALID_HANDLE_VALUE;
static wchar_t g_dir[MAX_PATH];
static int g_dict_ready = 0;

/* --- M-219 实时开关 / 热更新（大力翻译坞） ---
 * translate.ini（与 DLL 同目录，内核写）：on=0/1、dict=词典 tsv 路径、log=漏网日志路径。
 * Watch 线程每 0.5s 重读 ini：on 变了改 g_on（关=词典直接查不到，原样放行）；
 * dict 变了（路径或 mtime/size）置 g_reload，下次 dict_lookup 时在锁内重建词典。 */
static CRITICAL_SECTION g_dlock;
static volatile LONG g_on = 1;
/* 通用性测试模式（ini 写 test=1）：词典查不到的原文一律画成「测试」，
 * 用来在任意软件上看钩子到底拦到了哪些字——中文软件也照拦。 */
static volatile LONG g_test = 0;
static wchar_t g_dictpath[MAX_PATH];
static wchar_t g_logpath[MAX_PATH];
static volatile LONG g_reload = 0;
static FILETIME g_dft;
static LARGE_INTEGER g_dsz;
static int g_dsz_valid = 0;

#define ETO_GLYPH_INDEX_ 0x0004
#define ETO_CLIPPED_ 0x0001
#define ETO_OPAQUE_ 0x0002
#define DT_MODIFYSTRING_ 0x00010000

/* ---------------- log helpers ---------------- */
#define SEEN_N 32768
static wchar_t *g_seen[SEEN_N];
static int g_seen_used = 0;

static unsigned fnv_w(const wchar_t *s, unsigned len)
{
    unsigned h = 2166136261u, i;
    for (i = 0; i < len; i++) { h ^= (unsigned)(s[i]); h *= 16777619u; }
    return h;
}
static int seen_add(const wchar_t *s, unsigned len)
{
    unsigned slot;
    wchar_t *copy;
    if (g_seen_used >= SEEN_N) return 1;
    slot = fnv_w(s, len) % SEEN_N;
    if (!g_seen[slot]) {
        copy = (wchar_t *)HeapAlloc(GetProcessHeap(), 0, (len + 1) * sizeof(wchar_t));
        if (!copy) return 0;
        memcpy(copy, s, len * sizeof(wchar_t));
        copy[len] = 0;
        g_seen[slot] = copy;
        g_seen_used++;
        return 1;
    }
    if (wcsncmp(g_seen[slot], s, len) == 0 && g_seen[slot][len] == 0) return 0;
    return 1;
}
static void log_line_tag(const wchar_t *tag, const wchar_t *s, unsigned len)
{
    wchar_t buf[2200];
    int off;
    DWORD wr;
    if (g_logf == INVALID_HANDLE_VALUE) return;
    if (len > 1900) len = 1900;
    off = swprintf(buf, 2100, L"%lu\t%s", (unsigned long)GetCurrentThreadId(), tag);
    memcpy(buf + off, s, len * sizeof(wchar_t));
    off += (int)len;
    buf[off++] = L'\r';
    buf[off++] = L'\n';
    EnterCriticalSection(&g_lock);
    WriteFile(g_logf, buf, (DWORD)(off * sizeof(wchar_t)), &wr, NULL);
    LeaveCriticalSection(&g_lock);
}
static void log_msg(const wchar_t *msg)
{
    DWORD wr;
    if (g_logf == INVALID_HANDLE_VALUE) return;
    EnterCriticalSection(&g_lock);
    WriteFile(g_logf, msg, (DWORD)(wcslen(msg) * sizeof(wchar_t)), &wr, NULL);
    LeaveCriticalSection(&g_lock);
}
static void log_pair(const wchar_t *tag, const wchar_t *w)
{
    if (!w || !g_on) return;
    if (seen_add(w, (unsigned)wcslen(w)))
        log_line_tag(tag, w, (unsigned)wcslen(w));
}

/* ---------------- dictionary ---------------- */
#define DICT_N 16384
struct rent { char *en; char *zh; int zhlen; struct rent *next; };
static struct rent *g_dict[DICT_N];
static int g_dict_count = 0;
/* 测试模式的固定命中：zh = "测试"（UTF-8 共 6 字节）；en 不用，钩子只读 zh/zhlen */
static struct rent g_test_rent = { NULL, (char *)"\xE6\xB5\x8B\xE8\xAF\x95", 6, NULL };

static unsigned fnv_b(const char *s, unsigned len)
{
    unsigned h = 2166136261u, i;
    for (i = 0; i < len; i++) { h ^= (unsigned char)s[i]; h *= 16777619u; }
    return h;
}
static struct rent *dict_find(const char *s, unsigned len)
{
    struct rent *d = g_dict[fnv_b(s, len) % DICT_N];
    while (d) {
        if (memcmp(d->en, s, len) == 0 && d->en[len] == 0) return d;
        d = d->next;
    }
    return NULL;
}
static struct rent *dict_find_prefix(const char *s, unsigned len)
{
    struct rent *best = NULL;
    unsigned bestl = 0, i;
    if (len < 3) return NULL;
    for (i = 0; i < DICT_N; i++) {
        struct rent *d = g_dict[i];
        for (; d; d = d->next) {
            const char *p;
            unsigned kl = (unsigned)strlen(d->en);
            if (kl <= len || kl > 24 || memcmp(d->en, s, len) != 0) continue;
            for (p = d->en; *p; p++)
                if (*p == ' ' || *p == ':' || *p == '.') break;
            if (*p) continue;
            if (!best || kl > bestl) { best = d; bestl = kl; }
        }
    }
    if (best) return best;
    for (i = 0; i < DICT_N; i++) {
        struct rent *d = g_dict[i];
        for (; d; d = d->next) {
            const char *p;
            unsigned kl = (unsigned)strlen(d->en);
            if (kl <= len || kl > 40 || memcmp(d->en, s, len) != 0) continue;
            for (p = d->en; *p; p++) if (*p == ':' || *p == '.') break;
            if (*p) continue;
            if (!best || kl > bestl) { best = d; bestl = kl; }
        }
    }
    if (best) return best;
    for (i = 0; i < DICT_N; i++) {
        struct rent *d = g_dict[i];
        for (; d; d = d->next) {
            unsigned kl = (unsigned)strlen(d->en);
            if (kl && kl <= len && kl > bestl && memcmp(s, d->en, kl) == 0) {
                best = d; bestl = kl;
            }
        }
    }
    return best;
}
static void load_dict(void);
static struct rent *dict_lookup(const char *s, unsigned len)
{
    struct rent *d;
    char work[1024];
    unsigned wl = 0;
    int changed = 0;
    if (!g_on) return NULL;
    /* 通用性测试：所有被钩子拦到的字（英文/中文/词典命中/漏网）一律画成「测试」，
     * 用来在任意软件上肉眼看出钩点覆盖到哪一层。自己的输出要放行，否则
     * TextOutW→ExtTextOutW 这类嵌套调用会把「测试」再画一次，两个字叠成花字。 */
    if (g_test) {
        if (len == 6 && memcmp(s, "\xE6\xB5\x8B\xE8\xAF\x95", 6) == 0) return NULL;
        return &g_test_rent;
    }
    /* 超长串不查：work 是栈上的定长缓冲 */
    if (len == 0 || len >= sizeof(work)) return NULL;
    EnterCriticalSection(&g_dlock);
    if (g_reload) { g_reload = 0; load_dict(); }
    d = dict_find(s, len);
    if (!d) {
        /* 归一化再查一次：
           1) 菜单加速键的 &（&New... / E&xit / S&ave as...）——词库里不带 &
           2) 转小写——词库键在 load_dict 里已统一小写，Qt 传的是 "File"/"Edit" 这种带大写的 */
        unsigned i;
        for (i = 0; i < len; i++) {
            char c = s[i];
            if (c == '&') { changed = 1; continue; }
            if (c >= 'A' && c <= 'Z') { c = (char)(c - 'A' + 'a'); changed = 1; }
            work[wl++] = c;
        }
        if (changed && wl > 0) d = dict_find(work, wl);
    }
    if (!d) {
        /* 省略号截断的原文（"Mater…"）按前缀找最长命中 */
        const char *q = (changed && wl > 0) ? work : s;
        unsigned ql = (changed && wl > 0) ? wl : len;
        if (ql > 3 && (unsigned char)q[ql-1] == 0xA6
            && (unsigned char)q[ql-2] == 0x80 && (unsigned char)q[ql-3] == 0xE2)
            d = dict_find_prefix(q, ql - 3);
    }
    LeaveCriticalSection(&g_dlock);
    return d;
}
static unsigned unescape_buf(char *s, unsigned len)
{
    unsigned r = 0, w = 0;
    while (r < len) {
        if (s[r] == '\\' && r + 1 < len) {
            char c = s[r + 1];
            if (c == 'n') { s[w++] = '\n'; r += 2; continue; }
            if (c == 't') { s[w++] = '\t'; r += 2; continue; }
            if (c == '\\') { s[w++] = '\\'; r += 2; continue; }
        }
        s[w++] = s[r++];
    }
    return w;
}
static void free_dict(void)
{
    int i;
    for (i = 0; i < DICT_N; i++) {
        struct rent *d = g_dict[i];
        while (d) {
            struct rent *nx = d->next;
            if (d->en) HeapFree(GetProcessHeap(), 0, d->en);
            if (d->zh) HeapFree(GetProcessHeap(), 0, d->zh);
            HeapFree(GetProcessHeap(), 0, d);
            d = nx;
        }
        g_dict[i] = NULL;
    }
    g_dict_count = 0;
}
static void load_dict(void)
{
    wchar_t path[MAX_PATH];
    HANDLE f;
    LARGE_INTEGER sz;
    char *raw;
    DWORD rd;
    int i, line_start, wlen;
    free_dict();
    if (g_dictpath[0]) wcscpy(path, g_dictpath);
    else { wcscpy(path, g_dir); wcscat(path, L"replace.tsv"); }
    f = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    if (f == INVALID_HANDLE_VALUE) { log_msg(L"[hook15] dict file missing\r\n"); return; }
    if (!GetFileSizeEx(f, &sz) || sz.QuadPart <= 0 || sz.QuadPart > 16 * 1024 * 1024) { CloseHandle(f); return; }
    raw = (char *)HeapAlloc(GetProcessHeap(), 0, (size_t)sz.QuadPart + 1);
    if (!raw) { CloseHandle(f); return; }
    if (!ReadFile(f, raw, (DWORD)sz.QuadPart, &rd, NULL)) { HeapFree(GetProcessHeap(), 0, raw); CloseHandle(f); return; }
    raw[rd] = 0;
    CloseHandle(f);
    wlen = (int)rd;
    line_start = 0;
    for (i = 0; i <= wlen; i++) {
        if (i == wlen || raw[i] == '\n') {
            int j, tab = -1, end = i;
            struct rent *d;
            unsigned slot, enlen, zhlen;
            if (end > line_start && raw[end - 1] == '\r') end--;
            if (end <= line_start) { line_start = i + 1; continue; }
            for (j = line_start; j < end; j++) if (raw[j] == '\t') { tab = j; break; }
            if (tab > line_start && tab + 1 < end) {
                enlen = (unsigned)(tab - line_start);
                zhlen = (unsigned)(end - tab - 1);
                if (zhlen == 0) { line_start = i + 1; continue; }
                d = (struct rent *)HeapAlloc(GetProcessHeap(), 0, sizeof(struct rent));
                if (d) {
                    d->en = (char *)HeapAlloc(GetProcessHeap(), 0, enlen + 1);
                    d->zh = (char *)HeapAlloc(GetProcessHeap(), 0, zhlen + 1);
                    if (d->en && d->zh) {
                        memcpy(d->en, raw + line_start, enlen);
                        memcpy(d->zh, raw + tab + 1, zhlen);
                        enlen = unescape_buf(d->en, enlen);
                        zhlen = unescape_buf(d->zh, zhlen);
                        /* 词库的键大小写混杂（"Wind strength" / "Wind Strength" 都有），
                         * 统一存成小写：dict_lookup 会把待查串小写后再查，两边才对得上。 */
                        for (unsigned ci = 0; ci < enlen; ci++)
                            if (d->en[ci] >= 'A' && d->en[ci] <= 'Z')
                                d->en[ci] = (char)(d->en[ci] - 'A' + 'a');
                        d->en[enlen] = 0;
                        d->zh[zhlen] = 0;
                        d->zhlen = (int)zhlen;
                        slot = fnv_b(d->en, enlen) % DICT_N;
                        d->next = g_dict[slot];
                        g_dict[slot] = d;
                        g_dict_count++;
                    } else {
                        if (d->en) HeapFree(GetProcessHeap(), 0, d->en);
                        if (d->zh) HeapFree(GetProcessHeap(), 0, d->zh);
                        HeapFree(GetProcessHeap(), 0, d);
                    }
                }
            }
            line_start = i + 1;
        }
    }
    HeapFree(GetProcessHeap(), 0, raw);
    {
        wchar_t msg[160];
        wsprintfW(msg, L"[hook15] dict loaded: %d entries\r\n", g_dict_count);
        log_msg(msg);
    }
}

/* ---------------- CJK font substitution ---------------- */
static HFONT cjk_font_for(HDC hdc)
{
    TEXTMETRICW tm;
    if (!GetTextMetricsW(hdc, &tm)) return NULL;
    return CreateFontW(-(int)tm.tmHeight, 0, 0, 0, tm.tmWeight, tm.tmItalic, 0, 0,
                       DEFAULT_CHARSET, OUT_TT_PRECIS, CLIP_DEFAULT_PRECIS,
                       CLEARTYPE_QUALITY, DEFAULT_PITCH | FF_DONTCARE, L"Microsoft YaHei UI");
}

/* ---------------- glyph -> char reverse map (hook.c port) ---------------- */
#define NFONT 8
struct fcache { wchar_t face[64]; unsigned short *g2c; };
static struct fcache g_fonts[NFONT];
static int g_nfonts = 0;

static unsigned short *build_g2c(HDC hdc, const wchar_t *face)
{
    int i;
    unsigned short *g2c;
    wchar_t chs[224];
    unsigned short gls[224];
    int n = 0, k;
    unsigned c;
    for (i = 0; i < g_nfonts; i++)
        if (wcscmp(g_fonts[i].face, face) == 0) return g_fonts[i].g2c;
    if (g_nfonts >= NFONT) return NULL;
    for (c = 0x20; c <= 0x7E; c++) chs[n++] = (wchar_t)c;
    for (c = 0xA0; c <= 0xFF; c++) chs[n++] = (wchar_t)c;
    g2c = (unsigned short *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, 65536 * sizeof(unsigned short));
    if (!g2c) return NULL;
    if (!GetGlyphIndicesW(hdc, chs, n, gls, 0)) {
        HeapFree(GetProcessHeap(), 0, g2c);
        return NULL;
    }
    for (k = 0; k < n; k++) {
        unsigned g = gls[k];
        if (g != 0xFFFF && g && g < 65536 && g2c[g] == 0) g2c[g] = (unsigned short)chs[k];
    }
    wcscpy(g_fonts[g_nfonts].face, face);
    g_fonts[g_nfonts].g2c = g2c;
    g_nfonts++;
    return g2c;
}

/* utf8 zh -> wchar buffer; returns count or 0 */
static int u8_to_wide(const char *u8, int u8len, wchar_t *out, int cap)
{
    int n = MultiByteToWideChar(CP_UTF8, 0, u8, u8len, out, cap);
    return (n > 0) ? n : 0;
}

/* ---- 线程重入护栏 ----
 * GDI 内部一次画字会多次进钩（字形索引 + 非旗标两次调用），我们替换出来的
 * 「测试/译文」再进钩会被再替换一遍 → 叠画花字。替换字送进原始函数期间置
 * 每线程 busy 位，期间的嵌套钩子直接放行原始参数，只画一次。 */
static DWORD g_tls = TLS_OUT_OF_INDEXES;
static int hook_busy(void)
{
    return (g_tls == TLS_OUT_OF_INDEXES) ? 0 : (int)(INT_PTR)TlsGetValue(g_tls);
}
static void hook_busy_set(int v)
{
    if (g_tls != TLS_OUT_OF_INDEXES)
        TlsSetValue(g_tls, (LPVOID)(INT_PTR)v);
}

/* ---------------- GDI: TextOutW ---------------- */
static BOOL WINAPI MyTextOutW(HDC hdc, int x, int y, LPCWSTR str, int c)
{
    struct rent *d;
    wchar_t u8b[1024];
    wchar_t zh[600];
    int n8, nz;
    HFONT f, oldf;
    if (!g_toutW || !str || c <= 0 || c > 512) return g_toutW(hdc, x, y, str, c);
    if (hook_busy()) return g_toutW(hdc, x, y, str, c);
    n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)str, c, (LPSTR)u8b, (int)sizeof(u8b), NULL, NULL);
    if (n8 <= 0) return g_toutW(hdc, x, y, str, c);
    d = dict_lookup((const char *)u8b, (unsigned)n8);
    if (!d) {
        log_pair(L"[G] ", str);
        return g_toutW(hdc, x, y, str, c);
    }
    nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
    if (nz <= 0) return g_toutW(hdc, x, y, str, c);
    f = cjk_font_for(hdc);
    if (f) {
        oldf = (HFONT)SelectObject(hdc, f);
        hook_busy_set(1);
        g_toutW(hdc, x, y, zh, nz);
        hook_busy_set(0);
        SelectObject(hdc, oldf);
        DeleteObject(f);
        return TRUE;
    }
    hook_busy_set(1);
    g_toutW(hdc, x, y, zh, nz);
    hook_busy_set(0);
    return TRUE;
}

/* ---------------- GDI: TextOutA ---------------- */
static BOOL WINAPI MyTextOutA(HDC hdc, int x, int y, LPCSTR str, int c)
{
    struct rent *d;
    wchar_t w[1024], zh[600];
    char ab[1024];
    int nw, nz, na;
    BOOL loss;
    HFONT f, oldf;
    if (!g_toutA || !str || c <= 0 || c > 512) return g_toutA(hdc, x, y, str, c);
    if (hook_busy()) return g_toutA(hdc, x, y, str, c);
    nw = MultiByteToWideChar(CP_ACP, 0, str, c, w, 1024);
    if (nw <= 0) return g_toutA(hdc, x, y, str, c);
    {
        char u8b[1024];
        int n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)w, nw, u8b, (int)sizeof(u8b), NULL, NULL);
        if (n8 <= 0) return g_toutA(hdc, x, y, str, c);
        d = dict_lookup(u8b, (unsigned)n8);
    }
    if (!d) {
        log_pair(L"[G] ", w);
        return g_toutA(hdc, x, y, str, c);
    }
    nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
    if (nz <= 0) return g_toutA(hdc, x, y, str, c);
    loss = FALSE;
    na = WideCharToMultiByte(CP_ACP, 0, (LPCWCH)zh, nz, ab, (int)sizeof(ab), NULL, &loss);
    if (na > 0 && !loss) {
        hook_busy_set(1);
        g_toutA(hdc, x, y, ab, na);
        hook_busy_set(0);
        return TRUE;
    }
    /* translation not encodable in app codepage: draw via W with CJK font */
    f = cjk_font_for(hdc);
    if (f) {
        oldf = (HFONT)SelectObject(hdc, f);
        hook_busy_set(1);
        g_toutW(hdc, x, y, zh, nz);
        hook_busy_set(0);
        SelectObject(hdc, oldf);
        DeleteObject(f);
        return TRUE;
    }
    return g_toutA(hdc, x, y, str, c);
}

/* ---------------- GDI: ExtTextOutW ---------------- */
static BOOL WINAPI MyExtTextOutW(HDC hdc, int x, int y, UINT opt, const RECT *rc,
                                 LPCWSTR str, UINT c, const INT *dx)
{
    struct rent *d;
    wchar_t zh[600];
    int nz;
    HFONT f, oldf;
    UINT nopt;
    if (!g_etoW || !str || c == 0 || c > 4096) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
    if (hook_busy()) return g_etoW(hdc, x, y, opt, rc, str, c, dx);

    if (!(opt & ETO_GLYPH_INDEX_)) {
        char u8b[2048];
        int n8;
        if (c > 512) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)str, (int)c, u8b, (int)sizeof(u8b), NULL, NULL);
        if (n8 <= 0) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        d = dict_lookup(u8b, (unsigned)n8);
        if (!d) {
            log_pair(L"[G] ", str);
            return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        }
        nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
        if (nz <= 0) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        nopt = opt & ~((UINT)ETO_CLIPPED_ | (UINT)ETO_OPAQUE_);
        f = cjk_font_for(hdc);
        if (f) {
            oldf = (HFONT)SelectObject(hdc, f);
            hook_busy_set(1);
            g_etoW(hdc, x, y, nopt, NULL, zh, (UINT)nz, NULL);
            hook_busy_set(0);
            SelectObject(hdc, oldf);
            DeleteObject(f);
            return TRUE;
        }
        hook_busy_set(1);
        g_etoW(hdc, x, y, nopt, NULL, zh, (UINT)nz, NULL);
        hook_busy_set(0);
        return TRUE;
    }

    /* glyph-index mode: restore chars, then dict flow (per-call, no reassembly) */
    {
        wchar_t face[64];
        unsigned short *g2c;
        wchar_t conv[64];
        wchar_t u8b[512];
        unsigned k;
        int bad = 0, n8;
        if (c > 64) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        GetTextFaceW(hdc, 64, face);
        g2c = build_g2c(hdc, face);
        if (!g2c) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        for (k = 0; k < c; k++) {
            wchar_t ch = (wchar_t)g2c[(unsigned short)str[k]];
            if (ch == 0) { bad = 1; break; }
            conv[k] = ch;
        }
        if (bad) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)conv, (int)c, (LPSTR)u8b, (int)sizeof(u8b), NULL, NULL);
        if (n8 <= 0) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        d = dict_lookup((const char *)u8b, (unsigned)n8);
        if (!d) {
            log_pair(L"[G] ", conv);
            return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        }
        nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
        if (nz <= 0) return g_etoW(hdc, x, y, opt, rc, str, c, dx);
        nopt = opt & ~((UINT)ETO_GLYPH_INDEX_ | (UINT)ETO_CLIPPED_ | (UINT)ETO_OPAQUE_);
        f = cjk_font_for(hdc);
        if (f) {
            oldf = (HFONT)SelectObject(hdc, f);
            hook_busy_set(1);
            g_etoW(hdc, x, y, nopt, NULL, zh, (UINT)nz, NULL);
            hook_busy_set(0);
            SelectObject(hdc, oldf);
            DeleteObject(f);
            return TRUE;
        }
        hook_busy_set(1);
        g_etoW(hdc, x, y, nopt, NULL, zh, (UINT)nz, NULL);
        hook_busy_set(0);
        return TRUE;
    }
}

/* ---------------- GDI: ExtTextOutA ---------------- */
static BOOL WINAPI MyExtTextOutA(HDC hdc, int x, int y, UINT opt, const RECT *rc,
                                 LPCSTR str, UINT c, const INT *dx)
{
    struct rent *d;
    wchar_t w[1024], zh[600];
    char ab[1024];
    int nw, nz, na;
    BOOL loss;
    UINT nopt;
    HFONT f, oldf;
    if (!g_etoA || !str || c == 0 || c > 512) return g_etoA(hdc, x, y, opt, rc, str, c, dx);
    if (hook_busy()) return g_etoA(hdc, x, y, opt, rc, str, c, dx);
    nw = MultiByteToWideChar(CP_ACP, 0, str, (int)c, w, 1024);
    if (nw <= 0) return g_etoA(hdc, x, y, opt, rc, str, c, dx);
    {
        char u8b[2048];
        int n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)w, nw, u8b, (int)sizeof(u8b), NULL, NULL);
        if (n8 <= 0) return g_etoA(hdc, x, y, opt, rc, str, c, dx);
        d = dict_lookup(u8b, (unsigned)n8);
    }
    if (!d) {
        log_pair(L"[G] ", w);
        return g_etoA(hdc, x, y, opt, rc, str, c, dx);
    }
    nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
    if (nz <= 0) return g_etoA(hdc, x, y, opt, rc, str, c, dx);
    loss = FALSE;
    na = WideCharToMultiByte(CP_ACP, 0, (LPCWCH)zh, nz, ab, (int)sizeof(ab), NULL, &loss);
    if (na > 0 && !loss) {
        nopt = opt & ~((UINT)ETO_CLIPPED_ | (UINT)ETO_OPAQUE_);
        hook_busy_set(1);
        g_etoA(hdc, x, y, nopt, NULL, ab, (UINT)na, NULL);
        hook_busy_set(0);
        return TRUE;
    }
    nopt = opt & ~((UINT)ETO_CLIPPED_ | (UINT)ETO_OPAQUE_);
    f = cjk_font_for(hdc);
    if (f) {
        oldf = (HFONT)SelectObject(hdc, f);
        hook_busy_set(1);
        g_etoW(hdc, x, y, nopt, NULL, zh, (UINT)nz, NULL);
        hook_busy_set(0);
        SelectObject(hdc, oldf);
        DeleteObject(f);
        return TRUE;
    }
    return g_etoA(hdc, x, y, opt, rc, str, c, dx);
}

/* ---------------- GDI: DrawTextW ---------------- */
static int WINAPI MyDrawTextW(HDC hdc, LPWSTR str, int c, LPRECT rc, UINT fmt)
{
    struct rent *d;
    wchar_t u8b[2048];
    wchar_t zh[600];
    wchar_t mybuf[700];
    int n8, nz, r;
    if (!g_dtW || !str) return g_dtW(hdc, str, c, rc, fmt);
    if (hook_busy()) return g_dtW(hdc, str, c, rc, fmt);
    {
        int n = (c < 0) ? (int)wcslen(str) : c;
        if (n <= 0 || n > 512) return g_dtW(hdc, str, c, rc, fmt);
        n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)str, n, (LPSTR)u8b, (int)sizeof(u8b), NULL, NULL);
        if (n8 <= 0) return g_dtW(hdc, str, c, rc, fmt);
        d = dict_lookup((const char *)u8b, (unsigned)n8);
        if (!d) {
            log_pair(L"[G] ", str);
            return g_dtW(hdc, str, c, rc, fmt);
        }
        nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
        if (nz <= 0) return g_dtW(hdc, str, c, rc, fmt);
        if (nz > 699) nz = 699;
        memcpy(mybuf, zh, (size_t)nz * sizeof(wchar_t));
        mybuf[nz] = 0;
        fmt &= ~(UINT)DT_MODIFYSTRING_;
        hook_busy_set(1);
        r = g_dtW(hdc, mybuf, nz, rc, fmt);
        hook_busy_set(0);
        return r;
    }
}

/* ---------------- GDI: DrawTextA ---------------- */
static int WINAPI MyDrawTextA(HDC hdc, LPSTR str, int c, LPRECT rc, UINT fmt)
{
    struct rent *d;
    wchar_t w[1024];
    char u8b[2048];
    int n8, nw, n;
    if (!g_dtA || !str) return g_dtA(hdc, str, c, rc, fmt);
    if (hook_busy()) return g_dtA(hdc, str, c, rc, fmt);
    n = (c < 0) ? (int)strlen(str) : c;
    if (n <= 0 || n > 512) return g_dtA(hdc, str, c, rc, fmt);
    nw = MultiByteToWideChar(CP_ACP, 0, str, n, w, 1024);
    if (nw <= 0) return g_dtA(hdc, str, c, rc, fmt);
    n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)w, nw, u8b, (int)sizeof(u8b), NULL, NULL);
    if (n8 <= 0) return g_dtA(hdc, str, c, rc, fmt);
    d = dict_lookup(u8b, (unsigned)n8);
    if (!d) {
        log_pair(L"[G] ", w);
        return g_dtA(hdc, str, c, rc, fmt);
    }
    /* reuse W path: draw translated via DrawTextW with CJK font */
    {
        wchar_t zh[600], mybuf[700];
        int nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
        HFONT f, oldf;
        int r;
        if (nz <= 0) return g_dtA(hdc, str, c, rc, fmt);
        if (nz > 699) nz = 699;
        memcpy(mybuf, zh, (size_t)nz * sizeof(wchar_t));
        mybuf[nz] = 0;
        f = cjk_font_for(hdc);
        if (f) {
            oldf = (HFONT)SelectObject(hdc, f);
            hook_busy_set(1);
            r = g_dtW(hdc, mybuf, nz, rc, fmt & ~(UINT)DT_MODIFYSTRING_);
            hook_busy_set(0);
            SelectObject(hdc, oldf);
            DeleteObject(f);
            return r;
        }
        hook_busy_set(1);
        r = g_dtW(hdc, mybuf, nz, rc, fmt & ~(UINT)DT_MODIFYSTRING_);
        hook_busy_set(0);
        return r;
    }
}

/* ---------------- GDI: DrawTextExW ---------------- */
static int WINAPI MyDrawTextExW(HDC hdc, LPWSTR str, int c, LPRECT rc, UINT fmt, DRAWTEXTPARAMS *dp)
{
    /* v1: delegate to DrawTextW logic by calling real DrawTextExW untouched
     * (DrawTextEx is rare; log for coverage) */
    if (!g_dtxW || !str) return g_dtxW(hdc, str, c, rc, fmt, dp);
    log_pair(L"[X] ", str);
    return g_dtxW(hdc, str, c, rc, fmt, dp);
}
static int WINAPI MyDrawTextExA(HDC hdc, LPSTR str, int c, LPRECT rc, UINT fmt, DRAWTEXTPARAMS *dp)
{
    if (!g_dtxA || !str) return g_dtxA(hdc, str, c, rc, fmt, dp);
    {
        wchar_t w[1024];
        int n = (c < 0) ? (int)strlen(str) : c;
        if (n > 0 && n <= 512 && MultiByteToWideChar(CP_ACP, 0, str, n, w, 1024) > 0)
            log_pair(L"[X] ", w);
    }
    return g_dtxA(hdc, str, c, rc, fmt, dp);
}

/* ---------------- GDI: GetTextExtentPoint32W (remeasure translated) ---------------- */
static BOOL WINAPI MyGetTextExtentW(HDC hdc, LPCWSTR str, int c, LPSIZE size)
{
    struct rent *d;
    wchar_t u8b[2048];
    wchar_t zh[600];
    int n8, nz;
    HFONT f, oldf;
    BOOL r;
    if (!g_extW || !str || c <= 0 || c > 512 || !size) return g_extW(hdc, str, c, size);
    if (hook_busy()) return g_extW(hdc, str, c, size);
    n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)str, c, (LPSTR)u8b, (int)sizeof(u8b), NULL, NULL);
    if (n8 <= 0) return g_extW(hdc, str, c, size);
    d = dict_lookup((const char *)u8b, (unsigned)n8);
    if (!d) return g_extW(hdc, str, c, size);
    nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
    if (nz <= 0) return g_extW(hdc, str, c, size);
    f = cjk_font_for(hdc);
    if (f) {
        oldf = (HFONT)SelectObject(hdc, f);
        r = g_extW(hdc, zh, nz, size);
        SelectObject(hdc, oldf);
        DeleteObject(f);
        return r;
    }
    return g_extW(hdc, zh, nz, size);
}

/* ---------------- GDI: GetTextExtentPoint32A ---------------- */
static BOOL WINAPI MyGetTextExtentA(HDC hdc, LPCSTR str, int c, LPSIZE size)
{
    struct rent *d;
    wchar_t w[1024], zh[600];
    char u8b[2048];
    int nw, n8, nz;
    HFONT f, oldf;
    BOOL r;
    if (!g_extA || !str || c <= 0 || c > 512 || !size) return g_extA(hdc, str, c, size);
    if (hook_busy()) return g_extA(hdc, str, c, size);
    nw = MultiByteToWideChar(CP_ACP, 0, str, c, w, 1024);
    if (nw <= 0) return g_extA(hdc, str, c, size);
    n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)w, nw, u8b, (int)sizeof(u8b), NULL, NULL);
    if (n8 <= 0) return g_extA(hdc, str, c, size);
    d = dict_lookup(u8b, (unsigned)n8);
    if (!d) return g_extA(hdc, str, c, size);
    nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
    if (nz <= 0) return g_extA(hdc, str, c, size);
    f = cjk_font_for(hdc);
    if (f) {
        oldf = (HFONT)SelectObject(hdc, f);
        r = g_extW(hdc, zh, nz, size);
        SelectObject(hdc, oldf);
        DeleteObject(f);
        return r;
    }
    return g_extW(hdc, zh, nz, size);
}

/* ---------------- GDI: GetTextExtentExPointW (remeasure translated) ---------------- */
static BOOL WINAPI MyGetTextExtentExW(HDC hdc, LPCWSTR str, int c, int maxw, LPINT fit, LPINT dxs, LPSIZE size)
{
    struct rent *d;
    wchar_t u8b[2048];
    wchar_t zh[600];
    int n8, nz;
    HFONT f, oldf;
    BOOL r;
    if (!g_extexW || !str || c <= 0 || c > 512 || !size) return g_extexW(hdc, str, c, maxw, fit, dxs, size);
    if (hook_busy()) return g_extexW(hdc, str, c, maxw, fit, dxs, size);
    n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)str, c, (LPSTR)u8b, (int)sizeof(u8b), NULL, NULL);
    if (n8 <= 0) return g_extexW(hdc, str, c, maxw, fit, dxs, size);
    d = dict_lookup((const char *)u8b, (unsigned)n8);
    if (!d) return g_extexW(hdc, str, c, maxw, fit, dxs, size);
    nz = u8_to_wide(d->zh, d->zhlen, zh, 600);
    if (nz <= 0) return g_extexW(hdc, str, c, maxw, fit, dxs, size);
    f = cjk_font_for(hdc);
    if (f) {
        oldf = (HFONT)SelectObject(hdc, f);
        r = g_extexW(hdc, zh, nz, maxw, fit, dxs, size);
        SelectObject(hdc, oldf);
        DeleteObject(f);
        return r;
    }
    return g_extexW(hdc, zh, nz, maxw, fit, dxs, size);
}

/* ---------------- Qt: translate (inline) ---------------- */
static void *MyTranslate(void *ret, const char *ctx, const char *src, const char *disamb, int n)
{
    struct rent *d;
    unsigned len;
    if (!src || !src[0] || !g_real_tr)
        return g_real_tr ? g_real_tr(ret, ctx, src, disamb, n) : ret;
    len = (unsigned)strlen(src);
    if (len > 512)
        return g_real_tr(ret, ctx, src, disamb, n);
    d = dict_lookup(src, len);
    if (d && g_fromutf8) {
        g_fromutf8(ret, d->zh, (long long)d->zhlen);
        return ret;
    }
    {
        wchar_t w[600];
        int nw = MultiByteToWideChar(CP_UTF8, 0, src, (int)len, w, 600);
        if (nw > 0) {
            w[nw] = 0;
            log_pair(L"[T] ", w);
        }
    }
    return g_real_tr(ret, ctx, src, disamb, n);
}

/* ---------------- Qt: drawText (inline) ---------------- */
static unsigned long long g_slots[16];
static int g_slot_idx = 0;

static const void *swap_text(const void *text, void **out_slot, int *out_used)
{
    const unsigned short *u;
    char u8[512];
    int n;
    struct rent *d;
    int idx;
    *out_used = 0;
    *out_slot = NULL;
    if (!text || !g_utf16 || !g_fromutf8) return text;
    u = g_utf16(text);
    if (!u || !u[0]) return text;
    n = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)u, -1, u8, (int)sizeof(u8), NULL, NULL);
    if (n <= 0) return text;
    n -= 1;
    if (n <= 0) return text;
    d = dict_lookup(u8, (unsigned)n);
    if (d) {
        idx = g_slot_idx;
        g_slot_idx = (g_slot_idx + 1) & 15;
        g_fromutf8(&g_slots[idx], d->zh, (long long)d->zhlen);
        *out_slot = &g_slots[idx];
        *out_used = 1;
        return &g_slots[idx];
    }
    {
        wchar_t w[600];
        int i;
        for (i = 0; i < n && i < 500; i++) w[i] = (wchar_t)u[i];
        w[i] = 0;
        log_pair(L"[D] ", w);
    }
    return text;
}

static void W_DrawRectFlag(void *painter, const void *r, int flags, const void *text, void *br)
{
    void *slot; int used;
    const void *t = swap_text(text, &slot, &used);
    g_draw0(painter, r, flags, t, br);
    if (used && g_clear) g_clear(slot);
}
static void W_DrawRectFOpt(void *painter, const void *r, const void *text, const void *opt)
{
    void *slot; int used;
    const void *t = swap_text(text, &slot, &used);
    g_draw1(painter, r, t, opt);
    if (used && g_clear) g_clear(slot);
}
static void W_DrawRectFFlag(void *painter, const void *r, int flags, const void *text, void *br)
{
    void *slot; int used;
    const void *t = swap_text(text, &slot, &used);
    g_draw2(painter, r, flags, t, br);
    if (used && g_clear) g_clear(slot);
}
static void W_DrawXYWH(void *painter, int x, int y, int w, int h, int flags, const void *text, void *br)
{
    void *slot; int used;
    const void *t = swap_text(text, &slot, &used);
    g_draw3(painter, x, y, w, h, flags, t, br);
    if (used && g_clear) g_clear(slot);
}

/* ---------------- DirectWrite / D2D1（vtable 补丁，MacType 套路） ----------------
 * DirectWrite 系软件（八猴/WPF/D2D 自绘）不走 GDI：字从
 *   IDWriteFactory::CreateTextLayout(slot 18) / CreateGdiCompatibleTextLayout(19)
 *   ID2D1RenderTarget::DrawText(slot 27)
 * 进来（槽位已用 winsdk-10 头逐一核实，dwrite_sdk.h:4687-5084、d2d1_sdk.h）。
 * 钩法：MinHook 钩 dwrite!DWriteCreateFactory / d2d1!D2D1CreateFactory 两个导出，
 * 工厂/渲染目标对象返回后 VirtualProtect 改 vtable 表项指向我们的代理。
 * 注意：工厂基本在进程启动时创建——注入必须赶在进程起来之前（screen_translate_start
 * 的挂起启动路径）；对已运行的进程（attach）只能钩到之后新建的工厂。 */
static void *g_real_DWCF = NULL;      /* real DWriteCreateFactory */
static void *g_real_D2D1CF = NULL;    /* real D2D1CreateFactory */
static void *g_real_CL = NULL;        /* real IDWriteFactory::CreateTextLayout */
static void *g_real_CLG = NULL;       /* real ...::CreateGdiCompatibleTextLayout */
static void *g_real_D2DDT = NULL;     /* real ID2D1RenderTarget::DrawText */
static void *g_real_RWic = NULL, *g_real_RHwnd = NULL, *g_real_RDxgi = NULL, *g_real_RDC = NULL;
static volatile LONG g_dw_done = 0;
static volatile LONG g_dwcf_done = 0;    /* DWriteCreateFactory hooked */
static volatile LONG g_d2d1cf_done = 0;  /* D2D1CreateFactory hooked */
static BOOL hook_fn(void *target, void *detour, void **trampoline);

typedef HRESULT (__stdcall *PFN_DWCF)(unsigned long factoryType, const void *riid, void **factory);
typedef HRESULT (__stdcall *PFN_D2D1CF)(unsigned long factoryType, const void *riid, const void *opts, void **factory);
typedef HRESULT (__stdcall *PFN_CL)(void *self, const wchar_t *string, unsigned int stringLength,
                                    void *textFormat, float maxWidth, float maxHeight, void **textLayout);
typedef HRESULT (__stdcall *PFN_CLG)(void *self, const wchar_t *string, unsigned int stringLength,
                                     void *textFormat, float layoutWidth, float layoutHeight,
                                     float pixelsPerDip, const void *transform, int useGdiNatural, void **textLayout);
typedef void (__stdcall *PFN_D2DDT)(void *self, const wchar_t *string, unsigned int stringLength,
                                    void *textFormat, const void *layoutRect, void *brush,
                                    unsigned int options, unsigned int measuringMode);
typedef HRESULT (__stdcall *PFN_RHwnd)(void *self, const void *props, const void *hwndProps, void **rt);
typedef HRESULT (__stdcall *PFN_RWic)(void *self, void *target, const void *props, void **rt);
typedef HRESULT (__stdcall *PFN_RDxgi)(void *self, void *surface, const void *props, void **rt);
typedef HRESULT (__stdcall *PFN_RDC)(void *self, const void *props, void **rt);

static void log_dw(const wchar_t *s, unsigned len)
{
    if (!s || len == 0 || !g_on) return;
    if (len > 1900) len = 1900;
    if (seen_add(s, len))
        log_line_tag(L"[DW] ", s, len);
}
/* 命中证据：原文 -> 译文。D2D 内容是 GPU 合成，沙盒截图抓不到，
 * 用这一行直接证明「英文进来、中文出去」，不依赖看屏幕。 */
static void log_dw_hit(const wchar_t *s, unsigned len, const wchar_t *zh, int zlen)
{
    wchar_t buf[2200], key[2100];
    int off, klen = 0;
    DWORD wr;
    if (g_logf == INVALID_HANDLE_VALUE || !g_on) return;
    if (len > 900) len = 900;
    if (zlen > 900) zlen = 900;
    /* 每对「原文->译文」只记一次：界面常每秒重画，不去重会把日志刷爆 */
    memcpy(key + klen, s, len * sizeof(wchar_t)); klen += (int)len;
    key[klen++] = L' '; key[klen++] = L'-'; key[klen++] = L'>'; key[klen++] = L' ';
    memcpy(key + klen, zh, zlen * sizeof(wchar_t)); klen += zlen;
    if (!seen_add(key, (unsigned)klen)) return;
    off = swprintf(buf, 2100, L"%lu\t[DWH] ", (unsigned long)GetCurrentThreadId());
    memcpy(buf + off, s, len * sizeof(wchar_t));
    off += (int)len;
    buf[off++] = L' '; buf[off++] = L'-'; buf[off++] = L'>'; buf[off++] = L' ';
    memcpy(buf + off, zh, zlen * sizeof(wchar_t));
    off += zlen;
    buf[off++] = L'\r'; buf[off++] = L'\n';
    EnterCriticalSection(&g_lock);
    WriteFile(g_logf, buf, (DWORD)(off * sizeof(wchar_t)), &wr, NULL);
    LeaveCriticalSection(&g_lock);
}

/* wide 查词：wide -> utf8 -> dict_lookup（含测试模式/省略号/大小写归一）-> utf8 zh -> wide。
 * 命中返回宽字符数，未命中返回 0。 */
static int dict_lookup_wide(const wchar_t *s, unsigned len, wchar_t *out, int cap)
{
    char u8[2048];
    int n8;
    struct rent *d;
    if (!g_on || !s || len == 0 || len > 1024) return 0;
    n8 = WideCharToMultiByte(CP_UTF8, 0, (LPCWCH)s, (int)len, u8, (int)sizeof(u8), NULL, NULL);
    if (n8 <= 0) return 0;
    d = dict_lookup(u8, (unsigned)n8);
    if (!d) return 0;
    return u8_to_wide(d->zh, d->zhlen, out, cap);
}

/* 改 vtable 第 slot 项：VirtualProtect 一页 -> 写代理指针 -> 还原。
 * 幂等：表项已经是代理（或重复补丁）就跳过。orig 只记第一次看到的原实现。 */
static void patch_vtable(void *obj, int slot, void *proxy, void **orig)
{
    void **vtbl, *cur, *old = NULL;
    DWORD prot = 0;
    if (!obj) return;
    vtbl = *(void ***)obj;
    if (!vtbl) return;
    cur = vtbl[slot];
    if (!cur || cur == proxy) return;
    if (!VirtualProtect(&vtbl[slot], sizeof(void *), PAGE_READWRITE, &prot)) return;
    vtbl[slot] = proxy;
    VirtualProtect(&vtbl[slot], sizeof(void *), prot, (DWORD *)&old);
    (void)old;
    if (orig && !*orig) *orig = cur;
}

static HRESULT __stdcall MyCreateTextLayout(void *self, const wchar_t *string, unsigned int stringLength,
                                            void *textFormat, float maxWidth, float maxHeight, void **textLayout)
{
    wchar_t zh[1024];
    int nz;
    PFN_CL real = (PFN_CL)g_real_CL;
    if (!real || !string || stringLength == 0 || stringLength > 1024 || !textLayout)
        return real ? real(self, string, stringLength, textFormat, maxWidth, maxHeight, textLayout) : E_FAIL;
    nz = dict_lookup_wide(string, stringLength, zh, 1024);
    if (nz > 0) {
        log_dw_hit(string, stringLength, zh, nz);
        return real(self, zh, (unsigned int)nz, textFormat, maxWidth, maxHeight, textLayout);
    }
    log_dw(string, stringLength);
    return real(self, string, stringLength, textFormat, maxWidth, maxHeight, textLayout);
}

static HRESULT __stdcall MyCreateGdiTextLayout(void *self, const wchar_t *string, unsigned int stringLength,
                                               void *textFormat, float layoutWidth, float layoutHeight,
                                               float pixelsPerDip, const void *transform, int useGdiNatural, void **textLayout)
{
    wchar_t zh[1024];
    int nz;
    PFN_CLG real = (PFN_CLG)g_real_CLG;
    if (!real || !string || stringLength == 0 || stringLength > 1024 || !textLayout)
        return real ? real(self, string, stringLength, textFormat, layoutWidth, layoutHeight,
                           pixelsPerDip, transform, useGdiNatural, textLayout) : E_FAIL;
    nz = dict_lookup_wide(string, stringLength, zh, 1024);
    if (nz > 0) {
        log_dw_hit(string, stringLength, zh, nz);
        return real(self, zh, (unsigned int)nz, textFormat, layoutWidth, layoutHeight,
                    pixelsPerDip, transform, useGdiNatural, textLayout);
    }
    log_dw(string, stringLength);
    return real(self, string, stringLength, textFormat, layoutWidth, layoutHeight,
                pixelsPerDip, transform, useGdiNatural, textLayout);
}

static void __stdcall MyD2DDrawText(void *self, const wchar_t *string, unsigned int stringLength,
                                    void *textFormat, const void *layoutRect, void *brush,
                                    unsigned int options, unsigned int measuringMode)
{
    wchar_t zh[1024];
    int nz;
    PFN_D2DDT real = (PFN_D2DDT)g_real_D2DDT;
    if (!real || !string || stringLength == 0 || stringLength > 1024) {
        if (real) real(self, string, stringLength, textFormat, layoutRect, brush, options, measuringMode);
        return;
    }
    nz = dict_lookup_wide(string, stringLength, zh, 1024);
    if (nz > 0) {
        log_dw_hit(string, stringLength, zh, nz);
        real(self, zh, (unsigned int)nz, textFormat, layoutRect, brush, options, measuringMode);
        return;
    }
    log_dw(string, stringLength);
    real(self, string, stringLength, textFormat, layoutRect, brush, options, measuringMode);
}

/* 每个新建渲染目标补 DrawText(slot 27)；四个创建函数签名不同，各自转发 */
static HRESULT __stdcall MyCreateHwndRT(void *self, const void *props, const void *hwndProps, void **rt)
{
    HRESULT hr = ((PFN_RHwnd)g_real_RHwnd)(self, props, hwndProps, rt);
    if (hr == 0 && rt && *rt) patch_vtable(*rt, 27, (void *)MyD2DDrawText, &g_real_D2DDT);
    return hr;
}
static HRESULT __stdcall MyCreateWicRT(void *self, void *target, const void *props, void **rt)
{
    HRESULT hr = ((PFN_RWic)g_real_RWic)(self, target, props, rt);
    if (hr == 0 && rt && *rt) patch_vtable(*rt, 27, (void *)MyD2DDrawText, &g_real_D2DDT);
    return hr;
}
static HRESULT __stdcall MyCreateDxgiRT(void *self, void *surface, const void *props, void **rt)
{
    HRESULT hr = ((PFN_RDxgi)g_real_RDxgi)(self, surface, props, rt);
    if (hr == 0 && rt && *rt) patch_vtable(*rt, 27, (void *)MyD2DDrawText, &g_real_D2DDT);
    return hr;
}
static HRESULT __stdcall MyCreateDCRT(void *self, const void *props, void **rt)
{
    HRESULT hr = ((PFN_RDC)g_real_RDC)(self, props, rt);
    if (hr == 0 && rt && *rt) patch_vtable(*rt, 27, (void *)MyD2DDrawText, &g_real_D2DDT);
    return hr;
}

static HRESULT __stdcall MyDWriteCreateFactory(unsigned long factoryType, const void *riid, void **factory)
{
    HRESULT hr = ((PFN_DWCF)g_real_DWCF)(factoryType, riid, factory);
    if (hr == 0 && factory && *factory) {
        /* 槽位核实过：18=CreateTextLayout 19=CreateGdiCompatibleTextLayout（dwrite_sdk.h）。
         * SHARED 工厂是进程级单例会重复进来，patch_vtable 幂等。 */
        patch_vtable(*factory, 18, (void *)MyCreateTextLayout, &g_real_CL);
        patch_vtable(*factory, 19, (void *)MyCreateGdiTextLayout, &g_real_CLG);
    }
    return hr;
}

static HRESULT __stdcall MyD2D1CreateFactory(unsigned long factoryType, const void *riid, const void *opts, void **factory)
{
    HRESULT hr = ((PFN_D2D1CF)g_real_D2D1CF)(factoryType, riid, opts, factory);
    if (hr == 0 && factory && *factory) {
        /* 槽位核实过（d2d1_sdk.h，+3 IUnknown）：13 Wic / 14 Hwnd / 15 Dxgi / 16 DC */
        patch_vtable(*factory, 13, (void *)MyCreateWicRT, &g_real_RWic);
        patch_vtable(*factory, 14, (void *)MyCreateHwndRT, &g_real_RHwnd);
        patch_vtable(*factory, 15, (void *)MyCreateDxgiRT, &g_real_RDxgi);
        patch_vtable(*factory, 16, (void *)MyCreateDCRT, &g_real_RDC);
    }
    return hr;
}

/* 已加载就钩导出；每个导出独立置 done，缺的那个下次继续补。
 * 这里绝不调 LoadLibrary：一是它可能从 MyLoadLibraryW 的 detour 里进来会递归，
 * 二是 DllMain 的 loader lock 里加载重型系统 DLL 有卡死风险（实测动态加载版
 * 测试程序首测零 [DW] 行，根因就是补钩晚于建工厂，不是没加载）。 */
static void hook_directwrite(void)
{
    HMODULE dw, d2;
    int did = 0;
    if (!g_dwcf_done) {
        dw = GetModuleHandleW(L"dwrite.dll");
        if (dw) {
            void *p = (void *)GetProcAddress(dw, "DWriteCreateFactory");
            if (p && hook_fn(p, (void *)MyDWriteCreateFactory, &g_real_DWCF)) {
                MH_EnableHook(p);
                InterlockedExchange(&g_dwcf_done, 1);
                did = 1;
            }
        }
    }
    if (!g_d2d1cf_done) {
        d2 = GetModuleHandleW(L"d2d1.dll");
        if (d2) {
            void *p = (void *)GetProcAddress(d2, "D2D1CreateFactory");
            if (p && hook_fn(p, (void *)MyD2D1CreateFactory, &g_real_D2D1CF)) {
                MH_EnableHook(p);
                InterlockedExchange(&g_d2d1cf_done, 1);
                did = 1;
            }
        }
    }
    if (did) log_msg(L"[hook15] dwrite/d2d1 exports hooked\r\n");
    if (g_dwcf_done && g_d2d1cf_done) InterlockedExchange(&g_dw_done, 1);
}

/* 动态加载兜底：软件在 WinMain 里才 LoadLibraryW("d2d1.dll") 时，挂起注入的
 * DllMain 阶段 GetModuleHandleW 拿不到。钩 LoadLibraryW/ExW，真实加载刚返回
 * 就补导出钩 —— 此刻 loader lock 已释放，且早于调用方 GetProcAddress + 建工厂。
 * 不钩 A 版：d2d1/dwrite 都用宽字符名，A 版最终也会走 W 版。 */
typedef HMODULE (WINAPI *PFN_LLW)(LPCWSTR);
typedef HMODULE (WINAPI *PFN_LLEW)(LPCWSTR, HANDLE, DWORD);
static PFN_LLW g_real_LLW = NULL;
static PFN_LLEW g_real_LLEW = NULL;

static HMODULE WINAPI MyLoadLibraryW(LPCWSTR name)
{
    HMODULE m = g_real_LLW ? g_real_LLW(name) : NULL;
    if (m && !g_dw_done) hook_directwrite();
    return m;
}
static HMODULE WINAPI MyLoadLibraryExW(LPCWSTR name, HANDLE file, DWORD flags)
{
    HMODULE m = g_real_LLEW ? g_real_LLEW(name, file, flags) : NULL;
    if (m && !g_dw_done) hook_directwrite();
    return m;
}
static void hook_loadlibrary(void)
{
    HMODULE k = GetModuleHandleW(L"kernel32.dll");
    void *p;
    if (!k) return;
    p = (void *)GetProcAddress(k, "LoadLibraryW");
    if (p && hook_fn(p, (void *)MyLoadLibraryW, (void **)&g_real_LLW)) MH_EnableHook(p);
    p = (void *)GetProcAddress(k, "LoadLibraryExW");
    if (p && hook_fn(p, (void *)MyLoadLibraryExW, (void **)&g_real_LLEW)) MH_EnableHook(p);
}

/* ---------------- patching ---------------- */
static BOOL hook_fn(void *target, void *detour, void **trampoline)
{
    if (!target) return FALSE;
    return MH_OK == MH_CreateHook(target, detour, trampoline);
}

static void hook_gdi(void)
{
    HMODULE g = GetModuleHandleW(L"gdi32.dll");
    HMODULE u = GetModuleHandleW(L"user32.dll");
    if (!g || !u) return;
    hook_fn((void *)GetProcAddress(g, "TextOutW"), MyTextOutW, (void **)&g_toutW);
    hook_fn((void *)GetProcAddress(g, "TextOutA"), MyTextOutA, (void **)&g_toutA);
    hook_fn((void *)GetProcAddress(g, "ExtTextOutW"), MyExtTextOutW, (void **)&g_etoW);
    hook_fn((void *)GetProcAddress(g, "ExtTextOutA"), MyExtTextOutA, (void **)&g_etoA);
    hook_fn((void *)GetProcAddress(u, "DrawTextW"), MyDrawTextW, (void **)&g_dtW);
    hook_fn((void *)GetProcAddress(u, "DrawTextA"), MyDrawTextA, (void **)&g_dtA);
    hook_fn((void *)GetProcAddress(u, "DrawTextExW"), MyDrawTextExW, (void **)&g_dtxW);
    hook_fn((void *)GetProcAddress(u, "DrawTextExA"), MyDrawTextExA, (void **)&g_dtxA);
    hook_fn((void *)GetProcAddress(g, "GetTextExtentPoint32W"), MyGetTextExtentW, (void **)&g_extW);
    hook_fn((void *)GetProcAddress(g, "GetTextExtentPoint32A"), MyGetTextExtentA, (void **)&g_extA);
    hook_fn((void *)GetProcAddress(g, "GetTextExtentExPointW"), MyGetTextExtentExW, (void **)&g_extexW);
    MH_EnableHook(MH_ALL_HOOKS);
    log_msg(L"[hook14] gdi hooks applied\r\n");
}

static int g_qt_done = 0;
static void hook_qt(void)
{
    HMODULE qc = GetModuleHandleW(L"Qt6Core.dll");
    HMODULE qg = GetModuleHandleW(L"Qt6Gui.dll");
    int ok_all = 1, k;
    if (g_qt_done || !qc || !qg) return;
    if (!g_fromutf8) g_fromutf8 = (PFN_FromUtf8)GetProcAddress(qc, SYM_FROMUTF8);
    if (!g_utf16) g_utf16 = (PFN_Utf16)GetProcAddress(qc, SYM_UTF16);
    if (!g_clear) g_clear = (PFN_Clear)GetProcAddress(qc, SYM_QSTR_CLEAR);
    if (!g_real_tr) {
        if (!hook_fn((void *)GetProcAddress(qc, SYM_TRANSLATE), MyTranslate, (void **)&g_real_tr))
            ok_all = 0;
    }
    g_draw0 = (PFN_DrawRectFlag)GetProcAddress(qg, SYM_DRAW[0]);
    g_draw1 = (PFN_DrawRectFOpt)GetProcAddress(qg, SYM_DRAW[1]);
    g_draw2 = (PFN_DrawRectFFlag)GetProcAddress(qg, SYM_DRAW[2]);
    g_draw3 = (PFN_DrawXYWH)GetProcAddress(qg, SYM_DRAW[3]);
    if (!g_draw0 || !hook_fn((void *)g_draw0, W_DrawRectFlag, (void **)&g_draw0)) ok_all = 0;
    if (!g_draw1 || !hook_fn((void *)g_draw1, W_DrawRectFOpt, (void **)&g_draw1)) ok_all = 0;
    if (!g_draw2 || !hook_fn((void *)g_draw2, W_DrawRectFFlag, (void **)&g_draw2)) ok_all = 0;
    if (!g_draw3 || !hook_fn((void *)g_draw3, W_DrawXYWH, (void **)&g_draw3)) ok_all = 0;
    if (!g_fromutf8 || !g_utf16 || !g_clear) ok_all = 0;
    if (ok_all) {
        MH_EnableHook(MH_ALL_HOOKS);
        g_qt_done = 1;
        log_msg(L"[hook14] qt hooks applied\r\n");
    } else {
        wchar_t dbg[400];
        wsprintfW(dbg, L"[hook14] qt hook incomplete F=%p U=%p C=%p D0=%p D1=%p D2=%p D3=%p\r\n",
                  (void *)g_fromutf8, (void *)g_utf16, (void *)g_clear,
                  (void *)g_draw0, (void *)g_draw1, (void *)g_draw2, (void *)g_draw3);
        log_msg(dbg);
        for (k = 0; k < 4; k++) { (void)k; }
    }
}

/* ---------------- translate.ini (M-219): 开关 / 词典路径 / 日志路径 / 测试模式 ---------------- */
static void read_cfg(int *pon, int *pdchanged, int *plchanged, int *ptest)
{
    wchar_t path[MAX_PATH];
    HANDLE f;
    LARGE_INTEGER sz;
    char raw[4096];
    DWORD rd = 0;
    char *p, *end;
    int on = (int)g_on;
    int test = 0;   /* 没写 test= 就是关（不能用 g_test 兜底，否则抹掉这一行永远关不掉） */
    wchar_t ndict[MAX_PATH], nlog[MAX_PATH];
    ndict[0] = 0; nlog[0] = 0;
    *pdchanged = 0; *plchanged = 0;
    wcscpy(path, g_dir);
    wcscat(path, L"translate.ini");
    f = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    if (f == INVALID_HANDLE_VALUE) { *pon = (int)g_on; *ptest = (int)g_test; return; }
    if (!GetFileSizeEx(f, &sz) || sz.QuadPart <= 0 || sz.QuadPart > (LONGLONG)(sizeof(raw) - 1)) { CloseHandle(f); *pon = (int)g_on; *ptest = (int)g_test; return; }
    if (!ReadFile(f, raw, (DWORD)sz.QuadPart, &rd, NULL) || rd == 0) { CloseHandle(f); *pon = (int)g_on; *ptest = (int)g_test; return; }
    CloseHandle(f);
    raw[rd] = 0;
    p = raw; end = raw + rd;
    if (rd >= 3 && (unsigned char)raw[0] == 0xEF && (unsigned char)raw[1] == 0xBB) p += 3; /* BOM */
    while (p < end) {
        char *eol = p;
        while (eol < end && *eol != '\n' && *eol != '\r') eol++;
        *eol = 0;
        if (strncmp(p, "on=", 3) == 0) on = (p[3] == '1') ? 1 : 0;
        else if (strncmp(p, "test=", 5) == 0) test = (p[5] == '1') ? 1 : 0;
        else if (strncmp(p, "dict=", 5) == 0 && p[5])
            MultiByteToWideChar(CP_UTF8, 0, p + 5, -1, ndict, MAX_PATH);
        else if (strncmp(p, "log=", 4) == 0 && p[4])
            MultiByteToWideChar(CP_UTF8, 0, p + 4, -1, nlog, MAX_PATH);
        p = eol + 1;
        while (p < end && (*p == '\n' || *p == '\r')) p++;
    }
    if (ndict[0] && wcscmp(ndict, g_dictpath) != 0) {
        wcscpy(g_dictpath, ndict);
        *pdchanged = 1;
    }
    if (nlog[0] && wcscmp(nlog, g_logpath) != 0) {
        wcscpy(g_logpath, nlog);
        *plchanged = 1;
    }
    *pon = on;
    *ptest = test;
}
static void reopen_log(void)
{
    EnterCriticalSection(&g_lock);
    if (g_logf != INVALID_HANDLE_VALUE) CloseHandle(g_logf);
    g_logf = CreateFileW(g_logpath, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_ALWAYS, 0, NULL);
    LeaveCriticalSection(&g_lock);
}
static int dict_file_changed(void)
{
    wchar_t path[MAX_PATH];
    HANDLE f;
    FILETIME wt;
    LARGE_INTEGER sz;
    int ch = 0;
    if (!g_dictpath[0]) return 0;
    wcscpy(path, g_dictpath);
    f = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    if (f == INVALID_HANDLE_VALUE) return g_dsz_valid ? 1 : 0;
    if (GetFileTime(f, NULL, NULL, &wt)) {
        if (g_dsz_valid && CompareFileTime(&wt, &g_dft) != 0) ch = 1;
        g_dft = wt;
    }
    if (GetFileSizeEx(f, &sz)) {
        if (g_dsz_valid && sz.QuadPart != g_dsz.QuadPart) ch = 1;
        g_dsz = sz;
        g_dsz_valid = 1;
    }
    CloseHandle(f);
    return ch;
}
static DWORD WINAPI WatchThread(LPVOID arg)
{
    (void)arg;
    for (;;) {
        int on, dc, lc, tc;
        Sleep(500);
        if (!g_dw_done) hook_directwrite();   /* dwrite/d2d1 晚加载的进程在这里补钩 */
        read_cfg(&on, &dc, &lc, &tc);
        if (lc) reopen_log();
        if (dc || dict_file_changed()) InterlockedExchange(&g_reload, 1);
        if (on != (int)g_on) {
            InterlockedExchange(&g_on, (LONG)on);
            log_msg(on ? L"[hook15] translate on\r\n" : L"[hook15] translate off\r\n");
        }
        if (tc != (int)g_test) {
            InterlockedExchange(&g_test, (LONG)tc);
            log_msg(tc ? L"[hook15] test mode on\r\n" : L"[hook15] test mode off\r\n");
        }
    }
    return 0;
}

/* 只在 DllMain 里跑：把 GDI 钩子在目标进程的第一帧之前装好。
 * 以前放在后台线程里还 Sleep(100)，普通 Win32 程序窗口早就画完了，
 * 结果「任何 GDI 软件都能翻」这句是假的——实测 test_app.exe 一个字都没拦到。 */
static void install_now(void)
{
    wchar_t logpath[MAX_PATH];
    int on, dc, lc, tc;
    wsprintfW(logpath, L"%shooked14_%lu.log", g_dir, (unsigned long)GetCurrentProcessId());
    wcscpy(g_logpath, logpath);
    read_cfg(&on, &dc, &lc, &tc);
    InterlockedExchange(&g_on, (LONG)on);
    InterlockedExchange(&g_test, (LONG)tc);
    if (g_logpath[0])
        g_logf = CreateFileW(g_logpath, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE,
                             NULL, OPEN_ALWAYS, 0, NULL);
    if (MH_Initialize() != MH_OK) {
        log_msg(L"[hook14] MH_Initialize failed\r\n");
        return;
    }
    load_dict();
#ifndef NO_GDI
    hook_gdi();
#endif
    hook_directwrite();   /* 静态导入的当场钩 */
    hook_loadlibrary();   /* 动态加载的：LoadLibraryW/ExW 一返回就补钩 */
    log_msg(L"[hook14] gdi hooks applied\r\n");
    /* 监控线程必须立刻起：以前放在 PatchThread 尾部，而 PatchThread 要轮询
     * Qt6 最多 30 秒，普通 Win32 程序这 30 秒里开关/热更新整个是哑的。 */
    CreateThread(NULL, 0, WatchThread, NULL, 0, NULL);
}

static DWORD WINAPI PatchThread(LPVOID arg)
{
    (void)arg;
#ifndef NO_QT
    int tries;
    /* Qt 的库可能比本 DLL 晚加载：慢慢轮询，不用抢第一帧 */
    for (tries = 0; tries < 300 && !g_qt_done; tries++) {
        hook_qt();
        if (!g_qt_done) Sleep(100);
    }
    if (!g_qt_done) log_msg(L"[hook14] no Qt6 found (gdi-only mode)\r\n");
#endif
    /* WatchThread 已在 install_now 里起，别在这里再起一个 */
    log_msg(L"[hook14] patch done\r\n");
    return 0;
}

BOOL WINAPI DllMain(HINSTANCE hinst, DWORD reason, LPVOID reserved)
{
    wchar_t *sl;
    (void)reserved;
    if (reason == DLL_PROCESS_ATTACH) {
        g_self = hinst;
        DisableThreadLibraryCalls(hinst);
        g_tls = TlsAlloc();
        InitializeCriticalSection(&g_lock);
        InitializeCriticalSection(&g_dlock);
        GetModuleFileNameW(hinst, g_dir, MAX_PATH);
        sl = wcsrchr(g_dir, L'\\');
        if (sl) *(sl + 1) = 0;
        install_now();
        CreateThread(NULL, 0, PatchThread, NULL, 0, NULL);
    } else if (reason == DLL_PROCESS_DETACH) {
        if (g_logf != INVALID_HANDLE_VALUE) CloseHandle(g_logf);
    }
    return TRUE;
}

/* ---- smoke export 1: direct dict_lookup test ---- */
__declspec(dllexport)
int __cdecl SmokeLookup(const char *src, char *out, int outcap)
{
    struct rent *d;
    load_dict();
    d = dict_lookup(src, (unsigned)strlen(src));
    if (!d) return -1;
    {
        int n = d->zhlen;
        if (n > outcap) n = outcap;
        memcpy(out, d->zh, n);
        return d->zhlen;
    }
}

/* ---- smoke export 2: exercise the TextOutW inline hook ----
 * draws a dict word on a memory DC; if the hook works the caller can
 * verify via the log ([G] lines only for misses) - returns 0 on success */
__declspec(dllexport)
int __cdecl SmokeGdiDraw(void)
{
    HDC hdc = CreateCompatibleDC(NULL);
    wchar_t w[64];
    int r = -1;
    if (!hdc) return -2;
    MultiByteToWideChar(CP_UTF8, 0, "Wind", -1, w, 64);
    /* 'Wind' is in the dict -> our hook should replace it; the call returns
     * whatever the real TextOutW returned. Log below shows whether it ran. */
    r = TextOutW(hdc, 10, 10, w, 4) ? 0 : -3;
    DeleteDC(hdc);
    return r;
}
