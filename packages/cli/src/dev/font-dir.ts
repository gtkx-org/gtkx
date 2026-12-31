import type { RetainedStagingDir } from "../internal/staging-dir.js";
import { type StagedFonts, stageProjectFonts } from "../internal/font-staging.js";
import { prependXdgDataDir } from "../internal/xdg-data-dirs.js";

const prepareDevFontDir = (root: string, staging: RetainedStagingDir): StagedFonts => {
    const fonts = stageProjectFonts(root, staging);
    process.env.XDG_DATA_DIRS = prependXdgDataDir(fonts.shareDir, process.env.XDG_DATA_DIRS);

    return fonts;
};

export { prepareDevFontDir };
