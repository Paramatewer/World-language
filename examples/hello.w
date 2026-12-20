# hello.w - ตัวอย่างภาษา World
use math

let name = "World"
say("สวัสดี {name}!")

fn fact(n) {
  if n <= 1 { return 1 }
  return n * fact(n - 1)
}
say("5! =", fact(5))

fn double(x) = x * 2
say(double(21))

let nums = 1..11
let evens = nums.filter(n => n % 2 == 0)
say("evens:", evens, "sum:", evens.sum())
say("squares:", nums.map(n => n * n))

let user = {name: "คู่หู", age: 30}
user.age = user.age + 1
say("{user.name} อายุ {user.age}")

fn counter() {
  let c = 0
  return () => {
    c = c + 1
    return c
  }
}
let next = counter()
say(next(), next(), next())

let i = 0
while i < 3 {
  say("loop", i)
  i = i + 1
}

for n in 1..4 {
  if n % 2 == 0 { say(n, "even") } else { say(n, "odd") }
}

say("sqrt(16) =", math.sqrt(16))
say("hello".upper(), ["a", "b"].join("-"))
