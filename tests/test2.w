# test2.w - ฟีเจอร์ใหม่ใน v0.3: import, type, try/catch, annotation
import "lib/util"
import "lib/util" as u2

type User { name: Text, age: Int }

let u = User("คู่หู", 30)
say(u, u.name, u.age, type(u))
u.age = u.age + 1
say(u.age, u.keys(), u == User("คู่หู", 31))

fn older(p: User, years: Int): User {
  return User(p.name, p.age + years)
}
say(older(u, 5).age)

# import: เรียกฟังก์ชัน/struct จากอีกไฟล์ และ live binding ของ let
say(util.add(2, 3), util.version, util.dist2(util.Point(3, 4)))
util.bump()
util.bump()
say("counter =", util.counter, "| u2 เป็นโมดูลเดียวกัน:", u2.counter)

# try / catch / throw
try { throw "boom" } catch e { say("caught:", e) }
try { throw {code: 7} } catch e { say("code", e.code) }
try { say(1 / 0) } catch e { say("err:", e) }
try { say([1][9]) } catch e { say("err:", e) }

fn risky(n: Int): Int {
  if n > 2 { throw "too big: {n}" }
  return n
}
say(attempt(() => risky(5), -1), risky(1))
try { risky(9) } catch { say("catch ไม่มีตัวแปรก็ได้") }

# catch ซ้อนกัน + return จากใน try
fn safe_div(a, b) {
  try { return a / b } catch e { return "div error: {e}" }
}
say(safe_div(6, 3), safe_div(1, 0))

# arity ตอนรัน (เรียกผ่านตัวแปรที่ checker ไม่รู้ชนิด)
fn f2(a, b) = a + b
fn call1(h) = h(1)
try { call1(f2) } catch e { say(e) }

# annotation + Num/Int
let price: Num = 10
let tags: [Text] = ["a", "b"]
fn half(x: Num): Num = x / 2
say(price, tags, half(5))
say(u)
