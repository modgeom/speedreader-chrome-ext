# ⚡ SpeedReader for Claude

A Chrome extension that speed-reads Claude's responses as they stream, using RSVP (Rapid Serial Visual Presentation) to display one word at a time at your chosen pace.

## How it works

SpeedReader intercepts Claude's streaming API responses at the network level — before they hit the DOM — and feeds words directly into the RSVP display. This means no DOM scraping, no lag from waiting for text to render, and no pauses caused by Claude's internal paragraph structure.

Each word is displayed with an Optimal Recognition Point (ORP): the pivot character is highlighted in orange and anchored to the center of the stage, so your eyes stay fixed while words flash through.

## Features

- Live streaming — words appear as Claude generates them
- Adjustable WPM (100–900), default 300
- Persisted settings — WPM and panel width saved across sessions
- Resizable panel (280–600px) that pushes the page layout rather than overlaying it
- Play / Pause / Restart controls for post-response review
- Works on claude.ai

## Installation

1. Download or clone this repo
2. Go to `chrome://extensions`
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** and select the `speedreader-ext` folder
5. Navigate to claude.ai
6. Click the SpeedReader icon in the toolbar to open the panel

## Usage

- Open a chat on claude.ai and toggle the panel with the extension icon
- Send a message — words will stream live into the reader
- Use **⏸ Pause** to stop mid-stream, **↺** to restart from the beginning
- Adjust WPM with the **+/−** buttons — changes take effect immediately
- Drag the left edge of the panel to resize it

## Notes

- Currently supports claude.ai only
- The extension must be reloaded (`chrome://extensions` → ↺) after updating files
- Claude's DOM structure may change over time; if the panel stops working, check for updates

## Privacy

No data is collected, stored, or transmitted. See `privacy-policy.html` for full details.

## License

MIT
