// WorldRuntime.swift — runtime ของภาษา World สำหรับ Swift (iOS / watchOS / macOS) — สร้างโดย world.js ห้ามแก้เอง
import Foundation

public final class WList { public var a: [Any?]; public init(_ a: [Any?]) { self.a = a } }
public final class WMap {
    public var keys: [String] = []
    public var d: [String: Any?] = [:]
    public init() {}
    public func get(_ k: String) -> Any?? { if let v = d[k] { return .some(v) }; return .none }
    public func set(_ k: String, _ v: Any?) { if d[k] == nil && !keys.contains(k) { keys.append(k) }; d[k] = .some(v) }
}
public final class WStruct { public let type: String; public let f: WMap; public init(_ t: String, _ f: WMap) { type = t; self.f = f } }
public final class WFn { public let name: String; public let f: ([Any?]) throws -> Any?; public init(_ n: String, _ f: @escaping ([Any?]) throws -> Any?) { name = n; self.f = f } }
public final class WModule { public let name: String; public let get: [String: () -> Any?]; public init(_ n: String, _ g: [String: () -> Any?]) { name = n; get = g } }
public protocol WObject: AnyObject { func attr(_ n: String) throws -> Any?; func call(_ n: String, _ a: [Any?]) throws -> Any? }

public struct WError: Error { public let message: String }
public struct WThrown: Error { public let value: Any? }
func fail(_ m: String) -> WError { WError(message: m) }

public enum W {
    public static var out: (String) -> Void = { print($0) }
    public static var line = 0
    public static var fileIdx = 0
    public static var files: [String] = ["main.w"]
    public static var srcs: [String] = [""]
    public static var std: [String: Any?] = [:]
    static var defs: [String: () throws -> Any?] = [:]
    static var cache: [String: Any?] = [:]

    @inline(__always) public static func ln(_ f: Int, _ l: Int) { fileIdx = f; line = l }

    // ---------- แสดงผล
    static func numStr(_ d: Double) -> String {
        if d.isNaN { return "NaN" }
        if d.isInfinite { return d > 0 ? "Infinity" : "-Infinity" }
        if d == d.rounded(.towardZero) && abs(d) < 1e21 { return String(format: "%.0f", d) }
        var s = "\(d)" // Swift ให้ตัวเลขสั้นที่สุดที่ย้อนกลับได้ เหมือน JS
        if let r = s.range(of: "e") , !s[r.upperBound...].hasPrefix("-") && !s[r.upperBound...].hasPrefix("+") { s.insert("+", at: r.upperBound) }
        return s
    }
    public static func show(_ v: Any?, _ inner: Bool = false) -> String {
        guard let v = v else { return "nil" }
        switch v {
        case let b as Bool: return b ? "true" : "false"
        case let i as Int: return String(i)
        case let d as Double: return numStr(d)
        case let s as String: return inner ? "\"\(s)\"" : s
        case let l as WList: return "[" + l.a.map { show($0, true) }.joined(separator: ", ") + "]"
        case let s as WStruct: return s.type + "(" + s.f.keys.map { "\($0): \(show(s.f.d[$0] ?? nil, true))" }.joined(separator: ", ") + ")"
        case let m as WMap: return "{" + m.keys.map { "\($0): \(show(m.d[$0] ?? nil, true))" }.joined(separator: ", ") + "}"
        case let f as WFn: return "<fn \(f.name)>"
        case let m as WModule: return "<module \(m.name)>"
        default: return "\(v)"
        }
    }
    public static func key(_ k: Any?) -> String { (k as? String) ?? show(k) }

