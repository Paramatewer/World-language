// world_ui.dart — use ui ของภาษา World บน Flutter (สร้างโดย world.js: ห้ามแก้ไฟล์นี้เอง)
// ignore_for_file: non_constant_identifier_names, deprecated_member_use, unintended_html_in_doc_comment
import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import 'world_rt.dart';

/// element ที่ view() ของ World สร้าง
class WNode {
  final String tag;
  final Map props;
  final List kids;
  WNode(this.tag, this.props, this.kids);
}

List _flat(dynamic k) {
  final out = [];
  void go(dynamic x) {
    if (x == null || x == false || x == true) return;
    if (x is List) {
      x.forEach(go);
      return;
    }
    out.add(x is WNode ? x : W.show(x));
  }

  go(k);
  return out;
}

Map _props(List a, int i) => a.length > i && a[i] is Map && a[i] is! WStruct ? a[i] as Map : const {};
dynamic _arg(List a, int i) => a.length > i ? a[i] : null;
Map _merge(Map base, Map extra) => {...base, ...extra};

class WUi extends WObject {
  static SharedPreferences? _prefs;
  static final WUi I = WUi();
  static String title = 'World';
  static dynamic view;
  static bool started = false;
  static final List<String> console = [];
  static String? error;
  static _WRootState? _root;
  static final Map<int, Timer> _timers = {};
  /// หลายหน้า: ui.go("detail") / ui.back() / ui.screen
  static final List<String> stack = ['home'];
  static int _tid = 0;

  static Future<void> init() async {
    try {
      _prefs = await SharedPreferences.getInstance();
    } catch (_) {
      _prefs = null; // บางเครื่องไม่มีที่เก็บ: load/save จะไม่จำข้อมูล
    }
    W.std['ui'] = I;
    final prev = W.out;
    W.out = (s) {
      prev(s);
      console.add(s);
      refresh();
    };
    W.onFatal = (t) {
      debugPrint(t);
      error = t;
      if (!started) _start();
      refresh();
    };
  }

  /// โปรแกรมจบแล้วแต่ไม่ได้เรียก ui.app -> แสดงผลของ say() เป็นหน้าจอ
  static void finish() {
    if (!started) _start();
  }

  /// ทดสอบ (flutter test) เปลี่ยนตัวนี้ได้
  static void Function(Widget app) runner = runApp;
  static void _start() {
    started = true;
    runner(const WRoot());
  }

  static void refresh() {
    final r = _root;
    if (r != null && r.mounted) r.redraw();
  }

  /// เรียกฟังก์ชันของ World แล้ววาดใหม่ (async ก็วาดอีกรอบตอนเสร็จ)
  static void run(dynamic f, [List args = const []]) {
    if (f == null) return;
    try {
      final r = W.call(f, args);
      refresh();
      if (r is Future) {
        r.then((_) => refresh(), onError: (Object e, StackTrace st) {
          W.fatal(e, st);
          refresh();
        });
      }
    } catch (e, st) {
      W.fatal(e, st);
      refresh();
    }
  }

  static WNode node(String tag, Map props, dynamic kids) => WNode(tag, props, _flat(kids));

  /// รูปจากเน็ต หรือไฟล์ในเครื่อง (รูปจากกล้อง) — world_device.dart เปลี่ยนตัวนี้ให้เปิดไฟล์ในเครื่องได้
  static Widget Function(String src) imageFor = (src) => Image.network(src, fit: BoxFit.cover);

  @override
  dynamic get(String n) => n == 'screen' ? stack.last : n == 'screens' ? [...stack] : WFn(n, ([a0 = $U, a1 = $U, a2 = $U, a3 = $U]) {
        final a = [a0, a1, a2, a3];
        return call(n, a.take(W.argc(a)).toList());
      });

