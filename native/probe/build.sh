#!/usr/bin/env bash
# Runs inside the pinned official devkitPro image; source mounted read-only at /src.
set -euo pipefail
: "${DEVKITPRO:?DEVKITPRO must identify the devkitPro toolchain}"
: "${DEVKITARM:?DEVKITARM must identify devkitARM}"
out=${1:?output directory required}
build_id=${2:?build identifier required}
mkdir -p "$out"
export PATH="$DEVKITARM/bin:$DEVKITPRO/tools/bin:$PATH"
arm-none-eabi-gcc --version > "$out/compiler.txt"
command -v pacman >/dev/null && pacman -Q > "$out/packages.txt"
flags=(-march=armv6k -mtune=mpcore -mfloat-abi=hard -mtp=soft -mword-relocations -D__3DS__ -std=gnu11 -g -O2 -Wall -Wextra -Werror -ffunction-sections -fdata-sections)
flags+=("-DCZ3DS_BUILD_ID=\"$build_id\"")
arm-none-eabi-gcc "${flags[@]}" -I"$DEVKITPRO/libctru/include" -c /src/main.c -o "$out/probe.o"
arm-none-eabi-gcc "${flags[@]}" -specs=3dsx.specs "$out/probe.o" -L"$DEVKITPRO/libctru/lib" -Wl,--gc-sections,-Map,"$out/probe.map" -lctru -lm -o "$out/cz3ds-probe.elf"
3dsxtool "$out/cz3ds-probe.elf" "$out/cz3ds-probe.3dsx"
