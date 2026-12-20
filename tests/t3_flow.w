let counter = 0
fn bump(by: Int): Int {
  counter = counter + by
  return counter
}
fn is_even(n: Int): Bool {
  if n == 0 { return true }
  return is_odd(n - 1)
}
fn is_odd(n: Int): Bool {
  if n == 0 { return false }
  return is_even(n - 1)
}
fn gcd(a: Int, b: Int): Int {
  while b != 0 {
    let t = b
    b = a % b
    a = t
  }
  return a
}
fn find_first_sq(limit: Int): Int {
  for i in 1..1000 {
    if i * i > limit { return i }
  }
  return -1
}
fn fib(n: Int): Int {
  if n < 2 { return n }
  return fib(n - 1) + fib(n - 2)
}
fn greet(who: Text) = say("hello {who}")
fn sq(x: Int) = x * x

# ลำดับการประเมิน argument ต้องซ้ายไปขวาเหมือน JS
let seq = 0
fn tick(): Int {
  seq = seq + 1
  return seq
}
say(tick(), tick(), tick())
say(tick() - tick() * 10)
let r = [tick(), tick()]
say(r, "t{tick()}{tick()}", tick() + seq)

# shadowing
let x = 1
if x == 1 {
  let x = x + 10
  say("inner", x)
  if true {
    let x = x * 2
    say("inner2", x)
  }
  say("inner again", x)
}
say("outer", x)
let y = 5
for y in 0..2 { say("loop y", y) }
say("y still", y)
let i = 100
for i in 0..2 {
  i = i + 50
  say(i)
}
say(i)
say(is_even(10), is_odd(7), gcd(48, 18), find_first_sq(50), find_first_sq(2000000), fib(20))
say(bump(5), bump(2), counter)
greet("คู่หู")
say(sq(7), sq(sq(3)))