  @override
  dynamic call(String n, List a) {
    switch (n) {
      case 'app':
        var t = _arg(a, 0), v = _arg(a, 1);
        if (t is WFn || t is Function) {
          v = t;
          t = null;
        }
        if (t != null) title = W.show(t);
        view = v;
        if (!started) {
          _start();
        } else {
          refresh();
        }
        return null;
      case 'refresh':
        refresh();
        return null;
      case 'go':
        stack.add(W.show(_arg(a, 0)));
        refresh();
        return null;
      case 'back':
        if (stack.length > 1) stack.removeLast();
        refresh();
        return null;
      case 'home':
        stack
          ..clear()
          ..add(_arg(a, 0) == null ? 'home' : W.show(_arg(a, 0)));
        refresh();
        return null;
      case 'image':
        return node('img', _merge(_props(a, 1), {'src': W.show(_arg(a, 0))}), const []);
      case 'title':
        title = W.show(_arg(a, 0));
        refresh();
        return null;
      case 'el':
        final p = _arg(a, 1);
        return p is Map ? node(W.show(a[0]), p, _arg(a, 2)) : node(W.show(a[0]), const {}, p);
      case 'text':
      case 'h1':
      case 'h2':
      case 'h3':
      case 'p':
        return node(n == 'text' ? 'span' : n, _props(a, 1), [_arg(a, 0)]);
      case 'col':
      case 'row':
      case 'card':
      case 'list':
        if (n == 'list') {
          final items = (_arg(a, 0) as List?) ?? [];
          final f = _arg(a, 1);
          final kids = [for (var i = 0; i < items.length; i++) W.call(f, [items[i], i])];
          return node('col', _props(a, 2), kids);
        }
        return node(n, _props(a, 1), _arg(a, 0));
      case 'space':
        return node('space', {'n': _arg(a, 0)}, const []);
      case 'line':
        return node('hr', const {}, const []);
      case 'button':
        return node('button', _merge(_props(a, 2), {'\$on': _arg(a, 1)}), [_arg(a, 0)]);
      case 'input':
      case 'area':
        final ph = _arg(a, 2);
        final pr = ph is Map ? ph : _props(a, 3);
        return node(n, _merge(pr, {'value': _arg(a, 0) == null ? '' : W.show(_arg(a, 0)), '\$on': _arg(a, 1), 'placeholder': ph is String ? ph : null}), const []);
      case 'check':
        final lb = _arg(a, 2);
        return node('check', _merge(lb is Map ? lb : _props(a, 3), {'checked': W.t(_arg(a, 0)), '\$on': _arg(a, 1), 'label': lb is String ? lb : null}), const []);
      case 'select':
        return node('select', _merge(_props(a, 3), {'options': (_arg(a, 0) as List?)?.map((x) => W.show(x)).toList() ?? [], 'value': W.show(_arg(a, 1)), '\$on': _arg(a, 2)}), const []);
      case 'link':
        return node('a', _merge(_props(a, 2), {'href': W.show(_arg(a, 1))}), [_arg(a, 0)]);
      case 'every':
      case 'after':
        final ms = (((_arg(a, 0) as num?) ?? 1) * 1000).round();
        final f = _arg(a, 1);
        final id = ++_tid;
        _timers[id] = n == 'every'
            ? Timer.periodic(Duration(milliseconds: ms), (_) => run(f))
            : Timer(Duration(milliseconds: ms), () => run(f));
        return id;
      case 'stop':
        _timers.remove(_arg(a, 0))?.cancel();
        return null;
      case 'load':
        final s = _prefs?.getString('world:${W.show(_arg(a, 0))}');
        if (s == null) return _arg(a, 1);
        try {
          return _fix(jsonDecode(s));
        } catch (_) {
          return _arg(a, 1);
        }
      case 'save':
        final v = _arg(a, 1);
        _prefs?.setString('world:${W.show(_arg(a, 0))}', jsonEncode(_plain(v)));
        return v;
      default:
        throw WError("ui has no function '$n'");
    }
  }

  static dynamic _plain(dynamic x) {
    if (x is WStruct) return x.f.map((k, v) => MapEntry(k, _plain(v)));
    if (x is Map) return x.map((k, v) => MapEntry(W.key(k), _plain(v)));
    if (x is List) return x.map(_plain).toList();
    return x;
  }

  // json -> ค่าของ World (map ต้องเป็น Map<String, dynamic> ที่แก้ไขได้)
  static dynamic _fix(dynamic x) {
    if (x is Map) return <String, dynamic>{for (final e in x.entries) e.key.toString(): _fix(e.value)};
    if (x is List) return <dynamic>[for (final v in x) _fix(v)];
    return x;
  }
}

