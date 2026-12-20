#!/usr/bin/env node
'use strict';
/*
 * World -> JavaScript compiler (v0.3)
 *
 *   node world.js file.w                 check แล้วรันโปรแกรม
 *   node world.js check file.w           ตรวจ error/type อย่างเดียว ไม่รัน
 *   node world.js build file.w [-o out]  สร้างไฟล์ .js แบบ standalone (รวมทุกไฟล์ที่ import)
 *   node world.js emit file.w            แสดง JavaScript ที่คอมไพล์ได้
 *   --no-check                           ข้ามการตรวจ type (รัน/build เลย)
 */
const fs = require('fs');
const WEB_MODS = require(require('path').join(__dirname, 'web_mods.js'));
const path = require('path');

const VERSION = "0.8";

class WorldError extends Error {
  constructor(msg, p, help) { super(msg); this.p = p || null; this.help = help || null; this.file = null; }
}

// ======================================================================
// runtime: ถูกฝังลงในไฟล์ที่ build ออกมาด้วย (ต้องไม่อ้างอะไรนอกฟังก์ชันนี้)
// ======================================================================
function makeRuntime() {
  const W = {};
  const fail = (m) => { throw new Error(m); };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isMap = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

  // ความจริงแบบเดียวกับ Python: 0, "", [], {}, nil = เท็จ
  W.t = (x) => {
    if (x === null || x === undefined || x === false || x === 0 || x === '') return false;
    if (typeof x === 'number' && Number.isNaN(x)) return false;
    if (isPy(x)) return PY.bool(x);
    if (Array.isArray(x)) return x.length > 0;
    if (isMap(x)) return Object.keys(x).length > 0;
    return true;
  };

  const show = (v, inner) => {
    if (v === null || v === undefined) return 'nil';
    if (v === true) return 'true';
    if (v === false) return 'false';
    if (typeof v === 'string') return inner ? '"' + v + '"' : v;
    if (Array.isArray(v)) return '[' + v.map((x) => show(x, true)).join(', ') + ']';
    if (isPy(v)) return PY.repr(v);
    if (typeof v === 'function') return '<fn ' + (v.name || 'lambda') + '>';
    if (typeof v === 'object') {
      const body = Object.keys(v).map((k) => k + ': ' + show(v[k], true)).join(', ');
      return v.$type ? v.$type + '(' + body + ')' : '{' + body + '}';
    }
    return String(v);
  };
  W.show = show;

  W.Thrown = class Thrown extends Error {
    constructor(v) { super(show(v)); this.value = v; }
  };
  W.named = (name, f) => { Object.defineProperty(f, 'name', { value: name }); f.$w = true; return f; };
  W.arity = (name, want, got) => fail(name + '() takes ' + want + ' args, got ' + got);
  W.and = (a, f) => (W.t(a) ? f() : a);
  W.or = (a, f) => (W.t(a) ? a : f());

  W.add = (a, b) => {
    if (typeof a === 'string' || typeof b === 'string') return show(a) + show(b);
    if (Array.isArray(a) && Array.isArray(b)) return a.concat(b);
    return a + b;
  };
  W.div = (a, b) => { if (b === 0) fail('divide by zero'); return a / b; };
  W.mod = (a, b) => { if (b === 0) fail('divide by zero'); return ((a % b) + b) % b; };
  W.eq = (a, b) => {
    if (a === b) return true;
    if ((a === undefined && b === null) || (a === null && b === undefined)) return true;
    if (isPy(a) || isPy(b)) return isPy(a) && isPy(b) && a.$py === b.$py;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => W.eq(x, b[i]));
    if (isMap(a) && isMap(b)) {
      const ka = Object.keys(a), kb = Object.keys(b);
      return ka.length === kb.length && ka.every((k) => own(b, k) && W.eq(a[k], b[k]));
    }
    return false;
  };
  W.range = (a, b) => { const r = []; for (let i = a; i < b; i++) r.push(i); return r; };
  W.iter = (x) => {
    if (Array.isArray(x)) return x;
    if (isPy(x)) return PY.list(x);
    if (typeof x === 'string') return Array.from(x);
    if (isMap(x)) return Object.keys(x);
    return fail('cannot loop over ' + show(x, true));
  };

  W.index = (o, i) => {
    if (isPy(o)) return PY.index(o, i);
    if (Array.isArray(o) || typeof o === 'string') {
      if (typeof i !== 'number') fail('index must be a number');
      const k = i < 0 ? o.length + i : i;
      if (!Number.isInteger(k) || k < 0 || k >= o.length) fail('index ' + show(i, true) + ' not found');
      return o[k];
    }
    if (isMap(o)) {
      if (!own(o, i)) fail('index ' + show(i, true) + ' not found');
      return o[i];
    }
    return fail('cannot index ' + show(o, true));
  };
  W.setIndex = (o, i, v) => {
    if (isPy(o)) { PY.setindex(o, i, v); return; }
    if (Array.isArray(o)) {
      const k = i < 0 ? o.length + i : i;
      if (!Number.isInteger(k) || k < 0 || k >= o.length) fail('index ' + show(i, true) + ' not found');
      o[k] = v;
    } else if (isMap(o)) {
      o[i] = v;
    } else {
      fail('cannot assign into ' + show(o, true));
    }
  };
  W.setAttr = (o, n, v) => { if (o === null || o === undefined) fail("cannot set '" + n + "' of nil"); if (isPy(o)) PY.setattr(o, n, v); else o[n] = v; };

  // ตารางเมธอด (รับ o เป็น argument แรก) ใช้ร่วมกันทั้ง `o.method` และ `o.method(...)` โดยไม่สร้าง closure ต่อครั้ง
  const LM = {
    len: (o) => o.length,
    push: (o, x) => { o.push(x); return o; },
    map: (o, f) => o.map((x) => f(x)),
    filter: (o, f) => o.filter((x) => W.t(f(x))),
    sum: (o) => o.reduce((a, b) => a + b, 0),
    join: (o, sep = '') => o.map((x) => show(x)).join(sep),
    reverse: (o) => o.slice().reverse(),
    sort: (o) => o.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  };
  const SM = {
    len: (o) => o.length,
    upper: (o) => o.toUpperCase(),
    lower: (o) => o.toLowerCase(),
    trim: (o) => o.trim(),
    split: (o, sep = ' ') => o.split(sep),
    has: (o, x) => o.includes(x),
  };
  const DM = {
    keys: (o) => Object.keys(o),
    values: (o) => Object.values(o),
    len: (o) => Object.keys(o).length,
  };
  // ฟังก์ชันของ World ไม่ใช้ this จึงไม่ต้อง bind (ฟังก์ชันจาก JS library ต้อง bind)
  // class / constructor (มี static เช่น Date.now, Promise.reject) ห้าม bind ไม่งั้น static หาย และ new ไม่ได้
  const PLAIN = new Set(['length', 'name', 'prototype', 'arguments', 'caller', 'constructor']);
  const isCtor = (v) => v.prototype !== undefined &&
    (/^class\b/.test(Function.prototype.toString.call(v)) || Object.getOwnPropertyNames(v).some((k) => !PLAIN.has(k)));
  const bind = (o, v) => (typeof v === 'function' && !v.$w && v.$py === undefined && !isCtor(v) ? v.bind(o) : v);

  // list/text ของ World คือ array/string ของ JS: เมธอดของ World มาก่อน ถ้าไม่มีก็ใช้เมธอดของ JS ได้ (ค่าที่มาจาก library)
  const jsm = (o, n) => typeof o[n] === 'function' && n !== 'constructor' && !(n in Object.prototype);
  W.attr = (o, n) => {
    if (o === null || o === undefined) fail("cannot read '" + n + "' of nil");
    if (isPy(o)) return PY.attr(o, n);
    if (Array.isArray(o)) { if (own(LM, n)) return (...a) => LM[n](o, ...a); if (jsm(o, n)) return o[n].bind(o); fail("no method '" + n + "'"); }
    if (typeof o === 'string') { if (own(SM, n)) return (...a) => SM[n](o, ...a); if (jsm(o, n)) return o[n].bind(o); fail("no method '" + n + "'"); }
    if (isMap(o) && own(o, n)) return bind(o, o[n]);
    if (isMap(o) && own(DM, n)) return (...a) => DM[n](o, ...a);
    const v = o[n];
    if (v === undefined || v === Object.prototype[n]) fail("'" + n + "' not found");
    return bind(o, v);
  };
  // เรียกเมธอดตรงๆ: o.name(args) -> W.m(o, "name", args...)  (เร็วกว่า W.attr แล้วค่อยเรียก)
  W.m = (o, n, ...a) => {
    if (isPy(o)) return PY.callm(o, n, a);
    if (Array.isArray(o)) {
      if (n === 'push' && a.length === 1) { o.push(a[0]); return o; }
      if (own(LM, n)) return LM[n](o, ...a);
      if (jsm(o, n)) return o[n](...a);
      return fail("no method '" + n + "'");
    }
    if (typeof o === 'string') {
      if (own(SM, n)) return SM[n](o, ...a);
      if (jsm(o, n)) return o[n](...a);
      return fail("no method '" + n + "'");
    }
    if (o === null || o === undefined) fail("cannot read '" + n + "' of nil");
    if (isMap(o) && own(o, n)) { const v = o[n]; return typeof v === 'function' && !v.$w ? Reflect.apply(v, o, a) : v(...a); }
    if (isMap(o) && own(DM, n)) return DM[n](o, ...a);
    const v = o[n];
    if (v === undefined || v === Object.prototype[n]) fail("'" + n + "' not found");
    return typeof v === 'function' && !v.$w ? Reflect.apply(v, o, a) : v(...a);
  };

  W.is = (v, n) => {
    switch (n) {
      case 'Int': return typeof v === 'number' && Number.isInteger(v);
      case 'Num': return typeof v === 'number';
      case 'Text': return typeof v === 'string';
      case 'Bool': return typeof v === 'boolean';
      case 'Nil': return v === null || v === undefined;
      case 'List': return Array.isArray(v);
      case 'Map': return isMap(v) && !v.$type;
      case 'Fn': return typeof v === 'function';
      case 'Any': return true;
      default: return v !== null && v !== undefined && (v.$type === n || (typeof v === 'object' && v.constructor && v.constructor.name === n));
    }
  };
  W.inr = (v, a, b) => typeof v === 'number' && v >= a && v < b;
  W.oattr = (o, n) => (o === null || o === undefined ? null : W.attr(o, n));
  W.om = (o, n, ...a) => (o === null || o === undefined ? null : W.m(o, n, ...a));

  // struct: type User { name: Text, age: Int } -> User("a", 1)
  W.struct = (name, fields) => W.named(name, function () {
    if (arguments.length !== fields.length) W.arity(name, fields.length, arguments.length);
    const o = {};
    for (let i = 0; i < fields.length; i++) o[fields[i]] = arguments[i];
    Object.defineProperty(o, '$type', { value: name });
    return o;
  });

  // modules (import "file")
  const defs = {}, cache = {};
  W.defmod = (id, f) => { defs[id] = f; };
  W.load = (id) => {
    if (!own(cache, id)) {
      if (!own(defs, id)) fail("cannot find module '" + id + "'");
      cache[id] = defs[id]();
    }
    return cache[id];
  };

  // FFI: โมดูลมาตรฐานเล็กๆ ที่ฝังมา ถ้าไม่เจอจะลอง require() ของ node (npm)
  const std = {
    math: {
      sqrt: Math.sqrt, floor: Math.floor, ceil: Math.ceil, abs: Math.abs, round: Math.round,
      sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log, pow: Math.pow,
      pi: Math.PI, e: Math.E,
    },
    time: {
      time: () => Date.now() / 1000,
      delay: (s) => new Promise((r) => setTimeout(r, s * 1000)), // await time.delay(1)
      sleep: (s) => {
        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000); }
        catch (e) { const end = Date.now() + s * 1000; while (Date.now() < end) { /* busy wait */ } }
      },
    },
    random: {
      random: Math.random,
      randint: (a, b) => a + Math.floor(Math.random() * (b - a + 1)),
      choice: (l) => l[Math.floor(Math.random() * l.length)],
    },
    json: { dumps: (x) => JSON.stringify(x), loads: (s) => JSON.parse(s) },
  };
  W.std = std;
  let PY = null;
  const pyb = () => {
    if (!PY) {
      if (typeof W.makePy !== 'function' || typeof require !== 'function') fail('use py needs node (it is not available in the browser or native)');
      PY = W.makePy(W, require);
    }
    return PY;
  };
  const isPy = (o) => o !== null && o !== undefined && typeof o === 'function' && o.$py !== undefined;
  W.use = (name) => {
    if (name === 'py') return pyb().helper;
    if (name.startsWith('py.')) return pyb().import(name.slice(3));
    if (name === 'ui' && !own(std, 'ui') && typeof W.makeUI === 'function') std.ui = W.makeUI(W);
    const MK = { device: 'makeDevice', supabase: 'makeSupabase', game: 'makeGame', game3d: 'makeGame3D' };
    if (own(MK, name) && !own(std, name) && typeof W[MK[name]] === 'function') std[name] = W[MK[name]](W, typeof require === 'function' ? require : null);
    if (name === 'js') return globalThis; // use js -> js.Date, js.JSON, js.fetch, js.setTimeout ... (ของที่ JS มีให้ทั้งหมด)
    if (own(std, name)) return std[name];
    if (typeof require === 'function') { try { return require(name); } catch (e) { /* fall through */ } }
    return fail("cannot find module '" + name + "'");
  };

  W.g = {
    say: (...a) => console.log(a.map((x) => show(x)).join(' ')),
    len: (x) => {
      if (Array.isArray(x) || typeof x === 'string') return x.length;
      if (isPy(x)) return PY.len(x);
      if (isMap(x)) return Object.keys(x).length;
      return fail('len() needs a list, text or map');
    },
    str: (x) => show(x),
    int: (x) => {
      if (typeof x === 'string') {
        if (!/^\s*[-+]?\d+\s*$/.test(x)) fail("invalid number '" + x + "'");
        return parseInt(x, 10);
      }
      if (typeof x === 'number') return Math.trunc(x);
      if (typeof x === 'boolean') return x ? 1 : 0;
      return fail('cannot convert to int');
    },
    num: (x) => { const r = Number(x); if (Number.isNaN(r)) fail("invalid number '" + x + "'"); return r; },
    input: (p = '') => {
      if (typeof require !== 'function') return typeof prompt === 'function' ? prompt(p) : null;
      const fsm = require('fs');
      process.stdout.write(String(p));
      const bytes = [];
      const b = Buffer.alloc(1);
      for (;;) {
        let n = 0;
        try { n = fsm.readSync(0, b, 0, 1, null); }
        catch (e) { if (e.code === 'EAGAIN') continue; if (e.code === 'EOF') break; throw e; }
        if (n === 0 || b[0] === 10) break;
        bytes.push(b[0]);
      }
      return Buffer.from(bytes).toString('utf8');
    },
    abs: (x) => Math.abs(x),
    min: (...a) => { const l = a.length === 1 && Array.isArray(a[0]) ? a[0] : a; if (!l.length) fail('min() of nothing'); return l.reduce((m, x) => (x < m ? x : m)); },
    max: (...a) => { const l = a.length === 1 && Array.isArray(a[0]) ? a[0] : a; if (!l.length) fail('max() of nothing'); return l.reduce((m, x) => (x > m ? x : m)); },
    type: (x) => {
      if (x === null || x === undefined) return 'NoneType';
      if (isPy(x)) return PY.type(x);
      if (Array.isArray(x)) return 'list';
      if (typeof x === 'string') return 'str';
      if (typeof x === 'number') return Number.isInteger(x) ? 'int' : 'float';
      if (typeof x === 'boolean') return 'bool';
      if (typeof x === 'function') return 'function';
      return x.$type || 'dict';
    },
    tuple: (x) => { const r = isPy(x) ? PY.list(x) : Array.isArray(x) ? x.slice() : Array.from(x); Object.defineProperty(r, '$tuple', { value: true }); return r; },
    attempt: (f, d = null) => { try { return f(); } catch (e) { return d; } },
  };

  // error: ข้อความจาก JS -> ข้อความของ World
  W.msg = (e) => {
    if (e instanceof W.Thrown) return show(e.value);
    let m = e && e.message !== undefined ? String(e.message) : String(e);
    const clean = (n) => n.replace(/\$\d+$/, '').replace(/^\$/, '');
    m = m.replace(/^([\w$]+) is not defined$/, (_, n) => "unknown name '" + clean(n) + "'");
    m = m.replace(/^Cannot access '([^']+)' before initialization$/, (_, n) => "'" + clean(n) + "' is not defined yet");
    m = m.replace(/^.* is not a function$/, 'that is not a function');
    m = m.replace(/^Maximum call stack size exceeded$/, 'too much recursion (stack overflow)');
    return m;
  };
  W.caught = (e) => (e instanceof W.Thrown ? e.value : W.msg(e));
  // แผนที่บรรทัด: บรรทัดของ JS ที่สร้าง -> ไฟล์ .w + บรรทัด (ทำให้ error ตอนรันชี้โค้ด World ได้)
  if (typeof Error.stackTraceLimit === 'number' && Error.stackTraceLimit < 60) Error.stackTraceLimit = 60;
  let MAP = null;
  const selfFile = (() => {
    const m = /(?:\(|at |@)((?:[a-z]+:\/\/[^\s()]*?|(?:[a-zA-Z]:)?[^():@]+)):\d+:\d+\)?\s*$/m.exec(String(new Error().stack).split('\n').find((l) => /:\d+:\d+/.test(l)) || '');
    return m ? m[1] : null;
  })();
  W.srcmap = (m) => { MAP = m; };
  const where = (e) => {
    if (!MAP || !e || typeof e.stack !== 'string') return [];
    const out = [];
    for (const ln of e.stack.split('\n')) {
      const m = /(?:\(|at |@)((?:[a-z]+:\/\/[^\s()]*?|(?:[a-zA-Z]:)?[^():@]+)):(\d+):\d+\)?\s*$/.exec(ln);
      if (!m || m[1] !== selfFile) continue;
      const js = +m[2];
      let lo = 0, hi = MAP.at.length - 1, k = -1; // หา marker สุดท้ายที่อยู่ก่อนหรือตรงบรรทัดนี้
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (MAP.at[mid][0] <= js) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      if (k < 0 || MAP.at[k][1] < 0) continue;
      const [, f, l] = MAP.at[k];
      const last = out[out.length - 1];
      if (!last || last.f !== f || last.l !== l) out.push({ f, l, fn: (/at (?:async )?([^\s(]+) \(/.exec(ln) || [])[1] });
    }
    return out;
  };
  const dw = (x) => { let w = 0; for (const ch of x) if (!/\p{M}/u.test(ch)) w++; return w; };
  W.fatal = (e) => {
    let text = 'error: ' + W.msg(e);
    const fr = where(e);
    if (fr.length) {
      const top = fr[0], file = MAP.files[top.f];
      const src = (MAP.src[top.f] || '').split('\n')[top.l - 1];
      text += '\n  --> ' + file + ':' + top.l;
      if (src !== undefined) {
        const num = String(top.l), pad = ' '.repeat(num.length), code = src.replace(/\t/g, ' ').replace(/\r$/, '');
        const lead = code.length - code.trimStart().length;
        text += '\n' + pad + ' |\n' + num + ' | ' + code + '\n' + pad + ' | ' + ' '.repeat(dw(code.slice(0, lead))) + '^'.repeat(Math.max(1, dw(code.trim())));
      }
      const rest = fr.slice(1, 6);
      for (const r of rest) text += '\n  called from ' + MAP.files[r.f] + ':' + r.l + (r.fn && !/^\$|^Object\.|^anonymous$/.test(r.fn) ? '  (' + r.fn.replace(/\$\d+$/, '') + ')' : '');
      if (fr.length > 6) text += '\n  ... ' + (fr.length - 6) + ' more';
    }
    console.error(text);
    if (typeof document !== 'undefined' && document.body) {
      let box = document.getElementById('w-error');
      if (!box) { box = document.createElement('pre'); box.id = 'w-error'; document.body.appendChild(box); box.onclick = () => box.remove(); }
      box.textContent = text + '\n\n(click to close)';
    }
    if (typeof process !== 'undefined') process.exitCode = 1;
  };
  W.main = (f) => {
    try {
      const r = f();
      if (r && typeof r.then === 'function') r.then(undefined, W.fatal); // top-level await
    } catch (e) { W.fatal(e); }
  };
  W.await = (p) => p;
  return W;
}

// สะพานไป Python: use py.cv2 / use py.numpy as np  -> เรียก library ของ Python ได้ตรงๆ (คุยกันผ่าน named pipe แบบ sync)
function makePy(W, req) {
  const fs = req('fs'), os = req('os'), path = req('path'), cp = req('child_process');
  const BRIDGE = String.raw`
import sys, json, importlib, math, collections, traceback
rq = open(sys.argv[1], 'r', encoding='utf-8')
rs = open(sys.argv[2], 'w', encoding='utf-8')
objs = collections.OrderedDict(); sizes = {}; pinned = set(); nxt = [1]; total = [0]
MAX_BYTES = int(sys.argv[3]); MAX_N = 200000
try:
    import numpy as _np
except Exception:
    _np = None
def size_of(o):
    n = getattr(o, 'nbytes', None)
    return n if isinstance(n, int) else 256
def put(o, pin=False):
    i = nxt[0]; nxt[0] += 1
    objs[i] = o; s = size_of(o); sizes[i] = s; total[0] += s
    if pin: pinned.add(i)
    # เกินงบ: คืน object ใหญ่ (>= 64KB เช่นภาพ) ที่ไม่ได้ใช้นานที่สุดก่อน  object เล็ก (กล้อง โมเดล ...) เก็บไว้
    if total[0] > MAX_BYTES:
        for k in list(objs):
            if total[0] <= MAX_BYTES * 0.9: break
            if k in pinned or k == i or sizes[k] < 65536: continue
            objs.pop(k); total[0] -= sizes.pop(k)
    if len(objs) > MAX_N:
        for k in list(objs):
            if len(objs) <= MAX_N * 0.9: break
            if k in pinned or k == i: continue
            objs.pop(k); total[0] -= sizes.pop(k)
    return i
def get(i):
    if i not in objs: raise RuntimeError('this big Python object was freed to save memory (World keeps the most recently used ~256 MB of them). Keep it with py.keep(x), or raise the limit: WORLD_PY_MB=2048')
    objs.move_to_end(i)
    return objs[i]
def enc(v, d=0):
    if v is None or isinstance(v, (bool, str)): return v
    if isinstance(v, int): return v if abs(v) < 2**53 else {'$big': str(v)}
    if isinstance(v, float): return v if math.isfinite(v) else {'$num': repr(v)}
    if _np is not None and isinstance(v, _np.generic) and v.ndim == 0 and not isinstance(v, (_np.void, _np.str_, _np.bytes_)): return enc(v.item(), d)
    if isinstance(v, (list, tuple)) and d < 6 and len(v) <= 100000: return [enc(x, d + 1) for x in v]
    if isinstance(v, dict) and d < 6 and all(isinstance(k, str) for k in v): return {k: enc(x, d + 1) for k, x in v.items()}
    return {'$py': put(v, isinstance(v, type(sys))), 't': type(v).__name__, 'c': callable(v)}
def dec(v):
    if isinstance(v, dict):
        if '$py' in v: return get(v['$py'])
        if '$tuple' in v: return tuple(dec(x) for x in v['$tuple'])
        if '$fn' in v: return callback(v['$fn'])
        return {k: dec(x) for k, x in v.items()}
    if isinstance(v, list): return [dec(x) for x in v]
    return v
def send(m):
    rs.write(json.dumps(m, ensure_ascii=False, allow_nan=False) + '\n'); rs.flush()
def recv():
    line = rq.readline()
    if not line: sys.exit(0)
    return json.loads(line)
def callback(fid):
    def cb(*args):
        send({'cb': fid, 'args': [enc(a) for a in args]})
        while True:
            m = recv()
            if 'ret' in m: return dec(m['ret'])
            if 'cberr' in m: raise RuntimeError(m['cberr'])
            serve(m)
    return cb
def args_of(m):
    a = [dec(x) for x in m.get('args', [])]
    kw = {}
    if a and isinstance(a[-1], dict) and '$kw' in m.get('args', [])[-1]:
        kw = {k: dec(x) for k, x in m['args'][-1]['$kw'].items()}; a = a[:-1]
    return a, kw
def attr(o, n):
    try: return getattr(o, n)
    except AttributeError:
        if isinstance(o, type(sys)):
            try: return importlib.import_module(o.__name__ + '.' + n)
            except ImportError: pass
        raise
def run(m):
    op = m['op']
    if op == 'import': return importlib.import_module(m['name'])
    if op == 'free':
        for i in m['ids']:
            if i in objs and i not in pinned: objs.pop(i); total[0] -= sizes.pop(i)
        return None
    if op == 'eval': return eval(m['code'], ns)
    if op == 'exec': exec(m['code'], ns); return None
    o = get(m['id'])
    if op == 'getattr': return attr(o, m['name'])
    if op == 'setattr': setattr(o, m['name'], dec(m['v'])); return None
    if op == 'call': a, kw = args_of(m); return o(*a, **kw)
    if op == 'callm': a, kw = args_of(m); return attr(o, m['name'])(*a, **kw)
    if op == 'getitem': return o[dec(m['key'])]
    if op == 'setitem': o[dec(m['key'])] = dec(m['v']); return None
    if op == 'len': return len(o)
    if op == 'list': return list(o)
    if op == 'repr': return str(o)
    if op == 'bool': return bool(o)
    if op == 'type': return type(o).__name__
    if op == 'keep': pinned.add(m['id']); return None
    raise RuntimeError('unknown op ' + op)
ns = {}
def serve(m):
    try: send({'ok': enc(run(m))})
    except SystemExit: raise
    except BaseException as e:
        send({'err': type(e).__name__ + ': ' + str(e)})
while True: serve(recv())
`;
  let rfd = -1, wfd = -1, buf = '', child = null;
  const fns = [];
  const dead = [];
  const reg = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry((id) => dead.push(id)) : null;
  const start = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-py-'));
    const rqp = path.join(dir, 'rq'), rsp = path.join(dir, 'rs'), script = path.join(dir, 'bridge.py');
    fs.writeFileSync(script, BRIDGE);
    for (const f of [rqp, rsp]) {
      const r = cp.spawnSync('mkfifo', [f]);
      if (r.status !== 0) throw new Error('use py needs mkfifo (macOS / Linux)');
    }
    const py = process.env.WORLD_PYTHON || 'python3';
    const chk = cp.spawnSync(py, ['-c', 'pass'], { stdio: 'ignore' });
    if (chk.error || chk.status !== 0) throw new Error(`can't start Python ('${py}'). Install python3, or set WORLD_PYTHON=/path/to/python`);
    const mb = +(process.env.WORLD_PY_MB || 256);
    child = cp.spawn(py, [script, rqp, rsp, String(mb * 1024 * 1024)], { stdio: ['ignore', 'inherit', 'inherit'] });
    child.unref();
    let err = null;
    child.on('error', (e) => { err = e; });
    // เปิด pipe ฝั่งเขียน: รอจน python เปิดฝั่งอ่าน (ถ้า python ไม่ขึ้นภายในเวลาที่กำหนด = error)
    const t0 = Date.now();
    for (;;) {
      try { wfd = fs.openSync(rqp, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); break; }
      catch (e) {
        if (e.code !== 'ENXIO') throw e;
        if (Date.now() - t0 > 20000) throw new Error(`can't start Python ('${py}'). Install python3, or set WORLD_PYTHON=/path/to/python`);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
      }
    }
    rfd = fs.openSync(rsp, 'r');
    process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } });
    if (err) throw err;
  };
  const write = (m) => {
    const b = Buffer.from(JSON.stringify(m) + '\n', 'utf8');
    let off = 0;
    while (off < b.length) {
      try { off += fs.writeSync(wfd, b, off); }
      catch (e) { if (e.code === 'EAGAIN') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1); continue; } throw e; }
    }
  };
  const chunk = Buffer.alloc(1 << 16);
  const readMsg = () => {
    for (;;) {
      const nl = buf.indexOf('\n');
      if (nl >= 0) { const line = buf.slice(0, nl); buf = buf.slice(nl + 1); return JSON.parse(line); }
      const n = fs.readSync(rfd, chunk, 0, chunk.length, null);
      if (n === 0) throw new Error('the Python bridge stopped (see the Python error above)');
      buf += chunk.toString('utf8', 0, n);
    }
  };
  // JS -> JSON สำหรับส่งให้ Python
  const enc = (v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'function' && v.$py === undefined) { fns.push(v); return { $fn: fns.length - 1 }; }
    if (v && v.$py !== undefined) return { $py: v.$py };
    if (Array.isArray(v)) return v.$tuple ? { $tuple: v.map(enc) } : v.map(enc);
    if (v && v.$kw) return { $kw: Object.fromEntries(Object.entries(v.$kw).map(([k, x]) => [k, enc(x)])) };
    if (typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
    return v;
  };
  const dec = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(dec);
    if (v.$py !== undefined) return handle(v);
    if (v.$big !== undefined) return Number(v.$big);
    if (v.$num !== undefined) return Number(v.$num.replace('inf', 'Infinity'));
    const o = {};
    for (const k of Object.keys(v)) o[k] = dec(v[k]);
    return o;
  };
  const rpc = (m) => {
    if (rfd < 0) start();
    if (dead.length) { const ids = dead.splice(0); write({ op: 'free', ids }); handleReply(); }
    write(m);
    return handleReply();
  };
  const handleReply = () => {
    for (;;) {
      const r = readMsg();
      if (r.cb !== undefined) { // Python เรียก callback ของ World
        let out;
        try { out = { ret: enc(fns[r.cb](...r.args.map(dec))) }; } catch (e) { out = { cberr: W.msg(e) }; }
        write(out);
        continue;
      }
      if (r.err !== undefined) throw new Error('python: ' + r.err);
      return dec(r.ok);
    }
  };
  const handle = (h) => {
    const id = h.$py;
    const target = function () {};
    const p = new Proxy(target, {
      get(t, k) {
        if (k === '$py') return id;
        if (k === '$pyt') return h.t;
        if (typeof k === 'symbol') return k === Symbol.toPrimitive ? () => py.repr(p) : undefined;
        if (k === 'then' || k === '$w' || k === '$type' || k === 'toJSON' || k === 'prototype' || k === 'constructor') return undefined;
        return rpc({ op: 'getattr', id, name: k });
      },
      set(t, k, v) { rpc({ op: 'setattr', id, name: String(k), v: enc(v) }); return true; },
      apply(t, self, a) { return rpc({ op: 'call', id, args: a.map(enc) }); },
      has() { return false; },
      ownKeys() { return ['prototype']; },
      getOwnPropertyDescriptor(t, k) { return Object.getOwnPropertyDescriptor(t, k); },
    });
    if (reg) reg.register(p, id);
    return p;
  };
  const py = {
    import: (name) => rpc({ op: 'import', name: String(name) }),
    attr: (o, n) => rpc({ op: 'getattr', id: o.$py, name: n }),
    setattr: (o, n, v) => rpc({ op: 'setattr', id: o.$py, name: n, v: enc(v) }),
    callm: (o, n, a) => rpc({ op: 'callm', id: o.$py, name: n, args: a.map(enc) }),
    index: (o, k) => rpc({ op: 'getitem', id: o.$py, key: enc(k) }),
    setindex: (o, k, v) => rpc({ op: 'setitem', id: o.$py, key: enc(k), v: enc(v) }),
    len: (o) => rpc({ op: 'len', id: o.$py }),
    list: (o) => rpc({ op: 'list', id: o.$py }),
    repr: (o) => rpc({ op: 'repr', id: o.$py }),
    bool: (o) => rpc({ op: 'bool', id: o.$py }),
    type: (o) => rpc({ op: 'type', id: o.$py }),
  };
  // use py  -> ตัวช่วย: py.kw({...}) ส่ง keyword argument, py.keep(x), py.eval("..."), py.exec("...")
  py.helper = {
    kw: (m) => ({ $kw: m || {} }),
    keep: (o) => { if (o && o.$py !== undefined) rpc({ op: 'keep', id: o.$py }); return o; },
    eval: (code) => rpc({ op: 'eval', code: String(code) }),
    exec: (code) => rpc({ op: 'exec', code: String(code) }),
    import: (n) => py.import(n),
    type: (o) => (o && o.$py !== undefined ? py.type(o) : W.g.type(o)),
  };
  return py;
}

