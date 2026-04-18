# Gambleit

Gambleit is a satirical Chrome/Edge extension that remixes Reddit doomscrolling with casino-game interruptions.

The live product now lives in [`gen_extension/`](./gen_extension/).

## Reddit Extension

The Reddit-first extension is defined in [extension/manifest.json](./gen_extension/manifest.json) and injects a Reddit-themed Gamebleit overlay into `reddit.com`.

Current behavior:

- watches live Reddit feed and thread post elements
- interrupts every few newly viewed posts with a mini-game
- includes slots, roulette, blackjack-lite, and scratch cards
- stores chips, streaks, and settings in `chrome.storage.local`
- includes a popup to enable or pause the extension, tune interruption frequency, and reset stats
- detects Reddit light mode or dark mode and matches the injected UI automatically


## Load Unpacked In Chrome Or Edge

1. Open `chrome://extensions` or `edge://extensions`
2. Enable `Developer mode`
3. Click `Load unpacked`
4. Select:

```text
C:\SchoolStuff\Spring2026Hackathon\extension
```

5. Open `https://www.reddit.com/`

## Notes About Reddit Support

- This version targets modern desktop Reddit, not `old.reddit.com`.
- Reddit's current web client uses dynamic page transitions and custom elements, so the extension watches the page with selectors and mutation observers rather than relying on static markup.
- If Reddit changes its DOM structure later, selectors in `gen_extension/content.js` may need adjustment.

## Notes

- No real-money gambling is included.
- The project is satire and a hackathon demo, not a production gambling product.
