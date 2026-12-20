#!/usr/bin/env python3
"""World - prototype interpreter (v0.1)
Run a file:  python3 world.py hello.w
Open REPL:   python3 world.py
"""
import re
import sys
import types
import importlib


class WorldError(Exception):
    pass


class Return(Exception):
    def __init__(self, v):
        self.v = v


# ---------------------------------------------------------------- lexer
KEYWORDS = {"let", "fn", "if", "else", "while", "for", "in", "return",
            "true", "false", "nil", "use", "and", "or", "not"}

TOKEN = re.compile(r'''
    (?P<ws>[ \t\r]+|\#[^\n]*) |
    (?P<nl>\n) |
    (?P<num>\d+\.\d+|\d+) |
    (?P<str>"(?:\\.|[^"\\])*") |
    (?P<id>[^\W\d]\w*) |
    (?P<op>=>|\.\.|==|!=|<=|>=|[-+*/%<>=(){}\[\],.:])
''', re.X)


def lex(src):
    toks, pos, line = [], 0, 1
    while pos < len(src):
        m = TOKEN.match(src, pos)
        if not m:
            raise WorldError(f"line {line}: unexpected character '{src[pos]}'")
        kind, text = m.lastgroup, m.group()
        if kind == "id" and text in KEYWORDS:
            kind = "kw"
        if kind not in ("ws", "nl"):
            toks.append((kind, text, line))
        line += text.count("\n")
        pos = m.end()
    toks.append(("eof", "", line))
    return toks


# --------------------------------------------------------------- parser
ESC = {"n": "\n", "t": "\t", '"': '"', "\\": "\\", "{": "{", "}": "}"}


def unescape(s):
    return re.sub(r"\\(.)", lambda m: ESC.get(m.group(1), m.group(1)), s)


