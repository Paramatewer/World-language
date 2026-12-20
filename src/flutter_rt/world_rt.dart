// world_rt.dart — runtime ของภาษา World สำหรับ Dart / Flutter (สร้างโดย world.js: ห้ามแก้ไฟล์นี้เอง)
// ignore_for_file: non_constant_identifier_names, prefer_function_declarations_over_variables, unnecessary_this, avoid_print, unintended_html_in_doc_comment, use_null_aware_elements, strict_top_level_inference
import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

/// ค่าที่ throw ด้วย `throw` ของ World
class WThrown implements Exception {
  final dynamic value;
  WThrown(this.value);
  @override
  String toString() => W.show(value);
}

/// error ตอนรันของ World (ข้อความแบบเดียวกับ JS target)
class WError implements Exception {
  final String message;
  WError(this.message);
  @override
  String toString() => message;
}

/// argument ที่ไม่ได้ส่งมา (ใช้ตรวจจำนวน argument ของ fn)
class WMissing {
  const WMissing();
}

const WMissing $U = WMissing();

/// struct: type User { name: Text } -> User("a")
class WStruct {
  final String $type;
  final Map<String, dynamic> f;
  WStruct(this.$type, this.f);
}

/// โมดูลจาก import "file"
class WModule {
  final String name;
  final Map<String, dynamic Function()> getters;
  WModule(this.name, this.getters);
}

/// ฟังก์ชันของ World ที่มีชื่อ (เอาไว้แสดง <fn name>)
class WFn {
  final String name;
  final Function f;
  WFn(this.name, this.f);
}

Never _fail(String m) => throw WError(m);

class W {
  static void Function(String line) out = (s) => print(s);
  static final Map<String, dynamic Function()> _defs = {};
  static final Map<String, dynamic> _cache = {};
  static final Map<String, dynamic> std = {};

  // ---------- truthiness แบบ Python: 0 "" [] {} nil false = เท็จ
  static bool t(dynamic x) {
    if (x == null || x == false) return false;
    if (x is num) return x != 0 && !x.isNaN;
    if (x is String) return x.isNotEmpty;
    if (x is List) return x.isNotEmpty;
    if (x is Map) return x.isNotEmpty;
    return true;
  }

  static String _num(num v) {
    if (v is int) return v.toString();
    final d = v as double;
    if (d.isNaN) return 'NaN';
    if (d.isInfinite) return d > 0 ? 'Infinity' : '-Infinity';
    if (d == d.truncateToDouble() && d.abs() < 1e21) return d.toInt().toString();
    var s = d.toString();
    // ให้หน้าตาเหมือน JavaScript: 1e-7 / 1.5e+21
    if (s.contains('e') && !s.contains('e-') && !s.contains('e+')) s = s.replaceFirst('e', 'e+');
    return s;
  }

  static String show(dynamic v, [bool inner = false]) {
    if (v == null) return 'nil';
    if (v == true) return 'true';
    if (v == false) return 'false';
    if (v is String) return inner ? '"$v"' : v;
    if (v is num) return _num(v);
    if (v is List) return '[${v.map((x) => show(x, true)).join(', ')}]';
    if (v is WStruct) return '${v.$type}(${v.f.entries.map((e) => '${e.key}: ${show(e.value, true)}').join(', ')})';
    if (v is Map) return '{${v.entries.map((e) => '${e.key}: ${show(e.value, true)}').join(', ')}}';
    if (v is WFn) return '<fn ${v.name}>';
    if (v is Function) return '<fn lambda>';
    if (v is WModule) return '<module ${v.name}>';
    if (v is Future) return '<promise>';
    return v.toString();
  }

  static String key(dynamic k) => k is String ? k : show(k);

  // ---------- ตัวดำเนินการ
  static dynamic add(dynamic a, dynamic b) {
    if (a is String || b is String) return show(a) + show(b);
    if (a is List && b is List) return [...a, ...b];
    if (a is num && b is num) return a + b;
    _fail("can't add ${show(a, true)} and ${show(b, true)}");
  }

