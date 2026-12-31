import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const findNoticesFile = (bundle: string): string | undefined => {
    const directory = dirname(bundle);
    const name = basename(directory);

    return [
        join(directory, "../../share/licenses", name, "THIRD-PARTY-NOTICES"),
        join(directory, "../../share/doc", name, "copyright"),
        join(directory, "BUNDLED-NOTICES"),
    ].find(existsSync);
};

/**
 * Reads the license notices of the third-party software that ships with the app: those that `gtkx build` writes for the
 * bundle, or, in an app that `gtkx deploy` packaged, those of everything in the package.
 *
 * The text is plain. Escape it with `GLib.markupEscapeText` before you pass it to a property that takes Pango markup,
 * such as the `legalSections` of an `AdwAboutDialog`. In a Debian package it is the package's `copyright` file, which
 * also has the license of the app itself.
 *
 * @returns The notices, or `null` where there are none: under `gtkx dev`, in tests and in an executable that
 * `bun compile` wrote.
 */
const readThirdPartyNotices = (): string | null => {
    const bundle = process.argv[1];
    const file = bundle === undefined ? undefined : findNoticesFile(bundle);

    return file === undefined ? null : readFileSync(file, "utf8");
};

export { readThirdPartyNotices };