class Parser:
    def __init__(s, toks):
        s.t, s.i = toks, 0

    def peek(s, k=0):
        return s.t[min(s.i + k, len(s.t) - 1)]

    def next(s):
        t = s.peek()
        s.i += 1
        return t

    def at(s, v, k=0):
        t = s.peek(k)
        return t[0] in ("op", "kw") and t[1] == v

    def eat(s, v):
        if s.at(v):
            return s.next()
        t = s.peek()
        raise WorldError(f"line {t[2]}: expected '{v}' but found '{t[1] or 'end of file'}'")

    def ident(s):
        t = s.next()
        if t[0] != "id":
            raise WorldError(f"line {t[2]}: expected a name but found '{t[1] or 'end of file'}'")
        return t[1]

    # statements
    def program(s):
        out = []
        while s.peek()[0] != "eof":
            out.append(s.stmt())
        return out

    def block(s):
        s.eat("{")
        out = []
        while not s.at("}"):
            if s.peek()[0] == "eof":
                raise WorldError("missing '}'")
            out.append(s.stmt())
        s.eat("}")
        return out

    def params(s):
        s.eat("(")
        ps = []
        while not s.at(")"):
            ps.append(s.ident())
            if not s.at(")"):
                s.eat(",")
        s.eat(")")
        return ps

    def stmt(s):
        if s.at("use"):
            s.next()
            return ("use", s.ident())
        if s.at("let"):
            s.next()
            n = s.ident()
            s.eat("=")
            return ("let", n, s.expr())
        if s.at("fn") and s.peek(1)[0] == "id":
            s.next()
            n = s.ident()
            ps = s.params()
            if s.at("="):
                s.next()
                body = [("return", s.expr())]
            else:
                body = s.block()
            return ("fn", n, ps, body)
        if s.at("if"):
            return s.if_stmt()
        if s.at("while"):
            s.next()
            c = s.expr()
            return ("while", c, s.block())
        if s.at("for"):
            s.next()
            n = s.ident()
            s.eat("in")
            it = s.expr()
            return ("for", n, it, s.block())
        if s.at("return"):
            line = s.next()[2]
            nt = s.peek()
            if nt[0] == "eof" or s.at("}") or nt[2] != line:
                return ("return", None)
            return ("return", s.expr())
        e = s.expr()
        if s.at("="):
            s.next()
            return ("assign", e, s.expr())
        return ("expr", e)

    def if_stmt(s):
        s.eat("if")
        c = s.expr()
        b = s.block()
        e = None
        if s.at("else"):
            s.next()
            e = [s.if_stmt()] if s.at("if") else s.block()
        return ("if", c, b, e)

    # expressions
    def expr(s):
        return s.or_()

    def or_(s):
        l = s.and_()
        while s.at("or"):
            s.next()
            l = ("or", l, s.and_())
        return l

    def and_(s):
        l = s.not_()
        while s.at("and"):
            s.next()
            l = ("and", l, s.not_())
        return l

    def not_(s):
        if s.at("not"):
            s.next()
            return ("not", s.not_())
        return s.eq()

    def eq(s):
        l = s.cmp()
        while s.at("==") or s.at("!="):
            op = s.next()[1]
            l = ("bin", op, l, s.cmp())
        return l

    def cmp(s):
        l = s.rng()
        while any(s.at(o) for o in ("<", ">", "<=", ">=")):
            op = s.next()[1]
            l = ("bin", op, l, s.rng())
        return l

    def rng(s):
        l = s.add()
        if s.at(".."):
            s.next()
            return ("range", l, s.add())
        return l

    def add(s):
        l = s.mul()
        while s.at("+") or s.at("-"):
            op = s.next()[1]
            l = ("bin", op, l, s.mul())
        return l

    def mul(s):
        l = s.unary()
        while s.at("*") or s.at("/") or s.at("%"):
            op = s.next()[1]
            l = ("bin", op, l, s.unary())
        return l

    def unary(s):
        if s.at("-"):
            s.next()
            return ("neg", s.unary())
        return s.post()

    def post(s):
        e = s.prim()
        while True:
            same_line = s.peek()[2] == s.t[s.i - 1][2]
            if s.at("(") and same_line:
                s.next()
                args = []
                while not s.at(")"):
                    args.append(s.expr())
                    if not s.at(")"):
                        s.eat(",")
                s.eat(")")
                e = ("call", e, args)
            elif s.at("[") and same_line:
                s.next()
                i = s.expr()
                s.eat("]")
                e = ("index", e, i)
            elif s.at("."):
                s.next()
                e = ("attr", e, s.ident())
            else:
                return e

    def lam(s, ps):
        body = s.block() if s.at("{") else [("return", s.expr())]
        return ("lam", ps, body)

    def is_lambda(s):
        depth, k = 0, 0
        while True:
            t = s.peek(k)
            if t[0] == "eof":
                return False
            if s.at("(", k):
                depth += 1
            elif s.at(")", k):
                depth -= 1
                if depth == 0:
                    return s.at("=>", k + 1)
            k += 1

    def string(s, raw):
        body = raw[1:-1]
        parts, last = [], 0
        for m in re.finditer(r"(?<!\\)\{([^{}]*)\}", body):
            parts.append(unescape(body[last:m.start()]))
            parts.append(Parser(lex(m.group(1))).expr())
            last = m.end()
        parts.append(unescape(body[last:]))
        return ("str", parts)

    def prim(s):
        t = s.peek()
        k, v, line = t
        if k == "num":
            s.next()
            return ("lit", float(v) if "." in v else int(v))
        if k == "str":
            s.next()
            return s.string(v)
        if s.at("true"):
            s.next()
            return ("lit", True)
        if s.at("false"):
            s.next()
            return ("lit", False)
        if s.at("nil"):
            s.next()
            return ("lit", None)
        if k == "id":
            if s.at("=>", 1):
                s.next()
                s.next()
                return s.lam([v])
            s.next()
            return ("var", v)
        if s.at("fn"):
            s.next()
            ps = s.params()
            return ("lam", ps, s.block())
        if s.at("("):
            if s.is_lambda():
                ps = s.params()
                s.eat("=>")
                return s.lam(ps)
            s.next()
            e = s.expr()
            s.eat(")")
            return e
        if s.at("["):
            s.next()
            items = []
            while not s.at("]"):
                items.append(s.expr())
                if not s.at("]"):
                    s.eat(",")
            s.eat("]")
            return ("list", items)
        if s.at("{"):
            s.next()
            pairs = []
            while not s.at("}"):
                kt = s.next()
                if kt[0] == "id":
                    key = ("lit", kt[1])
                elif kt[0] == "str":
                    key = s.string(kt[1])
                else:
                    raise WorldError(f"line {kt[2]}: bad map key '{kt[1]}'")
                s.eat(":")
                pairs.append((key, s.expr()))
                if not s.at("}"):
                    s.eat(",")
            s.eat("}")
            return ("map", pairs)
        raise WorldError(f"line {line}: unexpected '{v or 'end of file'}'")


