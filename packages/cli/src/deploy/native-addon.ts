import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DeployArchName, DeploySettings } from "./types.js";
import { resolveBinding, resolveNativeManifest } from "../internal/native-binding.js";
import { downloadPlatformPackage } from "./platform-package.js";
import { isHostArch } from "./settings/arch.js";

const BINDING_FILENAME = "gtkx.node";
const VERSION_PATTERN = /^[\w.+-]+$/;

const manifestVersion = (manifest: unknown): string | null => {
    if (typeof manifest !== "object" || manifest === null || !("version" in manifest)) {
        return null;
    }

    const version = manifest.version;

    return typeof version === "string" && VERSION_PATTERN.test(version) ? version : null;
};

const nativeVersion = (root: string): string => {
    const parsed: unknown = JSON.parse(readFileSync(resolveNativeManifest(root), "utf8"));
    const version = manifestVersion(parsed);

    if (version === null) {
        throw new Error("Cannot read a usable version from @gtkx/native; is it installed?");
    }

    return version;
};

const downloadedBinary = async (arch: DeployArchName, version: string): Promise<string> => {
    const dir = await downloadPlatformPackage({
        name: `@gtkx/native-linux-${arch}-gnu`,
        version,
        cache: "native",
    });

    return join(dir, `native.linux-${arch}-gnu.node`);
};

const resolveStagedAddon = async (settings: DeploySettings): Promise<string | null> => {
    const arch = settings.arch.node;

    if (isHostArch(arch)) {
        return null;
    }

    const resolved = resolveBinding(settings.paths.root, arch);

    return resolved ?? (await downloadedBinary(arch, nativeVersion(settings.paths.root)));
};

export { BINDING_FILENAME, resolveStagedAddon };
