// world_supabase.dart — use supabase: ฐานข้อมูล + login + realtime + storage (สร้างโดย world.js: ห้ามแก้ไฟล์นี้เอง)
//   let db = await supabase.connect("https://xxx.supabase.co", "anon key")
//   let rows = await db.select("posts", {user_id: 1}, {order: "created_at", desc: true, limit: 20})
import 'dart:io' show File;
import 'package:supabase_flutter/supabase_flutter.dart';
import 'world_rt.dart';
import 'world_ui.dart';

dynamic _w(dynamic x) {
  if (x is Map) return <String, dynamic>{for (final e in x.entries) e.key.toString(): _w(e.value)};
  if (x is List) return <dynamic>[for (final v in x) _w(v)];
  return x;
}

dynamic _plain(dynamic x) {
  if (x is WStruct) return x.f.map((k, v) => MapEntry(k, _plain(v)));
  if (x is Map) return x.map((k, v) => MapEntry(W.key(k), _plain(v)));
  if (x is List) return x.map(_plain).toList();
  return x;
}

Map<String, dynamic> _m(dynamic x) => x == null ? <String, dynamic>{} : (_plain(x) as Map).cast<String, dynamic>();

abstract class _Obj extends WObject {
  @override
  dynamic get(String n) => WFn(n, ([a0 = $U, a1 = $U, a2 = $U, a3 = $U]) {
        final a = [a0, a1, a2, a3];
        return call(n, a.take(W.argc(a)).toList());
      });
}

class WSupabase extends _Obj {
  static final WSupabase I = WSupabase();
  static void init() => W.std['supabase'] = I;

  @override
  dynamic call(String n, List a) {
    if (n != 'connect') throw WError("supabase has no function '$n' (use supabase.connect(url, key))");
    return () async {
      await Supabase.initialize(url: W.show(a[0]), anonKey: W.show(a[1]));
      return WSupaClient(Supabase.instance.client);
    }();
  }
}

class WSupaClient extends _Obj {
  final SupabaseClient c;
  WSupaClient(this.c);

  dynamic _user(User? u) => u == null ? null : <String, dynamic>{'id': u.id, 'email': u.email, 'data': _w(u.userMetadata ?? {})};

  PostgrestFilterBuilder<T> _eq<T>(PostgrestFilterBuilder<T> q, dynamic where) {
    _m(where).forEach((k, v) => q = q.eq(k, v as Object));
    return q;
  }

  @override
  dynamic call(String n, List a) {
    dynamic arg(int i) => a.length > i ? a[i] : null;
    final t = arg(0) == null ? '' : W.show(arg(0));
    Future<dynamic> f() async {
      switch (n) {
        case 'select': // select(table, where?, {order, desc, limit, columns}?)
          final o = _m(arg(2));
          var q = _eq(c.from(t).select(o['columns']?.toString() ?? '*'), arg(1));
          PostgrestTransformBuilder<List<Map<String, dynamic>>> r = q;
          if (o['order'] != null) r = r.order(o['order'].toString(), ascending: o['desc'] != true);
          if (o['limit'] != null) r = r.limit((o['limit'] as num).toInt());
          return _w(await r);
        case 'insert':
          return _w(await c.from(t).insert(_plain(arg(1))).select());
        case 'update': // update(table, where, values)
          return _w(await _eq(c.from(t).update(_m(arg(2))), arg(1)).select());
        case 'delete': // delete(table, where)
          return _w(await _eq(c.from(t).delete(), arg(1)).select());
        case 'rpc':
          return _w(await c.rpc(t, params: _m(arg(1))));
        case 'signUp':
          return _user((await c.auth.signUp(email: W.show(arg(0)), password: W.show(arg(1)))).user);
        case 'signIn':
          return _user((await c.auth.signInWithPassword(email: W.show(arg(0)), password: W.show(arg(1)))).user);
        case 'signOut':
          await c.auth.signOut();
          return null;
        case 'upload': // upload(bucket, path ในที่เก็บ, ไฟล์ในเครื่อง) -> url สาธารณะ
          final b = c.storage.from(t);
          await b.upload(W.show(arg(1)), File(W.show(arg(2))), fileOptions: const FileOptions(upsert: true));
          return b.getPublicUrl(W.show(arg(1)));
        default:
          throw WError("db has no function '$n'");
      }
    }

    switch (n) {
      case 'user': // คนที่ login อยู่ หรือ nil
        return _user(c.auth.currentUser);
      case 'listen': // listen(table, fn) เรียก fn(change) ทุกครั้งที่ข้อมูลในตารางเปลี่ยน
        final fn = arg(1);
        c.channel('world-$t-${DateTime.now().microsecondsSinceEpoch}')
            .onPostgresChanges(event: PostgresChangeEvent.all, schema: 'public', table: t, callback: (p) {
              WUi.run(fn, [<String, dynamic>{'type': p.eventType.name, 'new': _w(p.newRecord), 'old': _w(p.oldRecord)}]);
            })
            .subscribe();
        return null;
      default:
        return f();
    }
  }
}
