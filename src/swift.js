'use strict';
// swift.js — แปลงโค้ด World เป็น Swift (node world.js swift file.w) สำหรับ iOS / watchOS / macOS / widget
// ทุกค่าเป็น Any? ตัวแปรเป็น var (closure ของ Swift จับตัวแปรแบบอ้างอิงอยู่แล้ว เหมือน JS)

const BUILTINS = ['say', 'len', 'str', 'int', 'num', 'input', 'abs', 'min', 'max', 'type', 'tuple', 'attempt'];
const indent = (s) => s.split('\n').map((l) => (l ? '    ' + l : l)).join('\n');
const sstr = (s) => JSON.stringify(String(s)).replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => `\\u{${h}}`);
const ident = (n) => 'w_' + [...n].map((ch) => (/[A-Za-z0-9_]/.test(ch) ? ch : 'u' + ch.codePointAt(0).toString(16))).join('');
const DECL = new Set(['let', 'fn', 'type', 'use', 'import', 'extern']);
const SWIFT_MODS = ['math', 'time', 'random', 'json', 'ui'];

module.exports = function genSwift(project, WorldError) {
  const unsupported = (node, what, help) => {
    throw Object.assign(new WorldError(`the Swift target doesn't support ${what}`, node && node.p, help || 'it works with the JS target: node world.js file.w'), { file: node && node.$file });
  };
  class SG {
    constructor(fileIdx) {
      this.scopes = [new Map(BUILTINS.map((n) => [n, ident(n)]))];
      this.n = 0;
      this.fileIdx = fileIdx;
      this.exports = new Map();
      this.top = null;
      this.depth = 0; // 0 = ระดับบนของไฟล์
    }
    find(name) {
      for (let i = this.scopes.length - 1; i >= 0; i--) if (this.scopes[i].has(name)) return this.scopes[i].get(name);
      return null;
    }
    fresh(name) { return this.find(name) !== null ? `${ident(name)}_${++this.n}` : ident(name); }
    refName(name) {
      const j = this.find(name);
      if (j !== null) return j;
      for (let i = (this.pending || []).length - 1; i >= 0; i--) if (this.pending[i].has(name)) return this.pending[i].get(name);
      return ident(name);
    }
    block(list, pre) {
      this.scopes.push(new Map());
      const cur = this.scopes[this.scopes.length - 1];
      if (!this.top) this.top = cur;
      const hoist = [], pending = new Map();
      for (const s of list) {
        if (!DECL.has(s.t)) continue;
        if (pending.has(s.name)) { s.$sw = pending.get(s.name); continue; }
        const r = this.fresh(s.name);
        pending.set(s.name, r);
        s.$sw = r;
        hoist.push(r);
      }
      this.pending = (this.pending || []).concat([pending]);
      const body = list.map((s) => (s.p ? `W.ln(${this.fileIdx}, ${s.p.l}); ` : '') + this.stmt(s, cur)).join('\n');
      this.pending.pop();
      this.scopes.pop();
      return (pre || '') + hoist.map((h) => `var ${h}: Any? = nil\n`).join('') + body;
    }
    declare(s, cur) {
      cur.set(s.name, s.$sw);
      if (cur === this.top && !s.name.startsWith('_') && s.t !== 'use' && s.t !== 'import') this.exports.set(s.name, s.$sw);
      return s.$sw;
    }
    fnExpr(params, body, name, isLambda) {
      this.scopes.push(new Map());
      const cur = this.scopes[this.scopes.length - 1];
      let pre = '';
      if (!isLambda && params.length) pre += `if a.count < ${params.length} { throw W.arity(${sstr(name)}, ${params.length}, a.count) }\n`;
      params.forEach((p, i) => { const r = this.fresh(p.name); cur.set(p.name, r); pre += `var ${r}: Any? = a.count > ${i} ? a[${i}] : nil\n`; });
      this.depth++;
      const b = this.block(body, pre);
      this.depth--;
      this.scopes.pop();
      return `WFn(${sstr(name || 'lambda')}) { (a: [Any?]) throws -> Any? in\n${indent(b)}\n    return nil\n}`;
    }
    stmt(s, cur) {
      switch (s.t) {
        case 'expr': return s.e.t === 'match' ? this.matchStmt(s.e) : `_ = try ${this.expr(s.e)}`;
        case 'let': { const rhs = this.expr(s.e); return `${this.declare(s, cur)} = try ${rhs}`; }
        case 'fn':
          if (s.async) return unsupported(s, 'async fn');
          { const r = this.declare(s, cur); return `${r} = ${this.fnExpr(s.params, s.body, s.name, false)}`; }
        case 'type': return `${this.declare(s, cur)} = W.structCtor(${sstr(s.name)}, [${s.fields.map((f) => sstr(f.name)).join(', ')}])`;
        case 'use':
          if (s.mod || !SWIFT_MODS.includes(s.name)) return unsupported(s, `'use ${s.mod || s.name}'`, `in Swift you can use: ${SWIFT_MODS.join(', ')}`);
          return `${this.declare(s, cur)} = try W.use(${sstr(s.name)})`;
        case 'import': return `${this.declare(s, cur)} = try W.load(${sstr(s.id)})`;
        case 'extern': return unsupported(s, 'extern', 'extern works with: node world.js native file.w');
        case 'return':
          if (this.depth === 0) return s.e ? `_ = try ${this.expr(s.e)}\nreturn` : 'return';
          return `return try ${s.e ? this.expr(s.e) : 'nil as Any?'}`;
        case 'throw': return `throw WThrown(value: try ${this.expr(s.e)})`;
        case 'try': {
          const body = this.block(s.body);
          this.scopes.push(new Map());
          let pre = '';
          if (s.v) { const r = this.fresh(s.v); this.scopes[this.scopes.length - 1].set(s.v, r); pre = `var ${r}: Any? = W.caught(error)\n`; }
          const cb = this.block(s.catch, pre);
          this.scopes.pop();
          return `do {\n${indent(body)}\n} catch {\n${indent(cb)}\n}`;
        }
        case 'if': {
          let out = `if try W.t(${this.expr(s.cond)}) {\n${indent(this.block(s.then))}\n}`;
          if (s.else) out += ` else {\n${indent(this.block(s.else))}\n}`;
          return out;
        }
        case 'while': return `while try W.t(${this.expr(s.cond)}) {\n${indent(this.block(s.body))}\n}`;
        case 'for': {
          const id = ++this.n;
          if (s.iter.t === 'range') {
            const a = this.expr(s.iter.a), b = this.expr(s.iter.b);
            this.scopes.push(new Map());
            const v = this.fresh(s.name);
            this.scopes[this.scopes.length - 1].set(s.name, v);
            const body = this.block(s.body, `var ${v}: Any? = i${id} == i${id}.rounded(.towardZero) ? Int(i${id}) as Any? : i${id} as Any?\n`);
            this.scopes.pop();
            return `do {\n    let s${id} = try W.num(${a}), e${id} = try W.num(${b})\n    var i${id} = s${id}\n    while i${id} < e${id} {\n${indent(indent(body))}\n        i${id} += 1\n    }\n}`;
          }
          const it = this.expr(s.iter);
          this.scopes.push(new Map());
          const v = this.fresh(s.name);
          this.scopes[this.scopes.length - 1].set(s.name, v);
          const body = this.block(s.body, `var ${v}: Any? = x${id}\n`);
          this.scopes.pop();
          return `for x${id} in try W.iter(${it}) {\n${indent(body)}\n}`;
        }
        case 'assign': {
          const t = s.target, v = this.expr(s.e);
          if (t.t === 'var') return `${this.refName(t.name)} = try ${v}`;
          if (t.t === 'index') return `try W.setIndex(${this.expr(t.o)}, ${this.expr(t.i)}, ${v})`;
          if (t.t === 'attr') return `try W.setAttr(${this.expr(t.o)}, ${sstr(t.name)}, ${v})`;
          return unsupported(t, 'this assignment');
        }
        default: return unsupported(s, `'${s.t}'`);
      }
    }
    patCond(pat, v) {
      switch (pat.k) {
        case 'wild': case 'bind': return 'true';
        case 'type': return `W.isType(${v}, ${sstr(pat.name)})`;
        case 'range': return `W.inr(${v}, ${this.expr(pat.a)}, ${this.expr(pat.b)})`;
        default: return `W.eqv(${v}, ${this.expr(pat.e)})`;
      }
    }
    arms(e, v, emit) {
      return e.arms.map((arm) => {
        this.scopes.push(new Map());
        const bind = arm.pats.find((x) => x.k === 'bind');
        let decl = '';
        if (bind) { const r = this.fresh(bind.name); this.scopes[this.scopes.length - 1].set(bind.name, r); decl = `var ${r}: Any? = ${v}\n`; }
        const cond = arm.pats.map((x) => this.patCond(x, v)).join(' || ');
        const g = arm.guard ? `W.t(${this.expr(arm.guard)})` : null;
        const test = g ? (cond === 'true' ? g : `(${cond}) && ${g}`) : cond;
        const body = emit(arm);
        this.scopes.pop();
        return `do {\n${indent(`${decl}if try ${test} {\n${indent(body)}\n}`)}\n}`;
      }).join('\n');
    }
    matchStmt(e) {
      const id = ++this.n, v = `mv${id}`;
      const sub = this.expr(e.subject);
      const body = this.arms(e, v, (arm) => `${arm.body ? this.block(arm.body) : `_ = try ${this.expr(arm.e)}`}\nbreak`);
      return `repeat {\n    let ${v}: Any? = try ${sub}\n${indent(body)}\n} while false`;
    }
    matchExpr(e) {
      const id = ++this.n, v = `mv${id}`;
      const sub = this.expr(e.subject);
      this.depth++;
      const body = this.arms(e, v, (arm) => `return try ${arm.e ? this.expr(arm.e) : 'nil as Any?'}`);
      this.depth--;
      return `({ () throws -> Any? in\n    let ${v}: Any? = try ${sub}\n${indent(body)}\n    return nil\n}())`;
    }
    lit(e) {
      if (e.v === null) return '(nil as Any?)';
      if (typeof e.v === 'boolean') return `(${e.v} as Any?)`;
      if (typeof e.v === 'string') return `(${sstr(e.v)} as Any?)`;
      if (e.float) { const x = String(e.v); return `(${/[.e]/.test(x) ? x : x + '.0'} as Any?)`; }
      return `(${e.v} as Any?)`;
    }
    expr(e) {
      switch (e.t) {
        case 'lit': return this.lit(e);
        case 'var': return this.refName(e.name);
        case 'str':
          if (e.parts.every((p) => typeof p === 'string')) return `(${sstr(e.parts.join(''))} as Any?)`;
          return `(W.cat([${e.parts.filter((p) => p !== '').map((p) => (typeof p === 'string' ? sstr(p) : `try ${this.expr(p)}`)).join(', ')}]) as Any?)`;
        case 'list': return `(WList([${e.items.map((x) => `try ${this.expr(x)}`).join(', ')}] as [Any?]) as Any?)`;
        case 'map': return `(W.map([${e.pairs.map(([k, v]) => `(try ${this.expr(k)}, try ${this.expr(v)})`).join(', ')}]) as Any?)`;
        case 'lam':
          if (e.async) return unsupported(e, 'async lambdas');
          return `(${this.fnExpr(e.params, e.body, null, true)} as Any?)`;
        case 'range': return `W.range(${this.expr(e.a)}, ${this.expr(e.b)})`;
        case 'neg': return `W.neg(${this.expr(e.e)})`;
        case 'not': return `(!W.t(${this.expr(e.e)}) as Any?)`;
        case 'and': case 'or': case 'nn': {
          const a = this.expr(e.a), b = this.expr(e.b);
          const pick = e.t === 'and' ? `W.t(x) ? try ${b} : x` : e.t === 'or' ? `W.t(x) ? x : try ${b}` : `x == nil ? try ${b} : x`;
          return `({ () throws -> Any? in let x: Any? = try ${a}; return ${pick} }())`;
        }
        case 'bin': {
          const F = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'mod', '<': 'lt', '>': 'gt', '<=': 'le', '>=': 'ge', '==': 'eq', '!=': 'ne' };
          return `W.${F[e.op]}(${this.expr(e.a)}, ${this.expr(e.b)})`;
        }
        case 'attr': return `W.${e.opt ? 'oattr' : 'attr'}(${this.expr(e.o)}, ${sstr(e.name)})`;
        case 'index': return `W.index(${this.expr(e.o)}, ${this.expr(e.i)})`;
        case 'call': {
          const args = `[${e.args.map((a) => `try ${this.expr(a)}`).join(', ')}]`;
          if (e.f.t === 'attr') return `W.${e.f.opt ? 'om' : 'm'}(${this.expr(e.f.o)}, ${sstr(e.f.name)}, ${args})`;
          return `W.call(${this.expr(e.f)}, ${args})`;
        }
        case 'match': return this.matchExpr(e);
        case 'await': return unsupported(e, 'await');
        case 'new': return unsupported(e, "'new'");
        default: return unsupported(e, `'${e.t}'`);
      }
    }
  }

  const pre = BUILTINS.map((n) => `let ${ident(n)}: Any? = W.builtin(${sstr(n)})`).join('\n') + '\n';
  let out = '// WorldProgram.swift — สร้างจากโค้ด World โดย world.js (แก้ที่ไฟล์ .w แล้ว build ใหม่)\nimport Foundation\n\n';
  project.order.forEach((m, i) => {
    for (const s of m.ast) s.$file = m.display;
    const g = new SG(i);
    const body = g.block(m.ast);
    if (m === project.entry) {
      out += `func worldMain() throws {\n${indent(pre + body)}\n}\n\n`;
    } else {
      const ex = [...g.exports].map(([n, r]) => `${sstr(n)}: { ${r} }`).join(', ');
      out += `func worldMod${i}() throws -> Any? {\n${indent(pre + body)}\n    return WModule(${sstr(m.display)}, [${ex || ':'}])\n}\n\n`;
    }
  });
  out += `func worldDefine() {\n${project.order.filter((m) => m !== project.entry).map((m) => `    W.defmod(${sstr(m.id)}, worldMod${project.order.indexOf(m)})`).join('\n')}\n    W.files = [${project.order.map((m) => sstr(m.display)).join(', ')}]\n    W.srcs = [${project.order.map((m) => sstr(m.src)).join(', ')}]\n}\n`;
  return out;
};
