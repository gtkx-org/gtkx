---
__default__: patch
---

A built app adds the icons it bundles from `applicationIcon` to the icon theme's search path as its application element starts up, and each `?font` import adds its font file to Pango's font map, so a built app now finds its bundled icons and fonts on Bun as it does on Node and Deno. The build still sets `XDG_DATA_DIRS`.
