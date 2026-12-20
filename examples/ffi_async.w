# ffi_async.w - ตัวอย่าง new / use js / async-await / callback (ต้อง npm install lodash ไว้ข้างๆ หรือลบบรรทัด lodash ออก)
use js
use url
use events
use lodash
use time

# new + class จาก JS
let d = new js.Date(2020, 0, 15)
say(d.getFullYear(), d.getMonth())
let u = new url.URL("https://example.com:8080/a/b?x=1&y=2")
say(u.hostname, u.port, u.pathname, u.searchParams.get("y"))
let em = new events()
let got = []
em.on("hi", name => got.push(name))
em.emit("hi", "World")
em.emit("hi", "คู่หู")
say(got)

# static ของ class
say(js.Date.UTC(2000, 0, 1), js.Array.isArray([1]), js.JSON.stringify({a: [1, 2]}))
say(js.Math.max(3, 9, 2), js.Number.isInteger(5))
say(js.Array.from([1, 2, 3], x => x * 2))

# callback: lambda 1 param ให้ library ที่ส่งหลาย argument
say(lodash.map([1, 2, 3], x => x * 2))
say(js.Array.from("abc", c => c.toUpperCase()))
say([1, 2, 3].map(x => x + 1))
fn two(a, b) = a + b
say(js.Array.from([10, 20], two))   # fn ได้ (a, idx)

# async / await
async fn slow(n) {
  await time.delay(0.01)
  return n * 2
}
async fn main() {
  let a = await slow(21)
  say("slow", a)
  let rs = await js.Promise.all([slow(1), slow(2), slow(3)])
  say(rs)
  try {
    await js.Promise.reject("boom")
  } catch e {
    say("caught", e)
  }
  let f = async x => (await slow(x)) + 1
  say(await f(5))
  let g = async fn(x) { return x }
  say(await g("g"))
  let h = async (x, y) => x + y
  say(await h(1, 2))
  return "main done"
}
say(await main())
say("top-level await ok", await slow(4))
let new = 5
say(new + 1)
