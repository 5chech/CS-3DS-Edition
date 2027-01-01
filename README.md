<p align="center">
  <img src="docs/images/hero_top.png" alt="Counter-Strike: CS 3DS Edition" width="40%">
</p>
 
<p align="center">
  <a href="#download"><img src="https://img.shields.io/badge/Download-0969DA?style=for-the-badge&logo=github&logoColor=white" alt="Download"></a>
  <a href="#installation"><img src="https://img.shields.io/badge/Installation-0969DA?style=for-the-badge" alt="Installation"></a>
  <a href="#features"><img src="https://img.shields.io/badge/Features-0969DA?style=for-the-badge" alt="Features"></a>
  <a href="#controls"><img src="https://img.shields.io/badge/Controls-0969DA?style=for-the-badge" alt="Controls"></a>
  <a href="#help"><img src="https://img.shields.io/badge/Help-0969DA?style=for-the-badge" alt="Help"></a>
  <a href="#disclaimer"><img src="https://img.shields.io/badge/Disclaimer-0969DA?style=for-the-badge" alt="Disclaimer"></a>
</p>
 
<p align="center">
  <b>Counter-Strike 1.6, running on the New Nintendo 3DS. Offline with bots or over local Wi-Fi.</b>
</p>
 
<br>
 
## About
 
**CS 3DS Edition** brings Counter-Strike 1.6 to the New Nintendo 3DS. It runs on the console itself, with no streaming.
 
| Console | Support |
|---|---|
| New Nintendo 3DS / 3DS XL | 🟢&nbsp;&nbsp;Supported |
| New Nintendo 2DS XL | 🟡&nbsp;&nbsp;Should work (untested) |
| Original 3DS, 3DS XL, 2DS | 🔴&nbsp;&nbsp;Not supported *|
 
<sub>*I'd like to support these in future, but their smaller memory and slower processor make it difficult even at 30fps.</sub>
 
---
 
<a id="download"></a>
 
## Showcase
 
<p align="center">
  <img src="docs/images/Final%20render%203ds%20game%20%2Bbook.png" alt="CS 3DS Edition render" width="99%">
</p>
 
<p align="center">
  <img src="docs/images/square-008.png" alt="CS 3DS Edition showcase 1" width="49%">
  <img src="docs/images/square-011.png" alt="CS 3DS Edition showcase 2" width="49%">
  <br>
  <img src="docs/images/square-012.png" alt="CS 3DS Edition showcase 3" width="49%">
  <img src="docs/images/square-015.png" alt="CS 3DS Edition showcase 4" width="49%">
</p>
 
## Download
 
<h3 align="left">Option 1: Download on a computer</h3>
 
<p align="left">
  <a href="https://github.com/5chech/CS-3DS-Edition/releases/latest"><img src="https://img.shields.io/badge/Download-CIA-2ea44f?style=for-the-badge&logo=github&logoColor=white" alt="Download CIA" height="40"></a>
  <br>
  <sub>Copy it to your SD card and install with FBI</sub>
</p>
 
<h3 align="left">Option 2: Scan with your 3DS</h3>
 
<p align="left">
  <img src="docs/images/qr-code.png" alt="QR code to install with FBI" width="160">
  <br>
  <sub>In FBI: <b>Remote Install</b> → <b>Scan QR Code</b></sub>
</p>
 
---
 
<a id="installation"></a>
 
## Installation
 
> [!NOTE]
> You need your own copy of Counter-Strike 1.6. No game files are included.
 
### Section I - What you need
 
