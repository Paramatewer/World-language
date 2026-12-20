'use strict';
/*
 * World -> C  (native backend, v0.1)
 *
 * รองรับ "ภาษา World ส่วนที่ใส่ type ครบ": Int(64-bit) Num(double) Bool Text [Int] [Num] [Bool] [Text]
 * fn (ต้องระบุ type ของ parameter), recursion, if/while/for, list, say, interpolation, use math/time
 * ฟีเจอร์ที่ยังไม่รองรับ (lambda, map, struct, try, import, ไลบรารีภายนอก) จะ error บอกตำแหน่งชัดเจน
 * ให้ใช้ JS target แทน (node world.js file.w)
 *
 * ข้อควรรู้: Int เป็น 64-bit วนรอบเมื่อล้น (JS target แม่นแค่ 2^53), ยังไม่มี free() (string/list ไม่ถูกคืนหน่วยความจำ)
 */

const PRELUDE = String.raw`#define _GNU_SOURCE
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <math.h>
#include <time.h>
#include <stdarg.h>

#ifdef W_ARDUINO
#include <Arduino.h>
#define W_OUT(s) Serial.print(s)
#else
#define W_OUT(s) fputs((s), stdout)
#endif
static int w_ln = 0;
static const char *w_where(int ln);
#ifdef W_ARDUINO
static void w_fail(const char *m) { Serial.print("error: "); Serial.println(m); const char *at = w_where(w_ln); if (at) Serial.print(at); for (;;) delay(1000); }
#else
static void w_fail(const char *m) { fflush(stdout); fprintf(stderr, "error: %s\n", m); const char *at = w_where(w_ln); if (at) fputs(at, stderr); exit(1); }
#endif
#define W_AT(ln) (w_ln = (ln))
#ifdef W_GC
#include <gc.h>
#define W_MALLOC(n) GC_MALLOC(n)
#define W_MALLOC_A(n) GC_MALLOC_ATOMIC(n) /* ไม่มี pointer ข้างใน: GC ไม่ต้องสแกน */
#define W_REALLOC(p, n) GC_REALLOC(p, n)
#else
#define W_MALLOC(n) malloc(n)
#define W_MALLOC_A(n) malloc(n)
#define W_REALLOC(p, n) realloc(p, n)
#endif
static void *w_alloc(size_t n) { void *p = W_MALLOC(n ? n : 1); if (!p) w_fail("out of memory"); return p; }
static void *w_alloc_a(size_t n) { void *p = W_MALLOC_A(n ? n : 1); if (!p) w_fail("out of memory"); return p; }
static const char *w_s_bool(bool b) { return b ? "true" : "false"; }
static const char *w_s_int(int64_t v) { /* ไม่ใช้ %lld: บอร์ดเล็กบางตัวไม่รองรับ */
  char t[24]; int n = 0; uint64_t u = v < 0 ? (uint64_t)0 - (uint64_t)v : (uint64_t)v;
  do { t[n++] = (char)('0' + u % 10); u /= 10; } while (u);
  char *b = (char *)w_alloc_a((size_t)n + 2), *q = b; if (v < 0) *q++ = '-'; while (n) *q++ = t[--n]; *q = 0; return b; }
static const char *w_s_num(double d) {
  char *b = (char *)w_alloc_a(64);
  if (d != d) { strcpy(b, "NaN"); return b; }
  if (d == INFINITY) { strcpy(b, "Infinity"); return b; }
  if (d == -INFINITY) { strcpy(b, "-Infinity"); return b; }
  if (d == 0) { strcpy(b, "0"); return b; }
  double a = fabs(d);
  if (a >= 1e21 || a < 1e-6) {
    for (int p = 1; p <= 17; p++) { snprintf(b, 64, "%.*e", p - 1, d); if (strtod(b, NULL) == d) break; }
    char *e = strchr(b, 'e');
    if (e) { char *q = e + 2; char *z = q; while (*z == '0' && z[1]) z++; if (z != q) memmove(q, z, strlen(z) + 1); }
    return b;
  }
  if (d == floor(d)) { snprintf(b, 64, "%.0f", d); return b; }
  for (int p = 1; p <= 30; p++) { snprintf(b, 64, "%.*f", p, d); if (strtod(b, NULL) == d) break; }
  return b;
}
static const char *w_cat(int n, ...) {
  va_list ap; size_t tot = 0;
  va_start(ap, n);
  for (int i = 0; i < n; i++) tot += strlen(va_arg(ap, const char *));
  va_end(ap);
  char *r = (char *)w_alloc_a(tot + 1), *q = r;
  va_start(ap, n);
  for (int i = 0; i < n; i++) { const char *s = va_arg(ap, const char *); size_t l = strlen(s); memcpy(q, s, l); q += l; }
  va_end(ap);
  *q = 0;
  return r;
}
static const char *w_q(const char *s) { return w_cat(3, "\"", s, "\""); }

static double w_div(double a, double b, int ln) { if (b == 0) { W_AT(ln); w_fail("divide by zero"); } return a / b; }
static int64_t w_modi(int64_t a, int64_t b, int ln) { if (b == 0) { W_AT(ln); w_fail("divide by zero"); } return ((a % b) + b) % b; }
static double w_modn(double a, double b, int ln) { if (b == 0) { W_AT(ln); w_fail("divide by zero"); } return fmod(fmod(a, b) + b, b); }
static int64_t w_absi(int64_t x) { return x < 0 ? -x : x; }
static int64_t w_mini(int64_t a, int64_t b) { return b < a ? b : a; }
static int64_t w_maxi(int64_t a, int64_t b) { return b > a ? b : a; }
static double w_minn(double a, double b) { return b < a ? b : a; }
static double w_maxn(double a, double b) { return b > a ? b : a; }
static double w_round(double x) { return floor(x + 0.5); }
#ifdef W_ARDUINO
static double w_time(void) { return millis() / 1000.0; }
#else
static double w_time(void) { struct timespec ts; clock_gettime(CLOCK_REALTIME, &ts); return (double)ts.tv_sec + (double)ts.tv_nsec / 1e9; }
#endif

static int64_t w_int_text(const char *s, int ln) {
  W_AT(ln);
  const char *p = s;
  while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++;
  const char *st = p;
  if (*p == '-' || *p == '+') p++;
  if (*p < '0' || *p > '9') w_fail(w_cat(3, "invalid number '", s, "'"));
  while (*p >= '0' && *p <= '9') p++;
  const char *en = p;
  while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++;
  if (*p) w_fail(w_cat(3, "invalid number '", s, "'"));
  (void)en;
  return (int64_t)strtoll(st, NULL, 10);
}
static double w_num_text(const char *s, int ln) {
  W_AT(ln);
  const char *p = s;
  while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++;
  if (!*p) return 0;
  char *end;
  double d = strtod(p, &end);
  while (*end == ' ' || *end == '\t' || *end == '\n' || *end == '\r') end++;
  if (end == p || *end) w_fail(w_cat(3, "invalid number '", s, "'"));
  return d;
}
#ifdef W_ARDUINO
static const char *w_input(const char *prompt) { W_OUT(prompt); return ""; }
#else
static const char *w_input(const char *prompt) {
  fputs(prompt, stdout); fflush(stdout);
  char *line = NULL; size_t cap = 0;
  ssize_t n = getline(&line, &cap, stdin);
  if (n < 0) return "";
  while (n > 0 && (line[n - 1] == '\n' || line[n - 1] == '\r')) line[--n] = 0;
  return line;
}
#endif

#define WLIST(N, T, SHOW, DALLOC) \
  typedef struct { T *d; int64_t len, cap; } WList_##N; \
  static WList_##N *wl_##N##_new(int64_t n, T *init) { \
    WList_##N *l = (WList_##N *)w_alloc(sizeof *l); \
    l->cap = n < 4 ? 4 : n; l->len = n; \
    l->d = (T *)DALLOC(sizeof(T) * (size_t)l->cap); \
    if (n) memcpy(l->d, init, sizeof(T) * (size_t)n); \
    return l; } \
  static WList_##N *wl_##N##_push(WList_##N *l, T v) { \
    if (l->len == l->cap) { l->cap *= 2; l->d = (T *)W_REALLOC(l->d, sizeof(T) * (size_t)l->cap); if (!l->d) w_fail("out of memory"); } \
    l->d[l->len++] = v; return l; } \
  static int64_t wl_##N##_ix(WList_##N *l, int64_t i, int ln) { \
    int64_t k = i < 0 ? l->len + i : i; \
    if (k < 0 || k >= l->len) { W_AT(ln); w_fail(w_cat(3, "index ", w_s_int(i), " not found")); } \
    return k; } \
  static T wl_##N##_get(WList_##N *l, int64_t i, int ln) { return l->d[wl_##N##_ix(l, i, ln)]; } \
  static void wl_##N##_set(WList_##N *l, int64_t i, T v, int ln) { l->d[wl_##N##_ix(l, i, ln)] = v; } \
  static const char *wl_##N##_show(WList_##N *l) { \
    const char *r = "["; \
    for (int64_t i = 0; i < l->len; i++) r = w_cat(3, r, i ? ", " : "", SHOW(l->d[i])); \
    return w_cat(2, r, "]"); }
WLIST(int, int64_t, w_s_int, w_alloc_a)
WLIST(num, double, w_s_num, w_alloc_a)
WLIST(bool, bool, w_s_bool, w_alloc_a)
WLIST(text, const char *, w_q, w_alloc)
// ค่าที่เป็นฟังก์ชัน (lambda / fn): ตัวฟังก์ชัน + ตัวแปรที่จับไว้ (env)
typedef struct { void *f; void *e; } WFn;
static const char *w_s_fn(WFn f) { (void)f; return "<fn lambda>"; }
// map ของ World (key เป็น Text, เรียงตามลำดับที่ใส่)
#define WMAP(N, T, SHOW, LK) \
  typedef struct { const char **k; T *v; int64_t len, cap; } WMap_##N; \
  static WMap_##N *wm_##N##_new(void) { \
    WMap_##N *m = (WMap_##N *)w_alloc(sizeof *m); m->len = 0; m->cap = 4; \
    m->k = (const char **)w_alloc(sizeof(const char *) * 4); m->v = (T *)w_alloc(sizeof(T) * 4); return m; } \
  static int64_t wm_##N##_find(WMap_##N *m, const char *k) { \
    for (int64_t i = 0; i < m->len; i++) if (strcmp(m->k[i], k) == 0) return i; return -1; } \
  static WMap_##N *wm_##N##_set(WMap_##N *m, const char *k, T v) { \
    int64_t i = wm_##N##_find(m, k); if (i >= 0) { m->v[i] = v; return m; } \
    if (m->len == m->cap) { m->cap *= 2; m->k = (const char **)W_REALLOC(m->k, sizeof(const char *) * (size_t)m->cap); \
      m->v = (T *)W_REALLOC(m->v, sizeof(T) * (size_t)m->cap); } \
    m->k[m->len] = k; m->v[m->len++] = v; return m; } \
  static T wm_##N##_get(WMap_##N *m, const char *k, int ln) { \
    int64_t i = wm_##N##_find(m, k); if (i < 0) { W_AT(ln); w_fail(w_cat(3, "index ", w_q(k), " not found")); } return m->v[i]; } \
  static WList_text *wm_##N##_keys(WMap_##N *m) { WList_text *l = wl_text_new(0, NULL); for (int64_t i = 0; i < m->len; i++) wl_text_push(l, m->k[i]); return l; } \
  static WList_##LK *wm_##N##_values(WMap_##N *m) { WList_##LK *l = wl_##LK##_new(0, NULL); for (int64_t i = 0; i < m->len; i++) wl_##LK##_push(l, m->v[i]); return l; } \
  static const char *wm_##N##_show(WMap_##N *m) { \
    const char *r = "{"; \
    for (int64_t i = 0; i < m->len; i++) r = w_cat(5, r, i ? ", " : "", m->k[i], ": ", SHOW(m->v[i])); \
    return w_cat(2, r, "}"); }
static int cmp_int(const void *a, const void *b) { int64_t x = *(const int64_t *)a, y = *(const int64_t *)b; return x < y ? -1 : x > y; }
static int cmp_num(const void *a, const void *b) { double x = *(const double *)a, y = *(const double *)b; return x < y ? -1 : x > y; }
static int cmp_text(const void *a, const void *b) { return strcmp(*(const char *const *)a, *(const char *const *)b); }
static int64_t wl_int_sum(WList_int *l) { int64_t s = 0; for (int64_t i = 0; i < l->len; i++) s += l->d[i]; return s; }
static double wl_num_sum(WList_num *l) { double s = 0; for (int64_t i = 0; i < l->len; i++) s += l->d[i]; return s; }
`;

