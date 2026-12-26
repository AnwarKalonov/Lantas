Lantas 1.42.1
Computer control now runs on Benson's own engine, with OpenSky's act steps on top.

Computer control
- A new computer tool in every chat and in the notch controls the Mac with the real mouse and keyboard. It starts the bundled Lantas Live helper (built from the vendored Benson source) and calls Benson's own tools: lantas_click, lantas_type, lantas_hotkey, lantas_scroll, lantas_open_app, lantas_open_url, lantas_screenshot and lantas_desktop_context.
- Clicks, typing, keys and scrolling run Benson's InputInjector on the real cursor. Screenshots and window context run Benson's AccessibilityEngine and ScreenVisionEngine. SafetyGate checks each action.
- OpenSky's act steps run on that engine: computer {"action":"act","steps":[…]} takes 1-8 steps (open, wait, press, type, click, double_click, right_click, scroll) in one helper process. open takes an app name or a URL. press takes one key or a chord such as primary+l or cmd+space. click x/y use a 0-1000 grid across the whole screen.
- After the last acting step the helper returns the desktop context, so the model sees what changed before the next step.
- Single actions also work: screenshot, context, click (x/y, visible text or ax_id), type, hotkey, scroll, open_app, open_url. Screenshots come back as images for vision models.
- The tool guide now sends Mac tasks to computer first. desktop and screen stay as fallbacks. The local shortcut commands stay as a quiet speed path and are no longer listed as the way to use the Mac.
- Read-only agents can take screenshots and read context. Acting follows Computer control and the approval mode.

Notes
- The Lantas Live helper is part of the macOS build. If it is missing, the computer tool says so and points to the desktop and screen tools.
- The Lantas Live app needs its own Accessibility and Screen Recording permissions, the same as when you use Lantas Live directly.