// UI ของ World: use ui  ->  ui.app("ชื่อ", view)  view คืนต้นไม้ของ element ทุกครั้งที่ state เปลี่ยน
function makeUI(W) {
  const isMap = (o) => o !== null && typeof o === 'object' && !Array.isArray(o) && !o.$v;
  const hasDoc = typeof document !== 'undefined';
  const node = (tag, props, kids) => ({ $v: 1, tag, props: props || {}, kids: flat(kids) });
  const flat = (k) => {
    const out = [];
    const go = (x) => {
      if (x === null || x === undefined || x === false || x === true) return;
      if (Array.isArray(x)) { x.forEach(go); return; }
      out.push(x && x.$v ? x : String(x === null ? '' : W.show(x)));
    };
    go(k);
    return out;
  };
  // props สั้นๆ -> CSS
  const px = (v) => (typeof v === 'number' ? v + 'px' : v);
  const STY = {
    color: (v) => ['color', v], bg: (v) => ['background', v], size: (v) => ['font-size', px(v)],
    bold: (v) => ['font-weight', v ? '700' : '400'], pad: (v) => ['padding', px(v)], gap: (v) => ['gap', px(v)],
    radius: (v) => ['border-radius', px(v)], width: (v) => ['width', px(v)], height: (v) => ['height', px(v)],
    maxWidth: (v) => ['max-width', px(v)], align: (v) => ['text-align', v], border: (v) => ['border', v === true ? '1px solid var(--line)' : v],
    grow: (v) => ['flex', v === true ? '1' : String(v)], margin: (v) => ['margin', px(v)], center: (v) => (v ? ['align-items', 'center'] : null),
    wrap: (v) => (v ? ['flex-wrap', 'wrap'] : null), italic: (v) => (v ? ['font-style', 'italic'] : null),
  };
  const split = (props) => {
    const attrs = {}, css = [], on = {};
    for (const k of Object.keys(props || {})) {
      const v = props[k];
      if (v === null || v === undefined) continue;
      if (k.startsWith('on') && typeof v === 'function') on[k.slice(2).toLowerCase()] = v;
      else if (Object.prototype.hasOwnProperty.call(STY, k)) { const r = STY[k](v); if (r) css.push(r[0] + ':' + r[1]); }
      else if (k === 'style') css.push(String(v));
      else attrs[k === 'class' ? 'className' : k] = v;
    }
    if (css.length) attrs.style = css.join(';');
    return { attrs, on };
  };
  const opt = (a, i) => (isMap(a[i]) ? a[i] : {});

  // ---------- วาด / อัปเดต DOM แบบเทียบของเก่า (ไม่สร้างใหม่ทั้งหน้า: ช่องพิมพ์ไม่หลุดโฟกัส)
  const create = (v) => {
    if (typeof v === 'string') return document.createTextNode(v);
    const el = document.createElement(v.tag);
    el.$on = {};
    update(el, { props: {}, kids: [] }, v);
    return el;
  };
  const setAttr = (el, k, val) => {
    if (k === 'value' || k === 'checked' || k === 'selected') { if (el[k] !== val) el[k] = val; return; }
    if (k === 'className' || k === 'style') { if (k === 'style') el.style.cssText = val; else el.className = val; return; }
    if (val === false) el.removeAttribute(k); else el.setAttribute(k, val === true ? '' : String(val));
  };
  const update = (el, ov, nv) => {
    const o = split(ov.props), n = split(nv.props);
    for (const k of Object.keys(o.attrs)) if (!(k in n.attrs)) { if (k === 'style') el.style.cssText = ''; else if (k === 'className') el.className = ''; else el.removeAttribute(k); }
    for (const k of Object.keys(n.attrs)) setAttr(el, k, n.attrs[k]);
    for (const ev of Object.keys(o.on)) if (!(ev in n.on)) { el.removeEventListener(ev, el.$on[ev]); delete el.$on[ev]; }
    for (const ev of Object.keys(n.on)) {
      if (!el.$on[ev]) { el.$on[ev] = (e) => el.$h[ev](e); el.addEventListener(ev, el.$on[ev]); }
    }
    el.$h = n.on;
    const kids = el.childNodes;
    for (let i = 0; i < nv.kids.length; i++) {
      const a = ov.kids[i], b = nv.kids[i], d = kids[i];
      if (a === undefined || !d) el.appendChild(create(b));
      else if (typeof a === 'string' || typeof b === 'string' || a.tag !== b.tag) {
        if (typeof a === 'string' && typeof b === 'string') { if (a !== b) d.nodeValue = b; }
        else el.replaceChild(create(b), d);
      } else update(d, a, b);
    }
    while (el.childNodes.length > nv.kids.length) el.removeChild(el.lastChild);
  };

  let root = null, last = null, view = null, pending = false;
  const draw = () => {
    pending = false;
    if (!root || !view) return;
    let v;
    try { v = flat([view()]); } catch (e) { W.fatal(e); return; }
    const nv = { props: {}, kids: v };
    update(root, last || { props: {}, kids: [] }, nv);
    last = nv;
  };
  const refresh = () => { if (!pending) { pending = true; Promise.resolve().then(draw); } };
  // เรียกฟังก์ชันของผู้ใช้ แล้ววาดใหม่ (ถ้าเป็น async ก็วาดอีกรอบตอนเสร็จ)
  const run = (f, ...a) => {
    if (typeof f !== 'function') return;
    try {
      const r = f(...a.slice(0, Math.max(f.length, 0) || a.length));
      refresh();
      if (r && typeof r.then === 'function') r.then(refresh, (e) => { W.fatal(e); refresh(); });
    } catch (e) { W.fatal(e); refresh(); }
  };
  const need = () => { if (!hasDoc) throw new Error('this is a UI app — build it for the browser:  node world.js web file.w --serve'); };

  const stack = ['home'];
  W.uiRefresh = () => refresh();
  if (hasDoc) addEventListener('popstate', () => { if (stack.length > 1) { stack.pop(); refresh(); } });
  const ui = {
    get screen() { return stack[stack.length - 1]; },
    go: (name) => { stack.push(String(name)); if (hasDoc) history.pushState({ w: stack.length }, ''); refresh(); return null; },
    back: () => { if (stack.length > 1 && hasDoc) history.back(); else refresh(); return null; },
    home: (name) => { stack.length = 0; stack.push(name == null ? 'home' : String(name)); refresh(); return null; },
    app: (title, v) => {
      need();
      if (typeof title === 'function') { v = title; title = null; }
      if (title) document.title = String(title);
      view = v;
      root = document.getElementById('app') || document.body.appendChild(document.createElement('div'));
      root.className = 'w-app';
      draw();
    },
    refresh,
    title: (t) => { if (hasDoc) document.title = String(t); },
    el: (tag, props, kids) => node(String(tag), isMap(props) ? props : {}, isMap(props) ? kids : props),
    text: (s, p) => node('span', opt([p], 0), [s]),
    h1: (s, p) => node('h1', opt([p], 0), [s]), h2: (s, p) => node('h2', opt([p], 0), [s]), h3: (s, p) => node('h3', opt([p], 0), [s]),
    p: (s, p) => node('p', opt([p], 0), [s]),
    col: (kids, p) => node('div', Object.assign({ class: 'w-col' }, opt([p], 0)), kids),
    row: (kids, p) => node('div', Object.assign({ class: 'w-row' }, opt([p], 0)), kids),
    card: (kids, p) => node('div', Object.assign({ class: 'w-card' }, opt([p], 0)), kids),
    space: (n) => node('div', { style: 'flex:' + (n === undefined ? '1' : '0 0 ' + px(n)) }, []),
    line: () => node('hr', { class: 'w-line' }, []),
    button: (label, f, p) => node('button', Object.assign({ class: 'w-btn', type: 'button', onClick: () => run(f) }, opt([p], 0)), [label]),
    input: (value, f, ph, p) => {
      const pr = isMap(ph) ? ph : p;
      return node('input', Object.assign({ class: 'w-input', value: value === null || value === undefined ? '' : String(value),
        placeholder: typeof ph === 'string' ? ph : null, onInput: (e) => run(f, e.target.value),
        onKeydown: (e) => { if (e.key === 'Enter' && pr && typeof pr.enter === 'function') run(pr.enter); } }, pr ? Object.assign({}, pr, { enter: null }) : {}), []);
    },
    area: (value, f, ph, p) => node('textarea', Object.assign({ class: 'w-input w-area', value: value === null || value === undefined ? '' : String(value),
      placeholder: typeof ph === 'string' ? ph : null, onInput: (e) => run(f, e.target.value) }, isMap(ph) ? ph : opt([p], 0)), []),
    check: (on, f, label, p) => node('label', Object.assign({ class: 'w-check' }, isMap(label) ? label : opt([p], 0)), [
      node('input', { type: 'checkbox', checked: !!on, onChange: (e) => run(f, e.target.checked) }, []),
      typeof label === 'string' ? node('span', {}, [label]) : null]),
    select: (options, value, f, p) => node('select', Object.assign({ class: 'w-input', onChange: (e) => run(f, e.target.value) }, opt([p], 0)),
      (options || []).map((o) => node('option', { value: String(o), selected: String(o) === String(value) }, [o]))),
    image: (src, p) => node('img', Object.assign({ src: String(src), class: 'w-img' }, opt([p], 0)), []),
    link: (label, url, p) => node('a', Object.assign({ href: String(url), target: '_blank', rel: 'noopener' }, opt([p], 0)), [label]),
    list: (items, f, p) => node('div', Object.assign({ class: 'w-col' }, opt([p], 0)), (items || []).map((x, i) => f(x, i))),
    every: (sec, f) => { const id = setInterval(() => run(f), sec * 1000); return id; },
    after: (sec, f) => setTimeout(() => run(f), sec * 1000),
    stop: (id) => { clearInterval(id); clearTimeout(id); },
    load: (k, d) => { try { const s = localStorage.getItem('world:' + k); return s === null ? (d === undefined ? null : d) : JSON.parse(s); } catch (e) { return d === undefined ? null : d; } },
    save: (k, v) => { try { localStorage.setItem('world:' + k, JSON.stringify(v)); } catch (e) { /* storage ปิดอยู่ */ } return v; },
  };
  return ui;
}

