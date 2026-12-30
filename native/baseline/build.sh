#!/usr/bin/env bash
set -euo pipefail
: "${CZ_BASELINE_ROOT:?prepared source root required}"
cd "$CZ_BASELINE_ROOT"
ROOT=$PWD
export PATH="$DEVKITARM/bin:$DEVKITPRO/tools/bin:$PATH"
OLDC="CC=$DEVKITARM/bin/arm-none-eabi-gcc -std=gnu11 -g -fno-strict-aliasing"
OLDCXX="CXX=$DEVKITARM/bin/arm-none-eabi-g++ -g -fno-strict-aliasing"
mkdir -p "$ROOT/logs" "$ROOT/Xash3DS/lib" "$ROOT/Xash3DS/include/GL"
run_make() {
    local stage=$1 directory=$2; shift 2
    echo "== $stage"
    if ! make -C "$directory" -j4 "$@" > "$ROOT/logs/$stage.log" 2>&1; then
        tail -n 65 "$ROOT/logs/$stage.log"
        return 1
    fi
    echo "== $stage passed"
}
run_make picagl "$ROOT/picaGL" "$OLDC" "$OLDCXX"
cp "$ROOT/picaGL/lib/libpicaGL.a" "$ROOT/Xash3DS/lib/"
cp "$ROOT/picaGL/include/GL/"* "$ROOT/Xash3DS/include/GL/"
run_make client "$ROOT/hlsdk_3ds/cl_dll" -f Makefile.3ds "$OLDC" "$OLDCXX"
cp "$ROOT/hlsdk_3ds/cl_dll/libclient.a" "$ROOT/Xash3DS/lib/"
run_make server "$ROOT/hlsdk_server/dlls" "$OLDC" "$OLDCXX"
cp "$ROOT/hlsdk_server/dlls/libserver.a" "$ROOT/Xash3DS/lib/"
run_make menu "$ROOT/Xash3DS/mainui_3ds" -f Makefile.3ds "$OLDC" "$OLDCXX"
cp "$ROOT/Xash3DS/mainui_3ds/libmainui.a" "$ROOT/Xash3DS/lib/"
for lib in client mainui; do
    arm-none-eabi-objcopy --redefine-syms="$ROOT/symbol-maps/$lib.txt" "$ROOT/Xash3DS/lib/lib$lib.a" "$ROOT/Xash3DS/lib/lib$lib.namespaced.a"
    arm-none-eabi-ranlib "$ROOT/Xash3DS/lib/lib$lib.namespaced.a"
    mv "$ROOT/Xash3DS/lib/lib$lib.namespaced.a" "$ROOT/Xash3DS/lib/lib$lib.a"
done
run_make engine "$ROOT/Xash3DS" TARGET=cs3ds "APP_TITLE=CS 3DS Edition Baseline" "APP_DESCRIPTION=Half-Life engine test" "$OLDC" "$OLDCXX"
echo "Engine compiled; symbol and package review still required."
