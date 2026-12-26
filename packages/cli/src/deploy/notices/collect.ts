import type { RecordedPackage } from "../../internal/build-manifest.js";
import type { DeploySettings, DeployTargetName, NodeRuntime, NoticeSection } from "../types.js";
import { BUNDLE_FILENAME } from "../../vite-plugins/esm-extension.js";
import { BINDING_FILENAME } from "../native-addon.js";
import { bundledNotices } from "./bundled.js";
import { builtGlitterNotices, glitterNotices } from "./glitter.js";
import { libatomicNotices } from "./libatomic.js";
import { libraryNotices } from "./libraries.js";
import { nodeNotices, sdkNodeNotices } from "./node-runtime.js";

type NoticeRequest = {
    settings: DeploySettings;
    node: NodeRuntime | null;
    packages: RecordedPackage[];
};

const collectNotices = ({ settings, node, packages }: NoticeRequest): Record<DeployTargetName, NoticeSection[]> => {
    const lib = `lib/${settings.binaryName}`;
    const libraries = libraryNotices(settings);
    const common = [
        ...bundledNotices(`${lib}/${BUNDLE_FILENAME}`, `${lib}/${BINDING_FILENAME}`, packages),
        ...glitterNotices(settings),
        ...libraries,
    ];
    const bundled = node === null ? common : [nodeNotices(settings, node), ...common];
    const source = [sdkNodeNotices(settings), ...builtGlitterNotices(settings), ...libraries];

    return {
        appimage: [...bundled, libatomicNotices(settings)],
        deb: bundled,
        flatpak: settings.deploy.flatpak?.mode === "source" ? source : bundled,
        rpm: bundled,
    };
};

export { collectNotices };