- A New Nintendo 3DS with custom firmware. If you don't have it yet, follow [3ds.hacks.guide](https://3ds.hacks.guide/get-started.html) first.
- Your SD card and a way to read it on a computer.
- A copy of Counter-Strike 1.6. [Steam](https://store.steampowered.com/app/10/CounterStrike/) is recommended.
 
### Section II - Install the game
 
> [!TIP]
> Installed with the QR code? Skip to step 6.
> 
1. Download the latest `.cia` from [Releases](https://github.com/5chech/CS-3DS-Edition/releases/latest).
2. Power off your console and put its SD card into your computer.
3. Copy the `.cia` to the SD card.
4. Put the SD card back and power on.
5. Open **FBI**, choose **SD**, select the `.cia`, then **Install CIA**.
6. Open the game once. It shows a **Setup** screen and creates the folders you need. Press **START** to quit.
 
### Section III - Copy your Counter-Strike files
 
1. In Steam, right-click **Half-Life** or **Counter-Strike**, then **Manage** → **Browse local files**.
2. Put your 3DS SD card into your computer.
3. Copy the `cstrike` and `valve` folders into `3ds/cs3ds/runtime/` on the SD card.
 
```text
SD card
└── 3ds
    └── cs3ds
        └── runtime
            ├── cstrike
            └── valve
```
 
> [!NOTE]
> Files from other sources can be used, but they may not work.
 
### Section IV - First start
 
1. Put the SD card back and open the game.
2. Follow the welcome screens.
3. Accept the offer to pack sounds and models. It takes 1-2 minutes but only happens once and makes maps load faster.
 
---
 
<a id="features"></a>
 
## Features
 
| | |
| :--- | :--- |
| **Offline with bots** | Play on your own with bots that can adapt to gameplay. |
| **Local Wi-Fi** | Host a match or join one nearby on Wi-Fi. |
| **Auto Buy** | Buy your usual loadout with one button. |
| **Match options** | Different match options and gameplay aids. |
| **Controls** | Rebind the buttons and change the sensitivity. |
| **Display** | Stereoscopic 3D, brightness, UI scale and wallpapers. |
| **Personalization** | Custom wallpapers, languages and UI sizeings. |
| **Update checker** | Tells you when a new version is out automaticly. |
| **Performance** | Consistent 60 frames while hosting WiFi/local game. |
 
---
 
<a id="controls"></a>
 
## Controls
 
The standard New 3DS layout. You can change it in **Settings** → **Controls**.
 
| Button | Action |
| :--- | :--- |
| **Circle Pad** | <kbd>Move</kbd> |
| **C-Stick** | <kbd>Look</kbd> |
| **R** | <kbd>Fire</kbd> |
| **L** | <kbd>Crouch</kbd> |
| **X** | <kbd>Jump</kbd> |
| **Y** / **D-pad Up** | <kbd>Reload</kbd> |
| **A** | <kbd>Use / Scope</kbd> |
| **B** | <kbd>Buy</kbd> |
| **D-pad Down** | <kbd>Alt fire</kbd> |
| **ZL** / **ZR** | <kbd>Previous / next weapon</kbd> |
 
---
 
<a id="help"></a>
 
## Help
 
| | |
| :--- | :--- |
| **Stuck or not sure?** | [Ask in Q&A](https://github.com/5chech/CS-3DS-Edition/discussions/categories/q-a) |
| **Found a bug?** | [Report it](https://github.com/5chech/CS-3DS-Edition/issues/new/choose) |
| **Have an idea?** | [Suggest a feature](https://github.com/5chech/CS-3DS-Edition/discussions) |
 
---
 
<a id="disclaimer"></a>
 
## Disclaimer
 
CS 3DS Edition is an unofficial, fan-made project. It is not affiliated with, endorsed by or associated with Valve or Nintendo.
 
Counter-Strike, Half-Life and their content and trademarks belong to their respective owners. This project grants no rights to them. You are responsible for owning the game and following the laws and licence terms that apply to you.
 
It is provided as-is, without warranty. Use it at your own risk.
 
It is built on [Xash3D FWGS](https://github.com/FWGS/xash3d-fwgs), [cs16-client](https://github.com/Velaron/cs16-client), [ReGameDLL](https://github.com/s1lentq/ReGameDLL_CS) and [picaGL](https://github.com/masterfeizz/picaGL).
 
