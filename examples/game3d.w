# game3d.w - ฉาก 3D (เว็บ): กล่องหมุน + บังคับลูกบอลด้วยปุ่มลูกศร
#   node world.js web game3d.w --serve
use game3d

await game3d.init()
game3d.plane(20, 20, "#2e7d32")
let box = game3d.box(1.5, 1.5, 1.5, "orange")
box.y = 1
let ball = game3d.sphere(0.5, "#42a5f5")
ball.y = 0.5
ball.x = 3
game3d.camera(0, 6, 10, 0, 0, 0)

game3d.start(dt => {
  box.ry = box.ry + dt
  box.rx = box.rx + dt * 0.5
  if game3d.key("left") { ball.x = ball.x - 4 * dt }
  if game3d.key("right") { ball.x = ball.x + 4 * dt }
  if game3d.key("up") { ball.z = ball.z - 4 * dt }
  if game3d.key("down") { ball.z = ball.z + 4 * dt }
})
