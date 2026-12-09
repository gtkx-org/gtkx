import { warn } from "@gtkx/utils";
import type { RecordedPackage } from "../../internal/build-manifest.js";
import type { Notice, NoticeSection } from "../types.js";
import { isGtkxPackage } from "./gtkx.js";

const TITLE = "Bundled JavaScript dependencies";
const UNKNOWN_LICENSE = "unknown";

const SUMMARY = [
    "Every package listed here is compiled into the application bundle, so its own terms travel with this",
    "package. A dependency that ships a license file has it reproduced in full below; one that only declares",
    "an SPDX identifier is listed with that identifier and with where its source can be obtained.",
];

const subjectFor = (entry: RecordedPackage): string =>
    entry.version === null ? entry.name : `${entry.name} ${entry.version}`;

const noticeFor = (entry: RecordedPackage): Notice => ({
    subject: subjectFor(entry),
    license: entry.license ?? UNKNOWN_LICENSE,
    source: entry.source,
    copyright: entry.copyright,
    text: entry.text,
});

const bundledDependencies = (packages: RecordedPackage[]): RecordedPackage[] =>
    packages.filter((entry) => !isGtkxPackage(entry));

const warnUndeclaredDependencies = (packages: RecordedPackage[]): void => {
    const undeclared = bundledDependencies(packages).filter((entry) => entry.license === null && entry.text === null);

    if (undeclared.length === 0) {
        return;
    }

    warn(
        `The third-party notices list ${undeclared.map(subjectFor).join(", ")} without any ` +
            "license: the package declares no SPDX identifier and ships no license file. Check what the terms are " +
            "before you publish this build, and ask upstream to record them.",
    );
};

const dependencyNotices = (bundleFile: string, packages: RecordedPackage[]): NoticeSection => ({
    title: TITLE,
    files: [bundleFile],
    summary: SUMMARY,
    notices: bundledDependencies(packages).map(noticeFor),
});

export { dependencyNotices, warnUndeclaredDependencies };