    // ---------- ความจริง / ตัวดำเนินการ
    public static func t(_ x: Any?) -> Bool {
        guard let x = x else { return false }
        switch x {
        case let b as Bool: return b
        case let i as Int: return i != 0
        case let d as Double: return d != 0 && !d.isNaN
        case let s as String: return !s.isEmpty
        case let l as WList: return !l.a.isEmpty
        case let m as WMap: return !m.keys.isEmpty
        default: return true
        }
    }
    static func n(_ x: Any?, _ op: String) throws -> Double {
        if let i = x as? Int { return Double(i) }
        if let d = x as? Double { return d }
        if let b = x as? Bool { return b ? 1 : 0 }
        if x == nil { throw fail("can't use '\(op)' with nil") }
        throw fail("can't use '\(op)' with \(show(x, true))")
    }
    static func ints(_ a: Any?, _ b: Any?) -> (Int, Int)? {
        guard let x = (a as? Int) ?? ((a as? Bool).map { $0 ? 1 : 0 }), let y = (b as? Int) ?? ((b as? Bool).map { $0 ? 1 : 0 }) else { return nil }
        if a is Bool && b is Bool { return (x, y) }
        return (a is Int || a is Bool) && (b is Int || b is Bool) ? (x, y) : nil
    }
    public static func add(_ a: Any?, _ b: Any?) throws -> Any? {
        if a is String || b is String { return show(a) + show(b) }
        if let x = a as? WList, let y = b as? WList { return WList(x.a + y.a) }
        if let (x, y) = ints(a, b) { return x &+ y }
        guard a is Int || a is Double, b is Int || b is Double else { throw fail("can't add \(show(a, true)) and \(show(b, true))") }
        return try n(a, "+") + n(b, "+")
    }
    public static func sub(_ a: Any?, _ b: Any?) throws -> Any? { if let (x, y) = ints(a, b) { return x &- y }; return try n(a, "-") - n(b, "-") }
    public static func mul(_ a: Any?, _ b: Any?) throws -> Any? { if let (x, y) = ints(a, b) { return x &* y }; return try n(a, "*") * n(b, "*") }
    public static func neg(_ a: Any?) throws -> Any? { if let i = a as? Int { return 0 &- i }; return try -n(a, "-") }
    public static func div(_ a: Any?, _ b: Any?) throws -> Any? { let x = try n(a, "/"), y = try n(b, "/"); if y == 0 { throw fail("divide by zero") }; return x / y }
    public static func mod(_ a: Any?, _ b: Any?) throws -> Any? {
        if let (x, y) = ints(a, b) { if y == 0 { throw fail("divide by zero") }; return ((x % y) + y) % y }
        let x = try n(a, "%"), y = try n(b, "%"); if y == 0 { throw fail("divide by zero") }
        return (x.truncatingRemainder(dividingBy: y) + y).truncatingRemainder(dividingBy: y)
    }
    static func cmp(_ a: Any?, _ b: Any?, _ op: String) throws -> Int {
        if let x = a as? String, let y = b as? String { return x < y ? -1 : (x > y ? 1 : 0) }
        if (a is Int || a is Double) && (b is Int || b is Double) { let x = try n(a, op), y = try n(b, op); return x < y ? -1 : (x > y ? 1 : 0) }
        throw fail("can't compare \(show(a, true)) with \(show(b, true)) using '\(op)'")
    }
    public static func lt(_ a: Any?, _ b: Any?) throws -> Any? { try cmp(a, b, "<") < 0 }
    public static func gt(_ a: Any?, _ b: Any?) throws -> Any? { try cmp(a, b, ">") > 0 }
    public static func le(_ a: Any?, _ b: Any?) throws -> Any? { try cmp(a, b, "<=") <= 0 }
    public static func ge(_ a: Any?, _ b: Any?) throws -> Any? { try cmp(a, b, ">=") >= 0 }
    public static func eqv(_ a: Any?, _ b: Any?) -> Bool {
        if a == nil || b == nil { return a == nil && b == nil }
        if let x = a as? Bool, let y = b as? Bool { return x == y }
        if (a is Int || a is Double) && (b is Int || b is Double) { return (try? n(a, "==")) == (try? n(b, "==")) }
        if let x = a as? String, let y = b as? String { return x == y }
        if let x = a as? WList, let y = b as? WList { return x.a.count == y.a.count && zip(x.a, y.a).allSatisfy { eqv($0, $1) } }
        if let x = a as? WStruct, let y = b as? WStruct { return x.type == y.type && eqv(x.f, y.f) }
        if let x = a as? WMap, let y = b as? WMap { return x.keys.count == y.keys.count && x.keys.allSatisfy { k in y.d[k] != nil && eqv(x.d[k] ?? nil, y.d[k] ?? nil) } }
        if let x = a as AnyObject?, let y = b as AnyObject? { return x === y }
        return false
    }
    public static func eq(_ a: Any?, _ b: Any?) -> Any? { eqv(a, b) }
    public static func ne(_ a: Any?, _ b: Any?) -> Any? { !eqv(a, b) }

