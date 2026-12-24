import type { Rollup } from "vite";
import { XDG_DATA_DIRS_DEFAULT } from "@gtkx/utils";
import { searchPathBanner } from "./banner.js";

const xdgDataDirsBanner = (chunk: Rollup.RenderedChunk): string =>
    searchPathBanner(chunk, "XDG_DATA_DIRS", XDG_DATA_DIRS_DEFAULT);

export { xdgDataDirsBanner };
