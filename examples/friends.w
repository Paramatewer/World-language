# friends.w - แอปหาเพื่อนแบบย่อ: หลายหน้า + กล้อง + GPS + แจ้งเตือน + Supabase
#   เว็บ:    node world.js web friends.w --serve
#   มือถือ:  node world.js flutter friends.w   แล้ว  cd friends_app && flutter run
# ใส่ URL / anon key ของโปรเจกต์ Supabase ของคุณ และสร้างตาราง:
#   create table people (id bigint generated always as identity primary key, name text, bio text, photo text, lat float8, lng float8);
use ui
use device
use supabase

let URL = "https://YOUR-PROJECT.supabase.co"
let KEY = "YOUR-ANON-KEY"

let db = nil
let people = []
let me = {name: "", bio: "", photo: nil, lat: nil, lng: nil}
let status = ""
let picked = nil

async fn connect() {
  if URL.has("YOUR-PROJECT") {
    status = "ยังไม่ได้ใส่ URL/KEY ของ Supabase (ดูบรรทัดบนของไฟล์)"
    return
  }
  db = await supabase.connect(URL, KEY)
  people = await db.select("people", {}, {order: "id", desc: true, limit: 50})
  db.listen("people", change => {
    if change.type == "insert" {
      people = [change.new] + people
      device.notify("มีเพื่อนใหม่!", "{change.new.name} เพิ่งเข้ามา")
    }
  })
}

async fn takePhoto() {
  let p = await device.photo()
  if p != nil { me.photo = p }
}

async fn findMe() {
  status = "กำลังหาตำแหน่ง..."
  let loc = await device.location()
  match loc {
    nil => { status = "ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง" }
    _ => {
      me.lat = loc.lat
      me.lng = loc.lng
      status = "ได้ตำแหน่งแล้ว"
    }
  }
}

async fn save() {
  if me.name.trim() == "" { return }
  if db == nil {
    status = "ยังไม่ได้ต่อ Supabase"
    return
  }
  await db.insert("people", me)
  status = "บันทึกแล้ว ✅"
  ui.back()
}

fn far(p): Text {
  if me.lat == nil or p.lat == nil { return "" }
  let km = device.distance(me, p) / 1000
  return "ห่าง {int(km * 10) / 10} กม."
}

fn card(p) = ui.card([
  p.photo and ui.image(p.photo, {height: 180}),
  ui.h3(p.name),
  ui.text(p.bio ?? "", {color: "var(--muted)"}),
  ui.text(far(p), {size: 13}),
  ui.button("ดูโปรไฟล์", () => {
    picked = p
    ui.go("profile")
  }, {class: "w-btn ghost"})
])

fn homeScreen() = [
  ui.row([ui.h1("หาเพื่อน 👋", {grow: true}), ui.button("+ ฉัน", () => ui.go("edit"))]),
  status != "" and ui.text(status, {color: "var(--muted)"}),
  len(people) == 0 and ui.text("ยังไม่มีใคร มาเป็นคนแรกกัน"),
  ui.list(people, card)
]

fn editScreen() = [
  ui.h2("โปรไฟล์ของฉัน"),
  ui.input(me.name, v => { me.name = v }, "ชื่อ"),
  ui.area(me.bio, v => { me.bio = v }, "แนะนำตัวสั้นๆ"),
  me.photo and ui.image(me.photo, {height: 200}),
  ui.row([ui.button("📷 ถ่ายรูป", takePhoto), ui.button("🖼 เลือกรูป", async () => {
    let p = await device.gallery()
    if p != nil { me.photo = p }
  }), ui.button("📍 ตำแหน่งฉัน", findMe)]),
  ui.text(status, {color: "var(--muted)"}),
  ui.button("บันทึก", save)
]

fn profileScreen() {
  let p = picked
  if p == nil { return [ui.text("ไม่พบ")] }
  return [ui.h1(p.name), p.photo and ui.image(p.photo), ui.p(p.bio ?? ""), ui.text(far(p)), ui.button("กลับ", () => ui.back())]
}

ui.app("Make Friend (World)", () => match ui.screen {
  "edit" => editScreen()
  "profile" => profileScreen()
  _ => homeScreen()
})
connect()
