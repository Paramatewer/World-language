use py
use py.numpy as np
use py.cv2
use py.math as pm
use py.os.path as osp

say("cv2", cv2.__version__, "numpy", np.__version__)
say(pm.sqrt(16), pm.pi, osp.join("a", "b"))

let img = np.zeros(tuple([60, 80, 3]), "uint8")
say(img.shape, img.shape[0], type(img), img.dtype)
cv2.rectangle(img, tuple([10, 10]), tuple([30, 40]), tuple([0, 0, 255]), -1)
say("sum", int(img.sum()), "pixel", img[20][20])
let flipped = cv2.flip(img, 1)
say("flipped pixel", flipped[20][59], len(flipped))
let ok = cv2.imwrite("/tmp/world_py.png", img)
say("write", ok)
let back = cv2.imread("/tmp/world_py.png")
say("read back", back.shape)
let r = attempt(() => cv2.imread_nope("x"), "caught")
say(r)

# callbacks: Python เรียกฟังก์ชันของ World
let bi = py.eval("__builtins__")
say(bi.sorted(["pear", "fig", "banana"], py.kw({key: w => len(w)})))
say(bi.list(bi.map(x => x * 10, [1, 2, 3])))
let fr = py.import("functools")
say(fr.reduce((a, b) => a + b, [1, 2, 3, 4]))

# dict / list conversion
let d = py.eval("\{'a': 1, 'b': [1, 2, (3, 4)], 'c': None\}")
say(d, d.b[2][1])
for x in np.arange(3) { say("np item", x) }
if np.array([1]) { say("truthy array") }
try {
  py.eval("1/0")
} catch e {
  say("error:", e)
}
say(py.eval("10**20"), py.eval("float('inf')"))