// ======================================================================
// lexer
// ======================================================================
const KEYWORDS = new Set(['let', 'fn', 'if', 'else', 'while', 'for', 'in', 'return',
  'true', 'false', 'nil', 'use', 'and', 'or', 'not', 'import', 'try', 'catch', 'throw']);
const ID_RE = /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u;

const TOKEN = new RegExp(
  '(?<ws>[ \\t\\r]+|#[^\\n]*)' +
  '|(?<nl>\\n)' +
  '|(?<num>\\d+\\.\\d+|\\d+)' +
  '|(?<str>"(?:\\\\.|[^"\\\\])*")' +
  '|(?<id>[\\p{L}_][\\p{L}\\p{M}\\p{N}_]*)' +
  '|(?<op>\\?\\?|\\?\\.|\\?|=>|\\.\\.|==|!=|<=|>=|[-+*/%<>=(){}\\[\\],.:])',
  'uy');

function lex(src, line0 = 1, col0 = 1) {
  const toks = [];
  let pos = 0, line = line0, ls = -(col0 - 1); // ls = ตำแหน่งต้นบรรทัด (ใช้คำนวณคอลัมน์)
  while (pos < src.length) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    const col = pos - ls + 1;
    if (!m) {
      const ch = String.fromCodePoint(src.codePointAt(pos));
      throw new WorldError(ch === '"' ? 'this text is never closed (missing closing ")' : `unexpected character '${ch}'`,
        { l: line, c: col, n: ch.length });
    }
    let kind = Object.keys(m.groups).find((k) => m.groups[k] !== undefined);
    const text = m[0];
    if (kind === 'id' && KEYWORDS.has(text)) kind = 'kw';
    if (kind !== 'ws' && kind !== 'nl') toks.push({ k: kind, v: text, line, col, len: text.length });
    const nls = text.split('\n').length - 1;
    if (nls) { line += nls; ls = pos + text.lastIndexOf('\n') + 1; }
    pos += text.length;
  }
  toks.push({ k: 'eof', v: '', line, col: pos - ls + 1, len: 0 });
  return toks;
}

// ======================================================================
// parser  (ทุก node มี p = {l: บรรทัด, c: คอลัมน์, n: ความยาว} เอาไว้ชี้ error)
// ======================================================================
const ESC = { n: '\n', t: '\t', '"': '"', '\\': '\\', '{': '{', '}': '}' };
const unescape = (s) => s.replace(/\\(.)/g, (m, c) => (Object.prototype.hasOwnProperty.call(ESC, c) ? ESC[c] : c));
const tokPos = (t) => ({ l: t.line, c: t.col, n: Math.max(1, t.len) });

class Parser {
  constructor(toks) { this.t = toks; this.i = 0; this.depth = 0; }
  peek(k = 0) { return this.t[Math.min(this.i + k, this.t.length - 1)]; }
  next() { const t = this.peek(); this.i++; return t; }
  at(v, k = 0) { const t = this.peek(k); return (t.k === 'op' || t.k === 'kw') && t.v === v; }
  errTok(msg, tok, help) { return new WorldError(msg, tokPos(tok), help); }
  eat(v) {
    if (this.at(v)) return this.next();
    const t = this.peek();
    throw this.errTok(`expected '${v}' but found '${t.v || 'end of file'}'`, t);
  }
  ident() {
    const t = this.next();
    if (t.k !== 'id') throw this.errTok(`expected a name but found '${t.v || 'end of file'}'`, t);
    return t.v;
  }
  span(st) {
    const last = this.t[this.i - 1];
    if (!last || last.line !== st.line) return { l: st.line, c: st.col, n: Math.max(1, st.len) };
    return { l: st.line, c: st.col, n: Math.max(1, last.col + last.len - st.col) };
  }
  node(st, o) { o.p = this.span(st); return o; }

  program() {
    const out = [];
    while (this.peek().k !== 'eof') out.push(this.stmt());
    return out;
  }
  block() {
    const open = this.eat('{');
    this.depth++;
    const out = [];
    while (!this.at('}')) {
      if (this.peek().k === 'eof') throw this.errTok("this '{' is never closed", open);
      out.push(this.stmt());
    }
    this.eat('}');
    this.depth--;
    return out;
  }
  params() {
    this.eat('(');
    const ps = [];
    while (!this.at(')')) {
      const t = this.peek();
      const name = this.ident();
      let ann = null;
      if (this.at(':')) { this.next(); ann = this.typeRef(); }
      ps.push({ name, ann, p: tokPos(t) });
      if (!this.at(')')) this.eat(',');
    }
    this.eat(')');
    return ps;
  }
  typeRef() {
    const st = this.peek();
    if (this.at('{')) { // {Int} = map ที่ค่าเป็น Int
      this.next();
      const of = this.typeRef();
      this.eat('}');
      return this.optType(st, this.node(st, { t: 'mapT', of }));
    }
    if (this.at('[')) {
      this.next();
      const of = this.typeRef();
      this.eat(']');
      return this.optType(st, this.node(st, { t: 'list', of }));
    }
    let name = this.ident();
    while (this.at('.') && this.peek(1).k === 'id') { this.next(); name += '.' + this.ident(); }
    return this.optType(st, this.node(st, { t: 'name', name }));
  }
  optType(st, t) { // Text?  = Text หรือ nil
    while (this.at('?')) { this.next(); t = this.node(st, { t: 'opt', of: t }); }
    return t;
  }

  stmt() {
    const st = this.peek();
    if (this.at('use')) { // use math  /  use py.cv2  /  use py.numpy as np
      this.next();
      let mod = this.ident();
      while (this.at('.') && this.peek(1).k === 'id') { this.next(); mod += '.' + this.ident(); }
      let name = mod.split('.').pop();
      if (this.peek().k === 'id' && this.peek().v === 'as' && this.peek().line === st.line) { this.next(); name = this.ident(); }
      const node = { t: 'use', name };
      if (mod !== name) node.mod = mod;
      return this.node(st, node);
    }
    if (st.k === 'id' && st.v === 'extern' && (this.at('fn', 1) || (this.peek(1).k === 'str' && this.at('fn', 2)))) {
      if (this.depth > 0) throw this.errTok('extern must be at the top level of the file', st);
      this.next();
      let lib = null;
      if (this.peek().k === 'str') lib = this.next().v.slice(1, -1);
      this.eat('fn');
      const nt = this.peek();
      const name = this.ident();
      const params = this.params();
      let ret = null;
      if (this.at(':')) { this.next(); ret = this.typeRef(); }
      return this.node(st, { t: 'extern', lib, name, np: tokPos(nt), params, ret });
    }
    if (this.at('import')) {
      if (this.depth > 0) throw this.errTok('import must be at the top level of the file, not inside { }', st);
      this.next();
      const s = this.next();
      if (s.k !== 'str') throw this.errTok('import needs a file path in quotes', s, 'example: import "lib/util"');
      const raw = s.v.slice(1, -1);
      let name;
      if (this.peek().k === 'id' && this.peek().v === 'as') { this.next(); name = this.ident(); }
      else {
        name = path.basename(raw).replace(/\.w$/, '');
        if (!ID_RE.test(name) || KEYWORDS.has(name)) {
          throw this.errTok(`"${name}" can't be used as a name`, s, `pick a name: import "${raw}" as mylib`);
        }
      }
      return this.node(st, { t: 'import', path: raw, name, pp: tokPos(s) });
    }
    if (this.at('let')) {
      this.next();
      const nt = this.peek();
      const name = this.ident();
      let ann = null;
      if (this.at(':')) { this.next(); ann = this.typeRef(); }
      this.eat('=');
      return this.node(st, { t: 'let', name, np: tokPos(nt), ann, e: this.expr() });
    }
    if (st.k === 'id' && st.v === 'type' && this.peek(1).k === 'id' && this.at('{', 2)) {
      this.next();
      const nt = this.peek();
      const name = this.ident();
      this.eat('{');
      const fields = [];
      while (!this.at('}')) {
        const ft = this.peek();
        const fname = this.ident();
        this.eat(':');
        fields.push({ name: fname, ann: this.typeRef(), p: tokPos(ft) });
        if (this.at(',')) this.next();
      }
      this.eat('}');
      return this.node(st, { t: 'type', name, np: tokPos(nt), fields });
    }
    const isAsyncFn = st.k === 'id' && st.v === 'async' && this.at('fn', 1) && this.peek(2).k === 'id';
    if (isAsyncFn || (this.at('fn') && this.peek(1).k === 'id')) {
      if (isAsyncFn) this.next();
      this.next();
      const nt = this.peek();
      const name = this.ident();
      const params = this.params();
      let ret = null;
      if (this.at(':')) { this.next(); ret = this.typeRef(); }
      let body;
      if (this.at('=')) {
        this.next();
        const e = this.expr();
        body = [{ t: 'return', e, p: e.p, arrow: true }];
      } else body = this.block();
      return this.node(st, { t: 'fn', name, np: tokPos(nt), params, ret, body, async: isAsyncFn });
    }
    if (this.at('if')) return this.ifStmt();
    if (this.at('while')) {
      this.next();
      const cond = this.expr();
      return this.node(st, { t: 'while', cond, body: this.block() });
    }
    if (this.at('for')) {
      this.next();
      const name = this.ident();
      this.eat('in');
      const iter = this.expr();
      return this.node(st, { t: 'for', name, iter, body: this.block() });
    }
    if (this.at('try')) {
      this.next();
      const body = this.block();
      this.eat('catch');
      let v = null;
      if (this.peek().k === 'id') v = this.ident();
      return this.node(st, { t: 'try', body, v, catch: this.block() });
    }
    if (this.at('throw')) { this.next(); return this.node(st, { t: 'throw', e: this.expr() }); }
    if (this.at('return')) {
      this.next();
      const nt = this.peek();
      if (nt.k === 'eof' || this.at('}') || nt.line !== st.line) return this.node(st, { t: 'return', e: null });
      return this.node(st, { t: 'return', e: this.expr() });
    }
    const e = this.expr();
    if (this.at('=')) { this.next(); return this.node(st, { t: 'assign', target: e, e: this.expr() }); }
    return this.node(st, { t: 'expr', e });
  }
  ifStmt() {
    const st = this.eat('if');
    const cond = this.expr();
    const then = this.block();
    let els = null;
    if (this.at('else')) {
      this.next();
      els = this.at('if') ? [this.ifStmt()] : this.block();
    }
    return this.node(st, { t: 'if', cond, then, else: els });
  }

  expr() { return this.coalesce(); }
  coalesce() { // a ?? b : ถ้า a เป็น nil ใช้ b
    const st = this.peek();
    let l = this.or();
    while (this.at('??')) { this.next(); l = this.node(st, { t: 'nn', a: l, b: this.or() }); }
    return l;
  }
  or() {
    const st = this.peek();
    let l = this.and();
    while (this.at('or')) { this.next(); l = this.node(st, { t: 'or', a: l, b: this.and() }); }
    return l;
  }
  and() {
    const st = this.peek();
    let l = this.not();
    while (this.at('and')) { this.next(); l = this.node(st, { t: 'and', a: l, b: this.not() }); }
    return l;
  }
  not() {
    const st = this.peek();
    if (this.at('not')) { this.next(); return this.node(st, { t: 'not', e: this.not() }); }
    return this.eq();
  }
  eq() {
    const st = this.peek();
    let l = this.cmp();
    while (this.at('==') || this.at('!=')) {
      const op = this.next().v;
      l = this.node(st, { t: 'bin', op, a: l, b: this.cmp() });
    }
    return l;
  }
  cmp() {
    const st = this.peek();
    let l = this.rng();
    while (['<', '>', '<=', '>='].some((o) => this.at(o))) {
      const op = this.next().v;
      l = this.node(st, { t: 'bin', op, a: l, b: this.rng() });
    }
    return l;
  }
  rng() {
    const st = this.peek();
    const l = this.add();
    if (this.at('..')) { this.next(); return this.node(st, { t: 'range', a: l, b: this.add() }); }
    return l;
  }
  add() {
    const st = this.peek();
    let l = this.mul();
    while (this.at('+') || this.at('-')) {
      const op = this.next().v;
      l = this.node(st, { t: 'bin', op, a: l, b: this.mul() });
    }
    return l;
  }
  mul() {
    const st = this.peek();
    let l = this.unary();
    while (this.at('*') || this.at('/') || this.at('%')) {
      const op = this.next().v;
      l = this.node(st, { t: 'bin', op, a: l, b: this.unary() });
    }
    return l;
  }
  unary() {
    const st = this.peek();
    if (this.at('-')) { this.next(); return this.node(st, { t: 'neg', e: this.unary() }); }
    if (st.k === 'id' && st.v === 'await' && this.startsExpr(this.peek(1), st)) {
      this.next();
      return this.node(st, { t: 'await', e: this.unary() });
    }
    return this.post();
  }
  // await / new เป็นคำพิเศษแค่ตอนที่ตามด้วยนิพจน์ในบรรทัดเดียวกัน (ตัวแปรชื่อ await / new ยังใช้ได้)
  startsExpr(t, from) {
    if (t.line !== from.line) return false;
    if (t.k === 'num' || t.k === 'str' || t.k === 'id') return true;
    if (t.k === 'kw') return ['true', 'false', 'nil', 'fn', 'not'].includes(t.v);
    return t.k === 'op' && (t.v === '(' || t.v === '[' || t.v === '{');
  }
  post() {
    const st = this.peek();
    let e = this.prim();
    for (;;) {
      const sameLine = this.peek().line === this.t[this.i - 1].line;
      if (this.at('(') && sameLine) {
        this.next();
        const args = [];
        while (!this.at(')')) {
          args.push(this.expr());
          if (!this.at(')')) this.eat(',');
        }
        this.eat(')');
        e = this.node(st, { t: 'call', f: e, args });
      } else if (this.at('[') && sameLine) {
        this.next();
        const i = this.expr();
        this.eat(']');
        e = this.node(st, { t: 'index', o: e, i });
      } else if (this.at('.') || this.at('?.')) {
        const opt = this.next().v === '?.';
        const nt = this.peek();
        const name = nt.k === 'kw' && /^[a-z]+$/.test(nt.v) ? this.next().v : this.ident(); // x.import, x.type ... ชื่อที่ตรงกับคำสงวนก็ใช้เป็นชื่อ field ได้
        e = this.node(st, { t: 'attr', o: e, name, np: tokPos(nt), opt });
      } else return e;
    }
  }
  // match x { 1, 2 => ...   "a" => { ... }   0..10 => ...   Text => ...   n if n > 9 => ...   _ => ... }
  tryMatch() {
    const st = this.peek(), save = this.i;
    this.next();
    let subject;
    try { subject = this.expr(); } catch (e) { this.i = save; return null; }
    if (!this.at('{') || this.peek().line !== this.t[this.i - 1].line) { this.i = save; return null; }
    const open = this.next();
    this.depth++;
    const arms = [];
    while (!this.at('}')) {
      if (this.peek().k === 'eof') throw this.errTok("this '{' is never closed", open);
      const at = this.peek();
      const pats = [];
      const oldNL = this.noLambda;
      this.noLambda = true;
      for (;;) {
        const pt = this.peek();
        const e = this.rng();
        let pat;
        if (e.t === 'var' && e.name === '_') pat = { k: 'wild' };
        else if (e.t === 'var' && /^\p{Lu}/u.test(e.name)) pat = { k: 'type', name: e.name };
        else if (e.t === 'var') pat = { k: 'bind', name: e.name };
        else if (e.t === 'range') pat = { k: 'range', a: e.a, b: e.b };
        else pat = { k: 'val', e };
        pat.p = e.p || tokPos(pt);
        pats.push(pat);
        if (this.at(',')) { this.next(); continue; }
        break;
      }
      let guard = null;
      if (this.at('if')) { this.next(); guard = this.or(); }
      this.noLambda = oldNL;
      if (pats.some((x) => x.k === 'bind') && pats.length > 1) throw this.errTok("a name pattern can't be combined with ','", at, 'use one arm per name, or a guard:  n if n == 1 or n == 2 => ...');
      this.eat('=>');
      let body = null, e = null;
      if (this.at('{')) body = this.block(); else e = this.expr();
      if (this.at(',')) this.next();
      arms.push({ pats, guard, body, e, p: this.span(at), wild: !guard && pats.some((x) => x.k === 'wild' || x.k === 'bind') });
    }
    this.eat('}');
    this.depth--;
    return this.node(st, { t: 'match', subject, arms });
  }
  lam(st, params, isAsync) {
    const body = this.at('{') ? this.block() : (() => { const e = this.expr(); return [{ t: 'return', e, p: e.p }]; })();
    return this.node(st, { t: 'lam', params, body, async: !!isAsync });
  }
  isLambda(k0 = 0) {
    let depth = 0, k = k0;
    for (;;) {
      const t = this.peek(k);
      if (t.k === 'eof') return false;
      if (this.at('(', k)) depth++;
      else if (this.at(')', k)) {
        depth--;
        if (depth === 0) return this.at('=>', k + 1);
      }
      k++;
    }
  }
  string(tok) {
    const raw = tok.v;
    const body = raw.slice(1, -1);
    const parts = [];
    let last = 0;
    for (const m of body.matchAll(/(?<!\\)\{([^{}]*)\}/g)) {
      parts.push(unescape(body.slice(last, m.index)));
      const off = m.index + 2; // ข้าม " กับ { ที่ต้นสตริง -> ตำแหน่งของโค้ดใน {}
      const before = raw.slice(0, off);
      const nl = before.split('\n').length - 1;
      const line = tok.line + nl;
      const col = nl === 0 ? tok.col + off : off - before.lastIndexOf('\n');
      const sub = new Parser(lex(m[1], line, col));
      const e = sub.expr();
      if (sub.peek().k !== 'eof') throw sub.errTok(`unexpected '${sub.peek().v}' inside { }`, sub.peek());
      parts.push(e);
      last = m.index + m[0].length;
    }
    parts.push(unescape(body.slice(last)));
    return { t: 'str', parts, p: tokPos(tok) };
  }
  prim() {
    const t = this.peek();
    if (t.k === 'num') {
      this.next();
      const fl = t.v.includes('.');
      return this.node(t, { t: 'lit', v: fl ? parseFloat(t.v) : parseInt(t.v, 10), float: fl });
    }
    if (t.k === 'str') { this.next(); return this.string(t); }
    if (this.at('true')) { this.next(); return this.node(t, { t: 'lit', v: true }); }
    if (this.at('false')) { this.next(); return this.node(t, { t: 'lit', v: false }); }
    if (this.at('nil')) { this.next(); return this.node(t, { t: 'lit', v: null }); }
    if (t.k === 'id' && t.v === 'match' && !this.at('=>', 1) && this.peek(1).line === t.line) {
      const m = this.tryMatch();
      if (m) return m;
    }
    if (t.k === 'id' && t.v === 'async') {
      const n1 = this.peek(1);
      if (this.at('fn', 1) && this.at('(', 2)) { this.next(); this.next(); const params = this.params(); return this.node(t, { t: 'lam', params, body: this.block(), async: true }); }
      if (n1.k === 'id' && this.at('=>', 2)) { this.next(); this.next(); this.next(); return this.lam(t, [{ name: n1.v, ann: null, p: tokPos(n1) }], true); }
      if (this.at('(', 1) && this.isLambda(1)) { this.next(); const ps = this.params(); this.eat('=>'); return this.lam(t, ps, true); }
    }
    if (t.k === 'id' && t.v === 'new' && this.peek(1).k === 'id' && this.peek(1).line === t.line && !this.at('=>', 1)) {
      this.next();
      const ft = this.peek();
      let f = this.node(ft, { t: 'var', name: this.ident() });
      while (this.at('.') && this.peek(1).k === 'id') {
        this.next();
        const nt = this.peek();
        f = this.node(ft, { t: 'attr', o: f, name: this.ident(), np: tokPos(nt) });
      }
      const args = [];
      if (this.at('(') && this.peek().line === this.t[this.i - 1].line) {
        this.next();
        while (!this.at(')')) {
          args.push(this.expr());
          if (!this.at(')')) this.eat(',');
        }
        this.eat(')');
      }
      return this.node(t, { t: 'new', f, args });
    }
    if (t.k === 'id') {
      if (this.at('=>', 1) && !this.noLambda) { this.next(); this.next(); return this.lam(t, [{ name: t.v, ann: null, p: tokPos(t) }]); }
      this.next();
      return this.node(t, { t: 'var', name: t.v });
    }
    if (this.at('fn')) {
      this.next();
      const params = this.params();
      return this.node(t, { t: 'lam', params, body: this.block() });
    }
    if (this.at('(')) {
      if (!this.noLambda && this.isLambda()) {
        const ps = this.params();
        this.eat('=>');
        return this.lam(t, ps);
      }
      this.next();
      const e = this.expr();
      this.eat(')');
      return e;
    }
    if (this.at('[')) {
      this.next();
      const items = [];
      while (!this.at(']')) {
        items.push(this.expr());
        if (!this.at(']')) this.eat(',');
      }
      this.eat(']');
      return this.node(t, { t: 'list', items });
    }
    if (this.at('{')) {
      this.next();
      const pairs = [];
      while (!this.at('}')) {
        const kt = this.next();
        let key;
        if (kt.k === 'id') key = { t: 'lit', v: kt.v, p: tokPos(kt) };
        else if (kt.k === 'str') key = this.string(kt);
        else throw this.errTok(`bad map key '${kt.v || 'end of file'}'`, kt, 'keys are names or "text"');
        this.eat(':');
        pairs.push([key, this.expr()]);
        if (!this.at('}')) this.eat(',');
      }
      this.eat('}');
      return this.node(t, { t: 'map', pairs });
    }
    throw this.errTok(`unexpected '${t.v || 'end of file'}'`, t);
  }
}