  static dynamic _n(dynamic x, String op) {
    if (x is num) return x;
    if (x is bool) return x ? 1 : 0;
    if (x == null) _fail("can't use '$op' with nil");
    _fail("can't use '$op' with ${show(x, true)}");
  }

  static dynamic sub(dynamic a, dynamic b) => _n(a, '-') - _n(b, '-');
  static dynamic mul(dynamic a, dynamic b) => _n(a, '*') * _n(b, '*');
  static dynamic neg(dynamic a) => -_n(a, '-');
  static dynamic div(dynamic a, dynamic b) {
    final x = _n(a, '/'), y = _n(b, '/');
    if (y == 0) _fail('divide by zero');
    final r = x / y;
    return r;
  }

  static dynamic mod(dynamic a, dynamic b) {
    final x = _n(a, '%'), y = _n(b, '%');
    if (y == 0) _fail('divide by zero');
    // แบบเดียวกับ JS target: ((a % b) + b) % b โดย % ของ JS ได้เครื่องหมายตามตัวตั้ง (= remainder ของ Dart)
    return (x.remainder(y) + y).remainder(y);
  }

  static int _cmp(dynamic a, dynamic b, String op) {
    if (a is num && b is num) return a < b ? -1 : (a > b ? 1 : 0);
    if (a is String && b is String) return a.compareTo(b);
    _fail("can't compare ${show(a, true)} with ${show(b, true)} using '$op'");
  }

  static bool lt(dynamic a, dynamic b) => _cmp(a, b, '<') < 0;
  static bool gt(dynamic a, dynamic b) => _cmp(a, b, '>') > 0;
  static bool le(dynamic a, dynamic b) => _cmp(a, b, '<=') <= 0;
  static bool ge(dynamic a, dynamic b) => _cmp(a, b, '>=') >= 0;

  static bool eq(dynamic a, dynamic b) {
    if (identical(a, b)) return true;
    if (a == null || b == null) return a == null && b == null;
    if (a is num && b is num) return a == b;
    if (a is List && b is List) {
      if (a.length != b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (!eq(a[i], b[i])) return false;
      }
      return true;
    }
    if (a is WStruct && b is WStruct) return a.$type == b.$type && eq(a.f, b.f);
    if (a is Map && b is Map) {
      if (a.length != b.length) return false;
      for (final k in a.keys) {
        if (!b.containsKey(k) || !eq(a[k], b[k])) return false;
      }
      return true;
    }
    return a == b;
  }

  static dynamic and(dynamic a, dynamic Function() b) => t(a) ? b() : a;
  static dynamic or(dynamic a, dynamic Function() b) => t(a) ? a : b();

  static List<dynamic> range(dynamic a, dynamic b) {
    final r = <dynamic>[];
    for (num i = a as num; i < (b as num); i++) {
      r.add(i);
    }
    return r;
  }

  static List<dynamic> iter(dynamic x) {
    if (x is List) return x;
    if (x is String) return x.runes.map((r) => String.fromCharCode(r)).toList();
    if (x is WStruct) return x.f.keys.toList();
    if (x is Map) return x.keys.toList();
    _fail('cannot loop over ${show(x, true)}');
  }

  // ---------- index / field
  static dynamic index(dynamic o, dynamic i) {
    if (o is List || o is String) {
      if (i is! num) _fail('index must be a number');
      final len = o is List ? o.length : (o as String).runes.length;
      final k = i < 0 ? len + i : i;
      if (k is! int && k != k.truncate() || k < 0 || k >= len) _fail('index ${show(i, true)} not found');
      final ki = k.toInt();
      if (o is List) return o[ki];
      return String.fromCharCode((o as String).runes.elementAt(ki));
    }
    if (o is WStruct) {
      final s = key(i);
      if (!o.f.containsKey(s)) _fail('index ${show(i, true)} not found');
      return o.f[s];
    }
    if (o is Map) {
      final s = key(i);
      if (!o.containsKey(s)) _fail('index ${show(i, true)} not found');
      return o[s];
    }
    if (o == null) _fail('cannot index nil');
    _fail('cannot index ${show(o, true)}');
  }

