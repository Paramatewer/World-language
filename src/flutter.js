'use strict';
// flutter.js — แปลงโค้ด World เป็น Dart (ใช้กับ node world.js dart / node world.js flutter)
// ทุกค่าเป็น dynamic แล้วให้ runtime (world_rt.dart) ทำงานแบบเดียวกับ JS target

const BUILTINS = ['say', 'len', 'str', 'int', 'num', 'input', 'abs', 'min', 'max', 'type', 'tuple', 'attempt'];
const indent = (s) => s.split('\n').map((l) => (l ? '  ' + l : l)).join('\n');
const dstr = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$')
  .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + "'";
// ชื่อของ World -> ชื่อใน Dart (ใส่ w_ นำหน้าเสมอ ไม่ชนคำสงวนของ Dart; อักษรไทยใช้ได้ไม่ได้ใน Dart จึงแปลงเป็นรหัส)
const ident = (n) => 'w_' + [...n].map((ch) => (/[A-Za-z0-9_]/.test(ch) ? ch : '\u0024' + ch.codePointAt(0).toString(16))).join('');
const FLUTTER_MODS = ['math', 'time', 'random', 'json', 'ui', 'device', 'supabase', 'game'];
const DECL = new Set(['let', 'fn', 'type', 'use', 'import', 'extern']);

