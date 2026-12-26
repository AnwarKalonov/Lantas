Lantas 1.44.0
Lantas builds projects from chat, edits PDFs, previews every file type and shares a to-do list.

Computer control
- The computer tool now uses Lantas's own native screen control. It moves the real cursor, clicks by screen ref or visible text, types with the real keyboard, presses keys and scrolls.
- A click refreshes the accessibility tree when the target is missing, so clicks work on menus and dialogs that just opened.
- Only one glass bubble follows your real cursor. The fake AI cursor, label chip, ripple and breathing animation are removed.

Projects and GitHub
- A new project gets a real folder (on the Desktop by default) and opens in Build mode with file and terminal access.
- Opening a project again grants file and terminal access, so Lantas can write into an empty folder and run commands there.
- Each project row in the sidebar has a GitHub button that opens the GitHub panel for that project to connect, create or clone a repository.

Previews and PDF
- Every previewable file type has a viewer. Settings has a Preview Extensions panel that switches 22 built-in viewers on or off, or resets them.
- PDF files open with a quick editor that changes the font of the text, replaces words, deletes text and reads the text back. The AI can read PDF text too.
- Restyling a PDF draws new text over the old layer, so copied text from an edited page can show old and new words together. On colored pages the cover is white.

Context, to-do list and chat actions
- The Context panel has a shared To-do list. You and the AI add, check and remove items; AI items carry an AI tag; a progress line shows the count.
- The context meter shows the tokens of the last request and the total spent in the session, with ≈ when the number is estimated. Gemini usage is now counted once per reply.
- The AI can create a project, delete a project, delete one chat, delete all chats, list projects, list chats and change the theme from chat.

Look and feel
- The pixel theme and its fonts are removed. Themes are Dark, Light and System.
- The notch opens and closes with a curtain transition instead of a cross-fade. The overlay draws a single ring around the pointer.

Notes
- Preview Extensions switches built-in viewers on and off. It is not a downloadable store.
- The macOS build compiles the Swift changes, but real cursor and keyboard permissions, the notch transition and the overlay still need a check on a real Mac.