    // ---------- index / field / method
    static func idx(_ i: Any?, _ len: Int) throws -> Int {
        let d = try n(i, "[]")
        guard d == d.rounded(.towardZero) else { throw fail("index \(show(i, true)) not found") }
        let k = d < 0 ? len + Int(d) : Int(d)
        if k < 0 || k >= len { throw fail("index \(show(i, true)) not found") }
        return k
    }
    public static func index(_ o: Any?, _ i: Any?) throws -> Any? {
        switch o {
        case let l as WList: return l.a[try idx(i, l.a.count)]
        case let s as String: let c = Array(s); return String(c[try idx(i, c.count)])
        case let st as WStruct: guard let v = st.f.get(key(i)) else { throw fail("index \(show(i, true)) not found") }; return v
        case let m as WMap: guard let v = m.get(key(i)) else { throw fail("index \(show(i, true)) not found") }; return v
        case nil: throw fail("cannot index nil")
        default: throw fail("cannot index \(show(o, true))")
        }
    }
    public static func setIndex(_ o: Any?, _ i: Any?, _ v: Any?) throws {
        switch o {
        case let l as WList: l.a[try idx(i, l.a.count)] = v
        case let st as WStruct: st.f.set(key(i), v)
        case let m as WMap: m.set(key(i), v)
        default: throw fail("cannot assign into \(show(o, true))")
        }
    }
    public static func setAttr(_ o: Any?, _ n: String, _ v: Any?) throws {
        if o == nil { throw fail("cannot set '\(n)' of nil") }
        if let st = o as? WStruct { st.f.set(n, v); return }
        if let m = o as? WMap { m.set(n, v); return }
        throw fail("can't set '.\(n)' on \(show(o, true))")
    }
    public static func attr(_ o: Any?, _ n: String) throws -> Any? {
        switch o {
        case nil: throw fail("cannot read '\(n)' of nil")
        case let m as WModule: guard let g = m.get[n] else { throw fail("module '\(m.name)' has no member '\(n)'") }; return g()
        case let st as WStruct: if let v = st.f.get(n) { return v }; return WFn(n) { a in try m(st, n, a) }
        case let mp as WMap: if let v = mp.get(n) { return v }; if ["keys", "values", "len"].contains(n) { return WFn(n) { a in try m(mp, n, a) } }; throw fail("'\(n)' not found")
        case let ob as WObject: return try ob.attr(n)
        case is WList, is String: let oo = o; return WFn(n) { a in try m(oo, n, a) }
        default: throw fail("'\(n)' not found")
        }
    }
    public static func oattr(_ o: Any?, _ n: String) throws -> Any? { o == nil ? nil : try attr(o, n) }
    public static func om(_ o: Any?, _ n: String, _ a: [Any?]) throws -> Any? { o == nil ? nil : try m(o, n, a) }
    public static func call(_ f: Any?, _ a: [Any?]) throws -> Any? {
        if let f = f as? WFn { return try f.f(a) }
        if f == nil { throw fail("can't call nil — it isn't a function") }
        throw fail("that is not a function")
    }
    static func arg(_ a: [Any?], _ i: Int) -> Any? { i < a.count ? a[i] : nil }
    public static func m(_ o: Any?, _ n: String, _ a: [Any?]) throws -> Any? {
        switch o {
        case let l as WList:
            switch n {
            case "len": return l.a.count
            case "push": l.a.append(arg(a, 0)); return l
            case "map": let f = arg(a, 0); return WList(try l.a.map { try call(f, [$0]) })
            case "filter": let f = arg(a, 0); return WList(try l.a.filter { t(try call(f, [$0])) })
            case "sum": return try l.a.reduce(0 as Any?) { try add($0, $1) }
            case "join": let sep = a.isEmpty ? "" : show(a[0]); return l.a.map { show($0) }.joined(separator: sep)
            case "reverse": return WList(l.a.reversed())
            case "sort": var e: Error? = nil; let r = l.a.sorted { x, y in do { return try cmp(x, y, "<") < 0 } catch { e = error; return false } }; if let e = e { throw e }; return WList(r)
            default: throw fail("no method '\(n)'")
            }
        case let s as String:
            switch n {
            case "len": return s.count
            case "upper": return s.uppercased()
            case "lower": return s.lowercased()
            case "trim": return s.trimmingCharacters(in: .whitespacesAndNewlines)
            case "split": let sep = a.isEmpty ? " " : show(a[0]); return WList(s.components(separatedBy: sep).map { $0 as Any? })
            case "has": return s.contains(show(arg(a, 0)))
            default: throw fail("no method '\(n)'")
            }
        case let st as WStruct:
            if let f = st.f.get(n) { return try call(f, a) }
            return try m(st.f, n, a)
        case let mp as WMap:
            if let f = mp.get(n) { return try call(f, a) }
            switch n {
            case "keys": return WList(mp.keys.map { $0 as Any? })
            case "values": return WList(mp.keys.map { mp.d[$0] ?? nil })
            case "len": return mp.keys.count
            default: throw fail("'\(n)' not found")
            }
        case let ob as WObject: return try ob.call(n, a)
        case nil: throw fail("cannot read '\(n)' of nil")
        default: return try call(try attr(o, n), a)
        }
    }
    public static func iter(_ x: Any?) throws -> [Any?] {
        switch x {
        case let l as WList: return l.a
        case let s as String: return s.map { String($0) as Any? }
        case let st as WStruct: return st.f.keys.map { $0 as Any? }
        case let m as WMap: return m.keys.map { $0 as Any? }
        default: throw fail("cannot loop over \(show(x, true))")
        }
    }
    public static func range(_ a: Any?, _ b: Any?) throws -> Any? {
        let x = try n(a, ".."), y = try n(b, ".."); var r: [Any?] = []; var i = x
        while i < y { r.append(i == i.rounded(.towardZero) ? Int(i) as Any? : i as Any?); i += 1 }
        return WList(r)
    }
    public static func num(_ x: Any?) throws -> Double { try n(x, "..") }
    public static func map(_ pairs: [(Any?, Any?)]) -> WMap { let m = WMap(); for (k, v) in pairs { m.set(key(k), v) }; return m }
    public static func arity(_ name: String, _ want: Int, _ got: Int) -> WError { fail("\(name)() takes \(want) args, got \(got)") }
    public static func structCtor(_ name: String, _ fields: [String]) -> WFn {
        WFn(name) { a in
            if a.count != fields.count { throw arity(name, fields.count, a.count) }
            let m = WMap(); for (i, f) in fields.enumerated() { m.set(f, a[i]) }
            return WStruct(name, m)
        }
    }
    public static func isType(_ v: Any?, _ n: String) -> Bool {
        switch n {
        case "Int": if v is Int { return true }; if let d = v as? Double { return d == d.rounded(.towardZero) && d.isFinite }; return false
        case "Num": return v is Int || v is Double
        case "Text": return v is String
        case "Bool": return v is Bool
        case "Nil": return v == nil
        case "List": return v is WList
        case "Map": return v is WMap && !(v is WStruct)
        case "Fn": return v is WFn
        case "Any": return true
        default: return (v as? WStruct)?.type == n
        }
    }
    public static func inr(_ v: Any?, _ a: Any?, _ b: Any?) -> Bool {
        guard v is Int || v is Double, let x = try? n(v, ".."), let lo = try? n(a, ".."), let hi = try? n(b, "..") else { return false }
        return x >= lo && x < hi
    }
    public static func cat(_ parts: [Any?]) -> String { parts.map { show($0) }.joined() }

