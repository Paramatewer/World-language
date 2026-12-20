type Point { x: Int, y: Int }
type Person { name: Text, age: Int, tags: [Text], home: Point }

let p = Person("คู่หู", 30, ["dev", "mac"], Point(1, 2))
p.age = p.age + 1
p.home.x = 10
say(p)
say(p.name, p.age, p.home, p.tags.len())

let ages = {a: 1, b: 2}
ages["c"] = 3
ages.d = 4
say(ages, ages["b"], ages.c, ages.keys(), ages.values(), len(ages))
for k in ages { say(k, ages[k]) }
let scores: {Num} = {}
scores["x"] = 1.5
say(scores)

let xs = [3, 1, 2]
let doubled = xs.map(x => x * 2)
let big = xs.filter(x => x > 1)
say(doubled, big, xs.sort(), xs.reverse(), xs.join("-"))
let names = [p, Person("B", 5, [], Point(0, 0))].map(q => q.name)
say(names)
let grid = [[1, 2], [3]]
say(grid, grid[0][1])

# closures share variables (เหมือน JS)
fn counter() {
  let c = 0
  return () => {
    c = c + 1
    return c
  }
}
let a = counter()
a()
say(a(), a())
let k = 10
let addk = (x: Int) => x + k
k = 20
say(addk(1))
fn twice(x: Int): Int = x * 2
let f = twice
say(f(21), [1, 2].map(twice))
let adders = [1, 2, 3].map(i => (x: Int) => x + i)
say(adders[2](10))

# match
fn grade(n: Int): Text = match n {
  s if s >= 80 => "A"
  50..80 => "B"
  0 => "zero"
  _ => "C"
}
say(grade(90), grade(60), grade(0), grade(10))
match "go" {
  "stop" => say("stop")
  "go", "run" => say("going")
  _ => say("?")
}
say("TEXT".lower(), " a b ".trim().split(" "), "abc".has("b"))