# ------------------------------------------------------------ evaluator
class Env:
    def __init__(s, parent=None):
        s.v, s.p = {}, parent

    def get(s, n):
        e = s
        while e:
            if n in e.v:
                return e.v[n]
            e = e.p
        raise WorldError(f"unknown name '{n}'")

    def set(s, n, val):
        e = s
        while e:
            if n in e.v:
                e.v[n] = val
                return
            e = e.p
        raise WorldError(f"'{n}' is not defined yet (use let first)")


class Fn:
    def __init__(s, name, params, body, env):
        s.name, s.params, s.body, s.env = name, params, body, env

    def __call__(s, *args):
        if len(args) != len(s.params):
            raise WorldError(f"{s.name}() takes {len(s.params)} args, got {len(args)}")
        env = Env(s.env)
        env.v.update(zip(s.params, args))
        try:
            run(s.body, env)
        except Return as r:
            return r.v
        return None


def show(v, inner=False):
    if v is None:
        return "nil"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, str):
        return f'"{v}"' if inner else v
    if isinstance(v, (list, range)):
        return "[" + ", ".join(show(x, True) for x in v) + "]"
    if isinstance(v, dict):
        return "{" + ", ".join(f"{k}: {show(x, True)}" for k, x in v.items()) + "}"
    if isinstance(v, Fn):
        return f"<fn {v.name}>"
    return str(v)


def attr(o, n):
    if isinstance(o, list):
        t = {"len": lambda: len(o),
             "push": lambda x: (o.append(x), o)[1],
             "map": lambda f: [f(x) for x in o],
             "filter": lambda f: [x for x in o if f(x)],
             "sum": lambda: sum(o),
             "join": lambda sep="": sep.join(show(x) for x in o),
             "reverse": lambda: o[::-1],
             "sort": lambda: sorted(o)}
    elif isinstance(o, str):
        t = {"len": lambda: len(o), "upper": o.upper, "lower": o.lower,
             "trim": o.strip, "split": lambda sep=" ": o.split(sep),
             "has": lambda x: x in o}
    elif isinstance(o, dict):
        if n in o:
            return o[n]
        t = {"keys": lambda: list(o), "values": lambda: list(o.values()),
             "len": lambda: len(o)}
    else:
        try:
            return getattr(o, n)
        except AttributeError:
            if isinstance(o, types.ModuleType):
                try:  # FFI: โหลด submodule ให้อัตโนมัติ (เหมือน from pkg import sub)
                    return importlib.import_module(o.__name__ + "." + n)
                except ImportError:
                    pass
            raise WorldError(f"'{n}' not found")
    if n in t:
        return t[n]
    raise WorldError(f"no method '{n}'")


def binop(op, a, b):
    if op == "+":
        if isinstance(a, str) or isinstance(b, str):
            return show(a) + show(b)
        return a + b
    if op == "-":
        return a - b
    if op == "*":
        return a * b
    if op == "/":
        if b == 0:
            raise WorldError("divide by zero")
        if isinstance(a, int) and isinstance(b, int) and a % b == 0:
            return a // b
        return a / b
    if op == "%":
        return a % b
    return {"==": a == b, "!=": a != b, "<": None, ">": None,
            "<=": None, ">=": None}[op] if op in ("==", "!=") else {
        "<": lambda: a < b, ">": lambda: a > b,
        "<=": lambda: a <= b, ">=": lambda: a >= b}[op]()