// ======================================================================
// type checker (gradual typing: ไม่ใส่ type = Any ผ่านเสมอ, ใส่แล้วถึงจะตรวจ)
// ======================================================================
const TY = {
  any: { k: 'any' }, int: { k: 'int' }, num: { k: 'num' }, text: { k: 'text' },
  bool: { k: 'bool' }, nil: { k: 'nil' }, map: { k: 'map' },
};
const listOf = (of) => ({ k: 'list', of });
// T? = T หรือ nil
const optOf = (t) => (t.k === 'opt' || t.k === 'any' || t.k === 'nil' ? t : { k: 'opt', of: t });
const strip = (t) => (t.k === 'opt' ? t.of : t);
const fnT = (params, ret, min, max, extra) => Object.assign({ k: 'fn', params, ret, min, max }, extra || {});
const isNum = (t) => t.k === 'int' || t.k === 'num';
const tstr = (t) => {
  switch (t.k) {
    case 'any': return 'Any'; case 'int': return 'Int'; case 'num': return 'Num'; case 'text': return 'Text';
    case 'bool': return 'Bool'; case 'nil': return 'Nil'; case 'map': return 'Map';
    case 'list': return '[' + tstr(t.of) + ']';
    case 'opt': return tstr(t.of) + '?';
    case 'fn': return 'Fn';
    case 'struct': return t.name;
    case 'module': return 'module ' + t.name;
    default: return '?';
  }
};
const same = (a, b) => {
  if (a.k !== b.k) return false;
  if (a.k === 'list' || a.k === 'opt') return same(a.of, b.of);
  if (a.k === 'struct' || a.k === 'fn' || a.k === 'module') return a === b;
  return true;
};
const join = (a, b) => {
  if (same(a, b)) return a;
  if (a.k === 'any' || b.k === 'any') return TY.any;
  if (a.k === 'nil') return optOf(b);
  if (b.k === 'nil') return optOf(a);
  if (a.k === 'opt' || b.k === 'opt') { const j = join(strip(a), strip(b)); return j.k === 'any' ? j : optOf(j); }
  return isNum(a) && isNum(b) ? TY.num : TY.any;
};
function assignable(from, to) {
  if (to.k === 'any' || from.k === 'any') return true;
  if (to.k === 'opt') return from.k === 'nil' || assignable(strip(from), to.of);
  if (from.k === 'opt') return false; // อาจเป็น nil แต่ปลายทางไม่รับ nil
  if (from.k === 'nil') return to.k === 'nil';
  if (to.k === 'num' && from.k === 'int') return true;
  if (to.k === 'list') return from.k === 'list' && assignable(from.of, to.of);
  if (to.k === 'fn') return from.k === 'fn';
  if (to.k === 'map') return from.k === 'map' || from.k === 'struct';
  if (to.k === 'struct' || to.k === 'module') return from === to;
  return from.k === to.k;
}
function convHint(from, to) {
  if (from.k === 'opt' && assignable(from.of, to)) return 'it may be nil: check first with  if x != nil { ... }  or give a default:  x ?? ...';
  if (from.k === 'nil' && to.k !== 'nil') return `if nil is allowed, declare the type as ${tstr(to)}?`;
  if (to.k === 'int' && from.k === 'num') return 'use int(x) to drop the decimals (note: x / y always gives Num)';
  if ((to.k === 'int' || to.k === 'num') && from.k === 'text') return `use ${to.k === 'int' ? 'int' : 'num'}("...") to convert text to a number`;
  if (to.k === 'text' && (isNum(from) || from.k === 'bool')) return 'use str(x) to convert to text';
  if (to.k === 'struct' && from.k === 'map') return `create it with ${to.name}(...)`;
  return null;
}

