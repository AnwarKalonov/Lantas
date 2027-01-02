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

The Android notch overlay (`LantasNotchService.kt`, `LantasNotchView.kt`,
`LantasNotchData.kt`, `LantasNotchMascot.kt`, `LantasNotificationListener.kt`)
and its Live, File Shelf, Quick Share and Lantas pages are an original Kotlin
implementation written for Lantas. It uses Android's public APIs (overlay
windows, `MediaSessionManager`, `NotificationListenerService`, `FileProvider`
and the accessibility service's screenshot call). The animated cloud mascot
uses the same silhouette and face grammar as the Lantas mascot in `mobile/src/lib/mascot.ts`.
[Smart Island](https://github.com/agupta07505/SmartIsland) (GPL-3.0) was used
only as a feature reference for an Android cutout overlay, and Boring Notch was
used as a look and feature reference for the pages, swipe model and notch
states. No source code from Smart Island or Boring Notch is included in this
app, so their licenses do not apply to the Lantas APK.