def ev(e, env):
    k = e[0]
    if k == "lit":
        return e[1]
    if k == "var":
        return env.get(e[1])
    if k == "str":
        return "".join(p if isinstance(p, str) else show(ev(p, env)) for p in e[1])
    if k == "list":
        return [ev(x, env) for x in e[1]]
    if k == "map":
        return {ev(a, env): ev(b, env) for a, b in e[1]}
    if k == "lam":
        return Fn("lambda", e[1], e[2], env)
    if k == "range":
        return list(range(ev(e[1], env), ev(e[2], env)))
    if k == "neg":
        return -ev(e[1], env)
    if k == "not":
        return not ev(e[1], env)
    if k == "and":
        l = ev(e[1], env)
        return ev(e[2], env) if l else l
    if k == "or":
        l = ev(e[1], env)
        return l if l else ev(e[2], env)
    if k == "bin":
        return binop(e[1], ev(e[2], env), ev(e[3], env))
    if k == "attr":
        return attr(ev(e[1], env), e[2])
    if k == "index":
        o, i = ev(e[1], env), ev(e[2], env)
        try:
            return o[i]
        except (IndexError, KeyError):
            raise WorldError(f"index {show(i, True)} not found")
    if k == "call":
        f = ev(e[1], env)
        if not callable(f):
            raise WorldError(f"{show(f, True)} is not a function")
        return f(*[ev(a, env) for a in e[2]])
    raise WorldError(f"unknown expression {k}")


def run(stmts, env):
    for st in stmts:
        k = st[0]
        if k == "expr":
            ev(st[1], env)
        elif k == "let":
            env.v[st[1]] = ev(st[2], env)
        elif k == "use":
            try:
                env.v[st[1]] = importlib.import_module(st[1])
            except ImportError:
                raise WorldError(f"cannot find module '{st[1]}'")
        elif k == "fn":
            env.v[st[1]] = Fn(st[1], st[2], st[3], env)
        elif k == "return":
            raise Return(None if st[1] is None else ev(st[1], env))
        elif k == "if":
            if ev(st[1], env):
                run(st[2], Env(env))
            elif st[3] is not None:
                run(st[3], Env(env))
        elif k == "while":
            while ev(st[1], env):
                run(st[2], Env(env))
        elif k == "for":
            for x in ev(st[2], env):
                e = Env(env)
                e.v[st[1]] = x
                run(st[3], e)
        elif k == "assign":
            t, val = st[1], ev(st[2], env)
            if t[0] == "var":
                env.set(t[1], val)
            elif t[0] == "index":
                ev(t[1], env)[ev(t[2], env)] = val
            elif t[0] == "attr":
                o = ev(t[1], env)
                if isinstance(o, dict):
                    o[t[2]] = val
                else:
                    setattr(o, t[2], val)
            else:
                raise WorldError("cannot assign to that")


# ------------------------------------------------------------- builtins
def say(*a):
    print(" ".join(show(x) for x in a))


def attempt(f, default=None):
    """attempt(() => ...) : ลองเรียก ถ้า error คืน nil แทนที่จะพัง"""
    try:
        return f()
    except Exception:
        return default


def make_globals():
    g = Env()
    g.v.update({
        "tuple": tuple, "attempt": attempt,
        "say": say, "len": len, "str": show, "int": int, "num": float,
        "input": lambda p="": input(p), "abs": abs, "min": min, "max": max,
        "type": lambda x: type(x).__name__,
    })
    return g


def run_source(src, env, echo=False):
    prog = Parser(lex(src)).program()
    for st in prog:
        if echo and st[0] == "expr":
            v = ev(st[1], env)
            if v is not None:
                print(show(v, True))
        else:
            run([st], env)


def repl():
    env = make_globals()
    print("World 0.1  (Ctrl+D to exit)")
    while True:
        try:
            line = input("world> ")
            while line.count("{") > line.count("}") or line.count("(") > line.count(")"):
                line += "\n" + input("   ... ")
        except (EOFError, KeyboardInterrupt):
            print()
            return
        try:
            run_source(line, env, echo=True)
        except WorldError as ex:
            print("error:", ex)
        except Exception as ex:
            print("error:", ex)


def main():
    if len(sys.argv) < 2:
        return repl()
    with open(sys.argv[1], encoding="utf-8") as f:
        src = f.read()
    try:
        run_source(src, make_globals())
    except WorldError as ex:
        print("error:", ex)
        sys.exit(1)
    except Return:
        pass
    except Exception as ex:
        print("error:", ex)
        sys.exit(1)


if __name__ == "__main__":
    main()
