# game2d.w - เกมหลบอุกกาบาต (ปุ่มลูกศรซ้าย/ขวา หรือแตะจอ)
#   เว็บ:   node world.js web game2d.w --serve
#   มือถือ: node world.js flutter game2d.w
use game
use random

let W = 360
let H = 640
let x = 180
let rocks = []
let score = 0
let alive = true
let spawn = 0

fn reset() {
  rocks = []
  score = 0
  alive = true
  x = 180
}

game.start(W, H, dt => {
  game.clear("#0b1020")
  if alive {
    let t = game.touch()
    if game.key("left") or (t.down and t.x < x) { x = x - 260 * dt }
    if game.key("right") or (t.down and t.x > x) { x = x + 260 * dt }
    x = max(20, min(W - 20, x))
    spawn = spawn - dt
    if spawn <= 0 {
      rocks.push({x: random.randint(10, W - 10), y: -20, r: random.randint(10, 26), v: random.randint(140, 320)})
      spawn = 0.45
    }
    for r in rocks {
      r.y = r.y + r.v * dt
      let dx = r.x - x
      let dy = r.y - (H - 60)
      if dx * dx + dy * dy < (r.r + 16) * (r.r + 16) { alive = false }
    }
    rocks = rocks.filter(r => r.y < H + 40)
    score = score + dt
  } else if game.key("space") or game.touch().down {
    reset()
  }
  for r in rocks { game.circle(r.x, r.y, r.r, "#8a7f73") }
  game.circle(x, H - 60, 16, "#4fc3f7")
  game.text("คะแนน {int(score * 10)}", 12, 12, 20, "#ffffff")
  if not alive { game.text("ชนแล้ว! กด space / แตะ เพื่อเล่นใหม่", 30, H / 2, 18, "#ff8a80") }
})
