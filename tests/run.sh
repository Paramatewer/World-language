#!/bin/bash
# ชุดทดสอบของ World: ./tests/run.sh
#   JS target ต้องได้ผลตรงกับ tests/expected, ทุกตัวอย่างต้องผ่าน check,
#   ถ้ามี cc / dart / cargo ในเครื่อง จะเทียบผลของ native / Dart / Rust กับ JS ด้วย
cd "$(dirname "$0")/.."
W="node $PWD/world.js"; pass=0; fail=0
ok() { echo "✓ $1"; pass=$((pass+1)); }
bad() { echo "✗ $1"; fail=$((fail+1)); }

for t in test test2; do
  (cd tests && $W $t.w > /tmp/world_$t.out 2>&1) && cmp -s /tmp/world_$t.out tests/expected/$t.out && ok "js $t.w" || bad "js $t.w"
done
for f in examples/*.w; do $W check $f > /dev/null 2>&1 && ok "check $f" || bad "check $f"; done
for f in tests/errors/*.w; do (cd tests/errors && $W $(basename $f) 2>&1 | grep -q -- "-->") && ok "error points to a line: $f" || bad "error line: $f"; done

compare() { # compare <name> <build+run command using $f>
  local name=$1; shift
  for f in tests/t1_numbers.w tests/t2_lists.w tests/t3_flow.w tests/e_div.w tests/e_idx.w tests/e_int.w tests/e_mod.w tests/e_set.w; do
    $W $f > /tmp/w_js.out 2>/tmp/w_js.err; je=$?
    eval "$@" > /tmp/w_x.out 2>/tmp/w_x.err; xe=$?
    if cmp -s /tmp/w_js.out /tmp/w_x.out && [ $je = $xe ] && cmp -s <(head -2 /tmp/w_js.err) <(grep -v "^\s*$" /tmp/w_x.err | grep -v "Woah\|superuser\|📎\|^  /$" | head -2); then ok "$name $f"; else bad "$name $f"; fi
  done
}
command -v cc > /dev/null && compare native '$W native $f -o /tmp/w_nat --quiet > /dev/null && /tmp/w_nat'
command -v dart > /dev/null && compare dart '$W dart $f -o /tmp/w_dart > /dev/null && dart run /tmp/w_dart/main.dart'
command -v cargo > /dev/null && compare rust '$W rust $f -o /tmp/w_rs > /dev/null && (cd /tmp/w_rs && cargo run --release -q)'

echo "ผ่าน $pass / $((pass+fail))"
[ $fail = 0 ]
