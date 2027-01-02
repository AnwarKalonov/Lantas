# Third-party notices

## OpenPhoneUse

Lantas for Android uses screen-reading and phone-control code adapted from
[OpenPhoneUse](https://github.com/joungminsung/OpenPhoneUse).

```
MIT License

Copyright (c) 2026 joungminsung

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Files:

- `android/app/src/main/java/app/lantas/mobile/device/UiNode.kt` — the `Bounds`,
  `UiNode` and `ScreenSnapshot` screen model, copied and repackaged from
  OpenPhoneUse.
- `android/app/src/main/java/app/lantas/mobile/device/LantasAccessibilityService.kt`
  — the screen reader, node matching and gesture approach, adapted from
  OpenPhoneUse's `AccessibilityTreeReader`, `TreeCompressor` and
  `AccessibilityDeviceController`.
- The safety rules in the assistant prompt (ask before payments, security
  changes, deletes and sends; never type passwords) follow OpenPhoneUse too.
- In 1.67.0 the numbered screen list, folding labels into clickable rows,
  scroll hints (`more-below` / `more-above`), index actions, `batch` steps,
  fresh-screen-after-every-action, screen elision and loose tool-call parsing
  follow OpenPhoneUse's design (its `ScreenToolSpecs`, `ToolExecutor` and
  `AgentPrompt` rules). The code is Lantas's own, written in TypeScript and
  Kotlin on top of the files above.

## Smart Island and Boring Notch (reference only)

The Android notch (`LantasNotchService.kt`, `LantasNotchView.kt`,
`LantasNotchData.kt`, `LantasNotchMascot.kt`, `LantasBoardStore.kt`,
`LantasNotificationListener.kt`) and its Lantas AI bar, Shelf & Clipboard,
music player, timer card, customizer and placement mode are an original Kotlin
implementation written for Lantas. It uses Android's public APIs (accessibility
overlay and overlay windows, `MediaSessionManager`, `NotificationListenerService`,
Clock notification actions, `AlarmManager`, `FileProvider` and the share sheet). The animated cloud mascot
uses the same silhouette and face grammar as the Lantas mascot in `mobile/src/lib/mascot.ts`.
The desktop notch reference is Lantas's own `LantasLiveNotchView.swift`.
[Smart Island](https://github.com/agupta07505/SmartIsland) (GPL-3.0), Boring
Notch, Dynamic Island, Dot Island and Material Island were used only as
feature and look references for Android smart-notch overlays (cutout
geometry, compact/expanded stages, music, widgets, drag shelf, themes). No
source code from them is included in this app, so their licenses do not apply
to the Lantas APK.
