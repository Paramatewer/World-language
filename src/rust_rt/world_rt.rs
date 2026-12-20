// world_rt.rs — runtime ของภาษา World สำหรับ Rust (สร้างโดย world.js: ห้ามแก้ไฟล์นี้เอง)
#![allow(dead_code, non_snake_case, unused_variables, unused_mut, clippy::all)]
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::rc::Rc;

pub type Var = Rc<RefCell<V>>;
pub type F = Rc<dyn Fn(Vec<V>) -> V>;

#[derive(Clone)]
pub enum V {
    Nil,
    Bool(bool),
    Int(i64),
    Num(f64),
    Text(Rc<str>),
    List(Rc<RefCell<Vec<V>>>),
    Map(Rc<RefCell<Vec<(Rc<str>, V)>>>),
    Struct(Rc<str>, Rc<RefCell<Vec<(Rc<str>, V)>>>),
    Fn(Rc<str>, F),
    Module(Rc<str>, Rc<Vec<(Rc<str>, Var)>>),
}

thread_local! {
    static LINE: Cell<u32> = Cell::new(0);
    static FIDX: Cell<usize> = Cell::new(0);
    static THROWN: RefCell<Option<V>> = RefCell::new(None);
    static ERRMSG: RefCell<Option<String>> = RefCell::new(None);
    static MODS: RefCell<HashMap<String, V>> = RefCell::new(HashMap::new());
    static SEED: Cell<u64> = Cell::new(0x9E3779B97F4A7C15);
}
thread_local! {
    static SOURCES: RefCell<(Vec<&'static str>, Vec<&'static str>)> = RefCell::new((vec!["main.w"], vec![""]));
}
/// ชื่อไฟล์ .w และโค้ดของแต่ละไฟล์ (ใช้แสดง error)
pub fn set_sources(files: Vec<&'static str>, srcs: Vec<&'static str>) { SOURCES.with(|s| *s.borrow_mut() = (files, srcs)); }

/// บรรทัดที่กำลังทำงาน (ไฟล์ที่ f, บรรทัด n) ใช้บอกตำแหน่งตอนเกิด error
pub fn ln(f: usize, n: u32) { LINE.with(|l| l.set(n)); FIDX.with(|x| x.set(f)); }
/// ตอนออกจากฟังก์ชันปกติ ให้กลับไปชี้บรรทัดของคนเรียก (ถ้าออกเพราะ error ให้ชี้บรรทัดที่พังไว้)
pub struct LineGuard(u32, usize);
impl LineGuard { pub fn new() -> Self { LineGuard(LINE.with(|l| l.get()), FIDX.with(|x| x.get())) } }
impl Drop for LineGuard { fn drop(&mut self) { if !std::thread::panicking() { LINE.with(|l| l.set(self.0)); FIDX.with(|x| x.set(self.1)); } } }
pub fn var(v: V) -> Var { Rc::new(RefCell::new(v)) }
pub fn g(x: &Var) -> V { x.borrow().clone() }
pub fn set(x: &Var, v: V) { *x.borrow_mut() = v; }
pub fn s(x: &str) -> V { V::Text(Rc::from(x)) }
pub fn list(v: Vec<V>) -> V { V::List(Rc::new(RefCell::new(v))) }
pub fn map(v: Vec<(V, V)>) -> V {
    let m = V::Map(Rc::new(RefCell::new(Vec::new())));
    for (k, x) in v { set_index(&m, k, x); }
    m
}
pub fn fnv(name: &str, f: impl Fn(Vec<V>) -> V + 'static) -> V { V::Fn(Rc::from(name), Rc::new(f)) }
pub fn arg(a: &[V], i: usize) -> V { a.get(i).cloned().unwrap_or(V::Nil) }

// ---------- error
pub struct WErr;
pub fn fail(m: &str) -> ! {
    ERRMSG.with(|e| *e.borrow_mut() = Some(m.to_string()));
    std::panic::panic_any(WErr)
}
pub fn throw(v: V) -> ! {
    THROWN.with(|t| *t.borrow_mut() = Some(v));
    std::panic::panic_any(WErr)
}
fn take_err() -> V {
    if let Some(v) = THROWN.with(|t| t.borrow_mut().take()) { return v; }
    if let Some(m) = ERRMSG.with(|e| e.borrow_mut().take()) { return s(&m); }
    s("internal error")
}
fn err_text() -> String {
    if let Some(v) = THROWN.with(|t| t.borrow_mut().take()) { return show(&v); }
    ERRMSG.with(|e| e.borrow_mut().take()).unwrap_or_else(|| "internal error".into())
}
/// try { body } catch e { ... } : Ok(Some(v)) = มี return ใน body
pub fn try_catch(body: impl FnOnce() -> Option<V>) -> Result<Option<V>, V> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(body)) {
        Ok(r) => Ok(r),
        Err(p) => {
            if p.downcast_ref::<WErr>().is_some() { Err(take_err()) } else {
                let m = p.downcast_ref::<String>().cloned().or_else(|| p.downcast_ref::<&str>().map(|x| x.to_string())).unwrap_or_default();
                Err(s(&msg_of(&m)))
            }
        }
    }
}
fn msg_of(m: &str) -> String {
    if m.contains("overflow") { "too much recursion (stack overflow)".into() } else { m.to_string() }
}
fn dispw(s: &str) -> usize { s.chars().filter(|c| !matches!(*c as u32, 0x0300..=0x036F | 0x0E31 | 0x0E34..=0x0E3A | 0x0E47..=0x0E4E)).count() }