function lev(a, b) {
  const m = [...a], n = [...b];
  let prev = Array.from({ length: n.length + 1 }, (_, i) => i);
  for (let i = 1; i <= m.length; i++) {
    const cur = [i];
    for (let j = 1; j <= n.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (m[i - 1] === n[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n.length];
}
function suggest(name, cands) {
  let best = null, bd = Infinity;
  for (const c of cands) {
    if (c === name) continue;
    const d = lev(name, c);
    if (d < bd) { bd = d; best = c; }
  }
  return bd <= ([...name].length <= 3 ? 1 : 2) ? best : null;
}
const FOREIGN = {
  print: 'say', println: 'say', puts: 'say', echo: 'say', True: 'true', False: 'false', None: 'nil', null: 'nil',
  undefined: 'nil', length: 'len', size: 'len', string: 'str', float: 'num', double: 'num', number: 'num',
};
const TYPE_HINT = {
  String: 'Text', string: 'Text', str: 'Text', Integer: 'Int', int: 'Int', Float: 'Num', float: 'Num', Number: 'Num',
  number: 'Num', Double: 'Num', Boolean: 'Bool', bool: 'Bool', Dict: 'Map', dict: 'Map', Object: 'Map',
};

class Scope {
  constructor(parent) { this.parent = parent; this.vars = new Map(); }
  lookup(n) { for (let s = this; s; s = s.parent) if (s.vars.has(n)) return s.vars.get(n); return null; }
  names() { const o = new Set(); for (let s = this; s; s = s.parent) for (const k of s.vars.keys()) o.add(k); return [...o]; }
}

const BUILTIN_TYPES = (() => {
  const x = (name) => [{ name, type: TY.any }];
  return {
    say: fnT(null, TY.nil, 0, Infinity, { name: 'say' }),
    len: fnT(x('x'), TY.int, 1, 1, { name: 'len' }),
    str: fnT(x('x'), TY.text, 1, 1, { name: 'str' }),
    int: fnT(x('x'), TY.int, 1, 1, { name: 'int' }),
    num: fnT(x('x'), TY.num, 1, 1, { name: 'num' }),
    input: fnT(null, TY.text, 0, 1, { name: 'input' }),
    abs: fnT(x('x'), TY.any, 1, 1, { name: 'abs' }),
    min: fnT(null, TY.any, 1, Infinity, { name: 'min' }),
    max: fnT(null, TY.any, 1, Infinity, { name: 'max' }),
    type: fnT(x('x'), TY.text, 1, 1, { name: 'type' }),
    tuple: fnT(x('x'), TY.any, 1, 1, { name: 'tuple' }),
    attempt: fnT(null, TY.any, 1, 2, { name: 'attempt' }),
  };
})();

class Checker {
  constructor(mod, exportsOf, diags) {
    this.file = mod.display;
    this.diags = diags;
    this.exportsOf = exportsOf;
    this.root = new Scope(null);
    for (const [n, t] of Object.entries(BUILTIN_TYPES)) this.root.vars.set(n, { kind: 'builtin', type: t });
    this.queues = [];
    this.fns = [];
    this.isMain = !!mod.isEntry;
  }
  err(msg, p, help) { this.diags.push({ msg, p, file: this.file, help: help || null }); }

  // ค่าที่อาจเป็น nil ห้ามใช้ตรงๆ (อ่าน field, เรียก, คำนวณ...) ต้องเช็กก่อน
  notNil(t, node) {
    if (t.k !== 'opt') return t;
    const path = (n) => (n.t === 'var' ? n.name : n.t === 'attr' && !n.opt ? (path(n.o) ? path(n.o) + '.' + n.name : null) : null);
    const nm = path(node);
    const who = nm ? `'${nm}'` : 'this';
    let help = 'check it for nil first, or use ?? to give a default';
    if (node.t === 'var') help = `check first:  if ${nm} != nil { ... }   — or use  ${nm}?.field  /  ${nm} ?? default`;
    else if (nm) help = `use  ${nm}?.field  or  ${nm} ?? default  — or put it in a variable and check:  let x = ${nm}  then  if x != nil { ... }`;
    this.err(`${who} may be nil here (its type is ${tstr(t)})`, node.p, help);
    return t.of;
  }
  // เงื่อนไขไหนทำให้รู้ว่าตัวแปรไม่เป็น nil:  t = ชื่อที่ไม่ใช่ nil เมื่อเงื่อนไขจริง, f = เมื่อเงื่อนไขเท็จ
  facts(e) {
    const none = { t: new Set(), f: new Set() };
    const isNil = (x) => x.t === 'lit' && x.v === null;
    switch (e.t) {
      case 'var': return { t: new Set([e.name]), f: new Set() };
      case 'not': { const r = this.facts(e.e); return { t: r.f, f: r.t }; }
      case 'bin':
        if (e.op === '!=' || e.op === '==') {
          const v = isNil(e.b) && e.a.t === 'var' ? e.a.name : isNil(e.a) && e.b.t === 'var' ? e.b.name : null;
          if (!v) return none;
          return e.op === '!=' ? { t: new Set([v]), f: new Set() } : { t: new Set(), f: new Set([v]) };
        }
        return none;
      case 'and': { const a = this.facts(e.a), b = this.facts(e.b); return { t: new Set([...a.t, ...b.t]), f: new Set([...a.f].filter((x) => b.f.has(x))) }; }
      case 'or': { const a = this.facts(e.a), b = this.facts(e.b); return { t: new Set([...a.t].filter((x) => b.t.has(x))), f: new Set([...a.f, ...b.f]) }; }
      default: return none;
    }
  }
  narrow(sc, names, into) {
    const out = into || new Scope(sc);
    for (const n of names) {
      const b = sc.lookup(n);
      if (b && b.type.k === 'opt') out.vars.set(n, Object.assign({}, b, { type: b.type.of, narrowOf: b.narrowOf || b }));
    }
    return out;
  }
  exits(list) {
    return list.some((s) => s.t === 'return' || s.t === 'throw' ||
      (s.t === 'expr' && s.e.t === 'match' && s.e.arms.some((a) => a.wild) && s.e.arms.every((a) => a.body && this.exits(a.body))) ||
      (s.t === 'if' && s.else && this.exits(s.then) && this.exits(s.else)) ||
      (s.t === 'while' && s.cond.t === 'lit' && s.cond.v === true) ||
      (s.t === 'try' && this.exits(s.body) && this.exits(s.catch)) ||
      (s.t === 'match' && s.arms.some((a) => a.wild) && s.arms.every((a) => this.exits(a.body))));
  }

  run(ast) {
    const top = new Scope(this.root);
    this.runRoot(() => this.block(ast, top));
    const ex = new Map();
    for (const [n, b] of top.vars) if ((b.kind === 'let' || b.kind === 'fn' || b.kind === 'struct') && !n.startsWith('_')) ex.set(n, b);
    return ex;
  }
  // REPL: ตรวจทีละชิ้น ใช้ scope เดิมต่อ (ถ้ามี error คืนสภาพ scope กลับ)
  more(ast) {
    if (!this.top) this.top = new Scope(this.root);
    const snap = new Map(this.top.vars);
    const n = this.diags.length;
    this.runRoot(() => this.block(ast, this.top));
    if (this.diags.length > n) this.top.vars = snap;
  }
  // ตัว body ของฟังก์ชัน/lambda ตรวจตอนท้ายของ root เพื่อให้เรียกฟังก์ชันที่ประกาศทีหลังได้ (เหมือนตอนรันจริง)
  runRoot(f) {
    const q = [];
    this.queues.push(q);
    f();
    this.queues.pop();
    for (const d of q) d();
  }
  defer(f) { this.queues[this.queues.length - 1].push(f); }

  bind(scope, name, b) {
    const old = scope.vars.get(name);
    if (old && !same(old.type, b.type)) b.type = isNum(old.type) && isNum(b.type) ? TY.num : TY.any;
    scope.vars.set(name, b);
  }
  block(stmts, scope) { for (const s of stmts) this.stmt(s, scope); }

  resolveType(a, scope) {
    if (a.t === 'list') return listOf(this.resolveType(a.of, scope));
    if (a.t === 'opt') return optOf(this.resolveType(a.of, scope));
    if (a.t === 'mapT') { this.resolveType(a.of, scope); return TY.map; }
    const n = a.name;
    switch (n) {
      case 'Int': return TY.int; case 'Num': return TY.num; case 'Text': return TY.text; case 'Bool': return TY.bool;
      case 'Any': return TY.any; case 'Nil': return TY.nil; case 'Map': return TY.map;
      case 'CInt': return TY.int; case 'F32': return TY.num; case 'Ptr': return TY.any; // สำหรับ extern (C)
      case 'Fn': return fnT(null, TY.any, 0, Infinity, { name: 'fn' });
      default:
    }
    if (n.includes('.')) {
      const [m, tn] = n.split('.');
      const b = scope.lookup(m);
      if (b && b.type.k === 'module') {
        const eb = b.type.exports.get(tn);
        if (eb && eb.kind === 'struct') return eb.type;
        this.err(`module '${m}' has no type '${tn}'`, a.p);
        return TY.any;
      }
    } else {
      const b = scope.lookup(n);
      if (b && b.kind === 'struct') return b.type;
    }
    const structs = scope.names().filter((k) => { const b = scope.lookup(k); return b && b.kind === 'struct'; });
    const sug = TYPE_HINT[n] || suggest(n, ['Int', 'Num', 'Text', 'Bool', 'Any', 'Nil', 'Map', 'Fn', ...structs]);
    this.err(`unknown type '${n}'`, a.p, sug ? `did you mean '${sug}'? (types: Int Num Text Bool Any Nil Map Fn [T], or a type you declared above)` : 'types: Int Num Text Bool Any Nil Map Fn [T], or a type you declared above');
    return TY.any;
  }
  ctor(st) {
    if (!st.ctor) {
      const ps = [...st.fields].map(([name, type]) => ({ name, type }));
      st.ctor = fnT(ps, st, ps.length, ps.length, { name: st.name });
    }
    return st.ctor;
  }

  stmt(s, sc) {
    switch (s.t) {
      case 'expr': if (s.e.t === 'match') this.match(s.e, sc, true); else this.ex(s.e, sc); break;
      case 'use': this.bind(sc, s.name, { kind: 'use', type: TY.any }); break;
      case 'import': {
        const exp = s.resolved ? this.exportsOf.get(s.resolved) : null;
        this.bind(sc, s.name, { kind: 'import', type: exp ? { k: 'module', name: s.name, exports: exp } : TY.any });
        break;
      }
      case 'let': {
        const ann = s.ann ? this.resolveType(s.ann, sc) : null;
        const t = this.ex(s.e, sc);
        if (ann && !assignable(t, ann)) this.err(`'${s.name}' is declared ${tstr(ann)} but this is ${tstr(t)}`, s.e.p, convHint(t, ann));
        this.bind(sc, s.name, { kind: 'let', type: ann || (t.k === 'nil' ? TY.any : t), annotated: !!ann });
        break;
      }
      case 'type': {
        const old = sc.vars.get(s.name);
        if (old && old.kind === 'struct') this.err(`type '${s.name}' is already defined`, s.np);
        const st = { k: 'struct', name: s.name, fields: new Map() };
        sc.vars.set(s.name, { kind: 'struct', type: st });
        for (const f of s.fields) {
          if (st.fields.has(f.name)) this.err(`field '${f.name}' is defined twice in ${s.name}`, f.p);
          st.fields.set(f.name, this.resolveType(f.ann, sc));
        }
        break;
      }
      case 'extern': {
        const params = s.params.map((p) => ({ name: p.name, type: p.ann ? this.resolveType(p.ann, sc) : TY.any }));
        const ret = s.ret ? this.resolveType(s.ret, sc) : TY.nil;
        this.bind(sc, s.name, { kind: 'fn', type: fnT(params, ret, params.length, params.length, { name: s.name }) });
        break;
      }
      case 'fn': {
        const params = s.params.map((p) => ({ name: p.name, type: p.ann ? this.resolveType(p.ann, sc) : TY.any }));
        const ret = s.ret ? this.resolveType(s.ret, sc) : null;
        this.bind(sc, s.name, { kind: 'fn', type: fnT(params, ret || TY.any, params.length, params.length, { name: s.name, async: !!s.async }) });
        this.defer(() => this.fnBody(s.name, params, ret, s.body, sc, !!s.async));
        if (ret && !['any', 'nil', 'opt'].includes(ret.k) && !(s.body.length === 1 && s.body[0].arrow) && !this.exits(s.body)) {
          this.err(`${s.name}() should return ${tstr(ret)} but it can reach the end without a return`, s.np,
            `add a return at the end — or, if nil is ok, make the type ${tstr(ret)}?`);
        }
        break;
      }
      case 'return': {
        const ctx = this.fns[this.fns.length - 1];
        const t = s.e ? this.ex(s.e, sc) : TY.nil;
        if (ctx && ctx.ret && !assignable(t, ctx.ret)) {
          this.err(`${ctx.name}() should return ${tstr(ctx.ret)} but this returns ${tstr(t)}`, (s.e || s).p, convHint(t, ctx.ret));
        }
        break;
      }
      case 'if': {
        this.ex(s.cond, sc);
        const f = this.facts(s.cond);
        this.block(s.then, this.narrow(sc, f.t));
        if (s.else) this.block(s.else, this.narrow(sc, f.f));
        // if x == nil { return }  -> หลังจากนี้ x ไม่ใช่ nil
        const thenOut = this.exits(s.then), elseOut = s.else ? this.exits(s.else) : false;
        if (thenOut && !elseOut) this.narrow(sc, f.f, sc);
        else if (elseOut && !thenOut) this.narrow(sc, f.t, sc);
        break;
      }
      case 'while':
        this.ex(s.cond, sc);
        this.block(s.body, this.narrow(sc, this.facts(s.cond).t));
        break;
      case 'for': {
        const it = this.notNil(this.ex(s.iter, sc), s.iter);
        let el = TY.any;
        if (it.k === 'list') el = it.of;
        else if (it.k === 'text') el = TY.text;
        else if (!['any', 'map', 'struct'].includes(it.k)) this.err(`can't loop over ${tstr(it)}`, s.iter.p, 'loop over a list, text, map, or a range like 1..10');
        const inner = new Scope(sc);
        inner.vars.set(s.name, { kind: 'for', type: el });
        this.block(s.body, inner);
        break;
      }
      case 'try': {
        this.block(s.body, new Scope(sc));
        const inner = new Scope(sc);
        if (s.v) inner.vars.set(s.v, { kind: 'let', type: TY.any });
        this.block(s.catch, inner);
        break;
      }
      case 'throw': this.ex(s.e, sc); break;
      case 'assign': this.assign(s, sc); break;
      default: break;
    }
  }

  fnBody(name, params, ret, body, parent, isAsync) {
    const s = new Scope(parent);
    for (const p of params) s.vars.set(p.name, { kind: 'param', type: p.type, annotated: true });
    this.fns.push({ name, ret, async: !!isAsync });
    this.runRoot(() => this.block(body, s));
    this.fns.pop();
  }

  assign(s, sc) {
    const t = s.target;
    const vt = this.ex(s.e, sc);
    if (t.t === 'var') {
      const b = sc.lookup(t.name);
      if (!b) {
        const sug = suggest(t.name, sc.names());
        this.err(`'${t.name}' is not defined yet`, t.p, sug ? `declare it with let first — or did you mean '${sug}'?` : 'declare it with let first');
        sc.vars.set(t.name, { kind: 'let', type: TY.any }); // กัน error ซ้ำตอนใช้ตัวแปรนี้ต่อ
      } else if (b.kind === 'builtin') {
        this.err(`can't reassign the built-in '${t.name}'`, t.p, `use another name: let my_${t.name} = ...`);
      } else if (b.narrowOf) { // ตัวแปรที่เช็ก nil แล้ว: ตรวจกับ type จริง ถ้าใส่ nil กลับไปก็ไม่ถือว่าเช็กแล้ว
        const real = b.narrowOf;
        if (real.annotated && !assignable(vt, real.type)) this.err(`'${t.name}' is ${tstr(real.type)} but this is ${tstr(vt)}`, s.e.p, convHint(vt, real.type));
        if (vt.k === 'nil' || vt.k === 'opt' || vt.k === 'any') b.type = real.type;
      } else if (b.annotated) {
        if (!assignable(vt, b.type)) this.err(`'${t.name}' is ${tstr(b.type)} but this is ${tstr(vt)}`, s.e.p, convHint(vt, b.type));
      } else if (!same(b.type, vt)) {
        b.type = isNum(b.type) && isNum(vt) ? TY.num : TY.any;
      }
    } else if (t.t === 'index') {
      const ot = this.notNil(this.ex(t.o, sc), t.o);
      this.ex(t.i, sc);
      if (!['any', 'list', 'map', 'struct'].includes(ot.k)) this.err(`can't assign into ${tstr(ot)}`, t.o.p);
    } else if (t.t === 'attr') {
      if (t.opt) this.err("can't assign through ?.", t.p, 'check for nil with if first');
      const ot = this.notNil(this.ex(t.o, sc), t.o);
      if (ot.k === 'struct') {
        if (!ot.fields.has(t.name)) this.err(`${ot.name} has no field '${t.name}'`, t.np, `fields: ${[...ot.fields.keys()].join(', ') || '(none)'}`);
        else if (!assignable(vt, ot.fields.get(t.name))) this.err(`${ot.name}.${t.name} is ${tstr(ot.fields.get(t.name))} but this is ${tstr(vt)}`, s.e.p, convHint(vt, ot.fields.get(t.name)));
      } else if (ot.k === 'module') {
        this.err("can't assign to a member of an imported module", t.p, 'change it by calling a function inside that module');
      } else if (!['any', 'map'].includes(ot.k)) {
        this.err(`can't set '.${t.name}' on ${tstr(ot)}`, t.p);
      }
    } else this.err("can't assign to that", t.p);
  }

  unknown(e, sc) {
    const sug = FOREIGN[e.name] || suggest(e.name, sc.names());
    this.err(`unknown name '${e.name}'`, e.p, sug ? `did you mean '${sug}'?` : null);
  }

  ex(e, sc) {
    switch (e.t) {
      case 'lit': return e.v === null ? TY.nil : typeof e.v === 'boolean' ? TY.bool : typeof e.v === 'string' ? TY.text : e.float ? TY.num : TY.int;
      case 'var': {
        const b = sc.lookup(e.name);
        if (!b) { this.unknown(e, sc); return TY.any; }
        return b.kind === 'struct' ? this.ctor(b.type) : b.type;
      }
      case 'str': for (const p of e.parts) if (typeof p !== 'string') this.ex(p, sc); return TY.text;
      case 'list': {
        const ts = e.items.map((x) => this.ex(x, sc));
        return listOf(ts.length ? ts.reduce(join) : TY.any);
      }
      case 'map': for (const [k, v] of e.pairs) { this.ex(k, sc); this.ex(v, sc); } return TY.map;
      case 'lam': {
        const params = e.params.map((p) => ({ name: p.name, type: p.ann ? this.resolveType(p.ann, sc) : TY.any }));
        this.defer(() => this.fnBody('lambda', params, null, e.body, sc, !!e.async));
        return fnT(params, TY.any, params.length, params.length, { name: 'lambda', async: !!e.async });
      }
      case 'await': {
        const ctx = this.fns[this.fns.length - 1];
        if (ctx ? !ctx.async : !this.isMain) {
          this.err(ctx ? `await can only be used inside an async fn (this is inside ${ctx.name === 'lambda' ? 'a lambda' : ctx.name + '()'})`
            : 'await at the top level only works in the main file',
          e.p, ctx ? (ctx.name === 'lambda' ? 'write async x => ... for the lambda' : `declare it as: async fn ${ctx.name}(...)`) : 'move this into an async fn, or put it in the file you run');
        }
        this.ex(e.e, sc);
        return TY.any;
      }
      case 'new': this.ex(e.f, sc); for (const a of e.args) this.ex(a, sc); return TY.any;
      case 'range':
        for (const x of [e.a, e.b]) {
          const t = this.notNil(this.ex(x, sc), x);
          if (t.k !== 'any' && !isNum(t)) this.err(`range bounds must be numbers, but this is ${tstr(t)}`, x.p);
        }
        return listOf(TY.int);
      case 'neg': {
        const t = this.notNil(this.ex(e.e, sc), e.e);
        if (t.k !== 'any' && !isNum(t)) this.err(`can't negate ${tstr(t)}`, e.p);
        return isNum(t) ? t : TY.any;
      }
      case 'not': this.ex(e.e, sc); return TY.bool;
      case 'and': case 'or': { // x != nil and x.len() > 0 : ฝั่งขวารู้แล้วว่า x ไม่ใช่ nil
        const a = this.ex(e.a, sc), f = this.facts(e.a);
        const b = this.ex(e.b, this.narrow(sc, e.t === 'and' ? f.t : f.f));
        return e.t === 'or' ? join(strip(a), b) : join(a, b);
      }
      case 'nn': { const a = this.ex(e.a, sc); return join(strip(a), this.ex(e.b, sc)); }
      case 'match': return this.match(e, sc, false);
      case 'bin': return this.bin(e, sc);
      case 'attr': return this.attrT(e, sc);
      case 'index': {
        const o = this.notNil(this.ex(e.o, sc), e.o);
        const i = this.notNil(this.ex(e.i, sc), e.i);
        if (o.k === 'list' || o.k === 'text') {
          if (i.k !== 'any' && !isNum(i)) this.err(`a ${o.k === 'list' ? 'list' : 'text'} is indexed with a number, but this is ${tstr(i)}`, e.i.p);
          return o.k === 'list' ? o.of : TY.text;
        }
        if (['any', 'map', 'struct', 'module'].includes(o.k)) return TY.any;
        this.err(`can't index ${tstr(o)}`, e.o.p);
        return TY.any;
      }
      case 'call': return this.call(e, sc);
      default: return TY.any;
    }
  }

  match(e, sc, asStmt) {
    const st = this.ex(e.subject, sc);
    const subjVar = e.subject.t === 'var' ? e.subject.name : null;
    const typeOfPat = (name, p) => {
      switch (name) {
        case 'Int': return TY.int; case 'Num': return TY.num; case 'Text': return TY.text; case 'Bool': return TY.bool;
        case 'Nil': return TY.nil; case 'Map': return TY.map; case 'List': return listOf(TY.any); case 'Fn': return fnT(null, TY.any, 0, Infinity, { name: 'fn' });
        case 'Any': return TY.any;
        default: {
          const b = sc.lookup(name);
          if (b && b.kind === 'struct') return b.type;
          const sug = suggest(name, ['Int', 'Num', 'Text', 'Bool', 'Nil', 'Map', 'List', 'Fn', ...sc.names().filter((k) => { const x = sc.lookup(k); return x && x.kind === 'struct'; })]);
          this.err(`unknown type '${name}' in match`, p, sug ? `did you mean '${sug}'? (lowercase names like 'x' catch the value instead)` : 'type patterns start with a capital letter; a lowercase name catches the value');
          return TY.any;
        }
      }
    };
    const base = strip(st);
    let seenAll = false, nilDone = st.k !== 'opt', ret = null;
    const cover = new Set();
    for (const arm of e.arms) {
      if (seenAll) this.err('this arm can never run — an arm above already matches everything', arm.p, 'move the _ (or name) arm to the end');
      let scope = new Scope(sc);
      let narrowTo = null;
      for (const pat of arm.pats) {
        if (pat.k === 'val') {
          const vt = this.ex(pat.e, sc);
          if (pat.e.t === 'lit' && pat.e.v === null) { nilDone = true; continue; }
          if (pat.e.t === 'lit' && typeof pat.e.v === 'boolean') cover.add(pat.e.v);
          if (base.k !== 'any' && vt.k !== 'any' && !assignable(vt, base) && !assignable(base, vt)) {
            this.err(`this can never match: the value is ${tstr(st)} but this is ${tstr(vt)}`, pat.p);
          }
        } else if (pat.k === 'range') {
          for (const x of [pat.a, pat.b]) { const t = this.ex(x, sc); if (t.k !== 'any' && !isNum(t)) this.err(`range bounds must be numbers, but this is ${tstr(t)}`, x.p); }
          if (base.k !== 'any' && !isNum(base)) this.err(`a range can only match numbers, but the value is ${tstr(st)}`, pat.p);
        } else if (pat.k === 'type') {
          const t = typeOfPat(pat.name, pat.p);
          if (t.k === 'nil') nilDone = true;
          if (arm.pats.length === 1) narrowTo = t;
        } else if (pat.k === 'bind') {
          scope.vars.set(pat.name, { kind: 'let', type: nilDone ? base : st });
        }
      }
      // ใน arm ที่เป็น type (Text => ...) ตัวแปรที่ match ก็ใช้เป็น type นั้นได้เลย
      if (subjVar) {
        const b = sc.lookup(subjVar);
        if (b && narrowTo && narrowTo.k !== 'any') scope.vars.set(subjVar, Object.assign({}, b, { type: narrowTo, narrowOf: b.narrowOf || b }));
        else if (b && nilDone && b.type.k === 'opt' && !scope.vars.has(subjVar)) scope = this.narrow(sc, [subjVar], scope);
      }
      if (arm.guard) this.ex(arm.guard, scope);
      if (arm.body) {
        if (!asStmt) this.err('a match used as a value needs a value after =>, not a { block }', arm.p, 'write  x => "text"  — or use the match as a statement on its own line');
        this.block(arm.body, scope);
      } else {
        const t = this.ex(arm.e, scope);
        ret = ret ? join(ret, t) : t;
      }
      if (arm.wild) seenAll = true;
    }
    const full = seenAll || (base.k === 'bool' && cover.has(true) && cover.has(false) && nilDone);
    if (asStmt) return TY.nil;
    if (!ret) return TY.nil;
    return full ? ret : join(ret, TY.nil);
  }

  bin(e, sc) {
    let a = this.ex(e.a, sc), b = this.ex(e.b, sc);
    const op = e.op;
    if (op !== '==' && op !== '!=') { a = this.notNil(a, e.a); b = this.notNil(b, e.b); }
    const bothNum = isNum(a) && isNum(b);
    const anyT = a.k === 'any' || b.k === 'any';
    const bad = (what, help) => { this.err(what, e.p, help); return TY.any; };
    switch (op) {
      case '==': case '!=': return TY.bool;
      case '<': case '>': case '<=': case '>=':
        if (anyT || bothNum || (a.k === 'text' && b.k === 'text')) return TY.bool;
        this.err(`can't compare ${tstr(a)} with ${tstr(b)} using '${op}'`, e.p, 'compare numbers with numbers, or text with text');
        return TY.bool;
      case '+':
        if (a.k === 'text' || b.k === 'text') return TY.text;
        if (bothNum) return a.k === 'int' && b.k === 'int' ? TY.int : TY.num;
        if (anyT) return TY.any;
        if (a.k === 'list' && b.k === 'list') return listOf(join(a.of, b.of));
        return bad(`can't add ${tstr(a)} and ${tstr(b)}`, 'use + with numbers, text, or two lists');
      case '/':
        if (bothNum || anyT) return TY.num;
        return bad(`can't divide ${tstr(a)} by ${tstr(b)}`, a.k === 'text' || b.k === 'text' ? 'convert with num("...") first' : null);
      default: // - * %
        if (bothNum) return a.k === 'int' && b.k === 'int' ? TY.int : TY.num;
        if (anyT) return TY.any;
        return bad(`can't use '${op}' with ${tstr(a)} and ${tstr(b)}`, a.k === 'text' || b.k === 'text' ? 'convert with int("...") or num("...") first' : null);
    }
  }

  attrT(e, sc) {
    const o0 = this.ex(e.o, sc);
    if (e.opt) { // u?.name : u เป็น nil ได้ ผลลัพธ์ก็เป็น nil ได้
      if (o0.k === 'nil') return TY.nil;
      const r = this.attrOf(e, strip(o0));
      return r.k === 'fn' ? Object.assign({}, r, { optCall: true }) : optOf(r);
    }
    return this.attrOf(e, this.notNil(o0, e.o));
  }
  attrOf(e, o) {
    const n = e.name;
    const M = (min, max, ret, extra) => fnT(null, ret, min, max, Object.assign({ name: n }, extra || {}));
    const dict = () => (n === 'keys' || n === 'values' ? M(0, 0, listOf(TY.any)) : n === 'len' ? M(0, 0, TY.int) : null);
    switch (o.k) {
      case 'any': return TY.any;
      case 'module': {
        const b = o.exports.get(n);
        if (!b) {
          const sug = suggest(n, [...o.exports.keys()]);
          this.err(`module '${o.name}' has no member '${n}'`, e.np, sug ? `did you mean '${sug}'?` : `members: ${[...o.exports.keys()].join(', ') || '(none)'}`);
          return TY.any;
        }
        return b.kind === 'struct' ? this.ctor(b.type) : b.type;
      }
      case 'struct': {
        if (o.fields.has(n)) return o.fields.get(n);
        const m = dict();
        if (m) return m;
        const sug = suggest(n, [...o.fields.keys()]);
        this.err(`${o.name} has no field '${n}'`, e.np, sug ? `did you mean '${sug}'?` : `fields: ${[...o.fields.keys()].join(', ') || '(none)'}`);
        return TY.any;
      }
      case 'list': {
        const t = {
          len: () => M(0, 0, TY.int), push: () => M(1, 1, o), map: () => M(1, 1, listOf(TY.any), { cb: true }),
          filter: () => M(1, 1, o, { cb: true }), sum: () => M(0, 0, o.of.k === 'int' ? TY.int : o.of.k === 'num' ? TY.num : TY.any),
          join: () => M(0, 1, TY.text), reverse: () => M(0, 0, o), sort: () => M(0, 0, o),
        };
        if (Object.prototype.hasOwnProperty.call(t, n)) return t[n]();
        const sug = suggest(n, Object.keys(t));
        this.err(`a list has no method '${n}'`, e.np, sug ? `did you mean '${sug}'?` : `list methods: ${Object.keys(t).join(', ')}`);
        return TY.any;
      }
      case 'text': {
        const t = {
          len: () => M(0, 0, TY.int), upper: () => M(0, 0, TY.text), lower: () => M(0, 0, TY.text),
          trim: () => M(0, 0, TY.text), split: () => M(0, 1, listOf(TY.text)), has: () => M(1, 1, TY.bool),
        };
        if (Object.prototype.hasOwnProperty.call(t, n)) return t[n]();
        const sug = suggest(n, Object.keys(t));
        this.err(`text has no method '${n}'`, e.np, sug ? `did you mean '${sug}'?` : `text methods: ${Object.keys(t).join(', ')}`);
        return TY.any;
      }
      case 'map': return dict() || TY.any;
      default:
        this.err(`can't read '.${n}' of ${tstr(o)}`, e.np);
        return TY.any;
    }
  }

  call(e, sc) {
    let ft = this.ex(e.f, sc);
    const argTs = e.args.map((a) => this.ex(a, sc));
    if (ft.k === 'opt' && e.f.t === 'attr' && e.f.opt) return optOf(strip(ft).k === 'fn' ? strip(ft).ret : TY.any);
    ft = this.notNil(ft, e.f);
    if (ft.k === 'any') return TY.any;
    if (ft.k !== 'fn') { this.err(`can't call ${tstr(ft)} — it isn't a function`, e.f.p); return TY.any; }
    const n = e.args.length;
    const name = ft.name || (e.f.t === 'var' ? e.f.name : e.f.t === 'attr' ? e.f.name : 'function');
    if (n < ft.min || n > ft.max) {
      const want = ft.min === ft.max ? String(ft.min) : ft.max === Infinity ? `at least ${ft.min}` : `${ft.min} to ${ft.max}`;
      const sig = ft.params ? `${name}(${ft.params.map((p) => (p.type.k === 'any' ? p.name : `${p.name}: ${tstr(p.type)}`)).join(', ')})` : null;
      this.err(`${name}() takes ${want} argument${want === '1' ? '' : 's'} but ${n} ${n === 1 ? 'was' : 'were'} given`, e.p, sig ? `signature: ${sig}` : null);
    } else if (ft.params) {
      ft.params.forEach((p, i) => {
        if (!assignable(argTs[i], p.type)) {
          this.err(`argument ${i + 1} ('${p.name}') of ${name}() should be ${tstr(p.type)} but this is ${tstr(argTs[i])}`, e.args[i].p, convHint(argTs[i], p.type));
        }
      });
    }
    if (ft.cb && e.args[0]) {
      const a0 = e.args[0];
      if (a0.t === 'lam' && a0.params.length !== 1) this.err(`${name}() calls this function with 1 argument, but it takes ${a0.params.length}`, a0.p);
      else if (argTs[0].k === 'fn' && argTs[0].min > 1) this.err(`${name}() calls this function with 1 argument, but it takes ${argTs[0].min}`, a0.p);
    }
    const r = ft.async ? TY.any : ft.ret; // async fn คืน Promise (ใช้ await แกะ)
    return ft.optCall ? optOf(r) : r;
  }
}

// ======================================================================
// code generator: World AST -> JavaScript
// ======================================================================
const BUILTINS = ['say', 'len', 'str', 'int', 'num', 'input', 'abs', 'min', 'max', 'type', 'tuple', 'attempt'];
const RESERVED = new Set(('break case catch class const continue debugger default delete do else enum export extends ' +
  'false finally for function if import in instanceof new null return super switch this throw true try typeof var void ' +
  'while with yield let static implements interface package private protected public await async arguments eval ' +
  'undefined NaN Infinity').split(' '));
const safe = (n) => (RESERVED.has(n) ? '$' + n : n);
const indent = (s) => s.split('\n').map((l) => (l ? '  ' + l : l)).join('\n');

class Gen {
  constructor() {
    this.scopes = [new Map(BUILTINS.map((n) => [n, n]))];
    this.n = 0;
    this.exports = new Map();
    this.fnDepth = 0;
    this.topAwait = false;
    this.fileIdx = 0;
    this.push(); // scopes[1] = ระดับบนสุดของไฟล์
  }
  push() { this.scopes.push(new Map()); }
  pop() { this.scopes.pop(); }
  find(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name);
    return null;
  }
  // ประกาศชื่อใหม่ใน scope ปัจจุบัน (ถ้าบังชื่อนอก scope จะเปลี่ยนชื่อ กัน TDZ ของ JS)
  declare(name) {
    const cur = this.scopes[this.scopes.length - 1];
    if (cur.has(name)) return { js: cur.get(name), isNew: false };
    if (this.repl && this.scopes.length === 2) { // REPL: ตัวแปรระดับบนเก็บใน $G จึงอยู่ข้ามบรรทัดได้
      const js = `$G[${JSON.stringify(name)}]`;
      cur.set(name, js);
      return { js, isNew: false };
    }
    const js = this.find(name) !== null ? `${safe(name)}$${++this.n}` : safe(name);
    cur.set(name, js);
    return { js, isNew: true };
  }
  ref(name) { const j = this.find(name); return j !== null ? j : safe(name); }
  exportName(name, js) { if (this.scopes.length === 2 && !name.startsWith('_')) this.exports.set(name, js); }

  stmts(list) {
    return list.map((s) => {
      const prev = this.curLine;
      if (s.p) this.curLine = s.p.l;
      const r = (s.p ? `/*@${this.fileIdx}:${s.p.l}*/` : '') + this.stmt(s);
      this.curLine = prev;
      return r;
    }).join('\n');
  }
  blockOf(list) { this.push(); const r = indent(this.stmts(list)); this.pop(); return r; }

  fnExpr(params, body, name, isAsync, isLambda) {
    this.push();
    const ps = params.map((p) => this.declare(p.name).js);
    this.fnDepth++;
    const b = indent(this.stmts(body));
    this.fnDepth--;
    this.pop();
    const nm = name || 'lambda';
    // fn: ต้องได้ argument ไม่น้อยกว่าที่ประกาศ (เกินได้ — library JS ชอบส่งเกินมา เช่น callback ของ Array.from)
    // lambda: ไม่ตรวจเลย (ขาด = nil แบบ JS) ให้ส่งเป็น callback ให้ library ได้ลื่น
    const guard = isLambda || ps.length === 0 ? '' : `  if (arguments.length < ${ps.length}) $W.arity(${JSON.stringify(nm)}, ${ps.length}, arguments.length);\n`;
    const back = this.curLine ? `/*@${this.fileIdx}:${this.curLine}*/` : ''; // บรรทัดหลังจากนี้เป็นของ statement ข้างนอก
    return `$W.named(${JSON.stringify(nm)}, ${isAsync ? 'async ' : ''}function (${ps.join(', ')}) {\n${guard}${b}\n})${back}`;
  }

  patCond(pat, v) {
    switch (pat.k) {
      case 'wild': case 'bind': return 'true';
      case 'type': return `$W.is(${v}, ${JSON.stringify(pat.name)})`;
      case 'range': return `$W.inr(${v}, ${this.expr(pat.a)}, ${this.expr(pat.b)})`;
      default: return `$W.eq(${v}, ${this.expr(pat.e)})`;
    }
  }
  // แต่ละ arm: ถ้าเข้าเงื่อนไข -> ทำ body แล้วออกจาก match (break label)
  arms(e, v, emit) {
    const out = [];
    for (const arm of e.arms) {
      this.push();
      const bind = arm.pats.find((x) => x.k === 'bind');
      const decl = bind ? `const ${this.declare(bind.name).js} = ${v};\n` : '';
      const cond = arm.pats.map((x) => this.patCond(x, v)).join(' || ');
      const g = arm.guard ? this.expr(arm.guard) : null;
      const test = g ? (cond === 'true' ? `$W.t(${g})` : `(${cond}) && $W.t(${g})`) : cond;
      const body = emit(arm);
      this.pop();
      out.push(`{\n${indent(`${decl}if (${test}) {\n${indent(body)}\n}`)}\n}`);
    }
    return out.join('\n');
  }
  matchStmt(e) {
    const id = ++this.n, v = `$v${id}`, lbl = `$match${id}`;
    const sub = this.expr(e.subject);
    const body = this.arms(e, v, (arm) => `${arm.body ? this.blockOf(arm.body) : this.expr(arm.e) + ';'}\nbreak ${lbl};`);
    return `${lbl}: {\n  const ${v} = ${sub};\n${indent(body)}\n}`;
  }
  matchExpr(e) {
    const id = ++this.n, v = `$v${id}`;
    const sub = this.expr(e.subject);
    const hasAwait = JSON.stringify(e.arms, (k, x) => (k === 'p' || k === 'np' ? undefined : x)).includes('"t":"await"');
    if (hasAwait) this.fnDepth++; // await อยู่ใน async arrow ของ match เอง
    const body = this.arms(e, v, (arm) => `return ${arm.e ? this.expr(arm.e) : 'null'};`);
    if (hasAwait) this.fnDepth--;
    if (hasAwait && this.fnDepth === 0) this.topAwait = true;
    return `${hasAwait ? '(await ' : ''}(${hasAwait ? 'async ' : ''}(${v}) => {\n${indent(body)}\n  return null;\n})(${sub})${hasAwait ? ')' : ''}`;
  }

  stmt(s) {
    switch (s.t) {
      case 'expr': return s.e.t === 'match' ? this.matchStmt(s.e) : this.expr(s.e) + ';';
      case 'use': {
        const d = this.declare(s.name);
        return `${d.isNew ? 'let ' : ''}${d.js} = $W.use(${JSON.stringify(s.mod || s.name)});`;
      }
      case 'import': {
        const d = this.declare(s.name);
        return `${d.isNew ? 'let ' : ''}${d.js} = $W.load(${JSON.stringify(s.id)});`;
      }
      case 'let': {
        const rhs = this.expr(s.e); // คำนวณก่อนประกาศ เพื่อให้ x = x + 1 อ้างถึง x เดิม
        const d = this.declare(s.name);
        this.exportName(s.name, d.js);
        return `${d.isNew ? 'let ' : ''}${d.js} = ${rhs};`;
      }
      case 'type': {
        const d = this.declare(s.name);
        this.exportName(s.name, d.js);
        return `${d.isNew ? 'let ' : ''}${d.js} = $W.struct(${JSON.stringify(s.name)}, ${JSON.stringify(s.fields.map((f) => f.name))});`;
      }
      case 'fn': {
        const d = this.declare(s.name);
        this.exportName(s.name, d.js);
        return `${d.isNew ? 'let ' : ''}${d.js} = ${this.fnExpr(s.params, s.body, s.name, s.async, false)};`;
      }
      case 'return': return s.e === null ? 'return null;' : `return ${this.expr(s.e)};`;
      case 'extern': {
        const d = this.declare(s.name);
        return `${d.isNew ? 'let ' : ''}${d.js} = $W.named(${JSON.stringify(s.name)}, function () { throw new Error(${JSON.stringify(`extern fn ${s.name}() is a C function — run with: node world.js native file.w --run`)}); });`;
      }
      case 'throw': return `throw new $W.Thrown(${this.expr(s.e)});`;
      case 'try': {
        const ev = `$e${++this.n}`;
        const body = this.blockOf(s.body);
        this.push();
        const cv = s.v ? this.declare(s.v).js : null;
        const cb = indent(this.stmts(s.catch));
        this.pop();
        return `try {\n${body}\n} catch (${ev}) {\n${cv ? `  let ${cv} = $W.caught(${ev});\n` : ''}${cb}\n}`;
      }
      case 'if': {
        let out = `if ($W.t(${this.expr(s.cond)})) {\n${this.blockOf(s.then)}\n}`;
        if (s.else) out += ` else {\n${this.blockOf(s.else)}\n}`;
        return out;
      }
      case 'while': return `while ($W.t(${this.expr(s.cond)})) {\n${this.blockOf(s.body)}\n}`;
      case 'for': {
        if (s.iter.t === 'range') { // for i in a..b : นับเลขตรงๆ ไม่สร้าง array ทั้งก้อน
          const a = this.expr(s.iter.a), b = this.expr(s.iter.b);
          const id = ++this.n;
          this.push();
          const v = this.declare(s.name).js;
          const body = indent(this.stmts(s.body));
          this.pop();
          return `for (let $i${id} = ${a}, $e${id} = ${b}; $i${id} < $e${id}; $i${id}++) {\n  let ${v} = $i${id};\n${body}\n}`;
        }
        const it = this.expr(s.iter);
        this.push();
        const v = this.declare(s.name).js;
        const body = indent(this.stmts(s.body));
        this.pop();
        return `for (let ${v} of $W.iter(${it})) {\n${body}\n}`;
      }
      case 'assign': {
        const t = s.target, v = this.expr(s.e);
        if (t.t === 'var') return `${this.ref(t.name)} = ${v};`;
        if (t.t === 'index') return `$W.setIndex(${this.expr(t.o)}, ${this.expr(t.i)}, ${v});`;
        if (t.t === 'attr') return `$W.setAttr(${this.expr(t.o)}, ${JSON.stringify(t.name)}, ${v});`;
        throw new WorldError("can't assign to that", t.p);
      }
      default: throw new WorldError('unknown statement ' + s.t, s.p);
    }
  }

  expr(e) {
    switch (e.t) {
      case 'lit': return e.v === null ? 'null' : typeof e.v === 'string' ? JSON.stringify(e.v) : String(e.v);
      case 'var': return this.ref(e.name);
      case 'str': return '(' + e.parts.map((p) => (typeof p === 'string' ? JSON.stringify(p) : `$W.show(${this.expr(p)})`)).join(' + ') + ')';
      case 'list': return '[' + e.items.map((x) => this.expr(x)).join(', ') + ']';
      case 'map': return '({' + e.pairs.map(([k, v]) => `[${this.expr(k)}]: ${this.expr(v)}`).join(', ') + '})';
      case 'lam': return `(${this.fnExpr(e.params, e.body, null, e.async, true)})`;
      case 'await':
        if (this.fnDepth === 0) this.topAwait = true;
        return `(await ${this.expr(e.e)})`;
      case 'new': return `new (${this.expr(e.f)})(${e.args.map((a) => this.expr(a)).join(', ')})`;
      case 'range': return `$W.range(${this.expr(e.a)}, ${this.expr(e.b)})`;
      case 'neg': return `(-${this.expr(e.e)})`;
      case 'not': return `(!$W.t(${this.expr(e.e)}))`;
      case 'and': return `$W.and(${this.expr(e.a)}, () => ${this.expr(e.b)})`;
      case 'or': return `$W.or(${this.expr(e.a)}, () => ${this.expr(e.b)})`;
      case 'bin': {
        const a = this.expr(e.a), b = this.expr(e.b);
        switch (e.op) {
          case '+': return `$W.add(${a}, ${b})`;
          case '/': return `$W.div(${a}, ${b})`;
          case '%': return `$W.mod(${a}, ${b})`;
          case '==': return `$W.eq(${a}, ${b})`;
          case '!=': return `(!$W.eq(${a}, ${b}))`;
          default: return `(${a} ${e.op} ${b})`;
        }
      }
      case 'attr': return `$W.${e.opt ? 'oattr' : 'attr'}(${this.expr(e.o)}, ${JSON.stringify(e.name)})`;
      case 'nn': return `(${this.expr(e.a)} ?? ${this.expr(e.b)})`;
      case 'match': return this.matchExpr(e);
      case 'index': return `$W.index(${this.expr(e.o)}, ${this.expr(e.i)})`;
      case 'call':
        if (e.f.t === 'attr') return `$W.${e.f.opt ? 'om' : 'm'}(${[this.expr(e.f.o), JSON.stringify(e.f.name), ...e.args.map((a) => this.expr(a))].join(', ')})`;
        return `${this.expr(e.f)}(${e.args.map((a) => this.expr(a)).join(', ')})`;
      default: throw new WorldError('unknown expression ' + e.t, e.p);
    }
  }
}

function genModule(mod, isMain, fileIdx) {
  const g = new Gen();
  g.fileIdx = fileIdx || 0;
  const body = indent(g.stmts(mod.ast));
  const pre = `  let { ${BUILTINS.join(', ')} } = $W.g;\n`;
  if (isMain) return `$W.main(${g.topAwait ? 'async ' : ''}function () {\n${pre}${body}\n});\n`;
  const ex = [...g.exports].map(([n, js]) => `get ${JSON.stringify(n)}() { return ${js}; }`);
  return `$W.defmod(${JSON.stringify(mod.id)}, function () {\n${pre}${body}\n  return { ${ex.join(', ')} };\n});\n`;
}

const usesUI = (project) => project.order.some((m) => m.ast && JSON.stringify(m.ast).includes('{"t":"use","name":"ui"'));
const usesPy = (project) => project.order.some((m) => m.ast && /"t":"use","name":"[^"]*","mod":"py\.|"t":"use","name":"py"/.test(JSON.stringify(m.ast)));
function bundle(project, withRuntime, lineOffset) {
  let out = '"use strict";\n// Generated by the World compiler (world.js v' + VERSION + ')\n';
  out += withRuntime ? 'const $W = (' + makeRuntime.toString() + ')();\n' + (usesUI(project) ? '$W.makeUI = ' + makeUI.toString() + ';\n' : '') + (usesPy(project) ? '$W.makePy = ' + makePy.toString() + ';\n' : '') +
    Object.entries({ device: 'makeDevice', supabase: 'makeSupabase', game: 'makeGame', game3d: 'makeGame3D' })
      .filter(([m]) => usedMods(project).has(m)).map(([, f]) => `$W.${f} = ${WEB_MODS[f].toString()};\n`).join('') + '$W.srcmap(/*MAP*/);\n' : '// (runtime omitted)\n';
  project.order.forEach((m, i) => { out += '\n' + genModule(m, m === project.entry, i); });
  if (!withRuntime) return out.replace(/\/\*@\d+:\d+\*\//g, '');
  const map = buildMap(out, project.order.map((m) => m.display), project.order.map((m) => m.src));
  if (lineOffset) for (const a of map.at) a[0] += lineOffset;
  return out.replace('/*MAP*/', JSON.stringify(map).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));
}

// สร้างตาราง: ทุกครั้งที่เจอ marker /*@ไฟล์:บรรทัด*/ จดว่าบรรทัด JS นี้คือบรรทัดไหนของ World
function buildMap(out, files, src) {
  const at = [[1, -1, 0]];
  out.split('\n').forEach((ln, i) => {
    let m; const re = /\/\*@(\d+):(\d+)\*\//g;
    let last = null;
    while ((m = re.exec(ln))) last = m;
    if (last) at.push([i + 1, +last[1], +last[2]]);
    else if (/^\}\);$/.test(ln)) at.push([i + 1, -1, 0]); // จบโมดูล
  });
  return { files, src, at };
}

