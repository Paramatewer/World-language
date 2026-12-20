type User { name: Text, boss: User? }

fn find(xs: [User], n: Text): User? {
  for u in xs {
    if u.name == n { return u }
  }
  return nil
}

let a = User("A", nil)
let b = User("B", a)
let all = [a, b]

let f = find(all, "B")
if f != nil { say("found", f.name) }
let g = find(all, "Z")
say(g?.name, g?.name ?? "none", (g ?? a).name)

fn bossName(u: User): Text {
  let bo = u.boss
  if bo == nil { return "-" }
  return bo.name
}
say(bossName(a), bossName(b))

let t: Text? = nil
say(t ?? "default")
t = "hi"
if t and t.len() > 1 { say(t.upper()) }
if t != nil and t.has("h") { say("has h") }
fn len2(x: Text?): Int {
  if not x { return 0 }
  return x.len()
}
say(len2(nil), len2("abc"))
let n: Int? = nil
say((n ?? 1) + 1)
let ys = [1, nil, 3]
say(ys)
say(b.boss?.name, a.boss?.name)
fn loop(): Int {
  while true { return 1 }
}
fn pick(x: Int): Text {
  if x > 0 { return "pos" } else { return "neg" }
}
say(loop(), pick(1))
