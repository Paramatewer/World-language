'use strict';
// rust.js — แปลงโค้ด World เป็น Rust (node world.js rust file.w)
// ทุกค่าเป็น V (enum ไดนามิก) ทุกตัวแปรเป็น Var = Rc<RefCell<V>> จึงให้ closure แชร์ตัวแปรได้แบบเดียวกับ JS

const BUILTINS = ['say', 'len', 'str', 'int', 'num', 'input', 'abs', 'min', 'max', 'type', 'tuple', 'attempt'];
const indent = (s) => s.split('\n').map((l) => (l ? '    ' + l : l)).join('\n');
const rstr = (s) => JSON.stringify(String(s)).replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => `\\u{${h}}`);
const ident = (n) => 'w_' + [...n].map((ch) => (/[A-Za-z0-9_]/.test(ch) ? ch : 'u' + ch.codePointAt(0).toString(16))).join('');
const DECL = new Set(['let', 'fn', 'type', 'use', 'import', 'extern']);
const RUST_MODS = ['math', 'time', 'random', 'json'];

function namesIn(x, out) {
  if (Array.isArray(x)) { for (const y of x) namesIn(y, out); return out; }
  if (!x || typeof x !== 'object') return out;
  if (x.t === 'var') out.add(x.name);
  if (x.t === 'assign' && x.target && x.target.t === 'var') out.add(x.target.name);
  for (const k of Object.keys(x)) if (k !== 'p' && k !== 'np') namesIn(x[k], out);
  return out;
}

