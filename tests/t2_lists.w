fn fill(xs: [Int], n: Int) {
  for i in 0..n { xs.push(i * i) }
}
fn total(xs: [Int]): Int {
  let t = 0
  for x in xs { t = t + x }
  return t
}
let a: [Int] = []
fill(a, 6)
say(a, len(a), a.len(), total(a), a.sum())
a[0] = 99
a[-1] = 7
say(a, a[0], a[-2])
let names = ["b", "a", "c"]
names.push("d")
for n in names { say(n) }
say(names, len(names))
let fl: [Num] = [1, 2.5]
say(fl, fl.sum(), [1, 2.5, 3])
let flags = [true, false]
flags.push(1 > 2)
say(flags, flags[2])
let empty: [Text] = []
say(empty, len(empty), "e:{empty}")
