// world_game.dart — use game: เกม 2D บน Flutter (สร้างโดย world.js: ห้ามแก้ไฟล์นี้เอง)
//   game.start(360, 640, dt => { game.clear("#000")  game.circle(x, y, 10, "red") })
// ignore_for_file: deprecated_member_use
import 'dart:async';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'world_rt.dart';
import 'world_ui.dart';

class WGame extends WObject {
  static final WGame I = WGame();
  static void init() => W.std['game'] = I;

  double w = 360, h = 640, t = 0;
  dynamic update;
  bool running = false;
  final List<List<dynamic>> cmds = [];
  final Set<String> keys = {};
  double tx = 0, ty = 0;
  bool down = false;
  final Map<String, ui.Image?> images = {};

  static Color col(dynamic v, [Color d = Colors.white]) {
    if (v == null) return d;
    var s = W.show(v).trim().toLowerCase();
    const named = {
      'red': 0xFFF44336, 'green': 0xFF4CAF50, 'blue': 0xFF2196F3, 'yellow': 0xFFFFEB3B, 'orange': 0xFFFF9800, 'purple': 0xFF9C27B0,
      'pink': 0xFFE91E63, 'white': 0xFFFFFFFF, 'black': 0xFF000000, 'gray': 0xFF9E9E9E, 'grey': 0xFF9E9E9E, 'cyan': 0xFF00BCD4, 'brown': 0xFF795548,
    };
    if (named.containsKey(s)) return Color(named[s]!);
    if (s.startsWith('#')) {
      s = s.substring(1);
      if (s.length == 3) s = s.split('').map((c) => '$c$c').join();
      if (s.length == 6) s = 'ff$s';
      return Color(int.tryParse(s, radix: 16) ?? 0xFFFFFFFF);
    }
    return d;
  }

  void _load(String src) {
    if (images.containsKey(src)) return;
    images[src] = null;
    final ImageProvider p = NetworkImage(src);
    p.resolve(ImageConfiguration.empty).addListener(ImageStreamListener((info, _) => images[src] = info.image));
  }

  @override
  dynamic get(String n) {
    switch (n) {
      case 'width':
        return w;
      case 'height':
        return h;
      default:
        return WFn(n, ([a0 = $U, a1 = $U, a2 = $U, a3 = $U, a4 = $U, a5 = $U, a6 = $U]) {
          final a = [a0, a1, a2, a3, a4, a5, a6];
          return call(n, a.take(W.argc(a)).toList());
        });
    }
  }

  @override
  dynamic call(String n, List a) {
    double d(int i, [double def = 0]) => a.length > i && a[i] is num ? (a[i] as num).toDouble() : def;
    dynamic arg(int i) => a.length > i ? a[i] : null;
    switch (n) {
      case 'start':
        w = d(0, 360);
        h = d(1, 640);
        update = arg(2);
        running = true;
        WUi.runner(const _GameRoot());
        WUi.started = true;
        return null;
      case 'stop':
        running = false;
        return null;
      case 'clear':
        cmds.add(['clear', col(arg(0), Colors.black)]);
        return null;
      case 'rect':
        cmds.add(['rect', d(0), d(1), d(2), d(3), col(arg(4))]);
        return null;
      case 'circle':
        cmds.add(['circle', d(0), d(1), d(2), col(arg(3))]);
        return null;
      case 'line':
        cmds.add(['line', d(0), d(1), d(2), d(3), col(arg(4)), d(5, 2)]);
        return null;
      case 'text':
        cmds.add(['text', W.show(arg(0)), d(1), d(2), d(3, 20), col(arg(4))]);
        return null;
      case 'image':
        final src = W.show(arg(0));
        _load(src);
        cmds.add(['image', src, d(1), d(2), d(3, 32), d(4, 32)]);
        return null;
      case 'key':
        return keys.contains(W.show(arg(0)).toLowerCase());
      case 'touch':
        return <String, dynamic>{'x': tx, 'y': ty, 'down': down};
      case 'time':
        return t;
      case 'random':
        return (DateTime.now().microsecondsSinceEpoch % 1000003) / 1000003;
      default:
        throw WError("game has no function '$n'");
    }
  }
}

class _GameRoot extends StatelessWidget {
  const _GameRoot();
  @override
  Widget build(BuildContext context) => MaterialApp(
        title: WUi.title,
        debugShowCheckedModeBanner: false,
        home: const Scaffold(backgroundColor: Colors.black, body: SafeArea(child: _GameView())),
      );
}

class _GameView extends StatefulWidget {
  const _GameView();
  @override
  State<_GameView> createState() => _GameViewState();
}