pub fn run(main: impl FnOnce() -> V) {
    std::panic::set_hook(Box::new(|_| {}));
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(main));
    if let Err(p) = r {
        let m = if p.downcast_ref::<WErr>().is_some() { err_text() } else {
            msg_of(&p.downcast_ref::<String>().cloned().or_else(|| p.downcast_ref::<&str>().map(|x| x.to_string())).unwrap_or_default())
        };
        let l = LINE.with(|l| l.get()) as usize;
        let mut out = format!("error: {}", m);
        let fi = FIDX.with(|x| x.get());
        let (file, src) = SOURCES.with(|s| { let s = s.borrow(); (s.0.get(fi).copied().unwrap_or("main.w"), s.1.get(fi).copied().unwrap_or("")) });
        if l > 0 {
            let _ = write!(out, "\n  --> {}:{}", file, l);
            if let Some(code) = src.split('\n').nth(l - 1) {
                let code = code.replace('\t', " ");
                let num = l.to_string();
                let pad = " ".repeat(num.len());
                let lead = code.len() - code.trim_start().len();
                let _ = write!(out, "\n{} |\n{} | {}\n{} | {}{}", pad, num, code, pad, " ".repeat(dispw(&code[..lead])), "^".repeat(dispw(code.trim()).max(1)));
            }
        }
        eprintln!("{}", out);
        std::process::exit(1);
    }
}

// ---------- แสดงผล
fn num_str(d: f64) -> String {
    if d.is_nan() { return "NaN".into(); }
    if d.is_infinite() { return if d > 0.0 { "Infinity".into() } else { "-Infinity".into() }; }
    if d == d.trunc() && d.abs() < 1e21 { return format!("{}", d as i128); }
    let a = d.abs();
    if a >= 1e21 || a < 1e-6 {
        let e = format!("{:e}", d); // 1e21 -> 1e+21 แบบ JS
        return match e.find('e') { Some(i) if !e[i + 1..].starts_with('-') => format!("{}e+{}", &e[..i], &e[i + 1..]), _ => e };
    }
    format!("{}", d)
}
pub fn show(v: &V) -> String { show_i(v, false) }
fn show_i(v: &V, inner: bool) -> String {
    match v {
        V::Nil => "nil".into(),
        V::Bool(b) => b.to_string(),
        V::Int(i) => i.to_string(),
        V::Num(d) => num_str(*d),
        V::Text(t) => if inner { format!("\"{}\"", t) } else { t.to_string() },
        V::List(l) => format!("[{}]", l.borrow().iter().map(|x| show_i(x, true)).collect::<Vec<_>>().join(", ")),
        V::Map(m) => format!("{{{}}}", m.borrow().iter().map(|(k, x)| format!("{}: {}", k, show_i(x, true))).collect::<Vec<_>>().join(", ")),
        V::Struct(n, m) => format!("{}({})", n, m.borrow().iter().map(|(k, x)| format!("{}: {}", k, show_i(x, true))).collect::<Vec<_>>().join(", ")),
        V::Fn(n, _) => format!("<fn {}>", n),
        V::Module(n, _) => format!("<module {}>", n),
    }
}
pub fn cat(parts: Vec<V>) -> V {
    let mut o = String::new();
    for p in parts { o.push_str(&show(&p)); }
    s(&o)
}

