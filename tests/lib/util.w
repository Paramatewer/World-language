# lib/util.w - โมดูลตัวอย่าง (ชื่อที่ขึ้นต้นด้วย _ เป็น private)
type Point { x: Int, y: Int }

let version = "1.0"
let counter = 0

fn add(a: Int, b: Int): Int = a + b
fn dist2(p: Point): Int = p.x * p.x + p.y * p.y
fn bump() { counter = counter + 1 }
fn _secret() = 42
