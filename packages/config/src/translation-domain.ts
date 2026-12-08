import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "./config-error.ts";

/**
 * Reads the gettext domain that the `package.json` in `directory` declares as `gtkx.translationDomain`.
 *
 * @returns The declared domain, or `null` when the directory has no `package.json` or the file declares none.
 * @throws When `gtkx` is not an object, or `gtkx.translationDomain` is not a string.
 */
const declaredTranslationDomain = (directory: string): string | null => {
    const path = join(directory, "package.json");

    if (!existsSync(path)) {
        return null;
    }

    const manifest: unknown = JSON.parse(readFileSync(path, "utf8"));
    const settings = isRecord(manifest) ? (manifest.gtkx ?? {}) : {};

    if (!isRecord(settings)) {
        throw new Error(`"gtkx" in ${path} must be an object`);
    }

    const domain = settings.translationDomain;

    if (domain !== undefined && typeof domain !== "string") {
        throw new Error(`"gtkx.translationDomain" in ${path} must be a string`);
    }

    return domain ?? null;
};

export { declaredTranslationDomain };