// ======================================================================
// project loader: อ่านไฟล์ + import ทั้งหมด (เรียงให้ไฟล์ที่ถูก import มาก่อน)
// ======================================================================
function loadProject(entryFile) {
  const diags = [];
  const srcs = new Map();
  const mods = new Map();
  const order = [];
  const stack = [];
  const entryAbs = path.resolve(entryFile);
  const entryDir = path.dirname(entryAbs);
  const disp = (abs) => path.relative(process.cwd(), abs) || abs;

  function load(abs, at) {
    if (mods.has(abs)) {
      const m = mods.get(abs);
      if (m.loading) {
        diags.push({ msg: `circular import: ${[...stack, m.display].join(' → ')}`, p: at.p, file: at.file, help: 'move the shared code into a third file that both can import' });
        return null;
      }
      return m;
    }
    let src;
    try { src = fs.readFileSync(abs, 'utf8'); }
    catch (e) {
      diags.push({ msg: `cannot read '${disp(abs)}'`, p: at && at.p, file: at && at.file, help: 'check the path (it is relative to the file that imports it)' });
      return null;
    }
    const m = { abs, display: disp(abs), src, ast: null, loading: true, isEntry: abs === entryAbs };
    m.id = path.relative(entryDir, abs).split(path.sep).join('/');
    mods.set(abs, m);
    srcs.set(m.display, src);
    try { m.ast = new Parser(lex(src)).program(); }
    catch (e) {
      if (!(e instanceof WorldError)) throw e;
      diags.push({ msg: e.message, p: e.p, file: m.display, help: e.help });
      m.loading = false;
      return null;
    }
    stack.push(m.display);
    for (const s of m.ast) {
      if (s.t !== 'import') continue;
      let target = path.resolve(path.dirname(abs), s.path);
      if (!/\.w$/.test(target)) target += '.w';
      if (!fs.existsSync(target) && !/^[./]/.test(s.path)) { // import "pkg" หรือ "pkg/file" จาก world_modules (ติดตั้งด้วย world add)
        const found = findPackageFile(path.dirname(abs), s.path);
        if (found) target = found;
      }
      if (!fs.existsSync(target)) {
        diags.push({ msg: `cannot find '${s.path}'`, p: s.pp, file: m.display, help: `looked for ${disp(target)}` });
        continue;
      }
      s.resolved = target;
      const dep = load(target, { p: s.pp, file: m.display });
      if (dep) s.id = dep.id;
    }
    stack.pop();
    m.loading = false;
    order.push(m);
    return m;
  }

  const entry = load(entryAbs, null);
  return { entry, order, diags, srcs };
}

function findPackageFile(dir, spec) {
  const [pkg, ...rest] = spec.split('/');
  for (let d = dir; ; d = path.dirname(d)) {
    const root = path.join(d, 'world_modules', pkg);
    if (fs.existsSync(root)) {
      const cands = rest.length ? [path.join(root, ...rest) + (/\.w$/.test(spec) ? '' : '.w')]
        : [path.join(root, 'main.w'), path.join(root, 'index.w'), path.join(root, pkg + '.w'), path.join(root, 'src', 'main.w')];
      for (const c of cands) if (fs.existsSync(c)) return c;
      return null;
    }
    if (path.dirname(d) === d) return null;
  }
}

