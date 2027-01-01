import { posix } from "node:path";
import { stringify } from "yaml";
import type { DeployPayload, DeployRelease, DeploySettings } from "../types.js";
import { toPackageVersion } from "../settings/version.js";
import { maintainerFor, type NfpmPackager, packageNameFor, PREFIX, releaseFor, stagedFilesFor } from "./config.js";

const DEBIAN_DISTRIBUTION = "unstable";
const DEFAULT_NOTE = "New release.";
const DEFAULT_URGENCY = "medium";

const packagedVersion = (settings: DeploySettings, packager: NfpmPackager): string => {
    const { epoch, packageVersion } = settings.versions;
    const version = `${packageVersion}-${releaseFor(settings, packager)}`;

    return epoch === null ? version : `${String(epoch)}:${version}`;
};

const versionFor = (settings: DeploySettings, packager: NfpmPackager, release: DeployRelease): string => {
    const version = toPackageVersion(release.version);

    return version === settings.versions.packageVersion ? packagedVersion(settings, packager) : version;
};

const isChangelogStaged = (payload: DeployPayload): boolean => {
    const changelog = `${PREFIX}/share/doc/${packageNameFor(payload.settings, "deb")}/changelog.Debian.gz`;

    return stagedFilesFor(payload, "deb").some((file) => posix.resolve(PREFIX, file.rel) === changelog);
};

const renderChangelog = (payload: DeployPayload, packager: NfpmPackager): string | null => {
    const { settings } = payload;

    if (settings.releases.length === 0 || (packager === "deb" && isChangelogStaged(payload))) {
        return null;
    }

    const entries = settings.releases.map((release) => ({
        semver: versionFor(settings, packager, release),
        date: `${release.date}T12:00:00Z`,
        packager: maintainerFor(settings),
        deb: { urgency: release.urgency ?? DEFAULT_URGENCY, distributions: [DEBIAN_DISTRIBUTION] },
        changes: (release.notes.length === 0 ? [DEFAULT_NOTE] : release.notes).map((note) => ({ note })),
    }));

    return stringify(entries, { lineWidth: 0 });
};

export { renderChangelog };