module.exports = function genDart(project, WorldError, opts) {
  opts = opts || {};
  const unsupported = (node, what, help) => {
    throw Object.assign(new WorldError(`the Flutter/Dart target doesn't support ${what}`, node && node.p, help || 'it works with the JS target: node world.js file.w'), { file: node && node.$file });
  };

  class DG {
    constructor(fileIdx, file) {
      this.scopes = [new Map(BUILTINS.map((n) => [n, ident(n)]))];
      this.n = 0;
      this.fileIdx = fileIdx;
      this.file = file;
      this.exports = new Map();
      this.fnDepth = 0;
      this.top = null;
    }
    push() { this.scopes.push(new Map()); }
    pop() { this.scopes.pop(); }
    find(name) {
      for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name);
      return null;
    }
    fresh(name) { return this.find(name) !== null ? `${ident(name)}_${++this.n}` : ident(name); }
    ref(name) { const j = this.find(name); return j !== null ? j : ident(name); }
    // ประกาศชื่อทั้งหมดของ block ไว้ก่อน (Dart ห้ามอ้างตัวแปรก่อนประกาศ แม้จะอยู่ใน closure)
    block(list, extraDecls) {
      this.push();
      const cur = this.scopes[this.scopes.length - 1];
      if (!this.top) this.top = cur; // block แรก = ระดับบนสุดของไฟล์
      const hoist = [];
      const pending = new Map();
      for (const s of list) {
        if (!DECL.has(s.t)) continue;
        if (pending.has(s.name)) { s.$js = pending.get(s.name); continue; }
        const js = this.fresh(s.name);
        pending.set(s.name, js);
        s.$js = js;
        hoist.push(js);
      }
      // ชื่อที่ประกาศทีหลัง แต่ถูกอ้างใน fn ที่อยู่ก่อนหน้า: ให้ fn เห็นตัวแปรที่ hoist ไว้
      this.pendingStack = (this.pendingStack || []).concat([pending]);
      const body = list.map((s) => {
        const prev = this.curLine;
        if (s.p) this.curLine = s.p.l;
        const r = (s.p ? `/*@${this.fileIdx}:${s.p.l}*/` : '') + this.stmt(s, cur);
        this.curLine = prev;
        return r;
      }).join('\n');
      this.pendingStack.pop();
      this.pop();
      const decl = hoist.length ? `dynamic ${hoist.join(', ')};\n` : '';
      return (extraDecls || '') + decl + body;
    }
    refName(name) {
      const j = this.find(name);
      if (j !== null) return j;
      for (let i = (this.pendingStack || []).length - 1; i >= 0; i--) if (this.pendingStack[i].has(name)) return this.pendingStack[i].get(name);
      return ident(name);
    }
    declare(s, cur) {
      cur.set(s.name, s.$js);
      if (cur === this.top && !s.name.startsWith('_') && s.t !== 'use' && s.t !== 'import' && s.t !== 'extern') this.exports.set(s.name, s.$js);
      return s.$js;
    }

    fnExpr(params, body, name, isAsync, isLambda) {
      this.push();
      const ps = params.map((p) => { const js = this.fresh(p.name); this.scopes[this.scopes.length - 1].set(p.name, js); return js; });
      this.fnDepth++;
      // + ช่องสำรอง 4 ตัว: ส่ง argument เกินมาได้เหมือน JS (เช่น ui.list ส่ง index มาด้วย)
      const sig = [...ps.map((p) => (isLambda ? `dynamic ${p}` : `dynamic ${p} = $U`)), 'dynamic $x1', 'dynamic $x2', 'dynamic $x3', 'dynamic $x4'].join(', ');
      const guard = !isLambda && ps.length
        ? `if (identical(${ps[ps.length - 1]}, $U)) W.arity(${dstr(name)}, ${ps.length}, W.argc([${ps.join(', ')}]));\n` : '';
      const b = this.block(body, guard);
      this.fnDepth--;
      this.pop();
      const back = this.curLine ? `/*@${this.fileIdx}:${this.curLine}*/` : ''; // บรรทัดหลังจากนี้เป็นของ statement ข้างนอก
      return `W.named(${dstr(name || 'lambda')}, ([${sig}])${isAsync ? ' async' : ''} {\n${indent(b)}\n})${back}`;
    }

    stmt(s, cur) {
      switch (s.t) {
        case 'expr':
          if (s.e.t === 'match') return this.matchStmt(s.e);
          return this.expr(s.e) + ';';
        case 'let': { const rhs = this.expr(s.e); return `${this.declare(s, cur)} = ${rhs};`; }
        case 'fn': { const js = this.declare(s, cur); return `${js} = ${this.fnExpr(s.params, s.body, s.name, s.async, false)};`; }
        case 'type': return `${this.declare(s, cur)} = W.struct(${dstr(s.name)}, [${s.fields.map((f) => dstr(f.name)).join(', ')}]);`;
        case 'use':
          if (s.mod) return unsupported(s, `'use ${s.mod}'`, `on Flutter you can use: ${FLUTTER_MODS.join(', ')}`);
          if (!FLUTTER_MODS.includes(s.name)) return unsupported(s, `'use ${s.name}' (npm / JS libraries)`, `on Flutter you can use: ${FLUTTER_MODS.join(', ')}`);
          return `${this.declare(s, cur)} = W.use(${dstr(s.name)});`;
        case 'import': return `${this.declare(s, cur)} = W.load(${dstr(s.id)});`;
        case 'extern': return unsupported(s, 'extern (C functions)', 'extern works with: node world.js native file.w');
        case 'return':
          if (this.fnDepth === 0) return s.e ? `${this.expr(s.e)};\nreturn;` : 'return;';
          return s.e === null ? 'return null;' : `return ${this.expr(s.e)};`;
        case 'throw': return `throw WThrown(${this.expr(s.e)});`;
        case 'try': {
          const ev = `$e${++this.n}`, sv = `$s${this.n}`;
          const body = this.block(s.body);
          let pre = '';
          this.push();
          if (s.v) { const js = this.fresh(s.v); this.scopes[this.scopes.length - 1].set(s.v, js); pre = `dynamic ${js} = W.caught(${ev});\n`; }
          const cb = this.block(s.catch, pre);
          this.pop();
          return `try {\n${indent(body)}\n} catch (${ev}, ${sv}) {\n${indent(cb)}\n}`;
        }
        case 'if': {
          let out = `if (W.t(${this.expr(s.cond)})) {\n${indent(this.block(s.then))}\n}`;
          if (s.else) out += ` else {\n${indent(this.block(s.else))}\n}`;
          return out;
        }
        case 'while': return `while (W.t(${this.expr(s.cond)})) {\n${indent(this.block(s.body))}\n}`;
        case 'for': {
          const id = ++this.n;
          if (s.iter.t === 'range') {
            const a = this.expr(s.iter.a), b = this.expr(s.iter.b);
            this.push();
            const v = this.fresh(s.name);
            this.scopes[this.scopes.length - 1].set(s.name, v);
            const body = this.block(s.body, `dynamic ${v} = $i${id};\n`);
            this.pop();
            return `for (var $i${id} = (${a}) as num, $e${id} = (${b}) as num; $i${id} < $e${id}; $i${id}++) {\n${indent(body)}\n}`;
          }
          const it = this.expr(s.iter);
          this.push();
          const v = this.fresh(s.name);
          this.scopes[this.scopes.length - 1].set(s.name, v);
          const body = this.block(s.body, `dynamic ${v} = $x${id};\n`);
          this.pop();
          return `for (final $x${id} in W.iter(${it})) {\n${indent(body)}\n}`;
        }
        case 'assign': {
          const t = s.target, v = this.expr(s.e);
          if (t.t === 'var') return `${this.refName(t.name)} = ${v};`;
          if (t.t === 'index') return `W.setIndex(${this.expr(t.o)}, ${this.expr(t.i)}, ${v});`;
          if (t.t === 'attr') return `W.setAttr(${this.expr(t.o)}, ${dstr(t.name)}, ${v});`;
          return unsupported(t, 'this assignment');
        }
        default: return unsupported(s, `'${s.t}'`);
      }
    }

    patCond(pat, v) {
      switch (pat.k) {
        case 'wild': case 'bind': return 'true';
        case 'type': return `W.isType(${v}, ${dstr(pat.name)})`;
        case 'range': return `W.inr(${v}, ${this.expr(pat.a)}, ${this.expr(pat.b)})`;
        default: return `W.eq(${v}, ${this.expr(pat.e)})`;
      }
    }
    arms(e, v, emit) {
      return e.arms.map((arm) => {
        this.push();
        const bind = arm.pats.find((x) => x.k === 'bind');
        let decl = '';
        if (bind) { const js = this.fresh(bind.name); this.scopes[this.scopes.length - 1].set(bind.name, js); decl = `dynamic ${js} = ${v};\n`; }
        const cond = arm.pats.map((x) => this.patCond(x, v)).join(' || ');
        const g = arm.guard ? this.expr(arm.guard) : null;
        const test = g ? (cond === 'true' ? `W.t(${g})` : `(${cond}) && W.t(${g})`) : cond;
        const body = emit(arm);
        this.pop();
        return `{\n${indent(`${decl}if (${test}) {\n${indent(body)}\n}`)}\n}`;
      }).join('\n');
    }
    matchStmt(e) {
      const id = ++this.n, v = `$v${id}`;
      const sub = this.expr(e.subject);
      const body = this.arms(e, v, (arm) => `${arm.body ? this.block(arm.body) : this.expr(arm.e) + ';'}\nbreak;`);
      return `do {\n  final dynamic ${v} = ${sub};\n${indent(body)}\n} while (false);`;
    }
    matchExpr(e) {
      const id = ++this.n, v = `$v${id}`;
      const sub = this.expr(e.subject);
      const hasAwait = JSON.stringify(e.arms, (k, x) => (k === 'p' || k === 'np' ? undefined : x)).includes('"t":"await"');
      this.fnDepth++;
      const body = this.arms(e, v, (arm) => `return ${arm.e ? this.expr(arm.e) : 'null'};`);
      this.fnDepth--;
      const fn = `((dynamic ${v})${hasAwait ? ' async' : ''} {\n${indent(body)}\n  return null;\n})(${sub})`;
      return hasAwait ? `(await ${fn})` : fn;
    }

    lit(e) {
      if (e.v === null) return 'null';
      if (typeof e.v === 'boolean') return String(e.v);
      if (typeof e.v === 'string') return dstr(e.v);
      if (e.float) { const s = String(e.v); return /[.e]/.test(s) ? s : s + '.0'; }
      return String(e.v);
    }
    expr(e) {
      switch (e.t) {
        case 'lit': return this.lit(e);
        case 'var': return this.refName(e.name);
        case 'str':
          if (e.parts.every((p) => typeof p === 'string')) return dstr(e.parts.join(''));
          return '(' + e.parts.filter((p) => p !== '').map((p) => (typeof p === 'string' ? dstr(p) : `W.show(${this.expr(p)})`)).join(' + ') + ')';
        case 'list': return `<dynamic>[${e.items.map((x) => this.expr(x)).join(', ')}]`;
        case 'map': return `<String, dynamic>{${e.pairs.map(([k, v]) => `W.key(${this.expr(k)}): ${this.expr(v)}`).join(', ')}}`;
        case 'lam': return this.fnExpr(e.params, e.body, null, e.async, true);
        case 'range': return `W.range(${this.expr(e.a)}, ${this.expr(e.b)})`;
        case 'neg': return `W.neg(${this.expr(e.e)})`;
        case 'not': return `(!W.t(${this.expr(e.e)}))`;
        case 'and': return `W.and(${this.expr(e.a)}, () => ${this.expr(e.b)})`;
        case 'or': return `W.or(${this.expr(e.a)}, () => ${this.expr(e.b)})`;
        case 'nn': return `(${this.expr(e.a)} ?? ${this.expr(e.b)})`;
        case 'bin': {
          const a = this.expr(e.a), b = this.expr(e.b);
          const F = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'mod', '<': 'lt', '>': 'gt', '<=': 'le', '>=': 'ge' };
          if (e.op === '==') return `W.eq(${a}, ${b})`;
          if (e.op === '!=') return `(!W.eq(${a}, ${b}))`;
          return `W.${F[e.op]}(${a}, ${b})`;
        }
        case 'attr': return `W.${e.opt ? 'oattr' : 'attr'}(${this.expr(e.o)}, ${dstr(e.name)})`;
        case 'index': return `W.index(${this.expr(e.o)}, ${this.expr(e.i)})`;
        case 'call': {
          const args = `[${e.args.map((a) => this.expr(a)).join(', ')}]`;
          if (e.f.t === 'attr') return `W.${e.f.opt ? 'om' : 'm'}(${this.expr(e.f.o)}, ${dstr(e.f.name)}, ${args})`;
          return `W.call(${this.expr(e.f)}, ${args})`;
        }
        case 'await': return `(await (${this.expr(e.e)}))`;
        case 'match': return this.matchExpr(e);
        case 'new': return unsupported(e, "'new' (JS objects)");
        default: return unsupported(e, `'${e.t}'`);
      }
    }
  }

  // ---------- ทั้งโปรเจกต์ -> world_app.dart
  const header = '// world_app.dart — สร้างจากโค้ด World โดย world.js (แก้ที่ไฟล์ .w แล้ว build ใหม่ ไม่ต้องแก้ไฟล์นี้)\n' +
    '// ignore_for_file: unused_local_variable, non_constant_identifier_names, prefer_function_declarations_over_variables, unnecessary_parenthesis, dead_code, unused_label, prefer_typing_uninitialized_variables, no_leading_underscores_for_local_identifiers, unused_import, unnecessary_string_escapes, curly_braces_in_flow_control_structures, unnecessary_cast, prefer_interpolation_to_compose_strings\n' +
    "import 'world_rt.dart';\n";
  const pre = BUILTINS.map((n) => `final ${ident(n)} = W.named(${dstr(n)}, W.g[${dstr(n)}]!);`).join('\n') + '\n';
  let out = header + '\n';
  project.order.forEach((m, i) => {
    for (const s of m.ast) s.$file = m.display;
    const g = new DG(i, m.display);
    const isMain = m === project.entry;
    if (isMain) g.fnDepth = 0;
    const body = g.block(m.ast);
    if (isMain) {
      out += `Future<void> worldMain() async {\n${indent(pre + body)}\n}\n\n`;
    } else {
      const ex = [...g.exports].map(([n, js]) => `${dstr(n)}: () => ${js}`).join(', ');
      out += `dynamic _mod${i}() {\n${indent(pre + body)}\n  return WModule(${dstr(m.display)}, {${ex}});\n}\n\n`;
    }
  });
  out += 'void worldDefine() {\n' + project.order.filter((m) => m !== project.entry)
    .map((m) => `  W.defmod(${dstr(m.id)}, _mod${project.order.indexOf(m)});`).join('\n') + '\n}\n';
  // ตารางบรรทัด Dart -> World
  const at = [[1, -1, 0]];
  out.split('\n').forEach((ln, i) => {
    let last = null, m;
    const re = /\/\*@(\d+):(\d+)\*\//g;
    while ((m = re.exec(ln))) last = m;
    if (last) at.push([i + 1, +last[1], +last[2]]);
    else if (/^}$/.test(ln)) at.push([i + 1, -1, 0]);
  });
  out += `\nvoid worldMap() {\n  W.files = ${JSON.stringify(project.order.map((m) => m.display)).replace(/\$/g, '\\$')};\n` +
    `  W.srcs = [${project.order.map((m) => dstr(m.src)).join(', ')}];\n  W.map = ${JSON.stringify(at)};\n}\n`;
  return out;
};
module.exports.ident = ident;
