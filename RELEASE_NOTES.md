Lantas 1.35.0
Clipboard in the notch, a Create page for PDF, Word, slides and STL, and agent cursor motion from OpenMausBot's Cua driver.

Clipboard in the notch
- The notch tab bar has a Clipboard tab with the clipboard icon. It opens in the notch, not the main window.
- The newest clips are first, with their time (just now, 5m ago, 2h ago) and a search field.
- Click a clip to copy it again. The button changes to Copied, and the clip moves to the top of the list.
- Lantas writes a snapshot to ~/.lantas/notch/clipboard.json on every change. The notch helper reads it every 0.6 s and shows an empty message when nothing has been copied yet.
- The full Clipboard page in the sidebar is still there.

Create page: PDF, DOCX, PPTX, STL
- The sidebar has a new Create item. Choose PDF, Word, Slides or 3D model.
- Type a title and the content. PDF and Word use Markdown, Slides use Markdown with --- between slides, and 3D model uses OpenSCAD code.
- Press Create or Cmd+Enter. The preview shows the built file: PDF pages, a Word document view, slide cards, or the STL in the 3D viewer with triangle count and size.
- Press Download to save the file through the native save dialog (or the browser download outside the desktop app).
- Drafts are kept on this computer. Edit in Workbench opens the built file in the side panel for deeper edits.

Cursor motion, copied from Cua
- The blue agent pointer on the screen now follows Cua's motion planner, the same plan OpenMausBot uses for local computer control.
- Styles: signature_arc (default, gentle arc with a small settle), spring_settle (small spring overshoot), magnetic (draws into the control), comet_swoop (wide fast arc), adaptive (picks by distance), classic (straight, minimal).
- Timing defaults to steady: every move takes at least 600 ms with an ease in and out. calm (750 ms), relaxed (450 ms), native, fitts, fixed and deliberate are also available.
- Effects: speed glow, comet trail, magnet target glow, click ripple and click squish. Each style turns on its own defaults; a style can turn any effect on or off.
- The pointer is the Cua blue arrow with white ink and a 14 pt halo. At rest it floats on a 4 second sway, bob and tilt, and it leans into travel.
- The real pointer on macOS also glides along the same signature_arc curve with the 600 ms steady floor before a move, click or drag. A drag follows its own eased arc over about 500 ms. Clicks no longer jump with CGWarpMouseCursorPosition.
- The screen tool has a cursor action: screen {"action":"cursor","style":"comet_swoop","timing":"calm","effects":{"trail":"on","glow":"on"}}. The choice is saved in the app and sent with every pointer event.
- The motion code is ported from cua-driver's cua-cursor-motion crate (trycua/cua, MIT). Credit is in THIRD_PARTY_NOTICES.md.

Notes
- The new cursor motion and notch features need the macOS build. The Create page and the cursor motion setting also work in the browser build.
- The blue overlay pointer supports all six styles, seven timings and five effects. The real macOS pointer uses the signature_arc curve with steady timing (at least 600 ms) before moves, clicks and drags. The classic style falls back to the minimal fitts path, not a Dubins curve. The spring knob scales the spring_settle overshoot; turn_radius is kept for a later classic path.
- The STL builder compiles OpenSCAD code in the app. Large models can take a moment.