module.exports = function genRust(project, WorldError) {
  const unsupported = (node, what, help) => {
    throw Object.assign(new WorldError(`the Rust target doesn't support ${what}`, node && node.p, help || 'it works with the JS target: node world.js file.w'), { file: node && node.$file });
  };

  class RG {
    constructor(fileIdx) {
      this.scopes = [new Map(BUILTINS.map((n) => [n, ident(n)]))];
      this.n = 0;
      this.fileIdx = fileIdx;
      this.exports = new Map();
      this.top = null;
      this.ctx = ['fn']; // 'fn' = return ปกติ, 'try' = อยู่ใน closure ของ try (return Some(v))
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
      return null;
    }
    ret(v) { return this.ctx[this.ctx.length - 1] === 'try' ? `return Some(${v});` : `return ${v};`; }
    block(list, pre) {
      this.scopes.push(new Map());
      const cur = this.scopes[this.scopes.length - 1];
      if (!this.top) this.top = cur;
      const hoist = [], pending = new Map();
      for (const s of list) {
        if (!DECL.has(s.t)) continue;
        if (pending.has(s.name)) { s.$rs = pending.get(s.name); continue; }
        const js = this.fresh(s.name);
        pending.set(s.name, js);
        s.$rs = js;
        hoist.push(js);
      }
      this.pending = (this.pending || []).concat([pending]);
      const body = list.map((s) => (s.p ? `ln(${this.fileIdx}, ${s.p.l}); ` : '') + this.stmt(s, cur)).join('\n');
      this.pending.pop();
      this.scopes.pop();
      return (pre || '') + hoist.map((h) => `let ${h}: Var = var(V::Nil);\n`).join('') + body;
    }
    declare(s, cur) {
      cur.set(s.name, s.$rs);
      if (cur === this.top && !s.name.startsWith('_') && s.t !== 'use' && s.t !== 'import') this.exports.set(s.name, s.$rs);
      return s.$rs;
    }
    // closure: clone ตัวแปรที่ใช้ข้างในก่อน move เข้า closure
    captures(body, params) {
      const own = new Set(params);
      const out = [];
      for (const n of namesIn(body, new Set())) {
        if (own.has(n)) continue;
        const r = this.refName(n);
        if (r) out.push(r);
      }
      return [...new Set(out)];
    }
    fnExpr(params, body, name, isLambda) {
      const caps = this.captures(body, params.map((p) => p.name));
      this.scopes.push(new Map());
      const cur = this.scopes[this.scopes.length - 1];
      let pre = 'let _lg = LineGuard::new();\n';
      if (!isLambda && params.length) pre += `if a.len() < ${params.length} { arity(${rstr(name)}, ${params.length}, a.len()) }\n`;
      params.forEach((p, i) => { const r = this.fresh(p.name); cur.set(p.name, r); pre += `let ${r}: Var = var(arg(&a, ${i}));\n`; });
      this.ctx.push('fn');
      const b = this.block(body, pre);
      this.ctx.pop();
      this.scopes.pop();
      return `{ ${caps.map((c) => `let ${c} = ${c}.clone(); `).join('')}fnv(${rstr(name || 'lambda')}, move |a: Vec<V>| -> V {\n${indent(b)}\n    #[allow(unreachable_code)] V::Nil\n}) }`;
    }
    stmt(s, cur) {
      switch (s.t) {
        case 'expr': return s.e.t === 'match' ? this.matchStmt(s.e) : `let _ = ${this.expr(s.e)};`;
        case 'let': { const rhs = this.expr(s.e); return `set(&${this.declare(s, cur)}, ${rhs});`; }
        case 'fn':
          if (s.async) return unsupported(s, 'async fn');
          { const r = this.declare(s, cur); return `set(&${r}, ${this.fnExpr(s.params, s.body, s.name, false)});`; }
        case 'type': return `set(&${this.declare(s, cur)}, struct_ctor(${rstr(s.name)}, &[${s.fields.map((f) => rstr(f.name)).join(', ')}]));`;
        case 'use':
          if (s.mod || !RUST_MODS.includes(s.name)) return unsupported(s, `'use ${s.mod || s.name}'`, `in Rust you can use: ${RUST_MODS.join(', ')}`);
          return `set(&${this.declare(s, cur)}, use_mod(${rstr(s.name)}));`;
        case 'import': return `set(&${this.declare(s, cur)}, load(${rstr(s.id)}, mod_${project.order.findIndex((m) => m.id === s.id)}));`;
        case 'extern': return unsupported(s, 'extern', 'extern works with: node world.js native file.w');
        case 'return': return this.ret(s.e ? this.expr(s.e) : 'V::Nil');
        case 'throw': return `throw(${this.expr(s.e)});`;
        case 'try': {
          this.ctx.push('try');
          const body = this.block(s.body);
          this.ctx.pop();
          this.scopes.push(new Map());
          let pre = '';
          if (s.v) { const r = this.fresh(s.v); this.scopes[this.scopes.length - 1].set(s.v, r); pre = `let ${r}: Var = var(e);\n`; }
          const cb = this.block(s.catch, pre);
          this.scopes.pop();
          const id = ++this.n;
          return `match try_catch(|| -> Option<V> {\n${indent(body)}\n    #[allow(unreachable_code)] None\n}) {\n    Ok(Some(rv${id})) => { ${this.ret(`rv${id}`)} }\n    Ok(None) => {}\n    Err(e) => {\n        let _ = &e;\n${indent(indent(cb))}\n    }\n}`;
        }
        case 'if': {
          let out = `if truthy(&${this.expr(s.cond)}) {\n${indent(this.block(s.then))}\n}`;
          if (s.else) out += ` else {\n${indent(this.block(s.else))}\n}`;
          return out;
        }
        case 'while': return `while truthy(&${this.expr(s.cond)}) {\n${indent(this.block(s.body))}\n}`;
        case 'for': {
          const id = ++this.n;
          if (s.iter.t === 'range') {
            const a = this.expr(s.iter.a), b = this.expr(s.iter.b);
            this.scopes.push(new Map());
            const v = this.fresh(s.name);
            this.scopes[this.scopes.length - 1].set(s.name, v);
            const body = this.block(s.body, `let ${v}: Var = var(V::Int(i${id} as i64));\n`);
            this.scopes.pop();
            return `{\n    let (s${id}, e${id}) = (as_f(&${a}), as_f(&${b}));\n    let mut i${id} = s${id};\n    while i${id} < e${id} {\n${indent(indent(body))}\n        i${id} += 1.0;\n    }\n}`;
          }
          const it = this.expr(s.iter);
          this.scopes.push(new Map());
          const v = this.fresh(s.name);
          this.scopes[this.scopes.length - 1].set(s.name, v);
          const body = this.block(s.body, `let ${v}: Var = var(x${id});\n`);
          this.scopes.pop();
          return `for x${id} in iter(${it}) {\n${indent(body)}\n}`;
        }
        case 'assign': {
          const t = s.target, v = this.expr(s.e);
          if (t.t === 'var') {
            const r = this.refName(t.name);
            if (!r) return unsupported(t, `assigning to unknown '${t.name}'`);
            return `set(&${r}, ${v});`;
          }
          if (t.t === 'index') return `{ let o = ${this.expr(t.o)}; let i = ${this.expr(t.i)}; set_index(&o, i, ${v}); }`;
          if (t.t === 'attr') return `{ let o = ${this.expr(t.o)}; set_attr(&o, ${rstr(t.name)}, ${v}); }`;
          return unsupported(t, 'this assignment');
        }
        default: return unsupported(s, `'${s.t}'`);
      }
    }
    patCond(pat, v) {
      switch (pat.k) {
        case 'wild': case 'bind': return 'true';
        case 'type': return `is_type(&${v}, ${rstr(pat.name)})`;
        case 'range': return `inr(&${v}, ${this.expr(pat.a)}, ${this.expr(pat.b)})`;
        default: return `eqv(&${v}, &${this.expr(pat.e)})`;
      }
    }
    arms(e, v, lbl, emit) {
      return e.arms.map((arm) => {
        this.scopes.push(new Map());
        const bind = arm.pats.find((x) => x.k === 'bind');
        let decl = '';
        if (bind) { const r = this.fresh(bind.name); this.scopes[this.scopes.length - 1].set(bind.name, r); decl = `let ${r}: Var = var(${v}.clone());\n`; }
        const cond = arm.pats.map((x) => this.patCond(x, v)).join(' || ');
        const g = arm.guard ? `truthy(&${this.expr(arm.guard)})` : null;
        const test = g ? (cond === 'true' ? g : `(${cond}) && ${g}`) : cond;
        const body = emit(arm);
        this.scopes.pop();
        return `{\n${indent(`${decl}if ${test} {\n${indent(body)}\n}`)}\n}`;
      }).join('\n');
    }
    matchStmt(e) {
      const id = ++this.n, v = `mv${id}`, lbl = `'m${id}`;
      const sub = this.expr(e.subject);
      const body = this.arms(e, v, lbl, (arm) => `${arm.body ? this.block(arm.body) : `let _ = ${this.expr(arm.e)};`}\nbreak ${lbl};`);
      return `${lbl}: {\n    let ${v} = ${sub};\n${indent(body)}\n}`;
    }
    matchExpr(e) {
      const id = ++this.n, v = `mv${id}`, lbl = `'m${id}`;
      const sub = this.expr(e.subject);
      const body = this.arms(e, v, lbl, (arm) => `break ${lbl} ${arm.e ? this.expr(arm.e) : 'V::Nil'};`);
      return `(${lbl}: {\n    let ${v} = ${sub};\n${indent(body)}\n    #[allow(unreachable_code)] V::Nil\n})`;
    }
    lit(e) {
      if (e.v === null) return 'V::Nil';
      if (typeof e.v === 'boolean') return `V::Bool(${e.v})`;
      if (typeof e.v === 'string') return `s(${rstr(e.v)})`;
      if (e.float) { const x = String(e.v); return `V::Num(${/[.e]/.test(x) ? x : x + '.0'})`; }
      return `V::Int(${e.v})`;
    }
    expr(e) {
      switch (e.t) {
        case 'lit': return this.lit(e);
        case 'var': {
          const r = this.refName(e.name);
          if (!r) return unsupported(e, `unknown name '${e.name}'`);
          return `g(&${r})`;
        }
        case 'str':
          if (e.parts.every((p) => typeof p === 'string')) return `s(${rstr(e.parts.join(''))})`;
          return `cat(vec![${e.parts.filter((p) => p !== '').map((p) => (typeof p === 'string' ? `s(${rstr(p)})` : this.expr(p))).join(', ')}])`;
        case 'list': return `list(vec![${e.items.map((x) => this.expr(x)).join(', ')}])`;
        case 'map': return `map(vec![${e.pairs.map(([k, v]) => `(${this.expr(k)}, ${this.expr(v)})`).join(', ')}])`;
        case 'lam':
          if (e.async) return unsupported(e, 'async lambdas');
          return this.fnExpr(e.params, e.body, null, true);
        case 'range': return `range(${this.expr(e.a)}, ${this.expr(e.b)})`;
        case 'neg': return `neg(${this.expr(e.e)})`;
        case 'not': return `not(${this.expr(e.e)})`;
        case 'and': return `{ let x = ${this.expr(e.a)}; if truthy(&x) { ${this.expr(e.b)} } else { x } }`;
        case 'or': return `{ let x = ${this.expr(e.a)}; if truthy(&x) { x } else { ${this.expr(e.b)} } }`;
        case 'nn': return `{ let x = ${this.expr(e.a)}; if let V::Nil = x { ${this.expr(e.b)} } else { x } }`;
        case 'bin': {
          const F = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'div', '%': 'modulo', '<': 'lt', '>': 'gt', '<=': 'le', '>=': 'ge', '==': 'eq', '!=': 'ne' };
          return `${F[e.op]}(${this.expr(e.a)}, ${this.expr(e.b)})`;
        }
        case 'attr': return `${e.opt ? 'oattr' : 'attr'}(${this.expr(e.o)}, ${rstr(e.name)})`;
        case 'index': return `index(${this.expr(e.o)}, ${this.expr(e.i)})`;
        case 'call': {
          const args = `vec![${e.args.map((a) => this.expr(a)).join(', ')}]`;
          if (e.f.t === 'attr') return `${e.f.opt ? 'om' : 'm'}(${this.expr(e.f.o)}, ${rstr(e.f.name)}, ${args})`;
          return `call(${this.expr(e.f)}, ${args})`;
        }
        case 'match': return this.matchExpr(e);
        case 'await': return unsupported(e, 'await');
        case 'new': return unsupported(e, "'new'");
        default: return unsupported(e, `'${e.t}'`);
      }
    }
  }

  const pre = BUILTINS.map((n) => `let ${ident(n)}: Var = var(builtin(${rstr(n)}));`).join('\n') + '\n';
  let out = '// main.rs — สร้างจากโค้ด World โดย world.js (แก้ที่ไฟล์ .w แล้ว build ใหม่)\n' +
    '#![allow(unused_variables, unused_mut, unused_labels, unused_braces, unreachable_code, non_snake_case, unused_parens, dead_code, redundant_semicolons, clippy::all)]\nmod world_rt;\nuse world_rt::*;\n\n';
  project.order.forEach((m, i) => {
    for (const s of m.ast) s.$file = m.display;
    const g = new RG(i);
    const body = g.block(m.ast);
    if (m === project.entry) {
      out += `fn main() {\n    set_sources(vec![${project.order.map((x) => rstr(x.display)).join(', ')}], vec![${project.order.map((x) => rstr(x.src)).join(', ')}]);\n    run(|| -> V {\n${indent(indent(pre + body))}\n        #[allow(unreachable_code)] V::Nil\n    });\n}\n`;
    } else {
      const ex = [...g.exports].map(([n, r]) => `(${rstr(n)}, ${r}.clone())`).join(', ');
      out += `fn mod_${i}() -> V {\n${indent(pre + body)}\n    module(${rstr(m.display)}, vec![${ex}])\n}\n\n`;
    }
  });
  return out;
};