// ---------- ความจริง / ตัวดำเนินการ
pub fn truthy(v: &V) -> bool {
    match v {
        V::Nil => false,
        V::Bool(b) => *b,
        V::Int(i) => *i != 0,
        V::Num(d) => *d != 0.0 && !d.is_nan(),
        V::Text(t) => !t.is_empty(),
        V::List(l) => !l.borrow().is_empty(),
        V::Map(m) => !m.borrow().is_empty(),
        _ => true,
    }
}
fn nf(v: &V, op: &str) -> f64 {
    match v { V::Int(i) => *i as f64, V::Num(d) => *d, V::Bool(b) => *b as i64 as f64, V::Nil => fail(&format!("can't use '{}' with nil", op)), _ => fail(&format!("can't use '{}' with {}", op, show_i(v, true))) }
}
fn ni(v: &V) -> Option<i64> { match v { V::Int(i) => Some(*i), V::Bool(b) => Some(*b as i64), _ => None } }
fn as_num(d: f64) -> V { V::Num(d) }
pub fn add(a: V, b: V) -> V {
    match (&a, &b) {
        (V::Text(_), _) | (_, V::Text(_)) => s(&(show(&a) + &show(&b))),
        (V::List(x), V::List(y)) => { let mut v = x.borrow().clone(); v.extend(y.borrow().iter().cloned()); list(v) }
        (V::Int(x), V::Int(y)) => V::Int(x.wrapping_add(*y)),
        _ => {
            if !matches!(a, V::Int(_) | V::Num(_)) || !matches!(b, V::Int(_) | V::Num(_)) { fail(&format!("can't add {} and {}", show_i(&a, true), show_i(&b, true))) }
            as_num(nf(&a, "+") + nf(&b, "+"))
        }
    }
}
pub fn sub(a: V, b: V) -> V { if let (Some(x), Some(y)) = (ni(&a), ni(&b)) { V::Int(x.wrapping_sub(y)) } else { as_num(nf(&a, "-") - nf(&b, "-")) } }
pub fn mul(a: V, b: V) -> V { if let (Some(x), Some(y)) = (ni(&a), ni(&b)) { V::Int(x.wrapping_mul(y)) } else { as_num(nf(&a, "*") * nf(&b, "*")) } }
pub fn neg(a: V) -> V { match a { V::Int(i) => V::Int(i.wrapping_neg()), _ => as_num(-nf(&a, "-")) } }
pub fn div(a: V, b: V) -> V { let y = nf(&b, "/"); let x = nf(&a, "/"); if y == 0.0 { fail("divide by zero") } V::Num(x / y) }
pub fn modulo(a: V, b: V) -> V {
    if let (Some(x), Some(y)) = (ni(&a), ni(&b)) { if y == 0 { fail("divide by zero") } return V::Int(((x % y) + y) % y); }
    let (x, y) = (nf(&a, "%"), nf(&b, "%"));
    if y == 0.0 { fail("divide by zero") }
    V::Num(((x % y) + y) % y)
}
fn cmp(a: &V, b: &V, op: &str) -> std::cmp::Ordering {
    match (a, b) {
        (V::Text(x), V::Text(y)) => x.cmp(y),
        (V::Int(_) | V::Num(_), V::Int(_) | V::Num(_)) => nf(a, op).partial_cmp(&nf(b, op)).unwrap_or(std::cmp::Ordering::Equal),
        _ => fail(&format!("can't compare {} with {} using '{}'", show_i(a, true), show_i(b, true), op)),
    }
}
pub fn lt(a: V, b: V) -> V { V::Bool(cmp(&a, &b, "<").is_lt()) }
pub fn gt(a: V, b: V) -> V { V::Bool(cmp(&a, &b, ">").is_gt()) }
pub fn le(a: V, b: V) -> V { V::Bool(cmp(&a, &b, "<=").is_le()) }
pub fn ge(a: V, b: V) -> V { V::Bool(cmp(&a, &b, ">=").is_ge()) }
pub fn eqv(a: &V, b: &V) -> bool {
    match (a, b) {
        (V::Nil, V::Nil) => true,
        (V::Bool(x), V::Bool(y)) => x == y,
        (V::Int(_) | V::Num(_), V::Int(_) | V::Num(_)) => nf(a, "==") == nf(b, "=="),
        (V::Text(x), V::Text(y)) => x == y,
        (V::List(x), V::List(y)) => { let (x, y) = (x.borrow(), y.borrow()); x.len() == y.len() && x.iter().zip(y.iter()).all(|(p, q)| eqv(p, q)) }
        (V::Map(x), V::Map(y)) | (V::Struct(_, x), V::Struct(_, y)) => {
            let (x, y) = (x.borrow(), y.borrow());
            x.len() == y.len() && x.iter().all(|(k, v)| y.iter().any(|(k2, v2)| k == k2 && eqv(v, v2)))
        }
        (V::Fn(_, f), V::Fn(_, g)) => Rc::ptr_eq(f, g),
        _ => false,
    }
}
pub fn eq(a: V, b: V) -> V { V::Bool(eqv(&a, &b)) }
pub fn ne(a: V, b: V) -> V { V::Bool(!eqv(&a, &b)) }
pub fn not(a: V) -> V { V::Bool(!truthy(&a)) }