// ======================================================================
// วาดเป็น widget ของ Flutter
// ======================================================================
class WRoot extends StatefulWidget {
  const WRoot({super.key});
  @override
  State<WRoot> createState() => _WRootState();
}

class _WRootState extends State<WRoot> {
  bool _pending = false;
  @override
  void initState() {
    super.initState();
    WUi._root = this;
  }

  void redraw() {
    if (_pending) return;
    _pending = true;
    scheduleMicrotask(() {
      _pending = false;
      if (mounted) setState(() {});
    });
  }

  @override
  Widget build(BuildContext context) {
    const seed = Color(0xFF2563EB);
    return MaterialApp(
      title: WUi.title,
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: seed, brightness: Brightness.light, useMaterial3: true),
      darkTheme: ThemeData(colorSchemeSeed: seed, brightness: Brightness.dark, useMaterial3: true),
      home: Builder(builder: (ctx) => _screen(ctx)),
    );
  }

  Widget _screen(BuildContext ctx) {
    List kids;
    try {
      kids = WUi.view == null ? WUi.console.map((s) => WNode('mono', const {}, [s])).toList() : _flat(W.call(WUi.view, []));
    } catch (e, st) {
      WUi.error = W.errorText(e, st);
      debugPrint(WUi.error);
      kids = [];
    }
    final body = ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
      children: [for (var i = 0; i < kids.length; i++) ...[if (i > 0) const SizedBox(height: 12), _R(ctx, 'r$i').build(kids[i])]],
    );
    final canBack = WUi.stack.length > 1;
    final scaffold = Scaffold(
      appBar: WUi.view == null
          ? AppBar(title: Text(WUi.title))
          : (canBack ? AppBar(leading: BackButton(onPressed: () => WUi.I.call('back', const [])), title: Text(WUi.title)) : null),
      body: SafeArea(
        child: Stack(children: [
          body,
          if (WUi.error != null)
            Positioned(
              left: 12, right: 12, bottom: 12,
              child: GestureDetector(
                onTap: () => setState(() => WUi.error = null),
                child: Container(
                  padding: const EdgeInsets.all(14),
                  constraints: const BoxConstraints(maxHeight: 320),
                  decoration: BoxDecoration(color: const Color(0xFF2A0D0D), borderRadius: BorderRadius.circular(10)),
                  child: SingleChildScrollView(child: Text('${WUi.error}\n\n(tap to close)', style: const TextStyle(color: Color(0xFFFFD7D7), fontFamily: 'monospace', fontSize: 12))),
                ),
              ),
            ),
        ]),
      ),
    );
    // ปุ่ม back ของ Android / ปัดย้อนของ iOS = ui.back()
    return PopScope(
      canPop: !canBack,
      onPopInvoked: (didPop) {
        if (!didPop && canBack) WUi.I.call('back', const []);
      },
      child: scaffold,
    );
  }
}

/// แปลง WNode -> Widget  (path = ตำแหน่งใน tree ใช้เป็น key ให้ช่องพิมพ์ไม่หลุดโฟกัส)
class _R {
  final BuildContext ctx;
  final String path;
  _R(this.ctx, this.path);

  ThemeData get th => Theme.of(ctx);

  Color? color(dynamic v) {
    if (v == null) return null;
    final s = W.show(v).trim().toLowerCase();
    if (s.startsWith('var(--muted')) return th.colorScheme.onSurfaceVariant;
    if (s.startsWith('var(--accent')) return th.colorScheme.primary;
    if (s.startsWith('var(--line')) return th.dividerColor;
    if (s.startsWith('var(--card')) return th.cardColor;
    if (s.startsWith('var(--bg')) return th.colorScheme.surface;
    if (s.startsWith('var(--fg')) return th.colorScheme.onSurface;
    if (s.startsWith('#')) {
      var h = s.substring(1);
      if (h.length == 3) h = h.split('').map((c) => '$c$c').join();
      if (h.length == 6) h = 'ff$h';
      final n = int.tryParse(h, radix: 16);
      return n == null ? null : Color(n);
    }
    const named = {
      'red': Colors.red, 'green': Colors.green, 'blue': Colors.blue, 'orange': Colors.orange, 'purple': Colors.purple,
      'pink': Colors.pink, 'yellow': Colors.yellow, 'teal': Colors.teal, 'gray': Colors.grey, 'grey': Colors.grey,
      'black': Colors.black, 'white': Colors.white, 'brown': Colors.brown, 'transparent': Colors.transparent,
    };
    return named[s];
  }

