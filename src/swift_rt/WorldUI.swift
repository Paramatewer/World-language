// WorldUI.swift — use ui ของภาษา World บน SwiftUI (iOS / watchOS / macOS) + widget — สร้างโดย world.js ห้ามแก้เอง
import SwiftUI

public final class WNode { let tag: String; let props: WMap; let kids: [Any?]; init(_ t: String, _ p: WMap, _ k: [Any?]) { tag = t; props = p; kids = k } }

func flat(_ x: Any?) -> [Any?] {
    var out: [Any?] = []
    func go(_ v: Any?) {
        guard let v = v else { return }
        if let b = v as? Bool { _ = b; return }
        if let l = v as? WList { l.a.forEach(go); return }
        out.append(v is WNode ? v : W.show(v))
    }
    go(x)
    return out
}

public final class WUi: ObservableObject, WObject {
    public static let I = WUi()
    @Published var tick = 0
    var view: Any? = nil
    var widgetView: Any? = nil
    var title = "World"
    var stack = ["home"]
    var error: String? = nil
    var timers: [Int: Timer] = [:]
    var tid = 0

    public static func setup() {
        W.std["ui"] = I
        W.onFatal = { t in print(t); I.error = t; I.refresh() }
    }
    public func refresh() { DispatchQueue.main.async { self.tick += 1 } }
    public func run(_ f: Any?, _ a: [Any?] = []) {
        guard let f = f else { return }
        do { _ = try W.call(f, a) } catch { W.onFatal(W.errorText(error)) }
        refresh()
    }
    func props(_ a: [Any?], _ i: Int) -> WMap { (i < a.count ? a[i] as? WMap : nil).flatMap { $0 is WStruct ? nil : $0 } ?? WMap() }
    func arg(_ a: [Any?], _ i: Int) -> Any? { i < a.count ? a[i] : nil }
    func with(_ m: WMap, _ extra: [String: Any?]) -> WMap { let r = WMap(); for k in m.keys { r.set(k, m.d[k] ?? nil) }; for (k, v) in extra { r.set(k, v) }; return r }

    public func attr(_ n: String) throws -> Any? {
        if n == "screen" { return stack.last }
        return WFn(n) { a in try self.call(n, a) }
    }
    public func call(_ n: String, _ a: [Any?]) throws -> Any? {
        switch n {
        case "app":
            var t = arg(a, 0), v = arg(a, 1)
            if t is WFn { v = t; t = nil }
            if let t = t { title = W.show(t) }
            view = v; refresh(); return nil
        case "widget": widgetView = arg(a, 0); return nil // ui.widget(() => [...]) : หน้าตาของ widget
        case "refresh": refresh(); return nil
        case "title": title = W.show(arg(a, 0)); refresh(); return nil
        case "go": stack.append(W.show(arg(a, 0))); refresh(); return nil
        case "back": if stack.count > 1 { stack.removeLast() }; refresh(); return nil
        case "home": stack = [arg(a, 0).map { W.show($0) } ?? "home"]; refresh(); return nil
        case "text", "h1", "h2", "h3", "p": return WNode(n == "text" ? "span" : n, props(a, 1), [arg(a, 0)])
        case "col", "row", "card": return WNode(n, props(a, 1), flat(arg(a, 0)))
        case "list":
            let items = (arg(a, 0) as? WList)?.a ?? []
            return WNode("col", props(a, 2), flat(WList(try items.enumerated().map { try W.call(arg(a, 1), [$0.element, $0.offset]) })))
        case "space": let m = WMap(); m.set("n", arg(a, 0)); return WNode("space", m, [])
        case "line": return WNode("hr", WMap(), [])
        case "button": return WNode("button", with(props(a, 2), ["$on": arg(a, 1)]), [arg(a, 0)])
        case "input", "area":
            let ph = arg(a, 2)
            return WNode(n, with((ph as? WMap) ?? props(a, 3), ["value": arg(a, 0).map { W.show($0) } ?? "", "$on": arg(a, 1), "placeholder": ph as? String]), [])
        case "check":
            let lb = arg(a, 2)
            return WNode("check", with((lb as? WMap) ?? props(a, 3), ["checked": W.t(arg(a, 0)), "$on": arg(a, 1), "label": lb as? String]), [])
        case "select":
            return WNode("select", with(props(a, 3), ["options": arg(a, 0), "value": W.show(arg(a, 1)), "$on": arg(a, 2)]), [])
        case "image": return WNode("img", with(props(a, 1), ["src": W.show(arg(a, 0))]), [])
        case "link": return WNode("a", with(props(a, 2), ["href": W.show(arg(a, 1))]), [arg(a, 0)])
        case "every", "after":
            let secs = (try? W.num(arg(a, 0))) ?? 1, f = arg(a, 1)
            tid += 1; let id = tid
            let t = Timer.scheduledTimer(withTimeInterval: secs, repeats: n == "every") { [weak self] _ in self?.run(f) }
            timers[id] = t; return id
        case "stop": if let id = arg(a, 0) as? Int { timers[id]?.invalidate(); timers[id] = nil }; return nil
        case "load":
            guard let s = UserDefaults.standard.string(forKey: "world:" + W.show(arg(a, 0))), let d = s.data(using: .utf8),
                  let j = try? JSONSerialization.jsonObject(with: d, options: [.fragmentsAllowed]) else { return arg(a, 1) }
            return W.wrap(j)
        case "save":
            let v = arg(a, 1)
            if let d = try? JSONSerialization.data(withJSONObject: W.plain(v) ?? NSNull(), options: [.fragmentsAllowed]) {
                UserDefaults.standard.set(String(data: d, encoding: .utf8), forKey: "world:" + W.show(arg(a, 0)))
            }
            return v
        default: throw WError(message: "ui has no function '\(n)'")
        }
    }

