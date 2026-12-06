import type { Plugin, UserConfig } from "vite";
import { viteProjectRoot } from "@gtkx/config/internal";
import { crawlFrameworkPkgs } from "vitefu";
import { isGtkxPackage } from "../upgrade/manifest.js";

const dependsOnGtkx = (manifest: Record<string, Record<string, string> | undefined>): boolean =>
    [manifest["dependencies"], manifest["peerDependencies"]].some(
        (dependencies) => dependencies !== undefined && Object.keys(dependencies).some(isGtkxPackage),
    );

function gtkxRendererLibraries(): Plugin {
    return {
        name: "gtkx:renderer-libraries",

        async config(config: UserConfig) {
            const crawled = await crawlFrameworkPkgs({
                root: viteProjectRoot(config),
                isBuild: false,
                viteUserConfig: config,
                isFrameworkPkgByName: (name) => (isGtkxPackage(name) ? false : undefined),
                isFrameworkPkgByJson: dependsOnGtkx,
            });

            return { ssr: { noExternal: crawled.ssr.noExternal } };
        },
    };
}

export { gtkxRendererLibraries };
