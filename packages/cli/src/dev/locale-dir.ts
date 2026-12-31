import { existsSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoadedCatalogs } from "./loaded-catalogs.js";
import {
    type CatalogProject,
    compileCatalogs,
    getCatalogSources,
    resolveCatalogProject,
    synchronizeCatalogs,
} from "../i18n/catalogs.js";
import { extractSourceCatalog, scanSourceMessages } from "../i18n/source-messages.js";
import { createRetainedStagingDir } from "../internal/staging-dir.js";

const mergeCatalogs = async (project: CatalogProject): Promise<void> => {
    if (!existsSync(project.template)) {
        await extractSourceCatalog(scanSourceMessages(project));
    }

    synchronizeCatalogs(project);
};

const prepareDevLocaleDir = async (
    root: string,
    domain: string,
    loadedCatalogs: LoadedCatalogs,
): Promise<string | null> => {
    const project = resolveCatalogProject(root, domain);

    if (project === null) {
        return null;
    }

    const outputDir = createRetainedStagingDir("locale").retain();
    await mergeCatalogs(project);
    loadedCatalogs.record(getCatalogSources(project).map(({ catalog }) => catalog.path));
    compileCatalogs(project, outputDir);

    return outputDir;
};

const checkDevCatalogs = async (root: string, domain: string): Promise<void> => {
    const project = resolveCatalogProject(root, domain);

    if (project === null) {
        return;
    }

    using outputDir = mkdtempDisposableSync(join(tmpdir(), "gtkx-locale-"));
    await mergeCatalogs(project);
    compileCatalogs(project, outputDir.path);
};

export { checkDevCatalogs, prepareDevLocaleDir };