    // ---------- modules
    public static func defmod(_ id: String, _ f: @escaping () throws -> Any?) { defs[id] = f }
    public static func load(_ id: String) throws -> Any? {
        if let v = cache[id] { return v }
        guard let d = defs[id] else { throw fail("cannot find module '\(id)'") }
        let v = try d(); cache[id] = v; return v
    }
    public static func use(_ name: String) throws -> Any? {
        if let s = std[name] { return s }
        throw fail("'use \(name)' isn't available in the Swift target (only math, time, random, json, ui)")
    }
    public static func msg(_ e: Error) -> String {
        if let t = e as? WThrown { return show(t.value) }
        if let w = e as? WError { return w.message }
        return "\(e)"
    }
    public static func caught(_ e: Error) -> Any? { (e as? WThrown)?.value ?? msg(e) }
    static func dispw(_ s: Substring) -> Int { s.unicodeScalars.filter { !(0x0300...0x036F).contains($0.value) && !($0.value == 0x0E31) && !(0x0E34...0x0E3A).contains($0.value) && !(0x0E47...0x0E4E).contains($0.value) }.count }
    public static func errorText(_ e: Error) -> String {
        var o = "error: \(msg(e))"
        if line > 0, fileIdx < files.count {
            o += "\n  --> \(files[fileIdx]):\(line)"
            let lines = srcs[fileIdx].components(separatedBy: "\n")
            if line - 1 < lines.count {
                let code = lines[line - 1].replacingOccurrences(of: "\t", with: " ")
                let num = String(line), pad = String(repeating: " ", count: num.count)
                let trimmed = code.drop { $0 == " " }
                let lead = code.prefix(code.count - trimmed.count)
                o += "\n\(pad) |\n\(num) | \(code)\n\(pad) | \(String(repeating: " ", count: dispw(lead)))\(String(repeating: "^", count: max(1, dispw(Substring(code.trimmingCharacters(in: .whitespaces))))))"
            }
        }
        return o
    }
    public static var onFatal: (String) -> Void = { t in FileHandle.standardError.write((t + "\n").data(using: .utf8)!) }

