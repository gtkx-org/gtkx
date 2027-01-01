import { glibcMinimumForFiles, info, warn } from "@gtkx/utils";
import { join } from "node:path";
import { stringify } from "yaml";
import type {
    DeployArtifact,
    DeployManifest,
    DeployPayload,
    DeploySettings,
    DeployTarget,
    StagedFile,
} from "../types.js";
import { resolveDepends, resolveSystemLibraries, uncoveredLibraries, uncoveredSchemas } from "../depends.js";
import { type NfpmPackager, renderNfpmConfig, stagedFilesFor } from "../nfpm/config.js";
import { packWithNfpm } from "../nfpm/pack.js";
import { type LibraryUser, runnableBinaries } from "../shared-libraries.js";
import { TAR } from "../tools.js";

const MANIFEST_FILENAME = "nfpm.yaml";
const PREFIX = "/usr";

const manifestPathFor = (payload: DeployPayload, packager: NfpmPackager): string =>
    join(payload.settings.paths.targets, packager, MANIFEST_FILENAME);

const warnUncoveredLibraries = (
    settings: DeploySettings,
    systemLibraries: LibraryUser[],
    packager: NfpmPackager,
): void => {
    const uncovered = uncoveredLibraries(settings, systemLibraries, packager);

    if (uncovered.length === 0) {
        return;
    }

    const listed = uncovered.map(({ name, sharedLibraries }) => `${name} (${sharedLibraries.join(", ")})`).join(", ");

    warn(
        `The ${packager} package depends on no package that provides the shared libraries of ${listed}, so ` +
            `${settings.name} fails to load them where those shared libraries are missing. List the packages that ` +
            `ship them in \`deploy.depends.${packager}\`.`,
    );
};

const warnUncoveredSchemas = (settings: DeploySettings, staged: StagedFile[], packager: NfpmPackager): void => {
    for (const id of uncoveredSchemas(settings, staged, packager)) {
        warn(
            `The ${packager} package depends on no package that is known to provide the GSettings schema ${id}, so ` +
                `${settings.name} fails to read it where it is missing. List the package that ships it in ` +
                `\`deploy.depends.${packager}\`.`,
        );
    }
};

const renderManifests = (payload: DeployPayload, packager: NfpmPackager): DeployManifest[] => {
    const { settings } = payload;
    const staged = stagedFilesFor(payload, packager);
    const glibcMinimum = glibcMinimumForFiles(runnableBinaries(settings, staged).map(({ file }) => file.abs));
    const systemLibraries = resolveSystemLibraries(settings, staged);
    const depends = resolveDepends(settings, systemLibraries, glibcMinimum);

    if (glibcMinimum !== null) {
        info(`${packager} package requires glibc >= ${glibcMinimum}`);
    }

    warnUncoveredLibraries(settings, systemLibraries, packager);
    warnUncoveredSchemas(settings, staged, packager);

    return [
        {
            path: manifestPathFor(payload, packager),
            contents: stringify(renderNfpmConfig(payload, packager, depends[packager]), { lineWidth: 0 }),
        },
    ];
};

const packPackage = async (payload: DeployPayload, packager: NfpmPackager): Promise<DeployArtifact[]> => [
    await packWithNfpm(payload, packager, manifestPathFor(payload, packager)),
];

const nfpmTarget = (packager: NfpmPackager): DeployTarget => ({
    name: packager,
    prefix: PREFIX,
    isHostOnly: false,
    areCategoriesRequired: false,
    tools: [TAR],
    render: (payload) => Promise.try(() => renderManifests(payload, packager)),
    pack: (payload) => packPackage(payload, packager),
});

export { nfpmTarget };