  double? _d(dynamic v) => v is num ? v.toDouble() : (v is String ? double.tryParse(v.replaceAll('px', '')) : null);

  TextStyle? textStyle(Map p, TextStyle? base) {
    var st = base ?? const TextStyle();
    final c = color(p['color']);
    if (c != null) st = st.copyWith(color: c);
    final sz = _d(p['size']);
    if (sz != null) st = st.copyWith(fontSize: sz);
    if (p['bold'] != null) st = st.copyWith(fontWeight: W.t(p['bold']) ? FontWeight.w700 : FontWeight.w400);
    if (W.t(p['italic'])) st = st.copyWith(fontStyle: FontStyle.italic);
    return st;
  }

  TextAlign? align(Map p) {
    switch (W.show(p['align'])) {
      case 'center': return TextAlign.center;
      case 'right': case 'end': return TextAlign.right;
      case 'left': case 'start': return TextAlign.left;
      default: return null;
    }
  }

  /// pad / bg / radius / border / width / height
  Widget box(Widget w, Map p) {
    final pad = _d(p['pad']);
    final bg = color(p['bg']);
    final r = _d(p['radius']);
    final b = p['border'];
    if (pad != null || bg != null || r != null || b != null) {
      w = Container(
        padding: pad == null ? null : EdgeInsets.all(pad),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: r == null ? null : BorderRadius.circular(r),
          border: b == null || b == false ? null : Border.all(color: th.dividerColor),
        ),
        child: w,
      );
    }
    final wd = _d(p['width']), ht = _d(p['height']);
    if (wd != null || ht != null) w = SizedBox(width: wd, height: ht, child: w);
    final m = _d(p['margin']);
    if (m != null) w = Padding(padding: EdgeInsets.all(m), child: w);
    return w;
  }

  Widget text(String s, Map p, TextStyle? base) => Text(s, style: textStyle(p, base), textAlign: align(p));

  String kidsText(WNode n) => n.kids.map((k) => k is WNode ? kidsText(k) : W.show(k)).join();

  static List<Widget> gaps(List<Widget> ws, double g, bool row) =>
      [for (var i = 0; i < ws.length; i++) ...[if (i > 0) SizedBox(width: row ? g : null, height: row ? null : g), ws[i]]];

  List<Widget> kids(WNode n, {bool inRow = false}) =>
      [for (var i = 0; i < n.kids.length; i++) _R(ctx, '$path.$i').build(n.kids[i], inRow: inRow)];

  Widget build(dynamic x, {bool inRow = false}) {
    if (x is! WNode) return Text(W.show(x), style: th.textTheme.bodyLarge);
    final p = x.props;
    Widget w;
    switch (x.tag) {
      case 'mono':
        w = SelectableText(kidsText(x), style: const TextStyle(fontFamily: 'monospace', fontSize: 14));
        break;
      case 'span':
        w = text(kidsText(x), p, th.textTheme.bodyLarge);
        break;
      case 'p':
        w = text(kidsText(x), p, th.textTheme.bodyLarge);
        break;
      case 'h1':
        w = text(kidsText(x), p, th.textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w700));
        break;
      case 'h2':
        w = text(kidsText(x), p, th.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700));
        break;
      case 'h3':
        w = text(kidsText(x), p, th.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600));
        break;
      case 'row':
        final ks = kids(x, inRow: true);
        final gap = _d(p['gap']) ?? 10;
        final grow = x.kids.any((k) => k is WNode && W.t(k.props['grow']));
        w = grow
            ? Row(crossAxisAlignment: CrossAxisAlignment.center, children: gaps(ks, gap, true))
            : Wrap(spacing: gap, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: ks);
        break;
      case 'card':
        w = Card(
          margin: EdgeInsets.zero,
          child: Padding(padding: EdgeInsets.all(_d(p['pad']) ?? 16), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: gaps(kids(x), _d(p['gap']) ?? 10, false))),
        );
        return _grow(w, p, inRow);
      case 'col':
      case 'div':
        w = Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: gaps(kids(x), _d(p['gap']) ?? 10, false));
        break;
      case 'space':
        final n = _d(p['n']);
        return n == null ? (inRow ? const Spacer() : const SizedBox(height: 16)) : SizedBox(width: inRow ? n : null, height: inRow ? null : n);
      case 'hr':
        return const Divider(height: 1);
      case 'button':
        final label = Text(kidsText(x), style: textStyle(p, null));
        final on = W.t(p['disabled']) ? null : () => WUi.run(p[r'$on']);
        w = W.show(p['class']).contains('ghost') ? OutlinedButton(onPressed: on, child: label) : FilledButton(onPressed: on, child: label);
        break;
      case 'input':
      case 'area':
        w = _WField(key: ValueKey('$path:${x.tag}'), props: p, multi: x.tag == 'area');
        break;
      case 'check':
        final lb = p['label'];
        w = InkWell(
          onTap: () => WUi.run(p[r'$on'], [!W.t(p['checked'])]),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Checkbox(value: W.t(p['checked']), onChanged: (v) => WUi.run(p[r'$on'], [v ?? false])),
            if (lb != null) Text(W.show(lb), style: th.textTheme.bodyLarge),
          ]),
        );
        break;
      case 'select':
        final opts = (p['options'] as List).cast<String>();
        final v = W.show(p['value']);
        w = DropdownButtonFormField<String>(
          key: ValueKey('$path:sel:$v'),
          value: opts.contains(v) ? v : null,
          isExpanded: true,
          decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true),
          items: [for (final o in opts) DropdownMenuItem(value: o, child: Text(o))],
          onChanged: (nv) => WUi.run(p[r'$on'], [nv]),
        );
        break;
      case 'img':
        final src = W.show(p['src']);
        w = ClipRRect(borderRadius: BorderRadius.circular(_d(p['radius']) ?? 8), child: WUi.imageFor(src));
        return _grow(box(w, {...p, 'radius': null}), p, inRow);
      case 'a':
        w = Align(
          alignment: Alignment.centerLeft,
          child: TextButton(
            onPressed: () => launchUrl(Uri.parse(W.show(p['href'])), mode: LaunchMode.externalApplication),
            child: Text(kidsText(x), style: textStyle(p, null)),
          ),
        );
        break;
      default:
        w = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: kids(x));
    }
    return _grow(box(w, p), p, inRow);
  }

  Widget _grow(Widget w, Map p, bool inRow) {
    if (!inRow || p['grow'] == null || !W.t(p['grow'])) return w;
    final g = p['grow'];
    return Expanded(flex: g is int ? g : 1, child: w);
  }
}