    // ---------- built-in functions + ไลบรารีมาตรฐาน
    public static func builtin(_ n: String) -> WFn {
        switch n {
        case "say": return WFn(n) { a in out(a.map { show($0) }.joined(separator: " ")); return nil }
        case "len": return WFn(n) { a in
            switch arg(a, 0) { case let s as String: return s.count; case let l as WList: return l.a.count; case let st as WStruct: return st.f.keys.count; case let m as WMap: return m.keys.count; default: throw fail("len() needs a list, text or map") } }
        case "str": return WFn(n) { a in show(arg(a, 0)) }
        case "int": return WFn(n) { a in
            let x = arg(a, 0)
            if let s = x as? String { guard let i = Int(s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "+", with: "")) else { throw fail("invalid number '\(s)'") }; return i }
            if let i = x as? Int { return i }
            if let d = x as? Double { guard d.isFinite else { throw fail("cannot convert to int") }; return Int(d.rounded(.towardZero)) }
            if let b = x as? Bool { return b ? 1 : 0 }
            throw fail("cannot convert to int") }
        case "num": return WFn(n) { a in
            let x = arg(a, 0)
            if x is Int || x is Double { return x }
            if let b = x as? Bool { return b ? 1 : 0 }
            let s = show(x).trimmingCharacters(in: .whitespaces)
            if s.isEmpty { return 0 }
            if let i = Int(s) { return i }
            guard let d = Double(s) else { throw fail("invalid number '\(show(x))'") }
            return d }
        case "input": return WFn(n) { a in out(show(arg(a, 0))); return readLine() ?? "" }
        case "abs": return WFn(n) { a in if let i = arg(a, 0) as? Int { return abs(i) }; return abs(try W.n(arg(a, 0), "abs")) }
        case "min", "max": return WFn(n) { a in
            var l = a; if l.count == 1, let w = l[0] as? WList { l = w.a }
            guard var best = l.first else { throw fail("\(n)() of nothing") }
            for x in l.dropFirst() { let c = try cmp(x, best, "<"); if (n == "min" && c < 0) || (n == "max" && c > 0) { best = x } }
            return best }
        case "type": return WFn(n) { a in
            switch arg(a, 0) {
            case nil: return "NoneType"; case is WList: return "list"; case is String: return "str"; case is Int: return "int"
            case let d as Double: return d == d.rounded(.towardZero) && d.isFinite ? "int" : "float"
            case is Bool: return "bool"; case is WFn: return "function"; case let s as WStruct: return s.type; default: return "dict" } }
        case "tuple": return WFn(n) { a in WList(try iter(arg(a, 0))) }
        case "attempt": return WFn(n) { a in do { return try call(arg(a, 0), []) } catch { return arg(a, 1) } }
        default: return WFn(n) { _ in nil }
        }
    }
    public static func setupStd() {
        func f1(_ n: String, _ f: @escaping (Double) -> Double) -> WFn { WFn(n) { a in f(try W.n(arg(a, 0), n)) } }
        std["math"] = map([("sqrt", f1("sqrt", sqrt)), ("floor", WFn("floor") { a in Int(floor(try W.n(arg(a, 0), "floor"))) }),
                           ("ceil", WFn("ceil") { a in Int(ceil(try W.n(arg(a, 0), "ceil"))) }), ("abs", f1("abs", fabs)),
                           ("round", WFn("round") { a in Int((try W.n(arg(a, 0), "round")).rounded()) }), ("sin", f1("sin", sin)), ("cos", f1("cos", cos)),
                           ("tan", f1("tan", tan)), ("log", f1("log", log)), ("pow", WFn("pow") { a in pow(try W.n(arg(a, 0), "pow"), try W.n(arg(a, 1), "pow")) }),
                           ("pi", Double.pi), ("e", M_E)])
        std["time"] = map([("time", WFn("time") { _ in Date().timeIntervalSince1970 }),
                           ("sleep", WFn("sleep") { a in Thread.sleep(forTimeInterval: try W.n(arg(a, 0), "sleep")); return nil })])
        std["random"] = map([("random", WFn("random") { _ in Double.random(in: 0..<1) }),
                             ("randint", WFn("randint") { a in Int.random(in: Int(try W.n(arg(a, 0), "randint"))...Int(try W.n(arg(a, 1), "randint"))) }),
                             ("choice", WFn("choice") { a in (arg(a, 0) as? WList)?.a.randomElement() ?? nil })])
        std["json"] = map([("dumps", WFn("dumps") { a in
            let data = try JSONSerialization.data(withJSONObject: plain(arg(a, 0)) ?? NSNull(), options: [.fragmentsAllowed])
            return String(data: data, encoding: .utf8) ?? "" }),
                           ("loads", WFn("loads") { a in wrap(try JSONSerialization.jsonObject(with: Data(show(arg(a, 0)).utf8), options: [.fragmentsAllowed])) })])
    }
    public static func plain(_ x: Any?) -> Any? {
        switch x {
        case let st as WStruct: return plain(st.f)
        case let m as WMap: var d: [String: Any] = [:]; for k in m.keys { d[k] = plain(m.d[k] ?? nil) ?? NSNull() }; return d
        case let l as WList: return l.a.map { plain($0) ?? NSNull() }
        default: return x
        }
    }
    public static func wrap(_ x: Any?) -> Any? {
        switch x {
        case is NSNull: return nil
        case let d as [String: Any]: let m = WMap(); for (k, v) in d.sorted(by: { $0.key < $1.key }) { m.set(k, wrap(v)) }; return m
        case let a as [Any]: return WList(a.map { wrap($0) })
        case let n as NSNumber: if CFGetTypeID(n) == CFBooleanGetTypeID() { return n.boolValue }; return n.doubleValue == n.doubleValue.rounded(.towardZero) ? n.intValue as Any? : n.doubleValue as Any?
        default: return x
        }
    }
    public static func run(_ f: () throws -> Void) {
        setupStd()
        do { try f() } catch { onFatal(errorText(error)) }
    }
}
