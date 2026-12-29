import type { Config } from "@gtkx/config";
import { isGlitterEnabled, resolveGirDirs, resolveGlitterGirPath } from "@gtkx/config/internal";

/**
 * The directories to search for `.gir` files, in precedence order: the config's own `girPath`, then
 * `GTKX_GIR_PATH`, then those that `g-ir-scanner` searches (`GI_GIR_PATH`, then the `gir-1.0` directories of
 * `XDG_DATA_HOME` and `XDG_DATA_DIRS`, then `/usr/share/gir-1.0`), then the girdir pkg-config reports for
 * gobject-introspection-1.0, then the `gir-1.0` directory under its libdir, where Debian and Ubuntu install
 * architecture-dependent GIR files. Duplicates are dropped, and the directories after `GI_GIR_PATH` are included only
 * when they exist.
 *
 * @throws If pkg-config is installed but fails while being queried.
 */
const resolveGirPath = (configGirPath: string[] | undefined, root: string = process.cwd()): string[] =>
    resolveGirDirs(configGirPath, root, false);

const resolveProjectGirPath = async (config: Config, root: string): Promise<string[]> => {
    const girDirs = resolveGirDirs(config.girPath, root, isGlitterEnabled(config));

    return [...(await resolveGlitterGirPath(config, root, config.libraries ?? [], girDirs)), ...girDirs];
};

export { resolveGirPath, resolveProjectGirPath };