class _GameViewState extends State<_GameView> with SingleTickerProviderStateMixin {
  late final Ticker _ticker;
  Duration _last = Duration.zero;
  final FocusNode _focus = FocusNode();
  List<List<dynamic>> _frame = [];
  double _scale = 1, _ox = 0, _oy = 0;

  static String _keyName(LogicalKeyboardKey k) {
    if (k == LogicalKeyboardKey.arrowLeft) return 'left';
    if (k == LogicalKeyboardKey.arrowRight) return 'right';
    if (k == LogicalKeyboardKey.arrowUp) return 'up';
    if (k == LogicalKeyboardKey.arrowDown) return 'down';
    if (k == LogicalKeyboardKey.space) return 'space';
    if (k == LogicalKeyboardKey.enter) return 'enter';
    if (k == LogicalKeyboardKey.escape) return 'escape';
    return k.keyLabel.toLowerCase();
  }

  @override
  void initState() {
    super.initState();
    _ticker = createTicker((elapsed) {
      final g = WGame.I;
      final dt = _last == Duration.zero ? 1 / 60 : (elapsed - _last).inMicroseconds / 1e6;
      _last = elapsed;
      if (!g.running) return;
      g.t += dt;
      g.cmds.clear();
      try {
        final r = W.call(g.update, [dt]);
        if (r is Future) r.catchError((Object e, StackTrace st) => W.fatal(e, st));
      } catch (e, st) {
        g.running = false;
        W.fatal(e, st);
      }
      setState(() => _frame = List.of(g.cmds));
    })
      ..start();
  }

  @override
  void dispose() {
    _ticker.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _touch(Offset p, bool down) {
    final g = WGame.I;
    g.tx = (p.dx - _ox) / _scale;
    g.ty = (p.dy - _oy) / _scale;
    g.down = down;
  }

  @override
  Widget build(BuildContext context) {
    final g = WGame.I;
    return KeyboardListener(
      focusNode: _focus,
      autofocus: true,
      onKeyEvent: (e) {
        final k = _keyName(e.logicalKey);
        if (e is KeyDownEvent) g.keys.add(k);
        if (e is KeyUpEvent) g.keys.remove(k);
      },
      child: LayoutBuilder(builder: (ctx, c) {
        _scale = (c.maxWidth / g.w) < (c.maxHeight / g.h) ? c.maxWidth / g.w : c.maxHeight / g.h;
        _ox = (c.maxWidth - g.w * _scale) / 2;
        _oy = (c.maxHeight - g.h * _scale) / 2;
        return Listener(
          onPointerDown: (e) => _touch(e.localPosition, true),
          onPointerMove: (e) => _touch(e.localPosition, true),
          onPointerUp: (e) => _touch(e.localPosition, false),
          child: Stack(children: [
            CustomPaint(size: Size(c.maxWidth, c.maxHeight), painter: _Painter(_frame, _scale, _ox, _oy, g.w, g.h)),
            if (WUi.error != null)
              Positioned(left: 8, right: 8, bottom: 8, child: Text(WUi.error!, style: const TextStyle(color: Color(0xFFFFD7D7), fontSize: 11, fontFamily: 'monospace'))),
          ]),
        );
      }),
    );
  }
}

class _Painter extends CustomPainter {
  final List<List<dynamic>> cmds;
  final double s, ox, oy, w, h;
  _Painter(this.cmds, this.s, this.ox, this.oy, this.w, this.h);

  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.translate(ox, oy);
    canvas.scale(s);
    canvas.clipRect(Rect.fromLTWH(0, 0, w, h));
    for (final c in cmds) {
      switch (c[0]) {
        case 'clear':
          canvas.drawRect(Rect.fromLTWH(0, 0, w, h), Paint()..color = c[1]);
          break;
        case 'rect':
          canvas.drawRect(Rect.fromLTWH(c[1], c[2], c[3], c[4]), Paint()..color = c[5]);
          break;
        case 'circle':
          canvas.drawCircle(Offset(c[1], c[2]), c[3], Paint()..color = c[4]);
          break;
        case 'line':
          canvas.drawLine(Offset(c[1], c[2]), Offset(c[3], c[4]), Paint()
            ..color = c[5]
            ..strokeWidth = c[6]);
          break;
        case 'text':
          final tp = TextPainter(text: TextSpan(text: c[1], style: TextStyle(fontSize: c[4], color: c[5])), textDirection: TextDirection.ltr)..layout();
          tp.paint(canvas, Offset(c[2], c[3]));
          break;
        case 'image':
          final img = WGame.I.images[c[1]];
          if (img != null) {
            paintImage(canvas: canvas, rect: Rect.fromLTWH(c[2], c[3], c[4], c[5]), image: img, fit: BoxFit.fill);
          }
          break;
      }
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _Painter old) => true;
}
