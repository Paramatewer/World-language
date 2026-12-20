# todo.w - แอป to-do list เขียนด้วย World ล้วนๆ
#   node world.js web todo.w --serve      (เปิด http://localhost:8080 แก้ไฟล์แล้วหน้าเว็บรีโหลดเอง)
#   node world.js web todo.w              (ได้ todo.html ไฟล์เดียว เปิดใน browser ได้เลย)
use ui

type Task { id: Int, text: Text, done: Bool }

let tasks: [Task] = []
let next = 1
for t in ui.load("tasks", []) {
  tasks.push(Task(next, t.text, t.done))
  next = next + 1
}
let draft = ""
let show = "ทั้งหมด"

fn save() { ui.save("tasks", tasks) }

fn add() {
  let t = draft.trim()
  if t == "" { return }
  tasks.push(Task(next, t, false))
  next = next + 1
  draft = ""
  save()
}

fn visible(): [Task] {
  return match show {
    "ค้างอยู่" => tasks.filter(t => not t.done)
    "เสร็จแล้ว" => tasks.filter(t => t.done)
    _ => tasks
  }
}

fn row(t: Task) = ui.row([
  ui.check(t.done, v => {
    t.done = v
    save()
  }),
  ui.text(t.text, {grow: true, color: t.done and "var(--muted)" or nil}),
  ui.button("ลบ", () => {
    tasks = tasks.filter(x => x.id != t.id)
    save()
  }, {class: "w-btn ghost"})
])

fn view() {
  let left = tasks.filter(t => not t.done).len()
  return [
    ui.h1("สิ่งที่ต้องทำ ✅"),
    ui.card([
      ui.row([
        ui.input(draft, v => { draft = v }, "พิมพ์งานใหม่ แล้วกด Enter", {grow: true, enter: add}),
        ui.button("เพิ่ม", add)
      ]),
      ui.select(["ทั้งหมด", "ค้างอยู่", "เสร็จแล้ว"], show, v => { show = v }),
      ui.list(visible(), row),
      len(tasks) == 0 and ui.text("ยังไม่มีงาน ลองพิมพ์ด้านบนดู", {color: "var(--muted)"}),
      ui.line(),
      ui.text("เหลือ {left} งาน จาก {len(tasks)}", {color: "var(--muted)", size: 14})
    ])
  ]
}

ui.app("Todo - World", view)
