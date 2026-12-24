import type { RecordedPackage } from "../../internal/build-manifest.js";
import type { NoticeSection } from "../types.js";
import { dependencyNotices } from "./dependencies.js";
import { gtkxNotices, isGtkxPackage } from "./gtkx.js";

const bundledNotices = (
    bundleFile: string,
    addonFile: string | undefined,
    packages: RecordedPackage[],
): NoticeSection[] => {
    const sections =
        addonFile === undefined
            ? [dependencyNotices(bundleFile, packages)]
            : [
                  gtkxNotices(bundleFile, addonFile, packages),
                  dependencyNotices(
                      bundleFile,
                      packages.filter((entry) => !isGtkxPackage(entry)),
                  ),
              ];

    return sections.filter((section) => section.notices.length > 0);
};

export { bundledNotices };
