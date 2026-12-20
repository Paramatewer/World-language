# test.w - ชุดทดสอบ ต้องได้ผลเหมือนกันทั้ง Python interpreter และ JS compiler

# ตัวเลข / การคำนวณ
say(1 + 2 * 3, 7 / 2, 6 / 3, -7 % 3, 10 % 4, 2 * (3 + 4))
say("a" + 1, 1 + "b", [1, 2] + [3])

# let ซ้ำใน scope เดียวกัน และ shadow (x = x + 1 ใน function ต้องอ้าง x ตัวนอก)
let x = 1
let x = x + 10
fn shadow() {
  let x = x + 1
  return x
}
say(x, shadow(), x)

# if / else if / else
fn grade(n) {
  if n >= 80 { return "A" } else if n >= 50 { return "B" } else { return "C" }
}
say(grade(90), grade(60), grade(10))

# recursion
fn fib(n) {
  if n < 2 { return n }
  return fib(n - 1) + fib(n - 2)
}
say("fib", (0..10).map(i => fib(i)))

# closure / higher-order
fn counter() {
  let c = 0
  return () => {
    c = c + 1
    return c
  }
}
let a = counter()
let b = counter()
say(a(), a(), a(), b())
fn compose(f, g) = v => f(g(v))
say(compose(n => n + 1, n => n * 2)(5))
say(((x) => x * 2)(4))

# list
let xs = [5, 3, 8, 1]
say(xs.sort(), xs.reverse(), xs.len(), xs.sum(), xs.join("-"))
xs.push(9)
xs[0] = 100
say(xs, xs[-1], xs[1])
say([[1, 2], [3, "x"]], [])

# map
let m = {name: "World", "ver": 2}
m.extra = true
m["k"] = [1, 2]
say(m, m.name, m["ver"], m.keys(), m.values(), m.len())

# string
let s = "  Hello World  "
say(s.trim().upper(), s.trim().lower(), s.trim().split(" "), s.has("World"), s.len())
let name = "คู่หู"
say("สวัสดี {name}! {1 + 2} {[1, 2].len()} {m.name}")
say("quote: \"hi\" \\ tab[\t]")

# loops
let total = 0
for i in 1..6 { total = total + i }
say("total", total)
let n = 0
while n < 3 {
  n = n + 1
  if n == 2 { say("two") }
}
for ch in "abc" { say(ch) }
for k in {p: 1, q: 2} { say(k) }

# and / or / not (คืนค่าแบบ Python)
say(0 or "default", "x" and "y", nil or 5, not 0, not [1], [] or "empty", 1 and 0)
say(1 == 1, 1 != 2, "a" == "a", [1, [2]] == [1, [2]], nil == nil, 3 >= 3, 2 < 1)

# nil / bool
fn nothing() { return }
say(nothing(), true, false, nil)
say(len("abc"), len([1, 2]), str(12) + "!", int("42") + 1, int(3.9), abs(-4), min(3, 1, 2), max([4, 9, 2]))
say(type(1), type("s"), type([1]), type({a: 1}), type(nil), type(true))

# attempt (จับ error)
say(attempt(() => 1 / 0), attempt(() => [1][5], "fallback"))

# ชื่อตัวแปรที่ซ้ำกับ reserved word ของ JS
let class = "c"
let new = 2
fn delete(this) = this * new
say(class, delete(21))

# function ส่งเป็น argument และ return ที่ต้นฟังก์ชัน
fn apply_twice(f, v) = f(f(v))
say(apply_twice(n => n * 3, 2))
say("done")
