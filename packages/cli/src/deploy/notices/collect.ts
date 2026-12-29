import type { RecordedPackage } from "../../internal/build-manifest.js";
import type {
    DeployExtraFile,
    DeploySettings,
    DeployTargetName,
    NodeRuntime,
    NoticeSection,
    StagedFile,
} from "../types.js";
import { BUNDLE_FILENAME } from "../../vite-plugins/esm-extension.js";
import { shareGlitter } from "../glitter.js";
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
    stage: StagedFile[];
};

const collectNotices = ({
    settings,
    node,
    packages,
    stage,
}: NoticeRequest): Record<DeployTargetName, NoticeSection[]> => {
    const lib = `lib/${settings.binaryName}`;
    const libraries = libraryNotices(settings);

    const bundled = (packageFiles: DeployExtraFile[]): NoticeSection[] => [
        ...(node === null ? [] : [nodeNotices(settings, node)]),
        ...bundledNotices(`${lib}/${BUNDLE_FILENAME}`, `${lib}/${BINDING_FILENAME}`, packages),
        ...glitterNotices(settings, [
            ...stage.filter((file) => file.linkTarget === null).map((file) => file.rel),
            ...shareGlitter(settings, packageFiles)
                .filter((file) => file.linkTarget === null)
                .map((file) => file.destination),
        ]),
        ...libraries,
    ];

    const source = [
        sdkNodeNotices(settings),
        ...builtGlitterNotices(settings),
        ...glitterNotices(
            settings,
            settings.extraFiles.map((file) => file.destination),
        ),
        ...libraries,
    ];

    return {
        appimage: [...bundled([]), libatomicNotices(settings)],
        deb: bundled(settings.packageFiles.deb),
        flatpak: settings.deploy.flatpak?.mode === "source" ? source : bundled([]),
        rpm: bundled(settings.packageFiles.rpm),
    };
};

export { collectNotices };
