#!/usr/bin/env bash
set -euo pipefail
: "${CZ_BASELINE_ROOT:?prepared source root required}"
cd "$CZ_BASELINE_ROOT"
export PATH="$DEVKITARM/bin:$DEVKITPRO/tools/bin:$PATH"
mkdir -p logs
failed=0
for stage in client server; do
    directory=csclient/cl_dll
    if [ "$stage" = server ]; then directory=regamelite/dlls; fi
    if [ -f "logs/cs-$stage.log" ]; then cp "logs/cs-$stage.log" "logs/cs-$stage-$(date +%s%N).log"; fi
    echo "Compiling CS $stage"
    if ! make -C "$directory" -f Makefile.3ds -j4 > "logs/cs-$stage.log" 2>&1; then
        tail -n 15 "logs/cs-$stage.log"
        failed=1
    fi
done
if [ "$failed" -ne 0 ]; then exit "$failed"; fi
ROOT=$PWD
OLDC="CC=$DEVKITARM/bin/arm-none-eabi-gcc -std=gnu11 -g -fno-strict-aliasing"
OLDCXX="CXX=$DEVKITARM/bin/arm-none-eabi-g++ -g -fno-strict-aliasing"
run_make() {
 local stage=$1 directory=$2; shift 2
 echo "Compiling $stage"
 if [ -f "logs/$stage.log" ]; then cp "logs/$stage.log" "logs/$stage-$(date +%s%N).log"; fi
 if ! make -C "$directory" -j4 "$@" > "logs/$stage.log" 2>&1; then tail -n 20 "logs/$stage.log"; return 1; fi
}
mkdir -p Xash3DS/lib Xash3DS/include/GL
run_make picagl picaGL "$OLDC" "$OLDCXX"
cp picaGL/lib/libpicaGL.a Xash3DS/lib/
cp picaGL/include/GL/* Xash3DS/include/GL/
run_make menu Xash3DS/mainui_3ds -f Makefile.3ds "$OLDC" "$OLDCXX"
cp csclient/cl_dll/libclient.a Xash3DS/lib/
cp regamelite/dlls/libserver.a Xash3DS/lib/
cp Xash3DS/mainui_3ds/libmainui.a Xash3DS/lib/
"$CZ_NODE" "$CZ_NAMESPACE"
# Rebuild launcher metadata when build-time title options change.
rm -f -- Xash3DS/cz3ds.smdh
run_make engine Xash3DS "CZ_HTTPS_PORTLIBS=$ROOT/cz-https-portlibs" TARGET=cz3ds "APP_TITLE=Counter-Strike 3DS EDITION" "APP_DESCRIPTION=Counter-Strike for Nintendo 3DS" "$OLDC" "$OLDCXX"
echo "CS executable compiled; ABI and asset checks still required."

