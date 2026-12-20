import "lib/m"
fn level2(xs) {
  let y = m.get(xs, 10)
  return y
}
fn level1() {
  return level2([1, 2, 3])
}
say("start")
say(level1())
