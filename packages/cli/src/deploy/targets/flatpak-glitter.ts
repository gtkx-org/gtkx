import { downloadGlitterFlatpak, libraryArchivesFor } from "@gtkx/utils";
import { cpSync } from "node:fs";
import { join, posix } from "node:path";
import type { DeploySettings } from "../types.js";
import { GLITTER_DIRNAME } from "../../vite-plugins/native.js";

const GTK_MODULES = "glitter";
const GIR_MODULES = "gir";
const TYPELIBS_DIR = "/lib/girepository-1.0";
const GTK_TYPELIBS = ["Adw-1", "Gdk*-4.0", "Gsk-4.0", "Gtk-4.0", "Pango*-1.0"];

/** The GIR libraries besides those of GTK and libadwaita that a source Flatpak builds with the app's Glitter. */
const builtLibraries = (settings: DeploySettings): string[] => settings.glitter.flatMap(({ libraries }) => libraries);

/** The modules that build the app's Glitter in a source Flatpak, as paths relative to its manifest. */
const glitterModules = (settings: DeploySettings): string[] =>
    settings.glitter
        .flatMap(() => [GTK_MODULES, ...libraryArchivesFor(builtLibraries(settings)), GIR_MODULES])
        .map((name) => posix.join(GLITTER_DIRNAME, `${name}.json`));

/** The cleanup patterns of the typelibs that those modules install, since a GTKX app reads none. */
const glitterTypelibs = (settings: DeploySettings): string[] =>
    settings.glitter
        .flatMap(() => [...GTK_TYPELIBS, ...builtLibraries(settings)])
        .map((library) => posix.join(TYPELIBS_DIR, `${library}.typelib`));

/** Copies those modules and their patches beside the manifest in `dir`. */
const stageGlitterModules = async (settings: DeploySettings, dir: string): Promise<void> => {
    for (const { flatpakDir } of settings.glitter) {
        cpSync(flatpakDir ?? (await downloadGlitterFlatpak()), join(dir, GLITTER_DIRNAME), { recursive: true });
    }
};

/** The branch of the GNOME runtime that a release of Glitter is built for, such as `50` for `50.33`. */
const gnomeVersionFor = (glitterVersion: string): string => String(Number.parseInt(glitterVersion, 10));

export { builtLibraries, glitterModules, glitterTypelibs, gnomeVersionFor, stageGlitterModules };
