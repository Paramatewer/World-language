# ร่วมพัฒนา World (Contributing)

ขอบคุณที่สนใจ! / Thanks for helping!

## วิธีทำงาน
1. fork แล้วสร้าง branch ใหม่
2. แก้โค้ดใน `src/` (ตัว compiler เป็น JavaScript ล้วน ไม่ต้อง build)
3. รัน `./tests/run.sh` ให้ผ่าน
4. ถ้าเพิ่มฟีเจอร์ภาษา ให้เพิ่มตัวอย่างใน `examples/` หรือไฟล์ทดสอบใน `tests/`
5. เปิด Pull Request อธิบายว่าแก้อะไร และทดสอบกับ target ไหนแล้ว

## หลักของภาษา
- **ภาษาเดียว ทุก target ได้ผลเหมือนกัน**: โปรแกรมเดียวกันต้องพิมพ์ผลเหมือนกันทั้ง JS, native, Dart, Rust, Swift
  ถ้า target ไหนทำไม่ได้ ให้ขึ้น error บอกบรรทัดและบอกทางเลือก ห้ามทำงานผิดแบบเงียบๆ
- **error ต้องอ่านง่าย**: บอกไฟล์ บรรทัด ชี้ตำแหน่ง และมี help ว่าต้องแก้อย่างไร
- **type ใส่หรือไม่ใส่ก็ได้** (gradual typing): โค้ดที่ไม่ใส่ type ต้องไม่โดน error ผิดๆ

## โครงสร้างโค้ด
- `src/world.js` — lexer → parser (AST) → `Checker` (type) → `Gen` (JS) + runtime (`makeRuntime`) + CLI
- target อื่นรับ AST เดียวกัน: `native.js` (C), `flutter.js` (Dart), `rust.js`, `swift.js`
- runtime ของแต่ละ target อยู่ใน `src/*_rt/` และถูกคัดลอกไปกับโปรเจกต์ที่ build

## งานที่อยากได้คนช่วย
- compile และแก้ Swift target บน Xcode (iOS / watchOS / widget)
- ลอง Arduino target บน ESP32 / Arduino จริง
- async/await ใน Rust, Swift, Dart
- `ui` บน native และ `game3d` บน Flutter
- เอกสารภาษาอังกฤษ / ภาษาอื่น
