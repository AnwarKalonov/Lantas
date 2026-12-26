Lantas 1.43.0
Lantas acts on the computer, holds a spoken conversation, finds files, hides the notch fully, and runs multi-model agent teams.

Computer control
- Every message now goes to the model with the computer tool. The local "open ..." shortcut no longer answers in place of the model.
- With Computer control on, the computer and screen tools work in Chat, Plan and Build, with 10 tool rounds per turn.
- The system prompt tells the model to do Mac tasks itself: list apps, open the app, read its window and accessibility controls, then click, type, scroll and read again until the task is done. Recommendations come from what the app shows.
- computer {"action":"files","query":"resume"} finds files and folders anywhere on the Mac with Spotlight, with a folder walk fallback. computer {"action":"apps"} lists installed apps. Both work without the Lantas Live helper and are read-only.

Voice chat
- The Talk button in the chat starts a spoken conversation. A pause in speech sends the words without a click, Lantas speaks the reply, and the microphone opens again for the next turn.
- The message box becomes a black Nothing OS style glyph sound bar: LED columns move with the microphone while listening, pulse while the model thinks, and wave while Lantas speaks. A close button ends the call.
- The macOS voice now reports when a reply finishes (speak_end). A reply-length timer is the fallback.

Notch
- Hide and reveal now fade over 0.34 s with ease-in-ease-out instead of snapping away. New notch windows that appear while hidden stay hidden.
- Settings → Notch → Hide in apps has a new switch: "Hide the notch for all apps". The notch stays hidden in every app and appears only when the pointer reaches the top edge of the screen.

Agent teams
- Settings → Agents now has a Teams section. Build a team from a goal and an ordered chain of steps, each with its own role, model and instruction. Run sends the task through each model in turn, passes each answer forward, and shows live step progress and outputs. Teams are saved on this computer.

Notes
- The notch helper and voice changes are part of the macOS build; the CI macOS job compiles the Swift and Objective-C code.
- Runtime on a real Mac needs a check: voice loop with microphone permission, system voice speak_end, notch fade and hide-for-all, and computer actions through the Lantas Live helper.
