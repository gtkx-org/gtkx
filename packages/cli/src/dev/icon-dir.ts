import { stageProjectIcons } from "../internal/icon-staging.js";
import { prependXdgDataDir } from "../internal/xdg-data-dirs.js";

const prepareDevIconDir = (root: string, applicationId: string, configured: string | undefined): string | null => {
    const shareDir = stageProjectIcons(root, applicationId, configured);

    if (shareDir !== null) {
        process.env.XDG_DATA_DIRS = prependXdgDataDir(shareDir, process.env.XDG_DATA_DIRS);
    }

    return shareDir;
};

export { prepareDevIconDir };