// ======================================================================
// package manager: world.json + world_modules/ (แพ็กเกจ World จาก git) + npm + pip
// ======================================================================
function findManifest(start) {
  for (let d = path.resolve(start); ; d = path.dirname(d)) {
    const f = path.join(d, 'world.json');
    if (fs.existsSync(f)) return f;
    if (path.dirname(d) === d) return null;
  }
}
function readManifest(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { throw new Error(`can't read ${f}: ${e.message}`); }
}
function writeManifest(f, m) { fs.writeFileSync(f, JSON.stringify(m, null, 2) + '\n'); }
// แยกชนิดของแพ็กเกจจากชื่อ
function parseSpec(spec) {
  if (spec.startsWith('py:')) { const n = spec.slice(3); return { kind: 'py', name: n.split(/[=<>!~\[]/)[0], spec: n }; }
  if (spec.startsWith('npm:')) { const n = spec.slice(4); return { kind: 'npm', name: n.replace(/(.)@.*$/, '$1'), spec: n }; }
  let m = /^github:([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:@([\w./-]+))?$/.exec(spec);
  if (m) return { kind: 'git', name: m[2], url: `https://github.com/${m[1]}/${m[2]}.git`, ref: m[3] || null, spec };
  m = /^(?:git\+)?((?:https?|ssh|file):\/\/.+?|[\w.-]+@[\w.-]+:.+?|\.{0,2}\/.+?)(?:#([\w./-]+))?$/.exec(spec);
  if (m && (/\.git$/.test(m[1]) || /^(https?|ssh|file):|^[.\/]/.test(m[1]))) {
    const name = path.basename(m[1]).replace(/\.git$/, '');
    return { kind: 'git', name, url: m[1], ref: m[2] || null, spec };
  }
  return { kind: 'npm', name: spec.replace(/(.)@.*$/, '$1'), spec };
}
function installOne(dir, p) {
  const cp = require('child_process');
  const sh = (cmd, args, opts) => {
    console.log(`  $ ${cmd} ${args.join(' ')}`);
    const r = cp.spawnSync(cmd, args, Object.assign({ stdio: 'inherit', cwd: dir }, opts || {}));
    if (r.error && r.error.code === 'ENOENT') throw new Error(`'${cmd}' is not installed`);
    if (r.status !== 0) throw new Error(`${cmd} failed`);
  };
  if (p.kind === 'npm') sh('npm', ['install', '--no-fund', '--no-audit', p.spec]);
  else if (p.kind === 'py') sh('python3', ['-m', 'pip', 'install', p.spec]);
  else {
    const dest = path.join(dir, 'world_modules', p.name);
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    sh('git', ['clone', '--depth', '1', ...(p.ref ? ['--branch', p.ref] : []), p.url, dest]);
    fs.rmSync(path.join(dest, '.git'), { recursive: true, force: true });
    const sub = path.join(dest, 'world.json'); // แพ็กเกจที่มี dependency ของตัวเอง
    if (fs.existsSync(sub)) { const m = readManifest(sub); for (const s of Object.values(m.deps || {})) installOne(dir, parseSpec(s)); }
  }
}
function pkgCommand(cmd, args) {
  let mf = findManifest(process.cwd());
  if (cmd === 'init') {
    if (mf && path.dirname(mf) === process.cwd()) { console.log('world.json already exists'); return; }
    mf = path.join(process.cwd(), 'world.json');
    writeManifest(mf, { name: path.basename(process.cwd()), version: '0.1.0', main: 'main.w', deps: {} });
    if (!fs.existsSync('main.w')) fs.writeFileSync('main.w', 'say("สวัสดี World!")\n');
    console.log('created world.json' + (fs.existsSync('main.w') ? ' + main.w' : '') + '   run: node world.js main.w');
    return;
  }
  if (!mf) {
    if (cmd !== 'add') { console.error('error: no world.json here — run: node world.js init'); process.exitCode = 1; return; }
    mf = path.join(process.cwd(), 'world.json');
    writeManifest(mf, { name: path.basename(process.cwd()), version: '0.1.0', deps: {} });
  }
  const dir = path.dirname(mf);
  const m = readManifest(mf);
  m.deps = m.deps || {};
  try {
    if (cmd === 'add') {
      if (!args.length) throw new Error('usage: node world.js add <package>   (npm name, py:name, github:user/repo, or a git url)');
      for (const a of args) {
        const p = parseSpec(a);
        console.log(`adding ${p.name} (${p.kind})`);
        installOne(dir, p);
        m.deps[p.name] = a;
        writeManifest(mf, m);
        console.log(p.kind === 'git' ? `  ✓ import "${p.name}"` : `  ✓ use ${p.kind === 'py' ? 'py.' : ''}${p.name.replace(/^@[^/]+\//, '').replace(/[^\p{L}\p{N}_]/gu, '_')}`);
      }
    } else if (cmd === 'install') {
      const all = Object.values(m.deps);
      if (!all.length) console.log('nothing to install (world.json has no deps)');
      for (const a of all) { const p = parseSpec(a); console.log(`installing ${p.name} (${p.kind})`); installOne(dir, p); }
    } else if (cmd === 'remove') {
      for (const n of args) {
        if (!m.deps[n]) { console.log(`'${n}' is not in world.json`); continue; }
        const p = parseSpec(m.deps[n]);
        if (p.kind === 'git') fs.rmSync(path.join(dir, 'world_modules', p.name), { recursive: true, force: true });
        else if (p.kind === 'npm') require('child_process').spawnSync('npm', ['uninstall', p.name], { stdio: 'inherit', cwd: dir });
        delete m.deps[n];
        writeManifest(mf, m);
        console.log(`removed ${n}`);
      }
    } else if (cmd === 'deps') {
      const e = Object.entries(m.deps);
      console.log(e.length ? e.map(([k, v]) => `  ${k}  ←  ${v}`).join('\n') : '  (no deps)');
    }
  } catch (e) { console.error('error: ' + e.message); process.exitCode = 1; }
}

function checkProject(project) {
  const exportsOf = new Map();
  for (const m of project.order) {
    if (!m.ast) continue;
    exportsOf.set(m.abs, new Checker(m, exportsOf, project.diags).run(m.ast));
  }
}

// ======================================================================
// แสดง error ให้อ่านง่าย (ชี้บรรทัด + ตำแหน่ง)
// ======================================================================
const dispWidth = (s) => { let w = 0; for (const ch of s) if (!/\p{M}/u.test(ch)) w++; return w; }; // สระ/วรรณยุกต์ไทยไม่กินที่

function render(d, srcs) {
  let out = `error: ${d.msg}\n`;
  let gutter = 1;
  const src = d.file !== undefined && d.file !== null ? srcs.get(d.file) : undefined;
  if (d.p && d.file) {
    out += `  --> ${d.file}:${d.p.l}:${d.p.c}\n`;
    if (src !== undefined) {
      const line = (src.split('\n')[d.p.l - 1] || '').replace(/\r$/, '').replace(/\t/g, ' ');
      const num = String(d.p.l), pad = ' '.repeat(num.length);
      gutter = num.length;
      const before = line.slice(0, d.p.c - 1);
      const mark = line.slice(d.p.c - 1, d.p.c - 1 + d.p.n);
      out += `${pad} |\n${num} | ${line}\n${pad} | ${' '.repeat(dispWidth(before))}${'^'.repeat(Math.max(1, dispWidth(mark)))}\n`;
    }
  } else if (d.file) out += `  --> ${d.file}\n`;
  if (d.help) out += `${' '.repeat(gutter)} = help: ${d.help}\n`;
  return out;
}

function cleanDiags(project) {
  const seen = new Set();
  const list = project.diags.filter((d) => {
    const key = `${d.file}:${d.p ? d.p.l + ':' + d.p.c : ''}:${d.msg}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  list.sort((a, b) => (a.file || '').localeCompare(b.file || '') || ((a.p && a.p.l) || 0) - ((b.p && b.p.l) || 0) || ((a.p && a.p.c) || 0) - ((b.p && b.p.c) || 0));
  return list;
}

// สำหรับ editor (VS Code extension): พิมพ์ error เป็น JSON
function reportJson(project) {
  console.log(JSON.stringify(cleanDiags(project).map((d) => ({
    file: d.file ? path.resolve(d.file) : null,
    line: d.p ? d.p.l : 1, col: d.p ? d.p.c : 1, length: d.p ? d.p.n : 1,
    message: d.msg, help: d.help || null,
  }))));
}

function report(project) {
  const list = cleanDiags(project);
  const shown = list.slice(0, 25);
  for (const d of shown) console.error(render(d, project.srcs));
  const more = list.length > shown.length ? ` (showing the first ${shown.length})` : '';
  console.error(`found ${list.length} error${list.length === 1 ? '' : 's'}${more}`);
}

// ======================================================================
// native: World -> C -> โปรแกรม native (ดู native.js)
// ======================================================================
function nativeBuild(project, file, flags, out) {
  const cp = require('child_process');
  const os = require('os');
  const compileToC = require(path.join(__dirname, 'native.js'));
  if (project.order.length > 1) {
    console.error('error: the native compiler does not support import yet (single-file programs only)');
    process.exitCode = 1;
    return;
  }
  let c;
  try { c = compileToC(project.entry.ast, WorldError, { file: project.entry.display, src: project.entry.src }); }
  catch (e) {
    if (!(e instanceof WorldError)) throw e;
    project.diags.push({ msg: e.message, p: e.p, file: project.entry.display, help: e.help });
    report(project);
    process.exitCode = 1;
    return;
  }
  if (flags.has('--emit-c')) { process.stdout.write(String(c)); return; }
  const cands = [process.env.CC, 'cc', 'clang', 'gcc'].filter(Boolean);
  const cc = cands.find((n) => { const r = cp.spawnSync(n, ['--version'], { stdio: 'ignore' }); return r.status === 0; });
  if (!cc) {
    console.error('error: no C compiler found. Install clang or gcc (on macOS: xcode-select --install)');
    process.exitCode = 1;
    return;
  }
  let bin = out || file.replace(/\.w$/, '');
  if (path.resolve(bin) === path.resolve(file)) bin += '.out';
  const keep = flags.has('--keep-c');
  const cfile = keep ? bin + '.c' : path.join(os.tmpdir(), `world_${process.pid}.c`);
  fs.writeFileSync(cfile, String(c));
  // -ffp-contract=off: ไม่ให้คอมไพเลอร์ควบรวม a*b+c เป็น FMA (บน Apple Silicon จะทำให้เลขทศนิยมต่างจาก JS เล็กน้อย)
  // GC: ถ้าเครื่องมี Boehm GC (macOS: brew install bdw-gc) จะคืนหน่วยความจำให้อัตโนมัติ
  const extra = [];
  let gc = false;
  if (!flags.has('--no-gc')) {
    const roots = ['/opt/homebrew', '/usr/local', '/usr'];
    const root = roots.find((r) => fs.existsSync(path.join(r, 'include', 'gc.h')));
    if (root) {
      const test = cp.spawnSync(cc, ['-x', 'c', '-', '-o', path.join(os.tmpdir(), `world_gc_${process.pid}`), `-I${root}/include`, `-L${root}/lib`, '-lgc'],
        { input: '#include <gc.h>\nint main(void){GC_INIT();return GC_MALLOC(8)==0;}\n', stdio: ['pipe', 'ignore', 'ignore'] });
      if (test.status === 0) { gc = true; extra.push('-DW_GC', `-I${root}/include`, `-L${root}/lib`, '-lgc'); }
    }
  }
  for (const l of (c.libs || [])) extra.push('-l' + l);
  if (c.libs && c.libs.length) for (const r of ['/opt/homebrew', '/usr/local']) if (fs.existsSync(path.join(r, 'lib'))) extra.push(`-L${r}/lib`);
  const userFlags = (process.env.WORLD_CFLAGS || '').split(/\s+/).filter(Boolean);
  const r = cp.spawnSync(cc, [cfile, '-O2', '-fwrapv', '-ffp-contract=off', '-w', '-o', bin, ...extra, ...userFlags, '-lm'], { stdio: 'inherit' });
  if (!keep) { try { fs.unlinkSync(cfile); } catch (e) { /* ignore */ } }
  if (r.status !== 0) {
    console.error((c.libs && c.libs.length) || /extern/.test(project.entry.src)
      ? `error: the C compiler failed — check that the extern declarations match the C library${c.libs && c.libs.length ? ` and that it is installed (-l${c.libs.join(' -l')})` : ''}. Extra paths: WORLD_CFLAGS="-I... -L..."`
      : 'error: the C compiler failed — this is a bug in the World native backend. Re-run with --keep-c to keep the C file.');
    process.exitCode = 1;
    return;
  }
  console.log(`built ${bin}  (native, via ${cc}${gc ? ', memory: GC' : ''})`);
  if (!gc && !flags.has('--no-gc') && !flags.has('--quiet')) console.log('  tip: install Boehm GC so native programs free unused memory automatically (macOS: brew install bdw-gc)');
  if (flags.has('--run')) {
    const run = cp.spawnSync(path.resolve(bin), [], { stdio: 'inherit' });
    process.exitCode = run.status === null ? 1 : run.status;
  }
}

// ======================================================================
// Dart / Flutter: node world.js dart file.w (โปรแกรม Dart ธรรมดา)  /  node world.js flutter file.w (แอปมือถือ)
// ======================================================================
const RT_DIR = path.join(__dirname, 'flutter_rt');
function genDartProject(project) {
  const genDart = require(path.join(__dirname, 'flutter.js'));
  try { return genDart(project, WorldError); }
  catch (e) {
    if (!(e instanceof WorldError)) throw e;
    project.diags.push({ msg: e.message, p: e.p, file: e.file || project.entry.display, help: e.help });
    report(project);
    process.exitCode = 1;
    return null;
  }
}
function findTool(name) {
  const cp = require('child_process');
  const cands = [process.env[name.toUpperCase()], name, path.join(process.env.HOME || '', 'flutter', 'bin', name), '/opt/flutter/bin/' + name,
    '/opt/homebrew/bin/' + name, path.join(process.env.HOME || '', 'development', 'flutter', 'bin', name)].filter(Boolean);
  return cands.find((c) => { const r = cp.spawnSync(c, ['--version'], { stdio: 'ignore' }); return r.status === 0; }) || null;
}
function dartBuild(project, file, flags, out) {
  const app = genDartProject(project);
  if (app === null) return;
  const dir = out || file.replace(/\.w$/, '') + '_dart';
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(RT_DIR, 'world_rt.dart'), path.join(dir, 'world_rt.dart'));
  fs.writeFileSync(path.join(dir, 'world_app.dart'), app);
  fs.writeFileSync(path.join(dir, 'main.dart'), `// โปรแกรม Dart ที่สร้างจาก ${path.basename(file)}
import 'dart:io';
import 'world_rt.dart';
import 'world_app.dart';

Future<void> main() async {
  W.self = 'world_app.dart';
  W.onFatal = (t) { stderr.writeln(t); exitCode = 1; };
  worldDefine();
  worldMap();
  await W.main(worldMain);
}
`);
  if (flags.has('--emit')) { process.stdout.write(app); return; }
  if (!flags.has('--run')) { console.log(`built ${dir}/  (run: dart ${path.join(dir, 'main.dart')})`); return; }
  const dart = findTool('dart');
  if (!dart) { console.error('error: dart not found — install Flutter (it includes dart): https://docs.flutter.dev/get-started/install'); process.exitCode = 1; return; }
  const r = require('child_process').spawnSync(dart, ['run', path.join(dir, 'main.dart')], { stdio: 'inherit' });
  process.exitCode = r.status === null ? 1 : r.status;
}

// โมดูลเสริมของ Flutter: ไฟล์ runtime, package ที่ต้องใช้, คำสั่ง init
const FLUTTER_EXTRA = {
  device: { file: 'world_device.dart', pkgs: ['image_picker', 'geolocator', 'flutter_local_notifications'], init: 'await WDevice.init();' },
  supabase: { file: 'world_supabase.dart', pkgs: ['supabase_flutter'], init: 'WSupabase.init();' },
  game: { file: 'world_game.dart', pkgs: [], init: 'WGame.init();' },
};
const usedMods = (project) => {
  const out = new Set();
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') { if (x.t === 'use' && !x.mod) out.add(x.name); for (const k of Object.keys(x)) if (k !== 'p') walk(x[k]); }
  };
  for (const m of project.order) walk(m.ast);
  return out;
};
const flutterMain = (mods) => `// main.dart — เริ่มโปรแกรม World บน Flutter (สร้างโดย world.js)
import 'package:flutter/widgets.dart';
import 'world_rt.dart';
import 'world_ui.dart';
import 'world_app.dart';
${mods.map((m) => `import '${FLUTTER_EXTRA[m].file}';`).join('\n')}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await WUi.init();
${mods.map((m) => '  ' + FLUTTER_EXTRA[m].init).join('\n')}
  W.self = 'world_app.dart';
  worldDefine();
  worldMap();
  await W.main(worldMain);
  WUi.finish();
}
`;
// ขอสิทธิ์กล้อง / รูป / ตำแหน่ง / แจ้งเตือน ใน iOS (Info.plist) และ Android (manifest + gradle)
function patchPermissions(dir) {
  const plist = path.join(dir, 'ios', 'Runner', 'Info.plist');
  if (fs.existsSync(plist)) {
    let s = fs.readFileSync(plist, 'utf8');
    const add = {
      NSCameraUsageDescription: 'This app uses the camera to take photos.',
      NSPhotoLibraryUsageDescription: 'This app lets you choose photos.',
      NSLocationWhenInUseUsageDescription: 'This app uses your location.',
    };
    for (const [k, v] of Object.entries(add)) if (!s.includes(`<key>${k}</key>`)) s = s.replace(/<dict>/, `<dict>\n\t<key>${k}</key>\n\t<string>${v}</string>`);
    fs.writeFileSync(plist, s);
  }
  const man = path.join(dir, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(man)) {
    let s = fs.readFileSync(man, 'utf8');
    for (const p of ['CAMERA', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS', 'INTERNET']) {
      if (!s.includes(`android.permission.${p}"`)) s = s.replace(/<manifest([^>]*)>/, `<manifest$1>\n    <uses-permission android:name="android.permission.${p}"/>`);
    }
    fs.writeFileSync(man, s);
  }
  // flutter_local_notifications ต้องเปิด core library desugaring ใน Android
  for (const g of ['build.gradle.kts', 'build.gradle']) {
    const f = path.join(dir, 'android', 'app', g);
    if (!fs.existsSync(f)) continue;
    let s = fs.readFileSync(f, 'utf8');
    if (s.includes('coreLibraryDesugaring')) break;
    const kts = g.endsWith('.kts');
    s = s.replace(/compileOptions\s*\{/, (m) => `${m}\n        ${kts ? 'isCoreLibraryDesugaringEnabled = true' : 'coreLibraryDesugaringEnabled true'}`);
    const dep = kts ? 'coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")' : "coreLibraryDesugaring 'com.android.tools:desugar_jdk_libs:2.1.4'";
    s = /\ndependencies\s*\{/.test(s) ? s.replace(/\ndependencies\s*\{/, (m) => `${m}\n    ${dep}`) : s + `\ndependencies {\n    ${dep}\n}\n`;
    fs.writeFileSync(f, s);
    break;
  }
}
function flutterBuild(project, file, flags, out) {
  const cp = require('child_process');
  const app = genDartProject(project);
  if (app === null) return;
  const base = path.basename(file).replace(/\.w$/, '');
  const dir = path.resolve(out || path.join(path.dirname(file), base + '_app'));
  let pkg = base.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^([^a-z])/, 'w_$1');
  if (!pkg || pkg === '_') pkg = 'world_app';
  const flutter = findTool('flutter');
  const run = (args, opts) => {
    console.log(`  $ flutter ${args.join(' ')}`);
    const r = cp.spawnSync(flutter, args, Object.assign({ stdio: 'inherit', cwd: dir }, opts || {}));
    if (r.status !== 0) throw new Error(`flutter ${args[0]} failed`);
  };
  try {
    if (!fs.existsSync(path.join(dir, 'pubspec.yaml'))) {
      if (!flutter) {
        console.error('error: flutter not found. Install Flutter (https://docs.flutter.dev/get-started/install), then run this again.');
        process.exitCode = 1;
        return;
      }
      fs.mkdirSync(dir, { recursive: true });
      run(['create', '--project-name', pkg, '--org', 'com.world', '--platforms', 'ios,android,web,macos', '.']);
      fs.rmSync(path.join(dir, 'test', 'widget_test.dart'), { force: true });
    }
    const spec = fs.readFileSync(path.join(dir, 'pubspec.yaml'), 'utf8');
    const mods = [...usedMods(project)].filter((m) => FLUTTER_EXTRA[m]);
    const need = ['shared_preferences', 'url_launcher', ...mods.flatMap((m) => FLUTTER_EXTRA[m].pkgs)].filter((d) => !new RegExp('^\\s+' + d + ':', 'm').test(spec));
    if (need.length) {
      if (!flutter) throw new Error(`add ${need.join(', ')} to pubspec.yaml (flutter pub add ${need.join(' ')})`);
      run(['pub', 'add', ...need]);
    }
    const lib = path.join(dir, 'lib');
    fs.mkdirSync(lib, { recursive: true });
    fs.copyFileSync(path.join(RT_DIR, 'world_rt.dart'), path.join(lib, 'world_rt.dart'));
    fs.copyFileSync(path.join(RT_DIR, 'world_ui.dart'), path.join(lib, 'world_ui.dart'));
    fs.writeFileSync(path.join(lib, 'world_app.dart'), app);
    for (const m of mods) fs.copyFileSync(path.join(RT_DIR, FLUTTER_EXTRA[m].file), path.join(lib, FLUTTER_EXTRA[m].file));
    fs.writeFileSync(path.join(lib, 'main.dart'), flutterMain(mods));
    if (mods.includes('device')) patchPermissions(dir);
  } catch (e) {
    console.error('error: ' + e.message);
    process.exitCode = 1;
    return;
  }
  const rel = path.relative(process.cwd(), dir) || '.';
  console.log(`built Flutter app: ${rel}/`);
  if (flags.has('--run')) { cp.spawnSync(flutter, ['run'], { stdio: 'inherit', cwd: dir }); return; }
  console.log(`  run on a phone / simulator:  cd ${rel} && flutter run`);
  console.log('  (แก้ไฟล์ .w แล้วสั่ง node world.js flutter ' + path.basename(file) + ' อีกครั้ง แล้วกด r ในหน้าต่าง flutter run เพื่อ hot reload)');
}

// ======================================================================
// Arduino / ESP32: node world.js arduino file.w  ->  โฟลเดอร์ sketch (.ino) เปิดด้วย Arduino IDE หรือ arduino-cli
// ======================================================================
function arduinoBuild(project, file, flags, out) {
  const compileToC = require(path.join(__dirname, 'native.js'));
  if (project.order.length > 1) { console.error('error: arduino builds support a single file (no import yet)'); process.exitCode = 1; return; }
  let c;
  try { c = compileToC(project.entry.ast, WorldError, { file: project.entry.display, src: project.entry.src, target: 'arduino' }); }
  catch (e) {
    if (!(e instanceof WorldError)) throw e;
    project.diags.push({ msg: e.message, p: e.p, file: project.entry.display, help: e.help });
    report(project);
    process.exitCode = 1;
    return;
  }
  const name = path.basename(file).replace(/\.w$/, '').replace(/[^A-Za-z0-9_]/g, '_');
  const dir = out || path.join(path.dirname(file), name);
  fs.mkdirSync(dir, { recursive: true });
  const ino = path.join(dir, path.basename(dir) + '.ino');
  fs.writeFileSync(ino, String(c));
  console.log(`built ${ino}`);
  console.log('  open it in Arduino IDE, or:  arduino-cli compile --fqbn esp32:esp32:esp32 ' + dir + '  (then upload)');
}

// ======================================================================
// Rust: node world.js rust file.w [-o dir] [--run]  ->  โปรเจกต์ cargo
// ======================================================================
function rustBuild(project, file, flags, out) {
  const genRust = require(path.join(__dirname, 'rust.js'));
  let code;
  try { code = genRust(project, WorldError); }
  catch (e) {
    if (!(e instanceof WorldError)) throw e;
    project.diags.push({ msg: e.message, p: e.p, file: e.file || project.entry.display, help: e.help });
    report(project);
    process.exitCode = 1;
    return;
  }
  const name = path.basename(file).replace(/\.w$/, '').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^([^a-z])/, 'w_$1');
  const dir = out || path.join(path.dirname(file), name + '_rs');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n\n[profile.release]\nopt-level = 3\n`);
  fs.copyFileSync(path.join(__dirname, 'rust_rt', 'world_rt.rs'), path.join(dir, 'src', 'world_rt.rs'));
  fs.writeFileSync(path.join(dir, 'src', 'main.rs'), code);
  if (!flags.has('--run')) { console.log(`built ${dir}/  (run: cd ${dir} && cargo run --release)`); return; }
  const r = require('child_process').spawnSync('cargo', ['run', '--release', '-q'], { stdio: 'inherit', cwd: dir });
  if (r.error) { console.error('error: cargo not found — install Rust: https://rustup.rs'); process.exitCode = 1; return; }
  process.exitCode = r.status === null ? 1 : r.status;
}

// ======================================================================
// Swift: node world.js swift file.w [-o dir]  ->  ไฟล์ Swift สำหรับแอป iOS / Apple Watch / widget (+ project.yml ของ XcodeGen)
// ======================================================================
function swiftBuild(project, file, flags, out) {
  const genSwift = require(path.join(__dirname, 'swift.js'));
  let code;
  try { code = genSwift(project, WorldError); }
  catch (e) {
    if (!(e instanceof WorldError)) throw e;
    project.diags.push({ msg: e.message, p: e.p, file: e.file || project.entry.display, help: e.help });
    report(project);
    process.exitCode = 1;
    return;
  }
  const base = path.basename(file).replace(/\.w$/, '');
  const name = base.replace(/[^A-Za-z0-9]/g, '') || 'WorldApp';
  const dir = out || path.join(path.dirname(file), base + '_swift');
  const put = (rel, txt) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); };
  const rt = path.join(__dirname, 'swift_rt');
  put('Sources/WorldRuntime.swift', fs.readFileSync(path.join(rt, 'WorldRuntime.swift'), 'utf8'));
  put('Sources/WorldUI.swift', fs.readFileSync(path.join(rt, 'WorldUI.swift'), 'utf8'));
  put('Sources/WorldProgram.swift', code);
  put('App/WorldApp.swift', `// แอปของ ${base}.w (iOS / watchOS / macOS)
import SwiftUI

let worldBoot: Void = { WUi.setup(); worldDefine(); W.run { try worldMain() } }()

@main
struct ${name}App: App {
    init() { _ = worldBoot }
    var body: some Scene { WindowGroup { WorldRootView() } }
}
`);
  put('Widget/WorldWidget.swift', `// widget ของ ${base}.w  — ในโค้ด World เรียก ui.widget(() => [ ... ]) เพื่อกำหนดหน้าตา
import WidgetKit
import SwiftUI

let worldWidgetBoot: Void = { WUi.setup(); worldDefine(); W.run { try worldMain() } }()

struct WorldEntry: TimelineEntry { let date: Date }

struct WorldProvider: TimelineProvider {
    func placeholder(in context: Context) -> WorldEntry { WorldEntry(date: Date()) }
    func getSnapshot(in context: Context, completion: @escaping (WorldEntry) -> Void) { _ = worldWidgetBoot; completion(WorldEntry(date: Date())) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<WorldEntry>) -> Void) {
        _ = worldWidgetBoot
        completion(Timeline(entries: [WorldEntry(date: Date())], policy: .after(Date().addingTimeInterval(15 * 60))))
    }
}

@main
struct ${name}Widget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "${name}Widget", provider: WorldProvider()) { _ in
            if #available(iOS 17.0, watchOS 10.0, macOS 14.0, *) {
                WorldWidgetView().containerBackground(.fill.tertiary, for: .widget)
            } else {
                WorldWidgetView().padding()
            }
        }
        .configurationDisplayName("${base}")
        .description("Made with the World language")
    }
}
`);
  put('CLI/main.swift', `// โปรแกรม command line (macOS / Linux):  swiftc Sources/WorldRuntime.swift Sources/WorldProgram.swift CLI/main.swift -o ${base}