  static void setIndex(dynamic o, dynamic i, dynamic v) {
    if (o is List) {
      if (i is! num) _fail('index must be a number');
      final k = i < 0 ? o.length + i : i;
      if (k < 0 || k >= o.length || k != k.truncate()) _fail('index ${show(i, true)} not found');
      o[k.toInt()] = v;
    } else if (o is WStruct) {
      o.f[key(i)] = v;
    } else if (o is Map) {
      o[key(i)] = v;
    } else {
      _fail('cannot assign into ${show(o, true)}');
    }
  }

  static final Map<String, Function> LM = {
    'len': (List o) => o.length,
    'push': (List o, dynamic x) {
      o.add(x);
      return o;
    },
    'map': (List o, dynamic f) => o.map((x) => call(f, [x])).toList(),
    'filter': (List o, dynamic f) => o.where((x) => t(call(f, [x]))).toList(),
    'sum': (List o) => o.fold<dynamic>(0, (a, b) => add(a, b)),
    'join': (List o, [dynamic sep = '']) => o.map((x) => show(x)).join(show(sep)),
    'reverse': (List o) => o.reversed.toList(),
    'sort': (List o) {
      final r = [...o];
      r.sort((a, b) => _cmp(a, b, '<'));
      return r;
    },
  };
  static final Map<String, Function> SM = {
    'len': (String o) => o.runes.length,
    'upper': (String o) => o.toUpperCase(),
    'lower': (String o) => o.toLowerCase(),
    'trim': (String o) => o.trim(),
    'split': (String o, [dynamic sep = ' ']) => o.split(show(sep)),
    'has': (String o, dynamic x) => o.contains(show(x)),
  };
  static final Map<String, Function> DM = {
    'keys': (Map o) => o.keys.toList(),
    'values': (Map o) => o.values.toList(),
    'len': (Map o) => o.length,
  };

  static dynamic attr(dynamic o, String n) {
    if (o == null) _fail("cannot read '$n' of nil");
    if (o is WModule) {
      final g = o.getters[n];
      if (g == null) _fail("module '${o.name}' has no member '$n'");
      return g();
    }
    if (o is List) {
      final m = LM[n];
      if (m == null) _fail("no method '$n'");
      return WFn(n, ([a, b]) => call(m, [o, if (a != null) a, if (b != null) b]));
    }
    if (o is String) {
      final m = SM[n];
      if (m == null) _fail("no method '$n'");
      return WFn(n, ([a]) => call(m, [o, if (a != null) a]));
    }
    if (o is WStruct) {
      if (o.f.containsKey(n)) return o.f[n];
      final m = DM[n];
      if (m != null) return WFn(n, () => m(o.f));
      _fail("'$n' not found");
    }
    if (o is Map) {
      if (o.containsKey(n)) return o[n];
      final m = DM[n];
      if (m != null) return WFn(n, () => m(o));
      _fail("'$n' not found");
    }
    if (o is WObject) return o.get(n);
    _fail("'$n' not found");
  }

  static dynamic oattr(dynamic o, String n) => o == null ? null : attr(o, n);
  static dynamic om(dynamic o, String n, List a) => o == null ? null : m(o, n, a);

  static void setAttr(dynamic o, String n, dynamic v) {
    if (o == null) _fail("cannot set '$n' of nil");
    if (o is WStruct) {
      o.f[n] = v;
    } else if (o is Map) {
      o[n] = v;
    } else {
      _fail("can't set '.$n' on ${show(o, true)}");
    }
  }

  /// เรียกเมธอด: o.name(args)
  static dynamic m(dynamic o, String n, List a) {
    if (o is List) {
      if (n == 'push' && a.length == 1) {
        o.add(a[0]);
        return o;
      }
      final f = LM[n];
      if (f == null) _fail("no method '$n'");
      return Function.apply(f, [o, ...a]);
    }
    if (o is String) {
      final f = SM[n];
      if (f == null) _fail("no method '$n'");
      return Function.apply(f, [o, ...a]);
    }
    if (o == null) _fail("cannot read '$n' of nil");
    if (o is WStruct && !o.f.containsKey(n) && DM.containsKey(n)) return Function.apply(DM[n]!, [o.f, ...a]);
    if (o is Map && !o.containsKey(n) && DM.containsKey(n)) return Function.apply(DM[n]!, [o, ...a]);
    if (o is WObject) return o.call(n, a);
    return call(attr(o, n), a);
  }