    /// ต้นไม้ของหน้าจอปัจจุบัน
    func nodes(_ v: Any?) -> [Any?] {
        do { return flat(try W.call(v, [])) } catch { error = W.errorText(error); return [] }
    }
}

// ---------- วาด WNode เป็น SwiftUI
func color(_ v: Any?) -> Color? {
    guard let v = v else { return nil }
    let s = W.show(v).lowercased().trimmingCharacters(in: .whitespaces)
    if s.hasPrefix("var(--muted") { return .secondary }
    if s.hasPrefix("var(--accent") { return .accentColor }
    let named: [String: Color] = ["red": .red, "green": .green, "blue": .blue, "orange": .orange, "purple": .purple, "pink": .pink,
                                  "yellow": .yellow, "gray": .gray, "grey": .gray, "black": .black, "white": .white, "teal": .teal]
    if let c = named[s] { return c }
    if s.hasPrefix("#") {
        var h = String(s.dropFirst())
        if h.count == 3 { h = h.map { "\($0)\($0)" }.joined() }
        if let n = UInt64(h, radix: 16), h.count == 6 { return Color(red: Double((n >> 16) & 255) / 255, green: Double((n >> 8) & 255) / 255, blue: Double(n & 255) / 255) }
    }
    return nil
}
func num(_ v: Any?) -> CGFloat? { (try? W.num(v)).map { CGFloat($0) } }
func text(_ n: WNode) -> String { n.kids.map { k in (k as? WNode).map(text) ?? W.show(k) }.joined() }

struct NodeView: View {
    let node: Any?
    @ObservedObject var ui = WUi.I

    var body: some View { render(node).id(ui.tick) }

    func styled(_ t: Text, _ p: WMap, _ font: Font) -> some View {
        var t = t.font(num(p.d["size"] ?? nil).map { Font.system(size: $0) } ?? font)
        if W.t(p.d["bold"] ?? nil) { t = t.bold() }
        if W.t(p.d["italic"] ?? nil) { t = t.italic() }
        return t.foregroundColor(color(p.d["color"] ?? nil))
    }
    func box<V: View>(_ v: V, _ p: WMap) -> some View {
        v.padding(num(p.d["pad"] ?? nil) ?? 0)
            .background(color(p.d["bg"] ?? nil) ?? Color.clear)
            .cornerRadius(num(p.d["radius"] ?? nil) ?? 0)
            .frame(width: num(p.d["width"] ?? nil), height: num(p.d["height"] ?? nil))
    }
    func kids(_ n: WNode) -> some View { ForEach(Array(n.kids.enumerated()), id: \.offset) { NodeView(node: $0.element) } }

