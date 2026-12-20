// world_device.dart — use device: กล้อง/รูป, ตำแหน่ง GPS, แจ้งเตือน (สร้างโดย world.js: ห้ามแก้ไฟล์นี้เอง)
// ignore_for_file: deprecated_member_use
import 'dart:async';
import 'dart:io' show File;
import 'package:flutter/foundation.dart' show kIsWeb, defaultTargetPlatform;
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';
import 'world_rt.dart';
import 'world_ui.dart';

class WDevice extends WObject {
  static final WDevice I = WDevice();
  static final FlutterLocalNotificationsPlugin _notes = FlutterLocalNotificationsPlugin();
  static bool _notesReady = false;
  static int _noteId = 0;

  static Future<void> init() async {
    W.std['device'] = I;
    WUi.imageFor = (src) {
      if (!kIsWeb && (src.startsWith('/') || src.startsWith('file:'))) {
        return Image.file(File(src.replaceFirst('file://', '')), fit: BoxFit.cover);
      }
      return Image.network(src, fit: BoxFit.cover);
    };
  }

  static Future<void> _initNotes() async {
    if (_notesReady) return;
    const settings = InitializationSettings(
      android: AndroidInitializationSettings('@mipmap/ic_launcher'),
      iOS: DarwinInitializationSettings(),
      macOS: DarwinInitializationSettings(),
    );
    // plugin เวอร์ชันใหม่ใช้ชื่อ argument, เวอร์ชันเก่าใช้ตามตำแหน่ง: รองรับทั้งสองแบบ
    final dynamic n = _notes;
    try {
      await Function.apply(n.initialize, const [], {#settings: settings});
    } on NoSuchMethodError {
      await Function.apply(n.initialize, [settings]);
    }
    await _notes.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()?.requestNotificationsPermission();
    await _notes.resolvePlatformSpecificImplementation<IOSFlutterLocalNotificationsPlugin>()?.requestPermissions(alert: true, badge: true, sound: true);
    _notesReady = true;
  }

  static Future<dynamic> _pick(ImageSource src) async {
    final f = await ImagePicker().pickImage(source: src, maxWidth: 2048, imageQuality: 88);
    return f?.path; // nil = ผู้ใช้กดยกเลิก
  }

  @override
  dynamic get(String n) => WFn(n, ([a0 = $U, a1 = $U, a2 = $U]) {
        final a = [a0, a1, a2];
        return call(n, a.take(W.argc(a)).toList());
      });

  @override
  dynamic call(String n, List a) {
    dynamic arg(int i) => a.length > i ? a[i] : null;
    switch (n) {
      case 'photo': // ถ่ายรูป -> path ของไฟล์ (ใช้กับ ui.image ได้เลย)
        return _pick(ImageSource.camera);
      case 'gallery': // เลือกรูปจากอัลบั้ม
        return _pick(ImageSource.gallery);
      case 'location': // -> {lat, lng, accuracy} หรือ nil ถ้าไม่ได้รับอนุญาต
        return () async {
          if (!await Geolocator.isLocationServiceEnabled()) return null;
          var perm = await Geolocator.checkPermission();
          if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
          if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) return null;
          final p = await Geolocator.getCurrentPosition();
          return <String, dynamic>{'lat': p.latitude, 'lng': p.longitude, 'accuracy': p.accuracy};
        }();
      case 'distance': // ระยะห่าง (เมตร) ระหว่าง 2 จุด {lat, lng}
        final x = arg(0), y = arg(1);
        return Geolocator.distanceBetween(W.index(x, 'lat'), W.index(x, 'lng'), W.index(y, 'lat'), W.index(y, 'lng'));
      case 'notify': // แจ้งเตือนทันที หรือหลังผ่านไป n วินาที: device.notify("หัวข้อ", "ข้อความ", 10)
        return () async {
          await _initNotes();
          final id = ++_noteId;
          final secs = (arg(2) as num?) ?? 0;
          const details = NotificationDetails(android: AndroidNotificationDetails('world', 'World', importance: Importance.high, priority: Priority.high), iOS: DarwinNotificationDetails());
          final title = W.show(arg(0)), body = arg(1) == null ? null : W.show(arg(1));
          Future<void> show() async {
            final dynamic n = _notes;
            try {
              await Function.apply(n.show, const [], {#id: id, #title: title, #body: body, #notificationDetails: details});
            } on NoSuchMethodError {
              await Function.apply(n.show, [id, title, body, details]);
            }
          }
          if (secs <= 0) {
            await show();
          } else {
            Timer(Duration(milliseconds: (secs * 1000).round()), show); // ทำงานเมื่อแอปยังเปิดอยู่
          }
          return id;
        }();
      case 'platform':
        if (kIsWeb) return 'web';
        return defaultTargetPlatform.name; // android / iOS / macOS ...
      default:
        throw WError("device has no function '$n'");
    }
  }
}