// ชนิดใน native: 'int' 'num' 'bool' 'text' 'void' 'ptr' หรือ {k:'list',of} {k:'map',of} {k:'struct',name,cname,fields} {k:'fn',params,ret}
const isObj = (t) => t !== null && typeof t === 'object';
const isList = (t) => isObj(t) && t.k === 'list';
const isMapT = (t) => isObj(t) && t.k === 'map';
const isStruct = (t) => isObj(t) && t.k === 'struct';
const isFn = (t) => isObj(t) && t.k === 'fn';
const tkey = (t) => (!isObj(t) ? t : t.k === 'list' ? 'l_' + tkey(t.of) : t.k === 'map' ? 'm_' + tkey(t.of) : t.k === 'struct' ? 's_' + t.cname : 'f');
const tname = (t) => (isList(t) ? `[${tname(t.of)}]` : isMapT(t) ? `{${tname(t.of)}}` : isStruct(t) ? t.name : isFn(t) ? 'Fn'
  : ({ int: 'Int', num: 'Num', bool: 'Bool', text: 'Text', void: 'nothing', ptr: 'Ptr' })[t]);
const ctype = (t) => (isList(t) ? `WList_${tkey(t.of)}*` : isMapT(t) ? `WMap_${tkey(t.of)}*` : isStruct(t) ? `W_S_${t.cname}*` : isFn(t) ? 'WFn'
  : ({ int: 'int64_t', num: 'double', bool: 'bool', text: 'const char*', void: 'void', ptr: 'void*' })[t]);
const sameT = (a, b) => tkey(a) === tkey(b) && (!isFn(a) || (tkey(a.ret) === tkey(b.ret) && a.params.length === b.params.length && a.params.every((p, i) => tkey(p) === tkey(b.params[i]))));
const SCALAR_LISTS = new Set(['int', 'num', 'bool', 'text']);
// ชื่อตัวแปรทั้งหมดที่ถูกอ้างใน node (ใช้หาตัวแปรที่ lambda จับไว้)
function namesIn(x, out) {
  if (Array.isArray(x)) { for (const y of x) namesIn(y, out); return out; }
  if (!x || typeof x !== 'object') return out;
  if (x.t === 'var') out.add(x.name);
  if (x.t === 'assign' && x.target && x.target.t === 'var') out.add(x.target.name);
  for (const k of Object.keys(x)) if (k !== 'p' && k !== 'np') namesIn(x[k], out);
  return out;
}
// ชื่อที่ถูกใช้ภายใน lambda ที่ซ้อนอยู่ใน body (ตัวแปรพวกนี้ต้องอยู่บน heap เพื่อให้ lambda แชร์ค่าเดียวกันได้)
function capturedIn(body) {
  const out = new Set();
  const walk = (x) => {
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (!x || typeof x !== 'object') return;
    if (x.t === 'lam') { namesIn(x.body, out); return; }
    for (const k of Object.keys(x)) if (k !== 'p' && k !== 'np') walk(x[k]);
  };
  walk(body);
  return out;
}
const mangle = (n) => 'w_' + [...n].map((ch) => (/[A-Za-z0-9_]/.test(ch) ? ch : '_u' + ch.codePointAt(0).toString(16) + '_')).join('');
const indent = (s) => s.split('\n').map((l) => (l ? '  ' + l : l)).join('\n');

function cstr(s) {
  let o = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === '\\') o += '\\\\';
    else if (ch === '"') o += '\\"';
    else if (ch === '\n') o += '\\n';
    else if (ch === '\t') o += '\\t';
    else if (ch === '\r') o += '\\r';
    else if (ch === '?') o += '\\?';
    else if (c < 32 || c === 127) o += '\\' + c.toString(8).padStart(3, '0');
    else o += ch;
  }
  return o + '"';
}
const flt = (v) => { let s = String(v); if (!/[.eE]/.test(s)) s += '.0'; return s; };

const MATH1 = { sqrt: 'sqrt', floor: 'floor', ceil: 'ceil', abs: 'fabs', round: 'w_round', sin: 'sin', cos: 'cos', tan: 'tan', log: 'log' };
const JS_HINT = 'use the JS target for this program instead: node world.js file.w';

// ข้อความบอกตำแหน่งแบบเดียวกับ JS target (สร้างตอน compile แล้วฝังเป็น string ใน C)
const dispW = (x) => { let w = 0; for (const ch of x) if (!/\p{M}/u.test(ch)) w++; return w; };
function locText(file, src, l) {
  const code = (src.split('\n')[l - 1] || '').replace(/\t/g, ' ').replace(/\r$/, '');
  const num = String(l), pad = ' '.repeat(num.length);
  const lead = code.length - code.trimStart().length;
  return `  --> ${file}:${l}\n${pad} |\n${num} | ${code}\n${pad} | ${' '.repeat(dispW(code.slice(0, lead)))}${'^'.repeat(Math.max(1, dispW(code.trim())))}\n`;
}
// ฟังก์ชันที่ header ใน prelude ประกาศไว้แล้ว (ไม่ต้องประกาศซ้ำ)
const PRE_DECLARED = new Set(('sqrt floor ceil fabs round sin cos tan log pow exp atan atan2 asin acos log10 log2 fmod hypot cbrt ' +
  'strlen strcmp strncmp strcpy strcat strstr strchr atoi atol atof abs labs rand srand malloc free realloc calloc puts printf getenv system time clock exit ' +
  'usleep sleep getpid').split(' '));
