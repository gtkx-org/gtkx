import { warn } from "@gtkx/utils";
import type { DeploySettings, NodeRuntime, NoticeSection } from "../types.js";
import { NODE_FILENAME } from "../payload/launcher.js";
import { nodeLicenseDestination } from "../payload/stage.js";
import { nodeExtensionFor } from "../targets/flatpak-sources.js";
import { copyrightLines, readLicenseText } from "./text.js";

const TITLE = "Node.js runtime";
const LICENSE_NAME = "Node.js";
const SOURCE_URL = "https://github.com/nodejs/node";
const LICENSE_URL = "https://github.com/nodejs/node/blob/main/LICENSE";

const SUMMARY = [
    "This package includes the Node.js runtime that runs the application. Its license is the one Node.js",
    "publishes as a single document, covering Node.js itself under the MIT terms together with the",
    "components it embeds under theirs, among them V8, OpenSSL, ICU, libuv, zlib, brotli and llhttp.",
];

const CARRIED_SUMMARY = ["The notice below is that document, reproduced from the release this package bundles."];

const MISSING_SUMMARY = [
    "This run had no copy of that document at hand, so the notice below links to it: it is published at",
    `${LICENSE_URL}.`,
];

const MISSING_LICENSE =
    "Cannot read a license file for the Node.js runtime this deploy bundles. An official release unpacks it " +
    'next to the binary, so point `deploy.node.path` at one, or use `deploy.node.source: "download"`, and ' +
    "the notices include it.";

const extensionSummary = (settings: DeploySettings): string[] => [
    "The flatpak built from source copies its runtime out of the Node SDK extension in the build sandbox.",
    `That build installs the license file the extension ships as ${nodeLicenseDestination(settings)}, and`,
    "installs nothing when the extension ships none, so read the text at the address above if that file is",
    "not in the package you received.",
];

const summaryFor = (text: string | null): string[] => [
    ...SUMMARY,
    ...(text === null ? MISSING_SUMMARY : CARRIED_SUMMARY),
];

const nodeNotices = (settings: DeploySettings, node: NodeRuntime): NoticeSection => {
    const text = node.licenseFile === null ? null : readLicenseText(node.licenseFile);

    if (text === null) {
        warn(MISSING_LICENSE);
    }

    return {
        title: TITLE,
        files: [`lib/${settings.binaryName}/${NODE_FILENAME}`],
        summary: summaryFor(text),
        notices: [
            {
                subject: `Node.js ${node.version}`,
                license: LICENSE_NAME,
                source: SOURCE_URL,
                copyright: copyrightLines(text),
                text,
            },
        ],
    };
};

const sdkNodeNotices = (settings: DeploySettings): NoticeSection => ({
    title: TITLE,
    files: [`lib/${settings.binaryName}/${NODE_FILENAME}`],
    summary: [...SUMMARY, ...MISSING_SUMMARY, ...extensionSummary(settings)],
    notices: [
        {
            subject: `Node.js (${nodeExtensionFor(settings)})`,
            license: LICENSE_NAME,
            source: SOURCE_URL,
            copyright: [],
            text: null,
        },
    ],
});

export { nodeNotices, sdkNodeNotices };
