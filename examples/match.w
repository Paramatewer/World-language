type User { name: Text, age: Int }
type Dog { name: Text }

fn describe(x) = match x {
  nil => "nothing"
  0 => "zero"
  1, 2, 3 => "small"
  4..10 => "medium"
  Int => "big int {x}"
  Num => "decimal"
  "hi", "hello" => "greeting"
  Text => "text of {x.len()}"
  User => "user {x.name}"
  List => "list of {len(x)}"
  _ => "something else"
}
for v in [nil, 0, 2, 7, 99, 1.5, "hi", "abc", User("A", 3), [1, 2], {a: 1}, Dog("rex")] {
  say(describe(v))
}

fn grade(n: Int): Text {
  match n {
    s if s >= 80 => { return "A" }
    s if s >= 50 => { return "B" }
    _ => { return "C" }
  }
}
say(grade(90), grade(60), grade(1))

let cmd = "stop"
match cmd {
  "go" => say("going")
  "stop" => {
    say("stopping")
    say("stopped")
  }
  other => say("unknown {other}")
}
let t: Text? = nil
say(match t { nil => "none"  _ => t.upper() })
t = "abc"
say(match t { nil => "none"  _ => t.upper() })
let b = true
let label = match b { true => "yes"  false => "no" }
say(label.upper())
use time
async fn later(x) {
  await time.delay(0)
  return x * 10
}
let r = match 2 { 2 => await later(2)  _ => 0 }
say(r)
fn match(x) = x + 1
say(match(1))
