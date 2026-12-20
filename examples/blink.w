# blink.w - ไฟกระพริบ + อ่านปุ่ม บน ESP32 / Arduino
#   node world.js arduino blink.w   แล้วเปิดโฟลเดอร์ blink/ ใน Arduino IDE
use board

let LED = 2
let BUTTON = 0
let count = 0
board.pin(LED, "out")
board.pin(BUTTON, "pullup")
say("World บน ESP32 พร้อมแล้ว")

type Reading { at: Int, value: Int }
let log: [Reading] = []

fn loop() {
  board.write(LED, true)
  board.wait(300)
  board.write(LED, false)
  board.wait(300)
  count = count + 1
  if not board.read(BUTTON) { say("กดปุ่มแล้ว! นับได้ {count}") }
  log.push(Reading(board.millis(), board.analog(34)))
  if len(log) > 10 { log = log.filter(r => r.at > board.millis() - 5000) }
  let state = match count % 3 {
    0 => "fizz"
    _ => "blink"
  }
  say(state, count)
}