// ---------- index / field / method
fn key(k: &V) -> Rc<str> { match k { V::Text(t) => t.clone(), _ => Rc::from(show(k).as_str()) } }
fn idx(i: &V, len: usize) -> usize {
    let n = match i { V::Int(n) => *n, V::Num(d) if *d == d.trunc() => *d as i64, V::Num(_) => fail(&format!("index {} not found", show_i(i, true))), _ => fail("index must be a number") };
    let k = if n < 0 { len as i64 + n } else { n };
    if k < 0 || k >= len as i64 { fail(&format!("index {} not found", show_i(i, true))) }
    k as usize
}
pub fn index(o: V, i: V) -> V {
    match &o {
        V::List(l) => { let l = l.borrow(); let k = idx(&i, l.len()); l[k].clone() }
        V::Text(t) => { let c: Vec<char> = t.chars().collect(); let k = idx(&i, c.len()); s(&c[k].to_string()) }
        V::Map(m) | V::Struct(_, m) => { let k = key(&i); m.borrow().iter().find(|(x, _)| *x == k).map(|(_, v)| v.clone()).unwrap_or_else(|| fail(&format!("index {} not found", show_i(&i, true)))) }
        V::Nil => fail("cannot index nil"),
        _ => fail(&format!("cannot index {}", show_i(&o, true))),
    }
}
pub fn set_index(o: &V, i: V, v: V) {
    match o {
        V::List(l) => { let mut l = l.borrow_mut(); let k = idx(&i, l.len()); l[k] = v; }
        V::Map(m) | V::Struct(_, m) => {
            let k = key(&i);
            let mut m = m.borrow_mut();
            if let Some(p) = m.iter_mut().find(|(x, _)| *x == k) { p.1 = v; } else { m.push((k, v)); }
        }
        _ => fail(&format!("cannot assign into {}", show_i(o, true))),
    }
}
pub fn set_attr(o: &V, n: &str, v: V) {
    match o { V::Nil => fail(&format!("cannot set '{}' of nil", n)), V::Map(_) | V::Struct(_, _) => set_index(o, s(n), v), _ => fail(&format!("can't set '.{}' on {}", n, show_i(o, true))) }
}
pub fn attr(o: V, n: &str) -> V {
    match &o {
        V::Nil => fail(&format!("cannot read '{}' of nil", n)),
        V::Module(name, ex) => ex.iter().find(|(k, _)| &**k == n).map(|(_, v)| g(v)).unwrap_or_else(|| fail(&format!("module '{}' has no member '{}'", name, n))),
        V::Map(m) | V::Struct(_, m) => {
            if let Some((_, v)) = m.borrow().iter().find(|(k, _)| &**k == n) { return v.clone(); }
            if matches!(n, "keys" | "values" | "len") { let o2 = o.clone(); let n2 = n.to_string(); return fnv(n, move |a| m_call(o2.clone(), &n2, a)); }
            fail(&format!("'{}' not found", n))
        }
        V::List(_) | V::Text(_) => { let o2 = o.clone(); let n2 = n.to_string(); fnv(n, move |a| m_call(o2.clone(), &n2, a)) }
        _ => fail(&format!("'{}' not found", n)),
    }
}
pub fn oattr(o: V, n: &str) -> V { if let V::Nil = o { V::Nil } else { attr(o, n) } }
pub fn call(f: V, a: Vec<V>) -> V {
    match f { V::Fn(_, f) => f(a), V::Nil => fail("can't call nil — it isn't a function"), _ => fail("that is not a function") }
}
pub fn m(o: V, n: &str, a: Vec<V>) -> V { m_call(o, n, a) }
pub fn om(o: V, n: &str, a: Vec<V>) -> V { if let V::Nil = o { V::Nil } else { m_call(o, n, a) } }
fn m_call(o: V, n: &str, a: Vec<V>) -> V {
    match &o {
        V::List(l) => match n {
            "len" => V::Int(l.borrow().len() as i64),
            "push" => { l.borrow_mut().push(arg(&a, 0)); o.clone() }
            "map" => { let f = arg(&a, 0); let v: Vec<V> = l.borrow().clone(); list(v.into_iter().map(|x| call(f.clone(), vec![x])).collect()) }
            "filter" => { let f = arg(&a, 0); let v: Vec<V> = l.borrow().clone(); list(v.into_iter().filter(|x| truthy(&call(f.clone(), vec![x.clone()]))).collect()) }
            "sum" => l.borrow().iter().cloned().fold(V::Int(0), add),
            "join" => { let sep = if a.is_empty() { String::new() } else { show(&a[0]) }; s(&l.borrow().iter().map(show).collect::<Vec<_>>().join(&sep)) }
            "reverse" => { let mut v = l.borrow().clone(); v.reverse(); list(v) }
            "sort" => { let mut v = l.borrow().clone(); v.sort_by(|x, y| cmp(x, y, "<")); list(v) }
            _ => fail(&format!("no method '{}'", n)),
        },
        V::Text(t) => match n {
            "len" => V::Int(t.chars().count() as i64),
            "upper" => s(&t.to_uppercase()),
            "lower" => s(&t.to_lowercase()),
            "trim" => s(t.trim()),
            "split" => { let sep = if a.is_empty() { " ".to_string() } else { show(&a[0]) }; list(t.split(sep.as_str()).map(s).collect()) }
            "has" => V::Bool(t.contains(show(&arg(&a, 0)).as_str())),
            _ => fail(&format!("no method '{}'", n)),
        },
        V::Map(mm) | V::Struct(_, mm) => {
            let found = mm.borrow().iter().find(|(k, _)| &**k == n).map(|(_, v)| v.clone());
            if let Some(f) = found { return call(f, a); }
            match n {
                "keys" => list(mm.borrow().iter().map(|(k, _)| V::Text(k.clone())).collect()),
                "values" => list(mm.borrow().iter().map(|(_, v)| v.clone()).collect()),
                "len" => V::Int(mm.borrow().len() as i64),
                _ => fail(&format!("'{}' not found", n)),
            }
        }
        V::Nil => fail(&format!("cannot read '{}' of nil", n)),
        _ => call(attr(o.clone(), n), a),
    }
}
pub fn iter(x: V) -> Vec<V> {
    match &x {
        V::List(l) => l.borrow().clone(),
        V::Text(t) => t.chars().map(|c| s(&c.to_string())).collect(),
        V::Map(m) | V::Struct(_, m) => m.borrow().iter().map(|(k, _)| V::Text(k.clone())).collect(),
        _ => fail(&format!("cannot loop over {}", show_i(&x, true))),
    }
}
pub fn range(a: V, b: V) -> V { let (x, y) = (nf(&a, ".."), nf(&b, "..")); let mut v = vec![]; let mut i = x; while i < y { v.push(if i == i.trunc() { V::Int(i as i64) } else { V::Num(i) }); i += 1.0; } list(v) }
pub fn as_f(v: &V) -> f64 { nf(v, "..") }
pub fn arity(name: &str, want: usize, got: usize) -> ! { fail(&format!("{}() takes {} args, got {}", name, want, got)) }
pub fn struct_ctor(name: &'static str, fields: &'static [&'static str]) -> V {
    fnv(name, move |a| {
        if a.len() != fields.len() { arity(name, fields.len(), a.len()) }
        V::Struct(Rc::from(name), Rc::new(RefCell::new(fields.iter().zip(a).map(|(k, v)| (Rc::from(*k), v)).collect())))
    })
}
pub fn is_type(v: &V, n: &str) -> bool {
    match n {
        "Int" => matches!(v, V::Int(_)) || matches!(v, V::Num(d) if *d == d.trunc() && d.is_finite()),
        "Num" => matches!(v, V::Int(_) | V::Num(_)),
        "Text" => matches!(v, V::Text(_)), "Bool" => matches!(v, V::Bool(_)), "Nil" => matches!(v, V::Nil),
        "List" => matches!(v, V::List(_)), "Map" => matches!(v, V::Map(_)), "Fn" => matches!(v, V::Fn(_, _)), "Any" => true,
        _ => matches!(v, V::Struct(t, _) if &**t == n),
    }
}
pub fn inr(v: &V, a: V, b: V) -> bool { matches!(v, V::Int(_) | V::Num(_)) && nf(v, "..") >= nf(&a, "..") && nf(v, "..") < nf(&b, "..") }

// ---------- modules
pub fn module(name: &str, ex: Vec<(&str, Var)>) -> V { V::Module(Rc::from(name), Rc::new(ex.into_iter().map(|(k, v)| (Rc::from(k), v)).collect())) }
pub fn load(id: &str, f: fn() -> V) -> V {
    if let Some(v) = MODS.with(|m| m.borrow().get(id).cloned()) { return v; }
    let v = f();
    MODS.with(|m| m.borrow_mut().insert(id.to_string(), v.clone()));
    v
}
fn rnd() -> f64 { SEED.with(|s| { let mut x = s.get(); x ^= x << 13; x ^= x >> 7; x ^= x << 17; s.set(x); (x >> 11) as f64 / (1u64 << 53) as f64 }) }
pub fn use_mod(name: &str) -> V {
    let f1 = |n: &'static str, f: fn(f64) -> f64| (n, fnv(n, move |a| V::Num(f(nf(&arg(&a, 0), n)))));
    match name {
        "math" => map(vec![
            (s("sqrt"), f1("sqrt", f64::sqrt).1), (s("floor"), fnv("floor", |a| V::Int(nf(&arg(&a, 0), "floor").floor() as i64))),
            (s("ceil"), fnv("ceil", |a| V::Int(nf(&arg(&a, 0), "ceil").ceil() as i64))), (s("abs"), f1("abs", f64::abs).1),
            (s("round"), fnv("round", |a| V::Int(nf(&arg(&a, 0), "round").round() as i64))), (s("sin"), f1("sin", f64::sin).1),
            (s("cos"), f1("cos", f64::cos).1), (s("tan"), f1("tan", f64::tan).1), (s("log"), f1("log", f64::ln).1),
            (s("pow"), fnv("pow", |a| V::Num(nf(&arg(&a, 0), "pow").powf(nf(&arg(&a, 1), "pow"))))),
            (s("pi"), V::Num(std::f64::consts::PI)), (s("e"), V::Num(std::f64::consts::E)),
        ]),
        "time" => map(vec![
            (s("time"), fnv("time", |_| V::Num(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)))),
            (s("sleep"), fnv("sleep", |a| { std::thread::sleep(std::time::Duration::from_secs_f64(nf(&arg(&a, 0), "sleep").max(0.0))); V::Nil })),
        ]),
        "random" => map(vec![
            (s("random"), fnv("random", |_| V::Num(rnd()))),
            (s("randint"), fnv("randint", |a| { let (x, y) = (nf(&arg(&a, 0), "randint") as i64, nf(&arg(&a, 1), "randint") as i64); V::Int(x + (rnd() * (y - x + 1) as f64) as i64) })),
            (s("choice"), fnv("choice", |a| match arg(&a, 0) { V::List(l) => { let l = l.borrow(); if l.is_empty() { V::Nil } else { l[(rnd() * l.len() as f64) as usize].clone() } } _ => V::Nil })),
        ]),
        "json" => map(vec![(s("dumps"), fnv("dumps", |a| s(&json(&arg(&a, 0)))))]),
        _ => fail(&format!("'use {}' isn't available in the Rust target (only math, time, random, json)", name)),
    }
}
fn json(v: &V) -> String {
    match v {
        V::Nil => "null".into(),
        V::Text(t) => format!("{:?}", t.to_string()),
        V::List(l) => format!("[{}]", l.borrow().iter().map(json).collect::<Vec<_>>().join(",")),
        V::Map(m) | V::Struct(_, m) => format!("{{{}}}", m.borrow().iter().map(|(k, x)| format!("{:?}:{}", k.to_string(), json(x))).collect::<Vec<_>>().join(",")),
        _ => show(v),
    }
}