W.run { worldDefine(); try worldMain() }
`);
  put('project.yml', `# XcodeGen: brew install xcodegen  แล้วสั่ง  xcodegen  ในโฟลเดอร์นี้ จะได้ ${name}.xcodeproj
name: ${name}
options:
  bundleIdPrefix: com.world
  deploymentTarget:
    iOS: "16.0"
    watchOS: "9.0"
targets:
  ${name}:
    type: application
    platform: iOS
    sources: [Sources, App]
    info:
      path: Generated/iOS-Info.plist
      properties:
        UILaunchScreen: {}
    dependencies:
      - target: ${name}Widget
  ${name}Watch:
    type: application
    platform: watchOS
    sources: [Sources, App]
    info:
      path: Generated/Watch-Info.plist
      properties:
        WKApplication: true
        WKWatchOnly: true
  ${name}Widget:
    type: app-extension
    platform: iOS
    sources: [Sources, Widget]
    info:
      path: Generated/Widget-Info.plist
      properties:
        NSExtension:
          NSExtensionPointIdentifier: com.apple.widgetkit-extension
`);
  console.log(`built ${dir}/`);
  console.log('  Xcode:  cd ' + dir + ' && xcodegen   (brew install xcodegen)  แล้วเปิด ' + name + '.xcodeproj  เลือก iPhone / Apple Watch / Widget');
  console.log('  command line (macOS):  cd ' + dir + ` && swiftc Sources/WorldRuntime.swift Sources/WorldProgram.swift CLI/main.swift -o ${base} && ./${base}`);
}

// ======================================================================
// CLI
// ======================================================================
// ======================================================================
// web: World -> หน้าเว็บไฟล์เดียว (.html)  และ --serve สำหรับตอนพัฒนา (แก้ไฟล์แล้วหน้าเว็บรีโหลดเอง)
// ======================================================================
const WEB_CSS = `
:root{--bg:#f7f7f5;--fg:#1d1d1f;--muted:#6b6b70;--card:#fff;--line:#e3e3e0;--accent:#2563eb;--accent-fg:#fff;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--fg:#ececee;--muted:#9a9aa2;--card:#1f1f23;--line:#33333a;--accent:#5b8cff;--accent-fg:#0b0b0c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI","Noto Sans Thai",sans-serif}
.w-app{max-width:720px;margin:0 auto;padding:24px 16px;display:flex;flex-direction:column;gap:12px}
.w-col{display:flex;flex-direction:column;gap:10px}.w-row{display:flex;flex-direction:row;gap:10px;align-items:center;flex-wrap:wrap}
.w-card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px}
h1,h2,h3,p{margin:0}h1{font-size:28px}h2{font-size:22px}h3{font-size:18px}
.w-btn{font:inherit;padding:8px 16px;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:var(--accent-fg);cursor:pointer}
.w-btn.ghost{background:transparent;color:var(--accent);border-color:var(--line)}.w-btn:hover{filter:brightness(1.08)}.w-btn:active{transform:translateY(1px)}.w-btn:disabled{opacity:.5;cursor:default}
.w-input{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--fg);min-width:0}
.w-input:focus{outline:2px solid var(--accent);outline-offset:-1px}.w-area{min-height:90px;resize:vertical}
.w-check{display:flex;gap:8px;align-items:center;cursor:pointer}.w-img{max-width:100%;border-radius:8px}.w-line{border:0;border-top:1px solid var(--line);width:100%}
a{color:var(--accent)}#w-error{position:fixed;left:12px;right:12px;bottom:12px;margin:0;padding:14px;border-radius:10px;background:#2a0d0d;color:#ffd7d7;font:13px/1.45 ui-monospace,Menlo,monospace;white-space:pre-wrap;max-height:50vh;overflow:auto;cursor:pointer;z-index:99}
`;
function webPage(project, live) {
  const title = path.basename(project.entry.display).replace(/\.w$/, '');
  const head = `<!doctype html>\n<html lang="th">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${title}</title>\n<style>${WEB_CSS.replace(/\n/g, '')}</style>\n</head>\n<body>\n<div id="app"></div>\n<script>\n`;
  const offset = head.split('\n').length - 1;
  const js = bundle(project, true, offset);
  const reload = live ? `\n<script>(function(){let v=${JSON.stringify(live)};setInterval(async()=>{try{const r=await fetch('/__v');const t=await r.text();if(t!==v)location.reload();}catch(e){}},700);})();</script>` : '';
  return head + js.replace(/<\/script/gi, '<\\/script') + '\n</script>' + reload + '\n</body>\n</html>\n';
}
function errorPage(project, live) {
  const txt = cleanDiags(project).map((d) => render(d, project.srcs)).join('\n');
  const esc = (x) => x.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  return `<!doctype html><meta charset="utf-8"><title>World: error</title><body style="background:#141416;color:#ffd7d7;font:14px/1.5 ui-monospace,Menlo,monospace;padding:24px"><pre>${esc(txt)}</pre>` +
    `<script>(function(){let v=${JSON.stringify(live)};setInterval(async()=>{try{const r=await fetch('/__v');const t=await r.text();if(t!==v)location.reload();}catch(e){}},700);})();</script>`;
}
function webServe(file, flags, port) {
  const http = require('http');
  const stamp = () => {
    const p = loadProject(file); // เวลาแก้ไขล่าสุดของทุกไฟล์ที่ใช้
    return p.order.map((m) => { try { return fs.statSync(m.abs).mtimeMs; } catch (e) { return 0; } }).join(',') + '|' + (fs.existsSync(file) ? fs.statSync(file).mtimeMs : 0);
  };
  const srv = http.createServer((req, res) => {
    if (req.url === '/__v') { res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end(stamp()); return; }
    if (req.url !== '/' && req.url !== '/index.html') {
      const f = path.join(path.dirname(path.resolve(file)), decodeURIComponent(req.url.split('?')[0]));
      if (f.startsWith(path.dirname(path.resolve(file))) && fs.existsSync(f) && fs.statSync(f).isFile()) { fs.createReadStream(f).pipe(res); return; }
      res.writeHead(404); res.end('not found'); return;
    }
    const st = stamp();
    const project = loadProject(file);
    if (!project.diags.length && !flags.has('--no-check')) checkProject(project);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    if (project.diags.length) { report(project); res.end(errorPage(project, st)); return; }
    res.end(webPage(project, st));
  });
  srv.listen(port, () => console.log(`World web: http://localhost:${port}   (แก้ไฟล์ ${file} แล้วหน้าเว็บจะรีโหลดเอง, Ctrl+C หยุด)`));
}

// ======================================================================
// REPL: node world.js  (ไม่ใส่ไฟล์) — พิมพ์ทีละบรรทัด ตัวแปรอยู่ข้ามบรรทัด
// ======================================================================
async function repl(flags) {
  const vm = require('vm');
  const readline = require('readline');
  const FILE = '<repl>';
  const ctx = vm.createContext({ require, process, console, setTimeout, clearTimeout, setInterval, clearInterval, URL, TextEncoder, TextDecoder, Buffer, fetch: globalThis.fetch });
  const $W = vm.runInContext('(' + makeRuntime.toString() + ')()', ctx, { filename: 'world-repl' });
  ctx.$W = $W;
  $W.makeUI = makeUI;
  $W.makePy = makePy;
  Object.assign($W, WEB_MODS);
  ctx.$G = {};
  const checker = new Checker({ display: FILE, isEntry: true }, new Map(), []);
  const gen = new Gen();
  gen.repl = true;
  const tty = process.stdin.isTTY;
  if (tty) console.log(`World v${VERSION} REPL — พิมพ์โค้ดได้เลย  (:help ช่วยเหลือ, :q ออก)`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: tty ? 'w> ' : '', terminal: tty });
  let buf = '';
  const ask = () => { if (tty) { rl.setPrompt(buf ? '.. ' : 'w> '); rl.prompt(); } };
  ask();
  for await (const line of rl) {
    const cmd = line.trim();
    if (!buf && (cmd === ':q' || cmd === ':quit' || cmd === 'exit')) break;
    if (!buf && cmd === ':help') {
      console.log('  พิมพ์โค้ด World ทีละบรรทัด (ถ้ายังไม่จบ เช่นเปิด { ไว้ จะรอบรรทัดต่อไป)\n  พิมพ์นิพจน์เฉยๆ จะแสดงค่า เช่น 1 + 2\n  :vars ดูตัวแปร   :clear ล้างตัวแปรทั้งหมด   :q ออก');
      ask(); continue;
    }
    if (!buf && cmd === ':vars') {
      const vs = [...(checker.top ? checker.top.vars : new Map())].map(([n, b]) => `${n}: ${tstr(b.type)}`);
      console.log(vs.length ? '  ' + vs.join('\n  ') : '  (ยังไม่มีตัวแปร)');
      ask(); continue;
    }
    if (!buf && cmd === ':clear') { ctx.$G = {}; checker.top = null; gen.scopes[1] = new Map(); console.log('  ล้างแล้ว'); ask(); continue; }
    buf += (buf ? '\n' : '') + line;
    if (!buf.trim()) { buf = ''; ask(); continue; }
    const src = buf;
    let ast;
    try { ast = new Parser(lex(src)).program(); }
    catch (e) {
      if (!(e instanceof WorldError)) throw e;
      if (/never closed|end of file/.test(e.message)) { ask(); continue; } // ยังพิมพ์ไม่จบ รอบรรทัดต่อไป
      buf = '';
      process.stderr.write(render({ msg: e.message, p: e.p, file: FILE, help: e.help }, new Map([[FILE, src]])));
      ask(); continue;
    }
    buf = '';
    if (ast.some((s) => s.t === 'import')) { console.error('error: import is not available in the REPL yet (use works)'); ask(); continue; }
    checker.diags = [];
    if (!flags.has('--no-check')) checker.more(ast);
    if (checker.diags.length) {
      for (const d of cleanDiags({ diags: checker.diags })) process.stderr.write(render(d, new Map([[FILE, src]])));
      ask(); continue;
    }
    // นิพจน์สุดท้ายเฉยๆ -> แสดงค่า
    const last = ast[ast.length - 1];
    let show = false;
    if (last && last.t === 'expr' && !(last.e.t === 'match' && last.e.arms.some((a) => a.body)) && !(last.e.t === 'call' && last.e.f.t === 'var' && last.e.f.name === 'say')) {
      ast[ast.length - 1] = { t: 'return', e: last.e, p: last.p };
      show = true;
    }
    gen.topAwait = false;
    let body;
    try { body = gen.stmts(ast); } catch (e) { console.error('error: ' + e.message); ask(); continue; }
    const code = `(async function () {\nlet { ${BUILTINS.join(', ')} } = $W.g;\n${body}\n})`;
    $W.srcmap(buildMap(code, [FILE], [src]));
    try {
      const v = await vm.runInContext(code, ctx, { filename: 'world-repl' })();
      if (show && v !== null && v !== undefined) console.log(typeof v === 'string' ? JSON.stringify(v) : $W.show(v));
    } catch (e) {
      $W.fatal(e);
      process.exitCode = 0;
    }
    ask();
  }
  rl.close();
}

function main(argv) {
  const usage = () => console.log(
    `World compiler v${VERSION}\n` +
    '  node world.js                        interactive REPL\n' +
    '  node world.js file.w                 check + run\n' +
    '  node world.js check file.w           check types/errors only\n' +
    '  node world.js build file.w [-o out]  build standalone .js (includes imported files)\n' +
    '  node world.js emit file.w            show generated JavaScript\n' +
    '  node world.js native file.w [-o out] compile to a native program via C  (--run, --emit-c, --keep-c)\n' +
    '  node world.js web file.w [-o x.html] build a web page (use ui)   --serve [port]  dev server with auto reload\n' +
    '  node world.js flutter file.w [-o dir] build an iOS/Android app (Flutter project)   --run\n' +
    '  node world.js dart file.w [-o dir]   build a Dart program   --run\n' +
    '  node world.js swift file.w [-o dir]  build Swift files: iOS / Apple Watch / widget (+ XcodeGen project.yml)\n' +
    '  node world.js rust file.w [-o dir]   build a Rust (cargo) project   --run\n' +
    '  node world.js arduino file.w [-o d]  build an Arduino / ESP32 sketch (.ino)   use board\n' +
    '  node world.js init | add <pkg> | install | remove <pkg> | deps     packages (npm name, py:name, github:user/repo)\n' +
    '  --no-check                           skip the type check\n' +
    '  --json                               print errors as JSON (for editors)');
  const flags = new Set();
  const args = [];
  let out = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') out = argv[++i];
    else if (a.startsWith('--')) flags.add(a);
    else args.push(a);
  }
  if (flags.has('--version')) return console.log(VERSION);
  if (flags.has('--help')) return usage();
  if (['init', 'add', 'install', 'remove', 'deps'].includes(args[0])) return pkgCommand(args[0], args.slice(1));
  if (!args.length || args[0] === 'repl') return repl(flags);
  const cmds = new Set(['check', 'build', 'emit', 'native', 'web', 'dart', 'flutter', 'arduino', 'swift', 'rust']);
  const cmd = cmds.has(args[0]) && args.length > 1 ? args[0] : 'run';
  const file = cmd === 'run' ? args[0] : args[1];
  if (!fs.existsSync(file)) { console.error('error: file not found: ' + file); process.exitCode = 1; return; }

  if (cmd === 'web' && flags.has('--serve')) {
    const i = argv.indexOf('--serve');
    const port = /^\d+$/.test(argv[i + 1] || '') ? +argv[i + 1] : 8080;
    return webServe(file, flags, port);
  }
  const project = loadProject(file);
  if (!project.diags.length && !flags.has('--no-check')) checkProject(project);
  if (flags.has('--json')) { reportJson(project); process.exitCode = project.diags.length ? 1 : 0; return; }
  if (project.diags.length) { report(project); process.exitCode = 1; return; }

  if (cmd === 'native') return nativeBuild(project, file, flags, out);
  if (cmd === 'dart') return dartBuild(project, file, flags, out);
  if (cmd === 'arduino') return arduinoBuild(project, file, flags, out);
  if (cmd === 'rust') return rustBuild(project, file, flags, out);
  if (cmd === 'swift') return swiftBuild(project, file, flags, out);
  if (cmd === 'flutter') return flutterBuild(project, file, flags, out);
  if (cmd === 'web') {
    const o = out || file.replace(/\.w$/, '') + '.html';
    fs.writeFileSync(o, webPage(project, false));
    console.log(`built ${o}  (เปิดไฟล์นี้ใน browser ได้เลย)`);
    return;
  }
  if (cmd === 'check') { console.log(`ok — no problems found in ${project.order.length} file${project.order.length === 1 ? '' : 's'}`); return; }
  if (cmd === 'emit') { process.stdout.write(bundle(project, false)); return; }
  if (cmd === 'build') {
    const o = out || file.replace(/\.w$/, '') + '.js';
    fs.writeFileSync(o, bundle(project, true));
    console.log(`built ${o}  (run: node ${o})`);
    return;
  }
  const vm = require('vm');
  const code = bundle(project, true);
  const fnc = vm.runInThisContext('(function (require, process, module, __filename, __dirname) {' + code + '\n})', { filename: path.resolve(file) + '.js' });
  const req = require('module').createRequire(path.resolve(file)); // use lodash -> หา node_modules จากโฟลเดอร์ของโปรแกรม
  fnc(req, process, module, path.resolve(file) + '.js', path.dirname(path.resolve(file)));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { lex, Parser, WorldError, loadProject, checkProject, bundle, main };
