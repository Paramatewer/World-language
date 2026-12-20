let a = 7
let b = 2
say(a + b, a - b, a * b, a / b, a % b, -a % 3, a % -3)
say(0.1 + 0.2, 1 / 3, 100 / 3, 2.5 * 2, 10 / 4, 1.5 + 1, 6 / 3)
let big = 1000000 * 1000000
say(big, big * 1000, 123456789 * 1000)
let x: Num = 3
say(x, x / 2, x * 1.5, -x, x % 2, -7.5 % 2)
say(1 < 2, 2 <= 2, 3 > 4, 1 == 1.0, 2 != 3, "a" < "b", "b" == "b", "abc" >= "abd")
say(true and false, true or false, not true, not (1 > 2))
say("n=" + 5, 5 + "n", "x" + 1.5, "t:" + true, "l:" + [1, 2])
let s = "pi"
say("{s} is {3.14159} and {1 / 4} and {2 * 3} ok", 1000000 * 1.5, 0.000001 * 5)
say(min(3, 1, 2), max(1.5, 2), abs(-4), abs(-2.5), int(3.9), int(-3.9), num(2), int("42") + 1, num("2.5") * 2)
say(str(12) + "!", str(1.5), str(false), int(" 7 "), num(""), -0.0)