/// ช่องพิมพ์: เก็บ controller ไว้ข้าม build จึงไม่หลุดโฟกัส/ตำแหน่งเคอร์เซอร์
class _WField extends StatefulWidget {
  final Map props;
  final bool multi;
  const _WField({super.key, required this.props, required this.multi});
  @override
  State<_WField> createState() => _WFieldState();
}

class _WFieldState extends State<_WField> {
  late final TextEditingController c = TextEditingController(text: W.show(widget.props['value']));

  @override
  void didUpdateWidget(covariant _WField old) {
    super.didUpdateWidget(old);
    final v = W.show(widget.props['value']);
    if (c.text != v) c.value = TextEditingValue(text: v, selection: TextSelection.collapsed(offset: v.length));
  }

  @override
  void dispose() {
    c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.props;
    final ph = p['placeholder'];
    final type = W.show(p['type']);
    return TextField(
      controller: c,
      minLines: widget.multi ? 3 : 1,
      maxLines: widget.multi ? null : 1,
      obscureText: type == 'password',
      keyboardType: type == 'number' ? TextInputType.number : (type == 'email' ? TextInputType.emailAddress : null),
      decoration: InputDecoration(hintText: ph == null ? null : W.show(ph), border: const OutlineInputBorder(), isDense: true),
      onChanged: (v) => WUi.run(p[r'$on'], [v]),
      onSubmitted: p['enter'] == null ? null : (_) => WUi.run(p['enter']),
    );
  }
}
