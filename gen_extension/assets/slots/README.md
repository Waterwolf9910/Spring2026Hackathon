# Slot Symbol Assets

Drop your custom slot symbol files in this folder and reload the unpacked extension.

Expected base filenames:

- `up`
- `gold`
- `mod`
- `silver`
- `snoo`
- `down`

Notes:

- The loader tries these file types in order: `.png`, `.jpg`, `.jpeg`, `.webp`
- If a file is missing, GambleSlop falls back to the text label for that symbol.
- If you want different symbol names or additional symbols, update the slot symbol config in `gen_extension/content.js`.
