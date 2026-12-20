# เรียก C library จาก World (native)
extern fn hypot(x: Num, y: Num): Num
extern fn getpid(): CInt
extern fn getenv(name: Text): Text
extern "sqlite3" fn sqlite3_libversion(): Text
extern "z" fn zlibVersion(): Text
say("hypot", hypot(3.0, 4.0))
say("pid > 0:", getpid() > 0)
say("HOME:", getenv("HOME"))
say("missing:", getenv("NOPE_NOT_SET") == "")
say("sqlite", sqlite3_libversion())
say("zlib", zlibVersion())
