import type { ConfigLoader } from "@gtkx/config";
import { renderConfigModule } from "@gtkx/config/internal";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { namespaceDomains, resolveCatalogProject } from "../i18n/catalogs.js";
import { workerConfigPath } from "./worker-files.js";

const writeWorkerConfig = async (
    workerDir: string,
    root: string,
    loadConfig: ConfigLoader,
    localeDir: string | null | undefined,
    applicationId?: string,
): Promise<void> => {
    const config = await loadConfig.resolve(root);

    writeFileSync(
        workerConfigPath(workerDir),
        renderConfigModule(
            config,
            localeDir == null ? null : resolve(root, localeDir),
            namespaceDomains(resolveCatalogProject(root, config.translationDomain)),
            applicationId,
        ),
    );
};

export { writeWorkerConfig };
