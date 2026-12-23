import { glitterSourcesUrl } from "@gtkx/utils";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DeploySettings, NoticeSection } from "../types.js";
import { GLITTER_DIRNAME } from "../../vite-plugins/native.js";

const TITLE = "GTK and libadwaita";
const LICENSE_NAME = "LGPL-2.1-or-later and others";
const COPYRIGHT = "The authors of the software that the notice names";

const summaryFor = (carried: string): string[] => [
    "This package carries Glitter, GTKX's own build of GTK and libadwaita with the libraries they need. The",
    "app always uses this GTK and libadwaita, and the system's copy of any other library that is newer.",
    "The notice below names each library with its license and source. The source archive named there holds",
    "the exact sources, GTKX's changes and the scripts that build the libraries. The license texts are in",
    `${carried}/licenses.`,
];

const glitterNotices = (settings: DeploySettings): NoticeSection[] => {
    const carried = `lib/${settings.binaryName}/${GLITTER_DIRNAME}`;

    return settings.glitter.map(({ dir, version }) => ({
        title: TITLE,
        files: [`${carried}/*`],
        summary: summaryFor(carried),
        notices: [
            {
                subject: `Glitter ${version}`,
                license: LICENSE_NAME,
                source: glitterSourcesUrl(version),
                copyright: [COPYRIGHT],
                text: readFileSync(join(dir, "NOTICE"), "utf8").trimEnd(),
            },
        ],
    }));
};

export { glitterNotices };
