# CZ3DS

An experimental Counter-Strike 1.6 port for New Nintendo 3DS, built on Xash3DS with a native handheld interface. It is in beta. Offline maps and bots have been tested on hardware; local Wi-Fi play has been tested with a New 3DS host and an Azahar client. Automatic discovery and first-join reliability against a physical host remain under test.

## Build

Install devkitPro/devkitARM, the 3DS curl, Mbed TLS and zlib port libraries, and Node.js. Clone this repository with its pinned submodules, supply your own legally obtained Counter-Strike and Half-Life data in `Half-Life/`, then run `node tools/sources.mjs check` and `./tools/build-cstrike.ps1` in PowerShell. Build and packaging details are in the scripts. Game assets and the optional private menu artwork pack are deliberately absent from this repository. The menu has a fallback when the artwork pack is unavailable.

## Install

For an available compiled build, copy `sd-card/3ds/cz3ds/cz3ds.3dsx` to the same path on the 3DS SD card. The application also needs data derived from your own game installation in `3ds/cz3ds/runtime/`. Launch the 3DSX through Homebrew Launcher on a New Nintendo 3DS. Both players in a Wi-Fi match need the same executable and game data. This beta does not include a CIA.

## Status

The current source version is `0.31.0-beta`. Offline matches go up to 5v5. The Wi-Fi player limit can be set from 2 to 12; more than 5 human players is untested. Bots work on maps with compatible navigation data; some maps cannot use them. Local Wi-Fi requires both devices on the same network. Physical two-console play has been exercised. The first-shot performance hitch and loading performance across devices remain under investigation. See [CHANGELOG.md](CHANGELOG.md) for published milestones.

Third-party source remains in its upstream repositories as pinned submodules. No proprietary game files are included.
## Community wallpaper experiment

The community downloader worked in testing and is archived locally. The main build uses the local wallpaper library. Downloading from GitHub would require ongoing maintenance as hosting and certificate requirements change, and we expect little use.
