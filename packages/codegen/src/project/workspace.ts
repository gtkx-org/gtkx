import { loadConfig } from "@gtkx/config";
import { configCandidatePaths, LIBRARY_APPLICATION_ID } from "@gtkx/config/internal";
import { sortStrings } from "@gtkx/utils";
import { existsSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import type { WorkspaceProject } from "../runner.js";
import type { CodegenStore } from "./store.js";
import { canShareStore, resolvePackage } from "../store/resolve-store.js";
import { projectBindings } from "./project-bindings.js";

const readWorkspaceProject = async (root: string): Promise<WorkspaceProject[]> => {
    const { config, configFile } = await loadConfig(root, {
        mode: "",
        defaultApplicationId: LIBRARY_APPLICATION_ID,
        shouldWarnGraduatedFuture: false,
    });

    const hasJsx = ["@gtkx/react", "react"].every((name) => resolvePackage(root, name) !== null);

    return config.codegen === false ? [] : [{ root, hasJsx, ...projectBindings(config, root, configFile) }];
};

const readWorkspaceProjects = async (store: CodegenStore, packages: string[]): Promise<WorkspaceProject[]> => {
    const nodeModules = dirname(dirname(store.giStoreDir));
    const dependencies = { ...store.giDependencies, ...store.jsxDependencies };

    const sharing = sortStrings(packages.map((directory) => realpathSync(directory))).filter(
        (root) =>
            root !== store.owner &&
            configCandidatePaths(root).some(existsSync) &&
            canShareStore(root, nodeModules, dependencies),
    );

    return (await Promise.all(sharing.map(readWorkspaceProject))).flat();
};

export { readWorkspaceProjects };
