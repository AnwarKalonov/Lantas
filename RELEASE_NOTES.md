Lantas 1.46.0
Fixes for the notch, Sky computer control, Gemini Live models and the shared to-do list. The full OpenSky source is now vendored.

Sky and computer control
- Sky asks before any desktop step that costs something: pay, delete, send, move, run or agree. Every step declares its effect; the control under a click, the app in front and the key decide too (OpenSky 0.9.18 cost.js).
- A Sky batch stops before a click that follows a change (nextLook). The rest is reported as not sent.
- A typed Sky request no longer ends before its steps run or before the answer arrives, and a lost answer is sent again on a new screen.
- Drag takes the time it says.
- vendor/opensky holds the whole OpenSky repository at 0.9.18 plus fixes.

Models
- Gemini 4 Live and Gemini 3.8 Live are selectable in the composer, Settings, task pickers and the notch model picker. A chat on a live model runs through Sky.

Notch
- The notch no longer stays hidden after an interrupted hide animation. Reveals and hides end at the stored resting spot.
- A stuck first-run Hello no longer blocks hover-to-open, and a hidden notch no longer flashes on screen.

To-do list
- The shared To-do list shows in the Context panel again for older saved chats.

Notes
- Sky needs a Google AI Studio key and Computer control on.
- Risky Sky steps ask in Lantas's permission card in the main window.
