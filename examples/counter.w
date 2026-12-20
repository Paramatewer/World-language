use ui
let n = 0
ui.app("Counter", () => [
  ui.h1("กดแล้วนับ: {n}"),
  ui.row([ui.button("+1", () => { n = n + 1 }), ui.button("รีเซ็ต", () => { n = 0 })])
])
