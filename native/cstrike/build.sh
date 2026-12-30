#!/usr/bin/env bash
set -euo pipefail
: "${CZ_BASELINE_ROOT:?prepared source root required}"
cd "$CZ_BASELINE_ROOT"
export PATH="$DEVKITARM/bin:$DEVKITPRO/tools/bin:$PATH"
mkdir -p logs
failed=0
# Profile-guided compiling. native/pgo holds what a recorded run did (tools/pgo); normal builds
# use it. CZ_PGO=generate builds a throwaway that records, CZ_PGO=off builds without.
# The game server is left out: with the recorder in it, it crashes as a player joins.
PGO=""
NATIVE_PGO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/pgo"
HERE="$(cygpath -m "$PWD")"; HERE="${HERE%%/*}" # the build drive, such as S:
case "${CZ_PGO:-use}" in
 generate) PGO="-fprofile-generate=sdmc:/3ds/cs3ds/pgo -fprofile-prefix-path=$HERE -fprofile-exclude-files=host.c -fno-profile-values -DCZ_PGO_GENERATE" ;;
  # Loop and code copying stay off: they grew the program and lost the gain on the old 3DS's
  # 16 KB code cache (cache model, 27 December 2026).
 use) if [ -d "$NATIVE_PGO" ]; then
   mkdir -p pgo; cp -r "$NATIVE_PGO"/. pgo/
   PGO="-fprofile-use=${HERE}pgo -fprofile-prefix-path=$HERE -fprofile-partial-training -fno-profile-values -fno-unroll-loops -fno-peel-loops -fno-tracer -fno-unswitch-loops -fno-ipa-cp-clone -Wno-missing-profile -Wno-coverage-mismatch"
  fi ;;
esac
echo "Profile: ${PGO:-none}"
for stage in client server; do
    directory=csclient/cl_dll
    if [ "$stage" = server ]; then directory=regamelite/dlls; fi
    if [ -f "logs/cs-$stage.log" ]; then cp "logs/cs-$stage.log" "logs/cs-$stage-$(date +%s%N).log"; fi
    echo "Compiling CS $stage"
    if ! make -C "$directory" -f Makefile.3ds -j"${CZ_JOBS:-8}" "CXX=$DEVKITARM/bin/arm-none-eabi-g++ $([ "$stage" = server ] || echo "$PGO")" > "logs/cs-$stage.log" 2>&1; then
        tail -n 15 "logs/cs-$stage.log"
        failed=1
    fi
done
if [ "$failed" -ne 0 ]; then exit "$failed"; fi
ROOT=$PWD
OLDC="CC=$DEVKITARM/bin/arm-none-eabi-gcc -std=gnu11 -g -fno-strict-aliasing $PGO"
OLDCXX="CXX=$DEVKITARM/bin/arm-none-eabi-g++ -g -fno-strict-aliasing $PGO"
run_make() {
 local stage=$1 directory=$2; shift 2
 echo "Compiling $stage"
 if [ -f "logs/$stage.log" ]; then cp "logs/$stage.log" "logs/$stage-$(date +%s%N).log"; fi
 if ! make -C "$directory" -j"${CZ_JOBS:-8}" "$@" > "logs/$stage.log" 2>&1; then tail -n 20 "logs/$stage.log"; return 1; fi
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
rm -f -- Xash3DS/cs3ds.smdh
run_make engine Xash3DS "CZ_HTTPS_PORTLIBS=$ROOT/cz-https-portlibs" TARGET=cs3ds "APP_TITLE=CS 3DS Edition" "APP_DESCRIPTION=Counter-Strike 1.6 for New 3DS. github.com/5chech/CS-3DS-Edition" APP_AUTHOR=5chech "$OLDC" "$OLDCXX"
echo "CS executable compiled; ABI and asset checks still required."