// ---------- built-in functions
pub fn builtin(n: &'static str) -> V {
    match n {
        "say" => fnv(n, |a| { println!("{}", a.iter().map(show).collect::<Vec<_>>().join(" ")); V::Nil }),
        "len" => fnv(n, |a| match arg(&a, 0) {
            V::Text(t) => V::Int(t.chars().count() as i64), V::List(l) => V::Int(l.borrow().len() as i64),
            V::Map(m) | V::Struct(_, m) => V::Int(m.borrow().len() as i64), _ => fail("len() needs a list, text or map"),
        }),
        "str" => fnv(n, |a| s(&show(&arg(&a, 0)))),
        "int" => fnv(n, |a| match arg(&a, 0) {
            V::Int(i) => V::Int(i), V::Num(d) => { if !d.is_finite() { fail("cannot convert to int") } V::Int(d.trunc() as i64) }
            V::Bool(b) => V::Int(b as i64),
            V::Text(t) => t.trim().trim_start_matches('+').parse::<i64>().map(V::Int).unwrap_or_else(|_| fail(&format!("invalid number '{}'", t))),
            _ => fail("cannot convert to int"),
        }),
        "num" => fnv(n, |a| match arg(&a, 0) {
            V::Int(i) => V::Int(i), V::Num(d) => V::Num(d), V::Bool(b) => V::Int(b as i64),
            x => { let t = show(&x); let t2 = t.trim(); if t2.is_empty() { V::Int(0) } else if let Ok(i) = t2.parse::<i64>() { V::Int(i) } else { t2.parse::<f64>().map(V::Num).unwrap_or_else(|_| fail(&format!("invalid number '{}'", t))) } }
        }),
        "input" => fnv(n, |a| { use std::io::Write; print!("{}", show(&arg(&a, 0))); let _ = std::io::stdout().flush(); let mut l = String::new(); let _ = std::io::stdin().read_line(&mut l); s(l.trim_end_matches(['\n', '\r'])) }),
        "abs" => fnv(n, |a| match arg(&a, 0) { V::Int(i) => V::Int(i.wrapping_abs()), x => V::Num(nf(&x, "abs").abs()) }),
        "min" | "max" => fnv(n, move |a| {
            let l: Vec<V> = if a.len() == 1 { if let V::List(l) = &a[0] { l.borrow().clone() } else { a.clone() } } else { a.clone() };
            if l.is_empty() { fail(&format!("{}() of nothing", n)) }
            l.into_iter().reduce(|x, y| { let o = cmp(&y, &x, "<"); if (n == "min" && o.is_lt()) || (n == "max" && o.is_gt()) { y } else { x } }).unwrap()
        }),
        "type" => fnv(n, |a| s(match arg(&a, 0) {
            V::Nil => "NoneType", V::List(_) => "list", V::Text(_) => "str", V::Int(_) => "int",
            V::Num(d) => if d == d.trunc() && d.is_finite() { "int" } else { "float" }, V::Bool(_) => "bool", V::Fn(_, _) => "function",
            V::Struct(t, _) => return V::Text(t), _ => "dict",
        })),
        "tuple" => fnv(n, |a| list(iter(arg(&a, 0)))),
        "attempt" => fnv(n, |a| { let f = arg(&a, 0); let d = arg(&a, 1); match try_catch(|| Some(call(f, vec![]))) { Ok(Some(v)) => v, _ => d } }),
        _ => V::Nil,
    }
}