  /// เรียกค่าที่เป็นฟังก์ชัน
  static dynamic call(dynamic f, List a) {
    if (f is WFn) return _apply(f.f, a, f.name);
    if (f is Function) return _apply(f, a, 'function');
    if (f == null) _fail("can't call nil — it isn't a function");
    _fail('that is not a function');
  }

  static dynamic _apply(Function f, List a, String name) {
    try {
      return Function.apply(f, a);
    } on NoSuchMethodError catch (e) {
      final s = e.toString();
      if (s.contains('Tried calling') || s.contains('with matching arguments')) _fail('$name() was called with the wrong number of arguments (${a.length})');
      rethrow;
    }
  }

  static Never arity(String name, int want, int got) => _fail('$name() takes $want args, got $got');

  /// นับจำนวน argument ที่ส่งมาจริง (ตัวที่ไม่ได้ส่งเป็น $U)
  static int argc(List a) {
    var n = 0;
    for (final x in a) {
      if (identical(x, $U)) break;
      n++;
    }
    return n;
  }

  static WFn named(String name, Function f) => WFn(name, f);

  static WFn struct(String name, List<String> fields) => WFn(name, ([a0 = $U, a1 = $U, a2 = $U, a3 = $U, a4 = $U, a5 = $U, a6 = $U, a7 = $U, a8 = $U, a9 = $U, a10 = $U, a11 = $U]) {
        final args = [a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11];
        final n = argc(args);
        if (n != fields.length) arity(name, fields.length, n);
        final f = <String, dynamic>{};
        for (var i = 0; i < fields.length; i++) {
          f[fields[i]] = args[i];
        }
        return WStruct(name, f);
      });

  static bool isType(dynamic v, String n) {
    switch (n) {
      case 'Int':
        return v is int || (v is double && v == v.truncateToDouble() && v.isFinite);
      case 'Num':
        return v is num;
      case 'Text':
        return v is String;
      case 'Bool':
        return v is bool;
      case 'Nil':
        return v == null;
      case 'List':
        return v is List;
      case 'Map':
        return v is Map;
      case 'Fn':
        return v is Function || v is WFn;
      case 'Any':
        return true;
      default:
        return v is WStruct && v.$type == n;
    }
  }

  static bool inr(dynamic v, dynamic a, dynamic b) => v is num && v >= (a as num) && v < (b as num);

  // ---------- modules
  static void defmod(String id, dynamic Function() f) => _defs[id] = f;
  static dynamic load(String id) {
    if (!_cache.containsKey(id)) {
      final d = _defs[id];
      if (d == null) _fail("cannot find module '$id'");
      _cache[id] = d();
    }
    return _cache[id];
  }

  static dynamic use(String name) {
    final s = std[name];
    if (s != null) return s;
    _fail("'use $name' isn't available in the Flutter/Dart target (only math, time, random, json, ui)");
  }

  static Never thrw(dynamic v) => throw WThrown(v);

  static String msg(Object e) {
    if (e is WThrown) return show(e.value);
    if (e is WError) return e.message;
    if (e is StackOverflowError) return 'too much recursion (stack overflow)';
    final s = e.toString();
    if (e is NoSuchMethodError) {
      final m = RegExp(r"Tried calling: (\w+)").firstMatch(s);
      return m != null ? "no method '${m.group(1)}'" : 'that is not a function';
    }
    if (e is TypeError) return 'wrong type: ${s.replaceFirst(RegExp(r"^type "), '')}';
    return s.replaceFirst(RegExp(r'^(Exception|Error): '), '');
  }

  static dynamic caught(Object e) => e is WThrown ? e.value : msg(e);

  // ---------- บอกบรรทัดของ World จาก stack trace ของ Dart
  static List<List<int>> map = const [];
  static List<String> files = const [];
  static List<String> srcs = const [];
  static String self = 'app.dart';

