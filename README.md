# zTelePrompter

A browser teleprompter built with plain HTML, CSS and JavaScript. It has no build step and no dependencies, so GitHub Pages can host it as-is.

## Features

- **Script library** saved in the browser's `localStorage`, with search, import (`.txt` / `.json`) and a JSON backup export.
- **Editor** for plain text only. Pasted text has its formatting removed, and you can **bold** words with Ctrl+B or the **B** button. Saves automatically.
- **Display mode**
  - Mirror horizontally and/or flip vertically for beam-splitter teleprompter glass
  - Speed slider with a matching number box (0–100)
  - Font size, side margins, line spacing and reading-line position
  - Dims the lines above and below the reading line (adjustable, 0 = off)
  - Optional 3-2-1 countdown, a highlight colour for bold words, and an uppercase mode
  - Progress bar and time remaining
  - Fullscreen, auto-hiding controls, and a screen wake lock while scrolling
  - Keyboard and presentation-remote shortcuts. Press `?` in display mode to see them.
  - Scroll by hand with the mouse wheel or by dragging. Click or tap the text to play or pause.

## Keyboard shortcuts (display mode)

| Key | Action |
| --- | --- |
| Space / K | Play / pause |
| ↑ / ↓ | Speed ±1 (Shift: ±5) |
| ← / → | Back / forward one line |
| Page Up / Down | Jump half a screen |
| Home / R | Back to start |
| End | Jump to end |
| + / − | Font size |
| [ / ] | Margins |
| H / V | Mirror horizontally / flip vertically |
| G | Reading line on/off |
| F | Fullscreen |
| S | Show / hide the settings shelf |
| Esc | Back to editor |

## Run locally

Open `index.html` in a browser, or serve the folder:

```
python -m http.server 8080
```

## Deploy to GitHub Pages

1. Push these files to the root of the repository's `main` branch.
2. In the repo, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**. Then pick `main` and `/ (root)`.
4. The app will be at `https://<your-user>.github.io/<repo-name>/`.

Note: scripts are saved separately for each browser and each site address. Scripts you write on your computer won't appear on the teleprompter's device. To move them across, use **Export all** on one device and **Import** on the other.
