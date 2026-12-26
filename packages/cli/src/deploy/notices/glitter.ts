import { glitterSourcesUrl } from "@gtkx/utils";
import type { DeploySettings, NoticeSection } from "../types.js";
import { glitterCopies } from "../glitter.js";
import { builtLibraries } from "../targets/flatpak-glitter.js";

const TITLE = "GTK and libadwaita";
const LICENSE_NAME = "LGPL-2.1-or-later and others";
const BUILT_FILES = ["lib/libgtk-4.so*", "lib/libadwaita-1.so*", "lib/libpango*-1.0.so*"];
const COPYRIGHT = "The authors of the software that the notice names";

const SUMMARY = [
    "This package includes Glitter, GTKX's own build of GTK, libadwaita and other libraries that the app uses,",
    "with the libraries that these need. The app always uses this build, but takes the system's copy of a",
    "library that these need when that copy is newer. The notice below lists each library with its license",
    "and source. The source archive named there holds the exact sources, GTKX's changes and the scripts that",
    "build the libraries. Each copy has the license texts in its licenses directory.",
];

/** The notices of the copies of Glitter among the files that a package installs at `paths`. */
const glitterNotices = (settings: DeploySettings, paths: string[]): NoticeSection[] => {
    const files = glitterCopies(settings.glitter, paths).map((copy) => `${copy}/*`);

    if (files.length === 0) {
        return [];
    }

    return settings.glitter.map(({ version, notices }) => ({
        title: TITLE,
        files,
        summary: SUMMARY,
        notices: [
            {
                subject: `Glitter ${version}`,
                license: LICENSE_NAME,
                source: glitterSourcesUrl(version),
                copyright: [COPYRIGHT],
                text: notices.join("\n").trimEnd(),
            },
        ],
    }));
};

/** The notices of a Flatpak whose manifest builds Glitter from source. */
const builtGlitterNotices = (settings: DeploySettings): NoticeSection[] =>
    settings.glitter.map(({ version }) => ({
        title: TITLE,
        files: [
            ...BUILT_FILES,
            ...builtLibraries(settings)
                .flatMap((library) => settings.sharedLibraries[library] ?? [])
                .map((sharedLibrary) => `lib/${sharedLibrary}*`),
        ],
        summary: [
            "This package includes these libraries with GTKX's changes. Its manifest builds them from their upstream",
            "sources, and the source archive named below holds the changes. The license texts are in",
            `share/licenses/${settings.applicationId}.`,
        ],
        notices: [
            {
                subject: `Glitter ${version}`,
                license: LICENSE_NAME,
                source: glitterSourcesUrl(version),
                copyright: [],
                text: null,
            },
        ],
    }));

export { builtGlitterNotices, glitterNotices };