    @ViewBuilder func render(_ x: Any?) -> some View {
        if let n = x as? WNode {
            let p = n.props
            switch n.tag {
            case "span", "p": box(styled(Text(text(n)), p, .body), p)
            case "h1": box(styled(Text(text(n)), p, .title.bold()), p)
            case "h2": box(styled(Text(text(n)), p, .title2.bold()), p)
            case "h3": box(styled(Text(text(n)), p, .headline), p)
            case "row": box(HStack(spacing: num(p.d["gap"] ?? nil) ?? 10) { kids(n) }, p)
            case "card": box(VStack(alignment: .leading, spacing: num(p.d["gap"] ?? nil) ?? 10) { kids(n) }.padding(12).background(RoundedRectangle(cornerRadius: 12).stroke(Color.gray.opacity(0.3))), p)
            case "space": if let h = num(p.d["n"] ?? nil) { Spacer().frame(height: h) } else { Spacer() }
            case "hr": Divider()
            case "button":
                Button(text(n)) { WUi.I.run(p.d["$on"] ?? nil) }
            case "input", "area":
                TextField(W.show(p.d["placeholder"] ?? "") , text: Binding(
                    get: { W.show(p.d["value"] ?? "") },
                    set: { v in WUi.I.run(p.d["$on"] ?? nil, [v]) }))
                    .onSubmit { WUi.I.run(p.d["enter"] ?? nil) }
            case "check":
                Toggle(isOn: Binding(get: { W.t(p.d["checked"] ?? nil) }, set: { v in WUi.I.run(p.d["$on"] ?? nil, [v]) })) {
                    Text(W.show(p.d["label"] ?? ""))
                }
            case "select":
                let opts = ((p.d["options"] ?? nil) as? WList)?.a.map { W.show($0) } ?? []
                Picker("", selection: Binding(get: { W.show(p.d["value"] ?? "") }, set: { v in WUi.I.run(p.d["$on"] ?? nil, [v]) })) {
                    ForEach(opts, id: \.self) { Text($0).tag($0) }
                }
            case "img":
                AsyncImage(url: URL(string: W.show(p.d["src"] ?? ""))) { $0.resizable().scaledToFit() } placeholder: { ProgressView() }
                    .frame(height: num(p.d["height"] ?? nil))
            case "a":
                if let u = URL(string: W.show(p.d["href"] ?? "")) { Link(text(n), destination: u) }
            default: box(VStack(alignment: .leading, spacing: num(p.d["gap"] ?? nil) ?? 10) { kids(n) }, p)
            }
        } else {
            Text(W.show(x))
        }
    }
}

/// หน้าจอหลักของแอป: ใส่ใน App ของ Xcode ได้เลย  WindowGroup { WorldRootView() }
public struct WorldRootView: View {
    @ObservedObject var ui = WUi.I
    public init() {}
    public var body: some View {
        ZStack(alignment: .bottom) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if ui.stack.count > 1 { Button("‹ Back") { _ = try? ui.call("back", []) } }
                    ForEach(Array(ui.nodes(ui.view).enumerated()), id: \.offset) { NodeView(node: $0.element) }
                }.padding()
            }
            if let e = ui.error { Text(e).font(.system(size: 11, design: .monospaced)).foregroundColor(.white).padding(8).background(Color.red.opacity(0.85)).onTapGesture { ui.error = nil } }
        }
    }
}

/// หน้าตาของ widget (WidgetKit): ใช้ใน WorldWidget.swift
public struct WorldWidgetView: View {
    public init() {}
    public var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(WUi.I.nodes(WUi.I.widgetView ?? WUi.I.view).enumerated()), id: \.offset) { NodeView(node: $0.element) }
        }
    }
}
