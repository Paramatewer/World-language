# World 🌏

**ภาษาเดียว เขียนได้ทุกอย่าง** — เขียนโค้ด `.w` ครั้งเดียว แล้วเลือกได้ว่าจะออกมาเป็นเว็บ, แอปมือถือ, โปรแกรม native, Rust, Swift (Apple Watch / widget) หรือ Arduino

*One language for everything: write `.w` once, build it for the web, iOS/Android, native, Rust, Swift (Apple Watch / widgets) or Arduino.*

```
let name = "World"
say("สวัสดี {name}!")

type User { name: Text, age: Int }
let u = User("คู่หู", 30)
say(u.name, u.age + 1)

fn grade(n: Int): Text = match n {
  s if s >= 80 => "A"
  50..80 => "B"
  _ => "C"
}
say([90, 60, 10].map(grade))
```

## เริ่มใช้ (Quick start)

ต้องมี [Node.js](https://nodejs.org) 18 ขึ้นไป แล้วรันได้เลย ไม่ต้องติดตั้งอะไรเพิ่ม

```
git clone <this repo> && cd world-lang
node world.js examples/hello.w        # รัน
node world.js                          # REPL (พิมพ์ทีละบรรทัด)
node world.js check app.w              # ตรวจ type / error อย่างเดียว
```

## ภาษาเดียว ออกได้หลายที่ (Targets)

| คำสั่ง | ได้อะไร | ต้องมี | สถานะ |
|---|---|---|---|
| `node world.js app.w` | รันด้วย Node.js | Node | ✅ ทดสอบแล้ว |
| `node world.js web app.w --serve` | หน้าเว็บ (แก้ไฟล์แล้วรีโหลดเอง) | Node | ✅ ทดสอบใน Chrome |
| `node world.js flutter app.w` | แอป **iOS + Android** (โปรเจกต์ Flutter) | Flutter | ✅ widget test ผ่าน (Flutter 3.22 และ 3.50) |
| `node world.js native app.w --run` | โปรแกรม native ผ่านภาษา C (เร็ว) | clang / gcc | ✅ ผลตรงกับ JS |
| `node world.js rust app.w --run` | โปรเจกต์ Rust (cargo) | Rust | ✅ ผลตรงกับ JS |
| `node world.js dart app.w --run` | โปรแกรม Dart | Dart | ✅ ผลตรงกับ JS |
| `node world.js swift app.w` | ไฟล์ Swift: **iPhone, Apple Watch, widget** + `project.yml` ของ XcodeGen | Xcode | ⚠️ ยังไม่ได้ compile ตรวจ |
| `node world.js arduino app.w` | sketch `.ino` สำหรับ **ESP32 / Arduino** | Arduino IDE | ⚠️ ตรวจ syntax C++ แล้ว ยังไม่ได้ลงบอร์ดจริง |
| `node world.js build app.w` | ไฟล์ `.js` ไฟล์เดียว | Node | ✅ |

## ภาษาโดยย่อ (Language tour)

```
# ตัวแปรและ type (ใส่ type หรือไม่ใส่ก็ได้ — ใส่แล้วตรวจให้ตอน compile)
let n: Int = 5
let price = 9.5
let tags: [Text] = ["a", "b"]
let ages: {Int} = {a: 1, b: 2}       # map ที่ค่าเป็น Int
let maybe: Text? = nil               # อาจเป็น nil ได้

# ฟังก์ชัน / lambda / closure
fn add(a: Int, b: Int): Int = a + b
let double = x => x * 2
fn counter() {
  let c = 0
  return () => {
    c = c + 1
    return c
  }
}

# ควบคุม
if n > 3 { say("big") } else { say("small") }
for i in 0..3 { say(i) }
while n > 0 { n = n - 1 }
let label = match price { 0 => "free"  Num => "paid"  _ => "?" }

# nil safety
say(maybe?.len(), maybe ?? "default")
if maybe != nil { say(maybe.upper()) }   # ตรงนี้รู้แล้วว่าไม่ใช่ nil

# error
try { throw "boom" } catch e { say("caught", e) }

# async
use time
async fn later(x) {
  await time.delay(0.1)
  return x * 2
}
say(await later(21))

# หลายไฟล์ / ไลบรารี
import "lib/util"              # ไฟล์ .w อื่น
use lodash                     # npm
use py.numpy as np             # Python
extern fn hypot(x: Num, y: Num): Num   # ฟังก์ชันภาษา C (native)
```

error ทั้งตอน compile และตอนรันจะบอกไฟล์ บรรทัด และชี้ตำแหน่งให้:

```
error: 'u' may be nil here (its type is User?)
  --> app.w:4:5
  |
4 | say(u.name)
  |     ^
  = help: check first:  if u != nil { ... }   — or use  u?.field  /  u ?? default
```

## โมดูล (Modules)

| โมดูล | ทำอะไร | JS / เว็บ | Flutter | native | Rust | Swift |
|---|---|---|---|---|---|---|
| `math` `time` `random` `json` | พื้นฐาน | ✅ | ✅ | math, time | ✅ | ✅ |
| `ui` | หน้าจอ: text, button, input, list, card, image, หลายหน้า (`ui.go` / `ui.back`) | ✅ | ✅ | – | – | ✅ (+ `ui.widget`) |
| `device` | กล้อง, เลือกรูป, ตำแหน่ง GPS, แจ้งเตือน | ✅ เว็บ | ✅ | – | – | – |
| `supabase` | ฐานข้อมูล, login, realtime, storage | ✅ | ✅ | – | – | – |
| `game` | เกม 2D (วาดรูป, คีย์บอร์ด, สัมผัส) | ✅ | ✅ | – | – | – |
| `game3d` | ฉาก 3D (three.js) | ✅ เว็บ | – | – | – | – |
| `board` | ขา GPIO, analog, PWM, delay | – | – | Arduino | – | – |
| `js` / npm / `py.*` | library ของ JS และ Python | ✅ node | – | – | – | – |

ตัวอย่างอยู่ใน [`examples/`](examples): แอปหาเพื่อน `friends.w` (หลายหน้า + กล้อง + GPS + Supabase), `todo.w`, เกม `game2d.w` / `game3d.w`, `blink.w` (ESP32), `face.w` (กล้อง + AI อารมณ์ผ่าน Python)

## แพ็กเกจ (Packages)

```
node world.js init                       # สร้าง world.json
node world.js add github:user/repo       # แพ็กเกจ World จาก git  -> import "repo"
node world.js add lodash                 # npm                    -> use lodash
node world.js add py:numpy               # pip                    -> use py.numpy
node world.js install                    # ติดตั้งทุกอย่างใน world.json
```

## Editor

VS Code extension อยู่ใน [`editors/vscode`](editors/vscode) (สีโค้ด, snippet, ขีดเส้นแดงตอนพิมพ์)
สร้างไฟล์ติดตั้ง: `cd editors/vscode && npx @vscode/vsce package` แล้วติดตั้ง `.vsix` ใน VS Code

## ข้อจำกัดที่รู้อยู่ (Known limitations)

- **Swift** และ **Arduino** ยังไม่เคย compile บนเครื่องจริง อาจต้องแก้เล็กน้อย — ยินดีรับ PR
- **native (C)** ต้องรู้ type ทุกตัวตอน compile: parameter ต้องใส่ type, list/map ว่างต้องบอก type (`let xs: [Int] = []`), ยังไม่มี `nil`, `try/catch`, `import`, async
- **Rust / Swift / Dart** ยังไม่รองรับ async/await
- **game3d** มีเฉพาะบนเว็บ; การแจ้งเตือนแบบตั้งเวลาบนมือถือทำงานเฉพาะตอนแอปยังเปิด
- ไม่เหมาะกับงานระดับต่ำอย่าง driver / ระบบปฏิบัติการ (ใช้ C / Rust โดยตรง)
- `legacy/world.py` คือ interpreter รุ่นแรก (v0.1) เก็บไว้ดูเฉยๆ

## โครงสร้าง (Layout)

```
world.js            ตัวเรียกใช้ (node world.js ...)
src/world.js        lexer, parser, type checker, JS codegen, runtime, REPL, web, package manager
src/native.js       World -> C (native / Arduino)
src/flutter.js      World -> Dart / Flutter      src/flutter_rt/  runtime ของ Dart + ui/device/supabase/game
src/rust.js         World -> Rust                src/rust_rt/     runtime ของ Rust
src/swift.js        World -> Swift               src/swift_rt/    runtime ของ Swift + SwiftUI
src/web_mods.js     device / supabase / game / game3d สำหรับเว็บ
examples/  tests/  editors/vscode/  legacy/
```

## ทดสอบ (Tests)

```
./tests/run.sh      # JS ต้องตรงกับผลที่คาดไว้ + ถ้ามี cc / dart / cargo จะเทียบผลกับ JS ด้วย
```

## ร่วมพัฒนา (Contributing)

ดู [CONTRIBUTING.md](CONTRIBUTING.md) — งานที่อยากได้คนช่วย: ตรวจ Swift บน Xcode, ลอง Arduino บนบอร์ดจริง, async ใน Rust/Swift, ui บน native, เอกสารภาษาอังกฤษ

## License

[MIT](LICENSE)