// เมธอดของ Text ใน native (upper/lower ได้เฉพาะ A-Z, a-z)
const TEXT_EXTRA = String.raw`
static const char *w_case(const char *s, int up) { size_t n = strlen(s); char *r = (char *)w_alloc_a(n + 1); for (size_t i = 0; i <= n; i++) { char c = s[i]; r[i] = up ? (c >= 'a' && c <= 'z' ? c - 32 : c) : (c >= 'A' && c <= 'Z' ? c + 32 : c); } return r; }
static const char *w_trim(const char *s) { while (*s && isspace((unsigned char)*s)) s++; size_t n = strlen(s); while (n && isspace((unsigned char)s[n - 1])) n--; char *r = (char *)w_alloc_a(n + 1); memcpy(r, s, n); r[n] = 0; return r; }
static WList_text *w_split(const char *s, const char *sep) {
  WList_text *l = wl_text_new(0, NULL); size_t k = strlen(sep);
  if (!k) { for (; *s; s++) { char *c = (char *)w_alloc_a(2); c[0] = *s; c[1] = 0; wl_text_push(l, c); } return l; }
  for (;;) { const char *p = strstr(s, sep); size_t n = p ? (size_t)(p - s) : strlen(s); char *c = (char *)w_alloc_a(n + 1); memcpy(c, s, n); c[n] = 0; wl_text_push(l, c); if (!p) break; s = p + k; }
  return l; }
`;
module.exports = function compileToC(ast, WorldError, info) {
  info = info || {};
  const ARDUINO = info.target === 'arduino';
  class NG {
    constructor() {
      this.fns = new Map();
      this.globals = new Map();
      this.modules = new Set();
      this.globalDecls = [];
      this.protos = [];
      this.fnDefs = [];
      this.scopes = [];
      this.cur = null;
      this.tc = 0;
      this.uc = 0;
      this.structs = new Map();
      this.inst = new Set();
      this.typeDecls = [];
      this.structDefs = [];
      this.thunks = new Map();
      this.boxed = new Set();
    }
    // ---------- สร้างชนิดของ C ตามที่ใช้จริง (list ของ struct, map, list ซ้อน list ...)
    showFn(t) {
      if (isList(t)) { this.ensure(t); return `wl_${tkey(t.of)}_show`; }
      if (isMapT(t)) { this.ensure(t); return `wm_${tkey(t.of)}_show`; }
      if (isStruct(t)) return `ws_${t.cname}_show`;
      if (isFn(t)) return 'w_s_fn';
      return ({ int: 'w_s_int', num: 'w_s_num', bool: 'w_s_bool', text: 'w_q' })[t];
    }
    ensure(t) {
      if (isList(t)) {
        if (isObj(t.of)) this.ensure(t.of);
        const k = tkey(t.of);
        if (SCALAR_LISTS.has(k) || this.inst.has('l:' + k)) return;
        this.inst.add('l:' + k);
        this.typeDecls.push(`WLIST(${k}, ${ctype(t.of)}, ${this.showFn(t.of)}, w_alloc)`);
      } else if (isMapT(t)) {
        if (isObj(t.of)) this.ensure(t.of);
        this.ensure({ k: 'list', of: t.of });
        const k = tkey(t.of);
        if (this.inst.has('m:' + k)) return;
        this.inst.add('m:' + k);
        this.typeDecls.push(`WMAP(${k}, ${ctype(t.of)}, ${this.showFn(t.of)}, ${k})`);
      }
    }
    // type User { name: Text, age: Int }  ->  struct ของ C
    declStruct(s) {
      if (this.structs.has(s.name)) throw this.err(`type '${s.name}' is already defined`, s.np);
      this.structs.set(s.name, { k: 'struct', name: s.name, cname: mangle(s.name).slice(2), fields: null, node: s });
    }
    defineStruct(st) {
      const s = st.node;
      st.fields = s.fields.map((f) => ({ name: f.name, c: mangle(f.name), t: this.typeOf(f.ann, false) }));
      for (const f of st.fields) if (isObj(f.t)) this.ensure(f.t);
      const S = `W_S_${st.cname}`;
      this.structFwd = (this.structFwd || []).concat([`typedef struct ${S} ${S};`, `static const char *ws_${st.cname}_show(${S} *p);`]);
      const ps = st.fields.map((f) => `${ctype(f.t)} ${f.c}`).join(', ') || 'void';
      const show = st.fields.map((f, i) => `"${i ? ', ' : ''}${f.name}: ", ${this.showFn(f.t)}(p->${f.c})`).join(', ');
      this.structDefs.push(`struct ${S} { ${st.fields.map((f) => `${ctype(f.t)} ${f.c};`).join(' ') || 'char _empty;'} };
static ${S} *ws_${st.cname}_new(${ps}) { ${S} *p = (${S} *)w_alloc(sizeof *p); ${st.fields.map((f) => `p->${f.c} = ${f.c};`).join(' ')} return p; }
static const char *ws_${st.cname}_show(${S} *p) { return w_cat(${2 + st.fields.length * 2}, "${st.name}(", ${show ? show + ', ' : ''}")"); }`);
    }
    err(msg, p, help) { return new WorldError(msg, p, help); }
    unsupported(node, what) { throw this.err(`the native compiler doesn't support ${what} yet`, node && node.p, JS_HINT); }
    needValue(v, node) { if (v.t === 'void') throw this.err('this has no value', node.p, 'it is a call to a function that returns nothing'); }

    // ---------- types
    typeOf(a, allowVoid) {
      if (a.t === 'opt') this.unsupported(a, 'optional types (T?)');
      if (a.t === 'list') {
        const t = { k: 'list', of: this.typeOf(a.of, false) };
        this.ensure(t);
        return t;
      }
      if (a.t === 'mapT') {
        const t = { k: 'map', of: this.typeOf(a.of, false) };
        this.ensure(t);
        return t;
      }
      if (this.structs.has(a.name)) return this.structs.get(a.name);
      if (a.name === 'Map') throw this.err('the native compiler needs the value type of a map', a.p, 'write {Int} for a map of Int, {Text} for a map of Text ...');
      if (a.name === 'Fn') throw this.err("the native compiler can't take a function parameter typed just 'Fn' yet", a.p, 'call the lambda where it is made, or use list.map / list.filter');
      switch (a.name) {
        case 'Int': return 'int';
        case 'Num': return 'num';
        case 'Bool': return 'bool';
        case 'Text': return 'text';
        case 'Nil': if (allowVoid) return 'void'; break;
        default:
      }
      return this.unsupported(a, `the type '${a.name}'`);
    }
    hint(from, to) {
      if (to === 'int' && from === 'num') return 'use int(x) to drop the decimals (x / y is always Num)';
      if ((to === 'int' || to === 'num') && from === 'text') return `use ${to === 'int' ? 'int' : 'num'}("...") to convert`;
      if (to === 'text' && (from === 'int' || from === 'num' || from === 'bool')) return 'use str(x) to convert to text';
      return null;
    }
    coerce(v, to, p, msg) {
      this.needValue(v, { p });
      if (sameT(v.t, to)) return v.c;
      if (v.t === 'int' && to === 'num') return `((double)(${v.c}))`;
      throw this.err(msg || `expected ${tname(to)} but this is ${tname(v.t)}`, p, this.hint(v.t, to));
    }

    // ---------- scopes / names
    find(name) {
      for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name);
      return this.globals.get(name) || null;
    }
    hasName(name) { return this.fns.has(name) || this.globals.has(name) || this.scopes.some((s) => s.has(name)); }
    uniq(name) { return this.hasName(name) ? `${mangle(name)}_${++this.uc}` : mangle(name); }
    tmp() { return `_t${++this.tc}`; }
    block(stmts) {
      this.scopes.push(new Map());
      const out = stmts.map((s) => this.stmt(s, false)).join('\n');
      this.scopes.pop();
      return out;
    }

    // C ไม่รับประกันลำดับการประเมิน argument -> ถ้ามี side effect ให้เก็บค่าลงตัวแปรชั่วคราวตามลำดับซ้ายไปขวา
    ordered(items, build) {
      const dyn = items.filter((x) => !x.lit);
      if (!items.some((x) => x.imp) || dyn.length < 2) return build(items.map((x) => x.c));
      const names = items.map(() => this.tmp());
      const decl = items.map((x, i) => `${ctype(x.t)} ${names[i]} = ${x.c};`).join(' ');
      return `({ ${decl} ${build(names)}; })`;
    }
    truthy(v) {
      if (isStruct(v.t) || isFn(v.t)) return `((void)(${v.c}), true)`;
      switch (isList(v.t) || isMapT(v.t) ? 'list' : v.t) {
        case 'bool': return v.c;
        case 'int': case 'num': return `((${v.c}) != 0)`;
        case 'text': return `(*(${v.c}) != 0)`;
        default: return `((${v.c})->len > 0)`;
      }
    }
    conv(v) {
      if (v.t === 'text') return v.c;
      return `${this.showFn(v.t)}(${v.c})`;
    }
    // ประกาศตัวแปร local (ถ้า lambda จับตัวแปรนี้ไว้ ให้เก็บบน heap แล้วอ้างผ่าน pointer)
    declLocal(name, t, val) {
      const c = this.uniq(name);
      const sc = this.scopes[this.scopes.length - 1];
      if (this.boxed.has(name)) {
        sc.set(name, { t, c: `(*${c})`, box: c });
        return `${ctype(t)} *${c} = (${ctype(t)} *)w_alloc(sizeof(${ctype(t)})); *${c} = ${val};`;
      }
      sc.set(name, { t, c });
      return `${ctype(t)} ${c} = ${val};`;
    }

    // ---------- functions
    // extern fn cos(x: Num): Num   /   extern "sqlite3" fn sqlite3_libversion(): Text
    declExtern(s) {
      const C = { Int: ['int', 'int64_t'], CInt: ['int', 'int'], Num: ['num', 'double'], F32: ['num', 'float'], Text: ['text', 'const char*'], Bool: ['bool', 'bool'], Ptr: ['ptr', 'void*'] };
      const one = (a, allowVoid) => {
        if (a.t === 'name' && Object.prototype.hasOwnProperty.call(C, a.name)) return C[a.name];
        if (allowVoid && a.t === 'name' && a.name === 'Nil') return ['void', 'void'];
        throw this.err(`extern functions can use Int, CInt, Num, F32, Text, Bool, Ptr${allowVoid ? ' (or Nil for no result)' : ''}`, a.p);
      };
      const params = s.params.map((p) => {
        if (!p.ann) throw this.err('extern functions need a type for every parameter', p.p, `example: extern fn ${s.name}(${p.name}: Num): Num`);
        const [t, ct] = one(p.ann, false);
        return { name: p.name, t, ct };
      });
      const [rt, rct] = s.ret ? one(s.ret, true) : ['void', 'void'];
      if (this.fns.has(s.name) || this.externs.has(s.name)) throw this.err(`'${s.name}' is defined twice`, s.np);
      this.externs.set(s.name, { name: s.name, params, rt, rct });
      if (s.lib) this.libs.add(s.lib);
      // ประกาศ prototype ไว้เฉยๆ ถ้าฟังก์ชันนี้มีใน header ที่ include ไว้แล้ว type ต้องตรงกัน
      if (!PRE_DECLARED.has(s.name)) this.protos.push(`${rct} ${s.name}(${params.map((p) => p.ct).join(', ') || 'void'});`);
    }
    callExtern(e, x) {
      this.arity(e, x.params.length, x.params.length, x.name);
      const items = e.args.map((a, i) => {
        const v = this.expr(a, x.params[i].t);
        const c = this.coerce(v, x.params[i].t, a.p, `argument ${i + 1} ('${x.params[i].name}') of ${x.name}() should be ${tname(x.params[i].t)} but this is ${tname(v.t)}`);
        return { c: `(${x.params[i].ct})(${c})`, t: x.params[i].t, imp: v.imp, lit: v.lit };
      });
      const call = this.ordered(items, (cs) => `${x.name}(${cs.join(', ')})`);
      const c = x.rct === 'int' || x.rct === 'float' ? `((${ctype(x.rt)})${call})` : x.rct === 'bool' ? `(!!${call})` : x.rct === 'const char*' ? `({ const char *$s = ${call}; $s ? $s : ""; })` : call;
      return { t: x.rt, imp: true, c };
    }
    declFn(s) {
      if (s.async) this.unsupported(s, 'async fn');
      if (this.fns.has(s.name)) throw this.err(`'${s.name}' is defined twice`, s.np, 'the native compiler needs unique function names');
      const params = s.params.map((p) => {
        if (!p.ann) throw this.err('native functions need a type for every parameter', p.p, `example: fn ${s.name}(${p.name}: Int)`);
        return { name: p.name, t: this.typeOf(p.ann, false) };
      });
      this.fns.set(s.name, { node: s, name: s.name, c: mangle(s.name), params, ret: s.ret ? this.typeOf(s.ret, true) : undefined });
    }
    hasValueReturn(stmts) {
      return stmts.some((s) => (s.t === 'return' && s.e) ||
        (s.t === 'if' && (this.hasValueReturn(s.then) || (s.else && this.hasValueReturn(s.else)))) ||
        ((s.t === 'while' || s.t === 'for') && this.hasValueReturn(s.body)));
    }
    withFn(info, f) {
      const saved = [this.cur, this.scopes, this.boxed, this.prologue];
      const sc = new Map();
      this.scopes = [sc];
      this.cur = { ret: info.ret, name: info.name };
      this.boxed = capturedIn(info.node.body);
      this.prologue = '';
      info.params.forEach((p, i) => {
        const pn = this.paramName(info, i);
        if (this.boxed.has(p.name)) {
          sc.set(p.name, { t: p.t, c: `(*${pn}_b)`, box: `${pn}_b` });
          this.prologue += `${ctype(p.t)} *${pn}_b = (${ctype(p.t)} *)w_alloc(sizeof(${ctype(p.t)})); *${pn}_b = ${pn};\n`;
        } else sc.set(p.name, { t: p.t, c: pn });
      });
      try { const r = f(); return r; } finally { const pro = this.prologue; [this.cur, this.scopes, this.boxed, this.prologue] = saved; this.lastPrologue = pro; }
    }
    paramName(info, i) {
      const n = info.params[i].name;
      return this.fns.has(n) || this.globals.has(n) ? `${mangle(n)}_p` : mangle(n);
    }
    retOf(info) {
      if (info.ret !== undefined) {
        if (info.ret === 'pending') throw this.err(`'${info.name}' calls itself, so it needs a return type`, info.node.np, `write: fn ${info.name}(...): Int`);
        return info.ret;
      }
      const body = info.node.body;
      if (body.length === 1 && body[0].arrow) {
        info.ret = 'pending';
        const t = this.withFn(info, () => this.expr(body[0].e).t);
        info.ret = t;
        return t;
      }
      if (this.hasValueReturn(body)) { // ไม่ได้ใส่ type: ดูจาก return ตัวแรก
        info.ret = 'pending';
        const saved = [this.fnDefs.length, this.protos.length, this.tc];
        const t = this.withFn(info, () => { this.cur.infer = true; this.cur.ret = undefined; info.node.body.map((s) => this.stmt(s, false)); return this.cur.ret; });
        this.fnDefs.length = saved[0]; this.protos.length = saved[1];
        info.ret = t || 'void';
        return info.ret;
      }
      info.ret = 'void';
      return 'void';
    }
    genFn(info) {
      const ret = this.retOf(info);
      info.ret = ret;
      const ps = info.params.map((p, i) => `${ctype(p.t)} ${this.paramName(info, i)}`).join(', ') || 'void';
      const sig = `static ${ctype(ret)} ${info.c}(${ps})`;
      this.protos.push(`${sig};`);
      const body = this.withFn(info, () => { const b = info.node.body.map((s) => this.stmt(s, false)).join('\n'); return this.prologue + b; });
      if (ret !== 'void') this.usedLines.add(info.node.p.l);
      const tail = ret === 'void' ? '' : `\n  W_AT(${info.node.p.l}); w_fail(${cstr(`${info.name}() ended without returning a value`)});`;
      this.fnDefs.push(`${sig} {\n${indent(body)}${tail}\n}`);
    }

    // ---------- statements
    stmt(s, top) {
      if (s.p) { this.ln = s.p.l; this.usedLines.add(s.p.l); }
      switch (s.t) {
        case 'use':
          if (!top) this.unsupported(s, "'use' inside a block");
          if (s.mod) this.unsupported(s, s.mod.startsWith('py.') ? 'Python libraries (use py.*)' : `'use ${s.mod}'`);
          if (s.name === 'board' && !ARDUINO) throw this.err("'use board' is for microcontrollers", s.p, 'build it with: node world.js arduino file.w');
          if (s.name !== 'math' && s.name !== 'time' && s.name !== 'board') this.unsupported(s, `libraries like '${s.name}' (only math, time${ARDUINO ? ', board' : ''})`);
          this.modules.add(s.name);
          return '';
        case 'let': return this.letStmt(s, top);
        case 'fn': return this.unsupported(s, 'functions declared inside blocks');
        case 'assign': return this.assignStmt(s);
        case 'expr': {
          if (s.e.t === 'match') return this.matchStmt(s.e);
          const v = this.expr(s.e);
          return v.t === 'void' ? `${v.c};` : `(void)(${v.c});`;
        }
        case 'if': {
          const c = this.cond(s.cond);
          let out = `if (${c}) {\n${indent(this.block(s.then))}\n}`;
          if (s.else) out += ` else {\n${indent(this.block(s.else))}\n}`;
          return out;
        }
        case 'while': return `while (${this.cond(s.cond)}) {\n${indent(this.block(s.body))}\n}`;
        case 'for': return this.forStmt(s);
        case 'type': return '';
        case 'return': return this.returnStmt(s);
        default: return this.unsupported(s, ({ import: 'import', try: 'try/catch', throw: 'throw' })[s.t] || `'${s.t}'`);
      }
    }
    cond(e) { const v = this.expr(e); this.needValue(v, e); return this.truthy(v); }

    letStmt(s, top) {
      const ann = s.ann ? this.typeOf(s.ann, false) : null;
      const v = this.expr(s.e, ann);
      this.needValue(v, s.e);
      const t = ann || v.t;
      const val = this.coerce(v, t, s.e.p, `'${s.name}' is declared ${tname(t)} but this is ${tname(v.t)}`);
      if (top) {
        const g = this.globals.get(s.name);
        if (this.fns.has(s.name)) throw this.err(`'${s.name}' is already a function`, s.np);
        if (g) {
          if (!sameT(g.t, t)) throw this.err(`'${s.name}' was ${tname(g.t)} and can't become ${tname(t)}`, s.e.p, 'the native compiler keeps one type per variable');
          return `${g.c} = ${val};`;
        }
        const c = mangle(s.name);
        this.globals.set(s.name, { t, c });
        this.globalDecls.push(`static ${ctype(t)} ${c};`);
        return `${c} = ${val};`;
      }
      const sc = this.scopes[this.scopes.length - 1];
      if (sc.has(s.name)) {
        const old = sc.get(s.name);
        if (!sameT(old.t, t)) throw this.err(`'${s.name}' was ${tname(old.t)} and can't become ${tname(t)}`, s.e.p, 'the native compiler keeps one type per variable');
        return `${old.c} = ${val};`;
      }
      return this.declLocal(s.name, t, val);
    }
    assignStmt(s) {
      const t = s.target;
      if (t.t === 'var') {
        const v = this.expr(s.e);
        const b = this.find(t.name);
        if (!b) throw this.err(`unknown name '${t.name}'`, t.p);
        return `${b.c} = ${this.coerce(v, b.t, s.e.p, `'${t.name}' is ${tname(b.t)} but this is ${tname(v.t)}`)};`;
      }
      if (t.t === 'index' && isMapT(this.peekType(t.o))) {
        const o = this.expr(t.o), k = this.expr(t.i);
        if (k.t !== 'text') throw this.err('a map key must be Text', t.i.p);
        const v = this.expr(s.e, o.t.of);
        const val = { c: this.coerce(v, o.t.of, s.e.p, `this map holds ${tname(o.t.of)} but this is ${tname(v.t)}`), t: o.t.of, imp: v.imp, lit: v.lit };
        return this.ordered([o, k, val], (cs) => `wm_${tkey(o.t.of)}_set(${cs.join(', ')})`) + ';';
      }
      if (t.t === 'attr') {
        const o = this.expr(t.o);
        if (isMapT(o.t)) {
          const v = this.expr(s.e, o.t.of);
          const val = { c: this.coerce(v, o.t.of, s.e.p, `this map holds ${tname(o.t.of)} but this is ${tname(v.t)}`), t: o.t.of, imp: v.imp, lit: v.lit };
          return this.ordered([o, val], (cs) => `wm_${tkey(o.t.of)}_set(${cs[0]}, ${cstr(t.name)}, ${cs[1]})`) + ';';
        }
        if (isStruct(o.t)) {
          const f = this.field(o.t, t);
          const v = this.expr(s.e, f.t);
          const val = { c: this.coerce(v, f.t, s.e.p, `${o.t.name}.${t.name} is ${tname(f.t)} but this is ${tname(v.t)}`), t: f.t, imp: v.imp, lit: v.lit };
          return this.ordered([o, val], (cs) => `(${cs[0]})->${f.c} = ${cs[1]}`) + ';';
        }
        return this.unsupported(t, `setting .${t.name} on ${tname(o.t)}`);
      }
      if (t.t === 'index') {
        const o = this.expr(t.o);
        if (!isList(o.t)) this.unsupported(t, 'assigning into this');
        const i = this.expr(t.i);
        if (i.t !== 'int') throw this.err('a list index must be an Int', t.i.p);
        const v = this.expr(s.e, o.t.of);
        const items = [o, i, { c: this.coerce(v, o.t.of, s.e.p, `this list holds ${tname(o.t.of)} but this is ${tname(v.t)}`), t: o.t.of, imp: v.imp, lit: v.lit }];
        return this.ordered(items, (cs) => `wl_${tkey(o.t.of)}_set(${cs.join(', ')}, ${this.ln})`) + ';';
      }
      return this.unsupported(t, 'this assignment');
    }
    forStmt(s) {
      const id = ++this.tc;
      if (s.iter.t === 'range') {
        const a = this.expr(s.iter.a), b = this.expr(s.iter.b);
        if (a.t !== 'int') throw this.err(`range bounds must be Int, but this is ${tname(a.t)}`, s.iter.a.p, this.hint(a.t, 'int'));
        if (b.t !== 'int') throw this.err(`range bounds must be Int, but this is ${tname(b.t)}`, s.iter.b.p, this.hint(b.t, 'int'));
        this.scopes.push(new Map());
        const decl = this.declLocal(s.name, 'int', `_c${id}`);
        const body = this.block(s.body);
        this.scopes.pop();
        return `{\n  int64_t _s${id} = ${a.c};\n  int64_t _e${id} = ${b.c};\n  for (int64_t _c${id} = _s${id}; _c${id} < _e${id}; _c${id}++) {\n    ${decl}\n${indent(indent(body))}\n  }\n}`;
      }
      const l = this.expr(s.iter);
      if (isMapT(l.t)) { // for k in map  -> key
        this.scopes.push(new Map());
        const decl = this.declLocal(s.name, 'text', `_l${id}->k[_i${id}]`);
        const body = this.block(s.body);
        this.scopes.pop();
        return `{\n  ${ctype(l.t)} _l${id} = ${l.c};\n  for (int64_t _i${id} = 0; _i${id} < _l${id}->len; _i${id}++) {\n    ${decl}\n${indent(indent(body))}\n  }\n}`;
      }
      if (!isList(l.t)) this.unsupported(s.iter, `looping over ${tname(l.t)}`);
      this.scopes.push(new Map());
      const decl = this.declLocal(s.name, l.t.of, `_l${id}->d[_i${id}]`);
      const body = this.block(s.body);
      this.scopes.pop();
      return `{\n  ${ctype(l.t)} _l${id} = ${l.c};\n  for (int64_t _i${id} = 0; _i${id} < _l${id}->len; _i${id}++) {\n    ${decl}\n${indent(indent(body))}\n  }\n}`;
    }
    returnStmt(s) {
      const ctx = this.cur;
      if (!ctx) {
        if (s.e) this.unsupported(s, 'returning a value from the top level');
        return 'return 0;';
      }
      if (s.e === null) {
        if (ctx.infer && ctx.ret === undefined) ctx.ret = 'void';
        if (ctx.ret !== 'void') throw this.err(`${ctx.name}() must return ${tname(ctx.ret)}`, s.p);
        return 'return;';
      }
      const v = this.expr(s.e, ctx.ret === 'void' ? undefined : ctx.ret);
      if (v.t === 'void') {
        if (ctx.ret !== 'void' && ctx.ret !== undefined && ctx.ret !== 'pending') throw this.err(`${ctx.name}() must return ${tname(ctx.ret)}`, s.e.p);
        return `${v.c};\nreturn;`;
      }
      if (ctx.ret === 'void') throw this.err(`${ctx.name}() has no return type, but returns ${tname(v.t)}`, s.e.p, `add a return type: fn ${ctx.name}(...): ${tname(v.t)}`);
      if (ctx.infer && (ctx.ret === undefined || ctx.ret === 'pending')) { ctx.ret = v.t; return `return ${v.c};`; }
      if (ctx.ret === undefined || ctx.ret === 'pending') return `return ${v.c};`;
      return `return ${this.coerce(v, ctx.ret, s.e.p, `${ctx.name}() should return ${tname(ctx.ret)} but this is ${tname(v.t)}`)};`;
    }

    // ---------- expressions -> {c: โค้ด C, t: ชนิด, imp: มี side effect, lit: เป็นค่าคงที่}
    expr(e, hint) {
      switch (e.t) {
        case 'lit':
          if (e.v === null) return this.unsupported(e, 'nil');
          if (typeof e.v === 'boolean') return { c: e.v ? 'true' : 'false', t: 'bool', lit: true };
          if (typeof e.v === 'string') return { c: cstr(e.v), t: 'text', lit: true };
          if (e.float) return { c: flt(e.v), t: 'num', lit: true };
          if (!Number.isSafeInteger(e.v)) throw this.err('this number is too large for the native compiler', e.p);
          return { c: `INT64_C(${e.v})`, t: 'int', lit: true };
        case 'var': {
          const v = this.find(e.name);
          if (!v) {
            if (this.fns.has(e.name)) return this.fnValue(this.fns.get(e.name));
            throw this.err(`unknown name '${e.name}'`, e.p);
          }
          return { c: v.c, t: v.t };
        }
        case 'str': {
          const items = [];
          for (const p of e.parts) {
            if (typeof p === 'string') { if (p !== '') items.push({ c: cstr(p), t: 'text', lit: true }); continue; }
            const v = this.expr(p);
            this.needValue(v, p);
            items.push({ c: this.conv(v), t: 'text', imp: v.imp, lit: false });
          }
          if (!items.length) return { c: '""', t: 'text', lit: true };
          if (items.length === 1) return { ...items[0] };
          return { t: 'text', imp: items.some((i) => i.imp), c: this.ordered(items, (cs) => `w_cat(${cs.length}, ${cs.join(', ')})`) };
        }
        case 'list': {
          const hl = hint && isList(hint) ? hint : null;
          if (!e.items.length) {
            if (hl) { this.ensure(hl); return { c: `wl_${tkey(hl.of)}_new(0, NULL)`, t: hl, imp: true }; }
            throw this.err('an empty list needs a type', e.p, 'write: let xs: [Int] = []');
          }
          const vs = e.items.map((x) => this.expr(x, hl ? hl.of : undefined));
          vs.forEach((v, i) => this.needValue(v, e.items[i]));
          let el = hl ? hl.of : vs[0].t;
          if (!hl && vs.every((v) => v.t === 'int' || v.t === 'num') && vs.some((v) => v.t === 'num')) el = 'num';
          const lt = { k: 'list', of: el };
          this.ensure(lt);
          const items = vs.map((v, i) => ({ c: this.coerce(v, el, e.items[i].p, `all items in a list must be ${tname(el)}, but this is ${tname(v.t)}`), t: el, imp: v.imp, lit: v.lit }));
          return { t: lt, imp: items.some((i) => i.imp), c: this.ordered(items, (cs) => `({ ${ctype(el)} _a[] = {${cs.join(', ')}}; wl_${tkey(el)}_new(${cs.length}, _a); })`) };
        }
        case 'neg': {
          const v = this.expr(e.e);
          if (v.t !== 'int' && v.t !== 'num') throw this.err(`can't negate ${tname(v.t)}`, e.p);
          return { c: `(-(${v.c}))`, t: v.t, imp: v.imp };
        }
        case 'not': {
          const v = this.expr(e.e);
          this.needValue(v, e.e);
          return { c: `(!${this.truthy(v)})`, t: 'bool', imp: v.imp };
        }
        case 'and': case 'or': {
          const a = this.expr(e.a), b = this.expr(e.b);
          if (a.t !== 'bool' || b.t !== 'bool') throw this.err(`'${e.t}' needs Bool on both sides natively (got ${tname(a.t)} and ${tname(b.t)})`, e.p, 'use a comparison, e.g. x > 0 and y > 0');
          return { c: `(${a.c} ${e.t === 'and' ? '&&' : '||'} ${b.c})`, t: 'bool', imp: a.imp || b.imp };
        }
        case 'bin': return this.bin(e);
        case 'index': {
          const o = this.expr(e.o), i = this.expr(e.i);
          if (isMapT(o.t)) {
            if (i.t !== 'text') throw this.err('a map key must be Text', e.i.p);
            return { t: o.t.of, imp: o.imp || i.imp, c: this.ordered([o, i], (cs) => `wm_${tkey(o.t.of)}_get(${cs[0]}, ${cs[1]}, ${this.ln})`) };
          }
          if (!isList(o.t)) return this.unsupported(e, `indexing ${tname(o.t)}`);
          if (i.t !== 'int') throw this.err('a list index must be an Int', e.i.p);
          return { t: o.t.of, imp: o.imp || i.imp, c: this.ordered([o, i], (cs) => `wl_${tkey(o.t.of)}_get(${cs[0]}, ${cs[1]}, ${this.ln})`) };
        }
        case 'attr': {
          if (e.opt) return this.unsupported(e, "'?.'");
          if (e.o.t === 'var' && this.modules.has(e.o.name) && !this.find(e.o.name)) {
            if (e.o.name === 'math' && e.name === 'pi') return { c: 'M_PI', t: 'num', lit: true };
            if (e.o.name === 'math' && e.name === 'e') return { c: 'M_E', t: 'num', lit: true };
          }
          const o = this.expr(e.o);
          if (isStruct(o.t)) { const f = this.field(o.t, e); return { t: f.t, imp: o.imp, c: `(${o.c})->${f.c}` }; }
          if (isMapT(o.t)) return { t: o.t.of, imp: o.imp, c: `wm_${tkey(o.t.of)}_get(${o.c}, ${cstr(e.name)}, ${this.ln})` };
          return this.unsupported(e, `reading .${e.name} of ${tname(o.t)}`);
        }
        case 'call': return this.call(e);
        case 'range': return this.unsupported(e, 'ranges outside a for loop');
        case 'lam': return e.async ? this.unsupported(e, 'async lambdas') : this.lambda(e, hint);
        case 'await': return this.unsupported(e, 'await (async)');
        case 'nn': return this.unsupported(e, "'??'");
        case 'match': return this.matchExpr(e);
        case 'new': return this.unsupported(e, "'new' (JS objects)");
        case 'map': return this.mapLit(e, hint);
        default: return this.unsupported(e, `'${e.t}'`);
      }
    }

    bin(e) {
      const a = this.expr(e.a), b = this.expr(e.b), op = e.op;
      this.needValue(a, e.a);
      this.needValue(b, e.b);
      const num = (v) => v.t === 'int' || v.t === 'num';
      const both = num(a) && num(b);
      const imp = a.imp || b.imp;
      const ci = (v, t) => ({ ...v, c: this.coerce(v, t, e.p), t });
      const mk = (t, build, x = a, y = b) => ({ t, imp, c: this.ordered([x, y], (cs) => build(cs[0], cs[1])) });
      const bad = (what, help) => { throw this.err(what, e.p, help); };
      switch (op) {
        case '+':
          if (a.t === 'text' || b.t === 'text') {
            const x = { c: this.conv(a), t: 'text', imp: a.imp, lit: a.lit }, y = { c: this.conv(b), t: 'text', imp: b.imp, lit: b.lit };
            return mk('text', (p, q) => `w_cat(2, ${p}, ${q})`, x, y);
          }
          if (!both) return bad(`can't add ${tname(a.t)} and ${tname(b.t)}`);
          if (a.t === 'int' && b.t === 'int') return mk('int', (p, q) => `(${p} + ${q})`);
          return mk('num', (p, q) => `(${p} + ${q})`, ci(a, 'num'), ci(b, 'num'));
        case '-': case '*':
          if (!both) return bad(`can't use '${op}' with ${tname(a.t)} and ${tname(b.t)}`);
          if (a.t === 'int' && b.t === 'int') return mk('int', (p, q) => `(${p} ${op} ${q})`);
          return mk('num', (p, q) => `(${p} ${op} ${q})`, ci(a, 'num'), ci(b, 'num'));
        case '/':
          if (!both) return bad(`can't divide ${tname(a.t)} by ${tname(b.t)}`);
          return mk('num', (p, q) => `w_div(${p}, ${q}, ${this.ln})`, ci(a, 'num'), ci(b, 'num'));
        case '%':
          if (!both) return bad(`can't use '%' with ${tname(a.t)} and ${tname(b.t)}`);
          if (a.t === 'int' && b.t === 'int') return mk('int', (p, q) => `w_modi(${p}, ${q}, ${this.ln})`);
          return mk('num', (p, q) => `w_modn(${p}, ${q}, ${this.ln})`, ci(a, 'num'), ci(b, 'num'));
        case '<': case '>': case '<=': case '>=':
          if (both) return a.t === b.t ? mk('bool', (p, q) => `(${p} ${op} ${q})`) : mk('bool', (p, q) => `(${p} ${op} ${q})`, ci(a, 'num'), ci(b, 'num'));
          if (a.t === 'text' && b.t === 'text') return mk('bool', (p, q) => `(strcmp(${p}, ${q}) ${op} 0)`);
          return bad(`can't compare ${tname(a.t)} with ${tname(b.t)} using '${op}'`);
        default: { // == !=
          const c = op === '==' ? '==' : '!=';
          if (both) return a.t === b.t ? mk('bool', (p, q) => `(${p} ${c} ${q})`) : mk('bool', (p, q) => `(${p} ${c} ${q})`, ci(a, 'num'), ci(b, 'num'));
          if (a.t === 'text' && b.t === 'text') return mk('bool', (p, q) => `(strcmp(${p}, ${q}) ${c} 0)`);
          if (a.t === 'bool' && b.t === 'bool') return mk('bool', (p, q) => `(${p} ${c} ${q})`);
          if (isList(a.t) || isList(b.t)) return this.unsupported(e, 'comparing lists');
          return bad(`can't compare ${tname(a.t)} with ${tname(b.t)}`);
        }
      }
    }

    arity(e, min, max, name) {
      const n = e.args.length;
      if (n < min || n > max) {
        const want = min === max ? String(min) : `${min} to ${max === Infinity ? 'many' : max}`;
        throw this.err(`${name}() takes ${want} argument${want === '1' ? '' : 's'} but ${n} ${n === 1 ? 'was' : 'were'} given`, e.p);
      }
    }
    callUser(e, info) {
      this.arity(e, info.params.length, info.params.length, info.name);
      const vs = e.args.map((a, i) => this.expr(a, info.params[i].t));
      const items = vs.map((v, i) => ({
        c: this.coerce(v, info.params[i].t, e.args[i].p, `argument ${i + 1} ('${info.params[i].name}') of ${info.name}() should be ${tname(info.params[i].t)} but this is ${tname(v.t)}`),
        t: info.params[i].t, imp: v.imp, lit: v.lit,
      }));
      const ret = this.retOf(info);
      return { t: ret, imp: true, c: this.ordered(items, (cs) => `${info.c}(${cs.join(', ')})`) };
    }
    call(e) {
      const f = e.f;
      if (f.t === 'var') {
        const local = this.find(f.name);
        if (local && isFn(local.t)) return this.callFn(e, { c: local.c, t: local.t });
        if (!local && this.structs.has(f.name)) return this.callStruct(e, this.structs.get(f.name));
        if (this.fns.has(f.name) && !local) return this.callUser(e, this.fns.get(f.name));
        if (this.externs.has(f.name)) return this.callExtern(e, this.externs.get(f.name));
        return this.builtin(e, f.name);
      }
      if (f.t === 'attr') {
        const o = f.o;
        if (o.t === 'var' && this.modules.has(o.name) && !this.find(o.name)) return this.moduleCall(e, o.name, f.name);
        const ov = this.expr(o);
        if (isList(ov.t)) return this.listMethod(e, ov, f);
        if (isMapT(ov.t)) {
          this.arity(e, 0, 0, f.name);
          if (f.name === 'keys') return { t: { k: 'list', of: 'text' }, imp: ov.imp, c: `wm_${tkey(ov.t.of)}_keys(${ov.c})` };
          if (f.name === 'values') return { t: { k: 'list', of: ov.t.of }, imp: ov.imp, c: `wm_${tkey(ov.t.of)}_values(${ov.c})` };
          if (f.name === 'len') return { t: 'int', imp: ov.imp, c: `(${ov.c})->len` };
        }
        if (isStruct(ov.t)) {
          const fl = ov.t.fields.find((x) => x.name === f.name);
          if (fl && isFn(fl.t)) return this.callFn(e, { c: `(${ov.c})->${fl.c}`, t: fl.t, imp: ov.imp });
        }
        if (ov.t === 'text') return this.textMethod(e, ov, f);
        return this.unsupported(f, `the method .${f.name}() on ${tname(ov.t)}`);
      }
      const fv = this.expr(f);
      if (isFn(fv.t)) return this.callFn(e, fv);
      return this.unsupported(e, 'calling this kind of expression');
    }
    // use board (Arduino / ESP32): board.pin(13, "out")  board.write(13, true)  board.read(2)  board.analog(34)  board.wait(500)
    boardCall(e, name) {
      const A = (i, t) => { const v = this.expr(e.args[i], t); return { ...v, c: this.coerce(v, t, e.args[i].p) }; };
      switch (name) {
        case 'pin': {
          this.arity(e, 2, 2, 'board.pin');
          const m = e.args[1];
          const modes = { out: 'OUTPUT', in: 'INPUT', pullup: 'INPUT_PULLUP' };
          if (m.t !== 'str' || m.parts.length !== 1 || !modes[m.parts[0]]) throw this.err('board.pin(pin, mode): mode is "out", "in" or "pullup"', m.p);
          return { t: 'void', imp: true, c: `pinMode((int)(${A(0, 'int').c}), ${modes[m.parts[0]]})` };
        }
        case 'write': { this.arity(e, 2, 2, 'board.write'); const v = this.expr(e.args[1]); return { t: 'void', imp: true, c: `digitalWrite((int)(${A(0, 'int').c}), ${this.truthy(v)} ? HIGH : LOW)` }; }
        case 'read': this.arity(e, 1, 1, 'board.read'); return { t: 'bool', imp: true, c: `(digitalRead((int)(${A(0, 'int').c})) == HIGH)` };
        case 'analog': this.arity(e, 1, 1, 'board.analog'); return { t: 'int', imp: true, c: `((int64_t)analogRead((int)(${A(0, 'int').c})))` };
        case 'pwm': this.arity(e, 2, 2, 'board.pwm'); return { t: 'void', imp: true, c: `analogWrite((int)(${A(0, 'int').c}), (int)(${A(1, 'int').c}))` };
        case 'wait': this.arity(e, 1, 1, 'board.wait'); return { t: 'void', imp: true, c: `delay((unsigned long)(${A(0, 'int').c}))` };
        case 'millis': this.arity(e, 0, 0, 'board.millis'); return { t: 'int', imp: true, c: '((int64_t)millis())' };
        default: return this.unsupported(e, `board.${name}()`);
      }
    }
    num1(e, i) { const v = this.expr(e.args[i]); return { c: this.coerce(v, 'num', e.args[i].p), t: 'num', imp: v.imp, lit: v.lit }; }
    moduleCall(e, mod, name) {
      if (mod === 'math') {
        if (Object.prototype.hasOwnProperty.call(MATH1, name)) {
          this.arity(e, 1, 1, `math.${name}`);
          const a = this.num1(e, 0);
          return { t: 'num', imp: a.imp, c: `${MATH1[name]}(${a.c})` };
        }
        if (name === 'pow') {
          this.arity(e, 2, 2, 'math.pow');
          const a = this.num1(e, 0), b = this.num1(e, 1);
          return { t: 'num', imp: a.imp || b.imp, c: this.ordered([a, b], (cs) => `pow(${cs[0]}, ${cs[1]})`) };
        }
      }
      if (mod === 'time' && name === 'time') { this.arity(e, 0, 0, 'time.time'); return { t: 'num', imp: true, c: 'w_time()' }; }
      if (mod === 'board') return this.boardCall(e, name);
      return this.unsupported(e, `${mod}.${name}()`);
    }
    listMethod(e, o, f) {
      const el = o.t.of;
      switch (f.name) {
        case 'len': this.arity(e, 0, 0, 'len'); return { t: 'int', imp: o.imp, c: `(${o.c})->len` };
        case 'push': {
          this.arity(e, 1, 1, 'push');
          const v = this.expr(e.args[0], el);
          const arg = { c: this.coerce(v, el, e.args[0].p, `this list holds ${tname(el)} but this is ${tname(v.t)}`), t: el, imp: v.imp, lit: v.lit };
          return { t: o.t, imp: true, c: this.ordered([o, arg], (cs) => `wl_${tkey(el)}_push(${cs[0]}, ${cs[1]})`) };
        }
        case 'sum':
          this.arity(e, 0, 0, 'sum');
          if (el !== 'int' && el !== 'num') throw this.err(`can't sum a list of ${tname(el)}`, f.np);
          return { t: el, imp: o.imp, c: `wl_${el}_sum(${o.c})` };
        case 'map': case 'filter': {
          this.arity(e, 1, 1, f.name);
          const fv = this.expr(e.args[0], { k: 'fn', params: [el] });
          if (!isFn(fv.t) || fv.t.params.length !== 1 || !sameT(fv.t.params[0], el)) throw this.err(`${f.name}() needs a function that takes one ${tname(el)}`, e.args[0].p);
          const r = fv.t.ret;
          if (r === 'void') throw this.err(`the function given to ${f.name}() must return a value`, e.args[0].p);
          const id = ++this.tc;
          const call = this.fnCallC(`_f${id}`, fv.t, [`_l${id}->d[_i${id}]`]);
          const ot = f.name === 'map' ? { k: 'list', of: r } : o.t;
          this.ensure(ot);
          const body = f.name === 'map' ? `wl_${tkey(r)}_push(_o${id}, ${call});`
            : `if (${this.truthy({ c: call, t: r })}) wl_${tkey(el)}_push(_o${id}, _l${id}->d[_i${id}]);`;
          return { t: ot, imp: true, c: `({ ${ctype(o.t)} _l${id} = ${o.c}; WFn _f${id} = ${fv.c}; ${ctype(ot)} _o${id} = wl_${tkey(ot.of)}_new(0, NULL); for (int64_t _i${id} = 0; _i${id} < _l${id}->len; _i${id}++) { ${body} } _o${id}; })` };
        }
        case 'reverse': {
          this.arity(e, 0, 0, 'reverse');
          const id = ++this.tc;
          return { t: o.t, imp: true, c: `({ ${ctype(o.t)} _l${id} = ${o.c}; ${ctype(o.t)} _o${id} = wl_${tkey(el)}_new(0, NULL); for (int64_t _i${id} = _l${id}->len - 1; _i${id} >= 0; _i${id}--) wl_${tkey(el)}_push(_o${id}, _l${id}->d[_i${id}]); _o${id}; })` };
        }
        case 'sort': {
          this.arity(e, 0, 0, 'sort');
          if (!['int', 'num', 'text'].includes(el)) throw this.err(`can't sort a list of ${tname(el)}`, f.np);
          const id = ++this.tc;
          return { t: o.t, imp: true, c: `({ ${ctype(o.t)} _l${id} = ${o.c}; ${ctype(o.t)} _o${id} = wl_${el}_new(_l${id}->len, _l${id}->d); qsort(_o${id}->d, (size_t)_o${id}->len, sizeof(${ctype(el)}), cmp_${el}); _o${id}; })` };
        }
        case 'join': {
          this.arity(e, 0, 1, 'join');
          const sep = e.args.length ? this.expr(e.args[0]) : { c: '""', t: 'text', lit: true };
          if (sep.t !== 'text') throw this.err('join() needs Text', e.args[0].p);
          const id = ++this.tc;
          const item = el === 'text' ? `_l${id}->d[_i${id}]` : `${this.showFn(el === 'text' ? 'int' : el)}(_l${id}->d[_i${id}])`;
          return { t: 'text', imp: true, c: `({ ${ctype(o.t)} _l${id} = ${o.c}; const char *_s${id} = ${sep.c}; const char *_r${id} = ""; for (int64_t _i${id} = 0; _i${id} < _l${id}->len; _i${id}++) _r${id} = w_cat(3, _r${id}, _i${id} ? _s${id} : "", ${item}); _r${id}; })` };
        }
        default: return this.unsupported(f, `the list method .${f.name}()`);
      }
    }
    // ชนิดของนิพจน์ โดยไม่สร้างโค้ด (ใช้เลือกว่าจะ assign แบบ map หรือ list)
    peekType(e) {
      const saved = this.tc;
      try { return this.expr(e).t; } catch (err) { return null; } finally { this.tc = saved; }
    }
    field(st, node) {
      const f = st.fields.find((x) => x.name === node.name);
      if (!f) throw this.err(`${st.name} has no field '${node.name}'`, node.np || node.p, `fields: ${st.fields.map((x) => x.name).join(', ')}`);
      return f;
    }
    callStruct(e, st) {
      this.arity(e, st.fields.length, st.fields.length, st.name);
      const items = e.args.map((a, i) => {
        const v = this.expr(a, st.fields[i].t);
        return { c: this.coerce(v, st.fields[i].t, a.p, `${st.name}.${st.fields[i].name} is ${tname(st.fields[i].t)} but this is ${tname(v.t)}`), t: st.fields[i].t, imp: v.imp, lit: v.lit };
      });
      return { t: st, imp: true, c: this.ordered(items, (cs) => `ws_${st.cname}_new(${cs.join(', ')})`) };
    }
    mapLit(e, hint) {
      const hm = isMapT(hint) ? hint : null;
      if (!e.pairs.length) {
        if (!hm) throw this.err('an empty map needs a type', e.p, 'write: let m: {Int} = {}');
        this.ensure(hm);
        return { t: hm, imp: true, c: `wm_${tkey(hm.of)}_new()` };
      }
      const ks = e.pairs.map(([k]) => this.expr(k));
      ks.forEach((k, i) => { if (k.t !== 'text') throw this.err('map keys must be Text', e.pairs[i][0].p); });
      const vs = e.pairs.map(([, v]) => this.expr(v, hm ? hm.of : undefined));
      let el = hm ? hm.of : vs[0].t;
      if (!hm && vs.every((v) => v.t === 'int' || v.t === 'num') && vs.some((v) => v.t === 'num')) el = 'num';
      const mt = { k: 'map', of: el };
      this.ensure(mt);
      const id = ++this.tc;
      const sets = e.pairs.map((pr, i) => `wm_${tkey(el)}_set(_m${id}, ${ks[i].c}, ${this.coerce(vs[i], el, pr[1].p, `all values in a map must be ${tname(el)}, but this is ${tname(vs[i].t)}`)});`).join(' ');
      return { t: mt, imp: true, c: `({ ${ctype(mt)} _m${id} = wm_${tkey(el)}_new(); ${sets} _m${id}; })` };
    }
    textMethod(e, o, f) {
      const n = f.name;
      if (n === 'upper' || n === 'lower') { this.arity(e, 0, 0, n); return { t: 'text', imp: o.imp, c: `w_case(${o.c}, ${n === 'upper' ? 1 : 0})` }; }
      if (n === 'trim') { this.arity(e, 0, 0, n); return { t: 'text', imp: o.imp, c: `w_trim(${o.c})` }; }
      if (n === 'has') { this.arity(e, 1, 1, n); const x = this.expr(e.args[0]); return { t: 'bool', imp: o.imp || x.imp, c: this.ordered([o, x], (cs) => `(strstr(${cs[0]}, ${cs[1]}) != NULL)`) }; }
      if (n === 'split') {
        this.arity(e, 0, 1, n);
        const sep = e.args.length ? this.expr(e.args[0]) : { c: '" "', t: 'text', lit: true };
        return { t: { k: 'list', of: 'text' }, imp: true, c: this.ordered([o, sep], (cs) => `w_split(${cs[0]}, ${cs[1]})`) };
      }
      return this.unsupported(f, `the text method .${n}()`);
    }
    // ---------- ฟังก์ชันที่เป็นค่า (WFn)
    fnCallC(fc, ft, args) {
      const sig = `${ctype(ft.ret)} (*)(void *${ft.params.map((p) => ', ' + ctype(p)).join('')})`;
      return `((${sig})${fc}.f)(${fc}.e${args.map((a) => ', ' + a).join('')})`;
    }
    callFn(e, fv) {
      const ft = fv.t;
      this.arity(e, ft.params.length, ft.params.length, 'lambda');
      const items = e.args.map((a, i) => {
        const v = this.expr(a, ft.params[i]);
        return { c: this.coerce(v, ft.params[i], a.p, `argument ${i + 1} should be ${tname(ft.params[i])} but this is ${tname(v.t)}`), t: ft.params[i], imp: v.imp, lit: v.lit };
      });
      const id = ++this.tc;
      return { t: ft.ret, imp: true, c: `({ WFn _g${id} = ${fv.c}; ${this.ordered(items, (cs) => this.fnCallC(`_g${id}`, ft, cs))}; })` };
    }
    fnValue(info) {
      const ret = this.retOf(info);
      const ft = { k: 'fn', params: info.params.map((p) => p.t), ret };
      if (!this.thunks.has(info.name)) {
        const th = `${info.c}__th`;
        this.thunks.set(info.name, th);
        const ps = info.params.map((p, i) => `, ${ctype(p.t)} a${i}`).join('');
        const call = `${info.c}(${info.params.map((_, i) => `a${i}`).join(', ')})`;
        this.fnDefs.push(`static ${ctype(ret)} ${th}(void *e${ps}) { (void)e; ${ret === 'void' ? call + ';' : 'return ' + call + ';'} }`);
        this.protos.push(`static ${ctype(ret)} ${th}(void *e${ps});`);
      }
      return { t: ft, c: `((WFn){ (void *)${this.thunks.get(info.name)}, NULL })` };
    }
    // lambda -> ฟังก์ชัน C แยก + env (pointer ไปยังตัวแปรที่จับไว้: แชร์ค่ากันจริงแบบเดียวกับ JS)
    lambda(e, hint) {
      const hp = isFn(hint) ? hint.params : [];
      const params = e.params.map((p, i) => {
        const t = p.ann ? this.typeOf(p.ann, false) : hp[i];
        if (!t) throw this.err(`the native compiler needs a type for '${p.name}'`, p.p, `write: (${p.name}: Int) => ...`);
        return { name: p.name, t };
      });
      const pnames = new Set(params.map((p) => p.name));
      const caps = [];
      for (const n of namesIn(e.body, new Set())) {
        if (pnames.has(n)) continue;
        for (let i = this.scopes.length - 1; i >= 0; i--) {
          if (this.scopes[i].has(n)) { caps.push({ name: n, ...this.scopes[i].get(n) }); break; }
        }
      }
      const id = ++this.tc;
      const fname = `w_lam_${id}`;
      const saved = [this.cur, this.scopes, this.boxed, this.prologue];
      const sc = new Map();
      let unpack = 'void **_e = (void **)_env; (void)_e;\n';
      const pre = [];
      caps.forEach((c, i) => {
        sc.set(c.name, { t: c.t, c: `(*_c${i})`, box: `_c${i}` });
        unpack += `${ctype(c.t)} *_c${i} = (${ctype(c.t)} *)_e[${i}];\n`;
        // ตัวแปรที่ไม่ได้อยู่บน heap (ไม่น่าเกิด) -> คัดลอกค่าไว้
        pre.push(c.box ? `_v${id}[${i}] = (void *)${c.box};` : `{ ${ctype(c.t)} *_x = (${ctype(c.t)} *)w_alloc(sizeof(${ctype(c.t)})); *_x = ${c.c}; _v${id}[${i}] = (void *)_x; }`);
      });
      this.scopes = [sc];
      this.boxed = capturedIn(e.body);
      params.forEach((p, i) => {
        if (this.boxed.has(p.name)) {
          sc.set(p.name, { t: p.t, c: `(*_p${i}_b)`, box: `_p${i}_b` });
          unpack += `${ctype(p.t)} *_p${i}_b = (${ctype(p.t)} *)w_alloc(sizeof(${ctype(p.t)})); *_p${i}_b = _p${i};\n`;
        } else sc.set(p.name, { t: p.t, c: `_p${i}` });
      });
      this.cur = { name: 'lambda', ret: isFn(hint) && hint.ret ? hint.ret : undefined, infer: !(isFn(hint) && hint.ret) };
      let body;
      try {
        this.scopes.push(new Map());
        body = e.body.map((s) => this.stmt(s, false)).join('\n');
      } finally {
        var ret = this.cur.ret || 'void';
        [this.cur, this.scopes, this.boxed, this.prologue] = saved;
      }
      const sig = `static ${ctype(ret)} ${fname}(void *_env${params.map((p, i) => `, ${ctype(p.t)} _p${i}`).join('')})`;
      this.protos.push(sig + ';');
      this.fnDefs.push(`${sig} {\n${indent(unpack + body)}\n}`);
      const ft = { k: 'fn', params: params.map((p) => p.t), ret };
      if (!caps.length) return { t: ft, c: `((WFn){ (void *)${fname}, NULL })` };
      return { t: ft, imp: true, c: `({ void **_v${id} = (void **)w_alloc(sizeof(void *) * ${caps.length}); ${pre.join(' ')} (WFn){ (void *)${fname}, _v${id} }; })` };
    }
    // ---------- match
    patC(pat, v) {
      const T = v.t;
      switch (pat.k) {
        case 'wild': case 'bind': return 'true';
        case 'type': {
          const want = { Int: 'int', Num: 'num', Text: 'text', Bool: 'bool' }[pat.name];
          if (pat.name === 'Num') return T === 'int' || T === 'num' ? 'true' : 'false';
          if (pat.name === 'Int' && T === 'num') return `(${v.c} == floor(${v.c}))`;
          if (want) return T === want ? 'true' : 'false';
          if (pat.name === 'List') return isList(T) ? 'true' : 'false';
          if (pat.name === 'Map') return isMapT(T) ? 'true' : 'false';
          if (pat.name === 'Any') return 'true';
          return isStruct(T) && T.name === pat.name ? 'true' : 'false';
        }
        case 'range': {
          const a = this.expr(pat.a), b = this.expr(pat.b);
          if (T !== 'int' && T !== 'num') return 'false';
          return `((${v.c}) >= (${a.c}) && (${v.c}) < (${b.c}))`;
        }
        default: {
          if (pat.e.t === 'lit' && pat.e.v === null) return 'false';
          const x = this.expr(pat.e);
          const num = (t) => t === 'int' || t === 'num';
          if (num(T) && num(x.t)) return `((${v.c}) == (${x.c}))`;
          if (T === 'text' && x.t === 'text') return `(strcmp(${v.c}, ${x.c}) == 0)`;
          if (T === 'bool' && x.t === 'bool') return `((${v.c}) == (${x.c}))`;
          throw this.err(`this can never match: the value is ${tname(T)} but this is ${tname(x.t)}`, pat.p);
        }
      }
    }
    matchArms(e, emit) {
      const sv = this.expr(e.subject);
      this.needValue(sv, e.subject);
      const id = ++this.tc;
      const v = { c: `_m${id}`, t: sv.t };
      const arms = e.arms.map((arm) => {
        this.scopes.push(new Map());
        const bind = arm.pats.find((x) => x.k === 'bind');
        const decl = bind ? this.declLocal(bind.name, sv.t, v.c) + '\n' : '';
        const cond = arm.pats.map((x) => this.patC(x, v)).join(' || ');
        const g = arm.guard ? this.cond(arm.guard) : null;
        const test = g ? `(${cond}) && ${g}` : cond;
        const body = emit(arm);
        this.scopes.pop();
        return `{\n${indent(`${decl}if (${test}) {\n${indent(body)}\n}`)}\n}`;
      });
      return { sv, id, arms };
    }
    matchStmt(e) {
      const { sv, id, arms } = this.matchArms(e, (arm) => `${arm.body ? this.block(arm.body) : this.stmtOfExpr(arm.e)}\nbreak;`);
      return `do {\n  ${ctype(sv.t)} _m${id} = ${sv.c};\n${indent(arms.join('\n'))}\n} while (0);`;
    }
    stmtOfExpr(x) { const v = this.expr(x); return v.t === 'void' ? `${v.c};` : `(void)(${v.c});`; }
    matchExpr(e) {
      if (!e.arms.some((a) => a.wild)) throw this.err('a match used as a value needs a _ arm natively (there is no nil)', e.p, 'add:  _ => ...');
      let rt = null;
      const vals = [];
      const { sv, id, arms } = this.matchArms(e, (arm) => {
        if (arm.body) throw this.err('a match used as a value needs a value after =>', arm.p);
        const x = this.expr(arm.e);
        this.needValue(x, arm.e);
        vals.push(x);
        rt = rt === null ? x.t : (sameT(rt, x.t) ? rt : ((rt === 'int' || rt === 'num') && (x.t === 'int' || x.t === 'num') ? 'num' : null));
        if (rt === null) throw this.err(`every arm must give the same type natively (got ${tname(vals[0].t)} and ${tname(x.t)})`, arm.e.p);
        return `_r@@ID@@ = @@${vals.length - 1}@@;\nbreak;`;
      });
      let code = `({ ${ctype(sv.t)} _m${id} = ${sv.c}; ${ctype(rt)} _r${id}; do {\n${indent(arms.join('\n')).split('_r@@ID@@').join('_r' + id)}\n} while (0); _r${id}; })`;
      vals.forEach((x, i) => { code = code.replace(`@@${i}@@`, () => this.coerce(x, rt, e.p)); });
      return { t: rt, imp: true, c: code };
    }
    builtin(e, name) {
      const a0 = () => this.expr(e.args[0]);
      switch (name) {
        case 'say': {
          const vs = e.args.map((a) => this.expr(a));
          vs.forEach((v, i) => this.needValue(v, e.args[i]));
          const names = vs.map(() => this.tmp());
          const parts = [];
          vs.forEach((v, i) => {
            if (i) parts.push('W_OUT(" ");');
            const n = names[i];
            if (v.t === 'int') parts.push(`W_OUT(w_s_int(${n}));`);
            else if (v.t === 'num') parts.push(`W_OUT(w_s_num(${n}));`);
            else if (v.t === 'bool') parts.push(`W_OUT(${n} ? "true" : "false");`);
            else if (v.t === 'text') parts.push(`W_OUT(${n});`);
            else if (v.t === 'ptr') parts.push(`W_OUT(w_s_int((int64_t)(intptr_t)${n}));`);
            else parts.push(`W_OUT(${this.showFn(v.t)}(${n}));`);
          });
          const decl = vs.map((v, i) => `${ctype(v.t)} ${names[i]} = ${v.c};`).join(' ');
          return { t: 'void', imp: true, c: `({ ${decl} ${parts.join(' ')} W_OUT("\\n"); })` };
        }
        case 'len': {
          this.arity(e, 1, 1, 'len');
          const a = a0();
          if (isList(a.t) || isMapT(a.t)) return { t: 'int', imp: a.imp, c: `(${a.c})->len` };
          return this.unsupported(e, 'len() of text (it would count bytes, not characters)');
        }
        case 'str': { this.arity(e, 1, 1, 'str'); const a = a0(); this.needValue(a, e.args[0]); return { t: 'text', imp: a.imp, c: this.conv(a) }; }
        case 'int': {
          this.arity(e, 1, 1, 'int');
          const a = a0();
          const c = a.t === 'int' ? a.c : a.t === 'text' ? `w_int_text(${a.c}, ${this.ln})` : a.t === 'num' || a.t === 'bool' ? `((int64_t)(${a.c}))` : null;
          if (c === null) throw this.err(`can't convert ${tname(a.t)} to Int`, e.args[0].p);
          return { t: 'int', imp: a.imp || a.t === 'text', c };
        }
        case 'num': {
          this.arity(e, 1, 1, 'num');
          const a = a0();
          const c = a.t === 'num' ? a.c : a.t === 'text' ? `w_num_text(${a.c}, ${this.ln})` : a.t === 'int' || a.t === 'bool' ? `((double)(${a.c}))` : null;
          if (c === null) throw this.err(`can't convert ${tname(a.t)} to Num`, e.args[0].p);
          return { t: 'num', imp: a.imp || a.t === 'text', c };
        }
        case 'abs': {
          this.arity(e, 1, 1, 'abs');
          const a = a0();
          if (a.t === 'int') return { t: 'int', imp: a.imp, c: `w_absi(${a.c})` };
          if (a.t === 'num') return { t: 'num', imp: a.imp, c: `fabs(${a.c})` };
          throw this.err(`abs() needs a number, but this is ${tname(a.t)}`, e.args[0].p);
        }
        case 'min': case 'max': {
          this.arity(e, 2, Infinity, name);
          const vs = e.args.map((a) => this.expr(a));
          vs.forEach((v, i) => { if (v.t !== 'int' && v.t !== 'num') throw this.err(`${name}() needs numbers, but this is ${tname(v.t)}`, e.args[i].p); });
          const t = vs.every((v) => v.t === 'int') ? 'int' : 'num';
          const items = vs.map((v, i) => ({ c: this.coerce(v, t, e.args[i].p), t, imp: v.imp, lit: v.lit }));
          const fn = `w_${name}${t === 'int' ? 'i' : 'n'}`;
          return { t, imp: items.some((x) => x.imp), c: this.ordered(items, (cs) => cs.slice(1).reduce((acc, c) => `${fn}(${acc}, ${c})`, cs[0])) };
        }
        case 'input': {
          this.arity(e, 0, 1, 'input');
          const p = e.args.length ? this.expr(e.args[0]) : { c: '""', t: 'text' };
          return { t: 'text', imp: true, c: `w_input(${this.coerce(p, 'text', e.args[0] ? e.args[0].p : e.p)})` };
        }
        default:
          if (this.find(name)) throw this.err(`'${name}' is a variable, not a function`, e.f.p);
          return this.unsupported(e.f, `the function '${name}'`);
      }
    }

    compile() {
      this.ln = 0;
      this.usedLines = new Set();
      this.externs = new Map();
      this.libs = new Set();
      for (const s of ast) if (s.t === 'type') this.declStruct(s);
      for (const st of this.structs.values()) this.defineStruct(st);
      for (const s of ast) if (s.t === 'extern') this.declExtern(s);
      for (const s of ast) if (s.t === 'fn') this.declFn(s);
      // ตัวแปรระดับบนที่อยู่ใน for (ไม่ใช่ global) ก็อาจถูก lambda จับ
      this.boxed = capturedIn(ast.filter((s) => s.t !== 'fn'));
      const main = [];
      for (const s of ast) if (s.t !== 'fn' && s.t !== 'extern') main.push(this.stmt(s, true));
      for (const fi of this.fns.values()) this.genFn(fi);
      const cases = info.src === undefined ? [] : [...this.usedLines].sort((a, b) => a - b)
        .map((l) => `    case ${l}: return ${cstr(locText(info.file || 'main.w', info.src, l))};`);
      const where = `static const char *w_where(int ln) {\n  switch (ln) {\n${cases.join('\n')}\n    default: return 0;\n  }\n}`;
      return [
        ARDUINO ? '// สร้างจากภาษา World (node world.js arduino) — ESP32 / Arduino\n#define W_ARDUINO' : '',
        PRELUDE,
        TEXT_EXTRA,
        where,
        (this.structFwd || []).join('\n'),
        this.typeDecls.join('\n'),
        this.structDefs.join('\n'),
        this.protos.join('\n'),
        this.globalDecls.join('\n'),
        this.fnDefs.join('\n\n'),
        ARDUINO
          ? `static void w_main(void) {\n${indent(main.filter(Boolean).join('\n').replace(/\breturn 0;/g, 'return;'))}\n}\nvoid setup() {\n  Serial.begin(115200);\n  delay(200);\n  w_main();\n}\nvoid loop() {\n${this.fns.has('loop') ? '  ' + this.fns.get('loop').c + '();' : '  delay(1000);'}\n}\n`
          : `int main(void) {\n#ifdef W_GC\n  GC_INIT();\n#endif\n${indent(main.filter(Boolean).join('\n'))}\n  return 0;\n}\n`,
      ].join('\n');
    }
  }
  const g = new NG();
  const c = g.compile();
  return Object.assign(new String(c), { libs: [...g.libs] });
};