  static List<List<int>> _where(StackTrace st) {
    final out = <List<int>>[];
    for (final line in st.toString().split('\n')) {
      final m = RegExp(r'([\w./-]+\.dart):(\d+)(?::\d+)?\)?\s*$').firstMatch(line);
      if (m == null || !m.group(1)!.endsWith(self)) continue;
      final js = int.parse(m.group(2)!);
      var k = -1, lo = 0, hi = map.length - 1;
      while (lo <= hi) {
        final mid = (lo + hi) >> 1;
        if (map[mid][0] <= js) {
          k = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (k < 0 || map[k][1] < 0) continue;
      final f = map[k][1], l = map[k][2];
      if (out.isEmpty || out.last[0] != f || out.last[1] != l) out.add([f, l]);
    }
    return out;
  }

  static final RegExp _mark = RegExp(r'\p{M}', unicode: true);
  static int _w(String s) => s.runes.where((r) => !_mark.hasMatch(String.fromCharCode(r))).length; // สระ/วรรณยุกต์ไทยไม่กินที่

  static String errorText(Object e, StackTrace st) {
    final sb = StringBuffer('error: ${msg(e)}');
    final fr = _where(st);
    if (fr.isNotEmpty) {
      final f = fr[0][0], l = fr[0][1];
      sb.write('\n  --> ${files[f]}:$l');
      final lines = srcs[f].split('\n');
      if (l - 1 < lines.length) {
        final code = lines[l - 1].replaceAll('\t', ' ');
        final num = '$l', pad = ' ' * num.length;
        final lead = code.length - code.trimLeft().length;
        sb.write('\n$pad |\n$num | $code\n$pad | ${' ' * _w(code.substring(0, lead))}${'^' * math.max(1, _w(code.trim()))}');
      }
      for (final r in fr.skip(1).take(5)) {
        sb.write('\n  called from ${files[r[0]]}:${r[1]}');
      }
    }
    return sb.toString();
  }

  static void Function(String text) onFatal = (t) => out(t);
  static void fatal(Object e, StackTrace st) => onFatal(errorText(e, st));

  // ---------- built-in functions
  static final Map<String, Function> g = {
    'say': ([a0 = $U, a1 = $U, a2 = $U, a3 = $U, a4 = $U, a5 = $U, a6 = $U, a7 = $U, a8 = $U, a9 = $U]) {
      final a = [a0, a1, a2, a3, a4, a5, a6, a7, a8, a9];
      out(a.take(argc(a)).map((x) => show(x)).join(' '));
      return null;
    },
    'len': (dynamic x) {
      if (x is String) return x.runes.length;
      if (x is List) return x.length;
      if (x is WStruct) return x.f.length;
      if (x is Map) return x.length;
      _fail('len() needs a list, text or map');
    },
    'str': (dynamic x) => show(x),
    'int': (dynamic x) {
      if (x is String) {
        if (!RegExp(r'^\s*[-+]?\d+\s*$').hasMatch(x)) _fail("invalid number '$x'");
        return int.parse(x.trim());
      }
      if (x is int) return x;
      if (x is double) {
        if (!x.isFinite) _fail('cannot convert to int');
        return x.truncate();
      }
      if (x is bool) return x ? 1 : 0;
      _fail('cannot convert to int');
    },
    'num': (dynamic x) {
      if (x is num) return x;
      if (x is bool) return x ? 1 : 0;
      final s = show(x).trim();
      if (s.isEmpty) return 0;
      final r = num.tryParse(s);
      if (r == null) _fail("invalid number '${show(x)}'");
      return r;
    },
    'input': ([dynamic p = '']) => '',
    'abs': (dynamic x) => _n(x, 'abs').abs(),
    'min': ([a0 = $U, a1 = $U, a2 = $U, a3 = $U, a4 = $U, a5 = $U, a6 = $U, a7 = $U]) {
      final a = [a0, a1, a2, a3, a4, a5, a6, a7];
      List l = a.take(argc(a)).toList();
      if (l.length == 1 && l[0] is List) l = l[0];
      if (l.isEmpty) _fail('min() of nothing');
      return l.reduce((m, x) => lt(x, m) ? x : m);
    },
    'max': ([a0 = $U, a1 = $U, a2 = $U, a3 = $U, a4 = $U, a5 = $U, a6 = $U, a7 = $U]) {
      final a = [a0, a1, a2, a3, a4, a5, a6, a7];
      List l = a.take(argc(a)).toList();
      if (l.length == 1 && l[0] is List) l = l[0];
      if (l.isEmpty) _fail('max() of nothing');
      return l.reduce((m, x) => gt(x, m) ? x : m);
    },
    'type': (dynamic x) {
      if (x == null) return 'NoneType';
      if (x is List) return 'list';
      if (x is String) return 'str';
      if (x is int) return 'int';
      if (x is double) return x == x.truncateToDouble() && x.isFinite ? 'int' : 'float';
      if (x is bool) return 'bool';
      if (x is Function || x is WFn) return 'function';
      if (x is WStruct) return x.$type;
      return 'dict';
    },
    'tuple': (dynamic x) => x is List ? [...x] : iter(x),
    'attempt': (dynamic f, [dynamic d]) {
      try {
        final r = call(f, []);
        if (r is Future) return r.catchError((_) => d);
        return r;
      } catch (_) {
        return d;
      }
    },
  };

  static dynamic say([a0 = $U, a1 = $U, a2 = $U, a3 = $U, a4 = $U, a5 = $U, a6 = $U, a7 = $U, a8 = $U, a9 = $U]) =>
      Function.apply(g['say']!, [a0, a1, a2, a3, a4, a5, a6, a7, a8, a9]);

  // ---------- ไลบรารีมาตรฐาน
  static final math.Random _rnd = math.Random();
  static void setupStd() {
    std['math'] = <String, dynamic>{
      'sqrt': WFn('sqrt', (x) => math.sqrt(x)), 'floor': WFn('floor', (x) => (x as num).floor()), 'ceil': WFn('ceil', (x) => (x as num).ceil()),
      'abs': WFn('abs', (x) => (x as num).abs()), 'round': WFn('round', (x) => (x as num).round()),
      'sin': WFn('sin', (x) => math.sin(x)), 'cos': WFn('cos', (x) => math.cos(x)), 'tan': WFn('tan', (x) => math.tan(x)),
      'log': WFn('log', (x) => math.log(x)), 'pow': WFn('pow', (a, b) => math.pow(a, b)), 'pi': math.pi, 'e': math.e,
    };
    std['time'] = <String, dynamic>{
      'time': WFn('time', () => DateTime.now().microsecondsSinceEpoch / 1e6),
      'delay': WFn('delay', (s) => Future.delayed(Duration(microseconds: ((s as num) * 1e6).round()))),
      'sleep': WFn('sleep', (s) {
        final end = DateTime.now().add(Duration(microseconds: ((s as num) * 1e6).round()));
        while (DateTime.now().isBefore(end)) {}
        return null;
      }),
    };
    std['random'] = <String, dynamic>{
      'random': WFn('random', () => _rnd.nextDouble()),
      'randint': WFn('randint', (a, b) => (a as int) + _rnd.nextInt((b as int) - a + 1)),
      'choice': WFn('choice', (l) => (l as List)[_rnd.nextInt(l.length)]),
    };
    std['json'] = <String, dynamic>{
      'dumps': WFn('dumps', (x) => jsonEncode(_plain(x))),
      'loads': WFn('loads', (s) => jsonDecode(s as String)),
    };
  }

  static dynamic _plain(dynamic x) {
    if (x is WStruct) return x.f.map((k, v) => MapEntry(k, _plain(v)));
    if (x is Map) return x.map((k, v) => MapEntry(key(k), _plain(v)));
    if (x is List) return x.map(_plain).toList();
    return x;
  }

  /// รันโปรแกรม: error ที่หลุดออกมาจะแสดงพร้อมบรรทัดของ World
  static Future<void> main(FutureOr<void> Function() f) async {
    setupStd();
    await runZonedGuarded(() async {
      await f();
    }, (e, st) => fatal(e, st));
  }
}

/// ออบเจกต์ที่ไม่ใช่ค่าปกติของ World (เช่น ของจาก UI) ให้เรียกผ่าน get/call
abstract class WObject {
  dynamic get(String n);
  dynamic call(String n, List a) => W.call(get(n), a);
}
