import { readOptionalElfInfo, sortStringsBy, warn } from "@gtkx/utils";
import { existsSync, rmSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import type { NfpmPackager } from "../nfpm/config.js";
import type {
    DeployExtraFile,
    DeploySettings,
    DeployTargetName,
    NodeRuntime,
    NoticeSection,
    StagedFile,
} from "../types.js";
import { LOCALE_DIRNAME } from "../../i18n/catalogs.js";
import { I18N_RUNTIME_CONFIG_FILENAME, renderI18nRuntimeConfig } from "../../i18n/runtime-config.js";
import { BUILD_METADATA_FILENAMES } from "../../internal/build-manifest.js";
import { listFilesRecursive } from "../../internal/list-files.js";
import { COMPILED_SCHEMAS_FILENAME } from "../../settings/compile.js";
import { SCHEMA_SUFFIX } from "../../settings/schema.js";
import { BUNDLE_FILENAME } from "../../vite-plugins/esm-extension.js";
import { GLITTER_DIRNAME } from "../../vite-plugins/native.js";
import { renderCopyright } from "../freedesktop/copyright.js";
import { renderDbusService } from "../freedesktop/dbus-service.js";
import { BINDING_FILENAME } from "../native-addon.js";
import { renderNotices } from "../notices/render.js";
import { elfMachineFor } from "../settings/arch.js";
import { copyInto, EXECUTABLE_MODE, executableModeFor, writeInto } from "./copy-tree.js";
import { stageIcons } from "./icons.js";
import { NODE_FILENAME, renderLauncher } from "./launcher.js";
import { stageSchemas } from "./schemas.js";

type StageRequest = {
    settings: DeploySettings;
    node: NodeRuntime | null;
    addon: string | null;
    metadata: StagedMetadata;
};

type StagedMetadata = {
    desktopEntry: string;
    metainfo: string;
    mimePackage: string | null;
};

const DIST_ICONS_DIR = "icons";
const GLITTER_INTROSPECTION = [`${GLITTER_DIRNAME}/share/gir-1.0/`, `${GLITTER_DIRNAME}/lib/girepository-1.0/`];
const NOTICES_FILENAME = "THIRD-PARTY-NOTICES";
const NODE_LICENSE_FILENAME = "LICENSE";
const SHARE_APPLICATIONS = "share/applications";
const SHARE_METAINFO = "share/metainfo";
const SHARE_MIME_PACKAGES = "share/mime/packages";
const SHARE_DOC = "share/doc";
const SHARE_LICENSES = "share/licenses";
const SHARE_DBUS_SERVICES = "share/dbus-1/services";
const SHARE_LOCALE = `share/${LOCALE_DIRNAME}`;

const PREFIX_FOR: Record<DeployTargetName, string> = {
    appimage: "/usr",
    deb: "/usr",
    flatpak: "/app",
    rpm: "/usr",
};

const libDirFor = (settings: DeploySettings): string => `lib/${settings.binaryName}`;
const licenseDirFor = (settings: DeploySettings): string => `${SHARE_LICENSES}/${settings.binaryName}`;
const licenseDestination = (settings: DeploySettings): string => `${licenseDirFor(settings)}/LICENSE`;
const noticesDestination = (settings: DeploySettings): string => `${licenseDirFor(settings)}/${NOTICES_FILENAME}`;
const isIconAsset = (rel: string): boolean => rel === DIST_ICONS_DIR || rel.startsWith(`${DIST_ICONS_DIR}/`);
const isGlitterIntrospection = (rel: string): boolean => GLITTER_INTROSPECTION.some((dir) => rel.startsWith(dir));
const isLocaleAsset = (rel: string): boolean => rel === LOCALE_DIRNAME || rel.startsWith(`${LOCALE_DIRNAME}/`);
const isSchemaAsset = (rel: string): boolean =>
    rel === COMPILED_SCHEMAS_FILENAME || (!rel.includes("/") && rel.endsWith(SCHEMA_SUFFIX));

const nodeLicenseDestination = (settings: DeploySettings): string =>
    `${licenseDirFor(settings)}/${NODE_FILENAME}/${NODE_LICENSE_FILENAME}`;

const stageRuntimeFiles = (settings: DeploySettings, root: string): StagedFile[] => {
    const dist = settings.paths.dist;

    if (!existsSync(join(dist, BUNDLE_FILENAME))) {
        throw new Error(`Cannot deploy: ${join(dist, BUNDLE_FILENAME)} is missing. Run \`gtkx build\` first.`);
    }

    return listFilesRecursive(dist)
        .filter(
            (file) =>
                !isIconAsset(file.rel) &&
                !BUILD_METADATA_FILENAMES.has(file.rel) &&
                !isGlitterIntrospection(file.rel) &&
                !isLocaleAsset(file.rel) &&
                !isSchemaAsset(file.rel),
        )
        .map((file) => copyInto(root, join(libDirFor(settings), file.rel), file.absPath));
};

const stageBuiltSchemas = (settings: DeploySettings, root: string): StagedFile[] =>
    listFilesRecursive(settings.paths.dist)
        .filter((file) => isSchemaAsset(file.rel))
        .map((file) => copyInto(root, join(libDirFor(settings), file.rel), file.absPath));

const stageAddon = (settings: DeploySettings, root: string, addon: string | null): StagedFile[] =>
    addon === null ? [] : [copyInto(root, join(libDirFor(settings), BINDING_FILENAME), addon)];

const stageGlitter = (settings: DeploySettings, root: string): StagedFile[] =>
    settings.glitter
        .flatMap(({ dir }) => listFilesRecursive(dir))
        .map(({ rel, absPath }) => ({ rel: join(GLITTER_DIRNAME, rel), absPath }))
        .filter(({ rel }) => !isGlitterIntrospection(rel))
        .map(({ rel, absPath }) => copyInto(root, join(libDirFor(settings), rel), absPath, executableModeFor(absPath)));

const architectureMismatch = (settings: DeploySettings, file: StagedFile): Error =>
    new Error(
        `Cannot deploy ${file.rel} for ${settings.arch.node}: it was built for another architecture. ` +
            "Run `gtkx build` again, or drop --skip-build.",
    );

const assertStagedArchitecture = (settings: DeploySettings, staged: StagedFile[]): void => {
    const expected = elfMachineFor(settings.arch.node);
    const lib = libDirFor(settings);
    const checked = new Set([join(lib, BINDING_FILENAME), join(lib, NODE_FILENAME)]);

    const binaries = staged.filter((entry) => checked.has(entry.rel));

    for (const file of binaries) {
        if (readOptionalElfInfo(file.abs)?.machine !== expected) {
            throw architectureMismatch(settings, file);
        }
    }
};

const i18nConfigDestination = (settings: DeploySettings): string =>
    posix.join(libDirFor(settings), I18N_RUNTIME_CONFIG_FILENAME);

const renderInstalledI18nConfig = (settings: DeploySettings): string =>
    renderI18nRuntimeConfig(posix.relative(libDirFor(settings), SHARE_LOCALE));

const stageCatalogs = (settings: DeploySettings, root: string): StagedFile[] => {
    const files = listFilesRecursive(join(settings.paths.dist, LOCALE_DIRNAME)).map((file) =>
        copyInto(root, join(SHARE_LOCALE, file.rel), file.absPath),
    );

    if (existsSync(join(settings.paths.dist, I18N_RUNTIME_CONFIG_FILENAME))) {
        files.push(writeInto(root, i18nConfigDestination(settings), renderInstalledI18nConfig(settings)));
    }

    return files;
};

const stageNodeBinary = (settings: DeploySettings, root: string, node: NodeRuntime | null): StagedFile[] =>
    node === null ? [] : [copyInto(root, join(libDirFor(settings), NODE_FILENAME), node.path, EXECUTABLE_MODE)];

const stageMetadata = (settings: DeploySettings, root: string, metadata: StagedMetadata): StagedFile[] => [
    writeInto(root, join(SHARE_APPLICATIONS, `${settings.applicationId}.desktop`), metadata.desktopEntry),
    writeInto(root, join(SHARE_METAINFO, `${settings.applicationId}.metainfo.xml`), metadata.metainfo),
    ...(metadata.mimePackage === null
        ? []
        : [writeInto(root, join(SHARE_MIME_PACKAGES, `${settings.applicationId}.xml`), metadata.mimePackage)]),
];

const generatedMetadataKind = (
    settings: DeploySettings,
    metadata: StagedMetadata,
    destination: string,
): string | null => {
    if (destination === join(SHARE_APPLICATIONS, `${settings.applicationId}.desktop`)) {
        return "desktop entry";
    }

    if (destination === join(SHARE_METAINFO, `${settings.applicationId}.metainfo.xml`)) {
        return "metainfo";
    }

    if (metadata.mimePackage !== null && destination === join(SHARE_MIME_PACKAGES, `${settings.applicationId}.xml`)) {
        return "MIME package";
    }

    return null;
};

const warnMetadataCollision = (settings: DeploySettings, metadata: StagedMetadata, file: DeployExtraFile): void => {
    const kind = generatedMetadataKind(settings, metadata, file.destination);

    if (kind !== null) {
        warn(
            `extraFiles source "${file.source}" targeting "${file.destination}" is overridden by the ` +
                `GTKX-generated ${kind}`,
        );
    }
};

const stageExtraFile = (settings: DeploySettings, root: string, file: DeployExtraFile): StagedFile => {
    const source = resolve(settings.paths.root, file.source);

    return copyInto(root, file.destination, source, file.mode ?? executableModeFor(source));
};

const stageExtraFiles = (settings: DeploySettings, root: string, metadata: StagedMetadata): StagedFile[] =>
    settings.extraFiles.map((file) => {
        warnMetadataCollision(settings, metadata, file);

        return stageExtraFile(settings, root, file);
    });

const stagePackageFiles = (settings: DeploySettings, root: string, packager: NfpmPackager): StagedFile[] =>
    settings.packageFiles[packager].map((file) => stageExtraFile(settings, root, file));

const byRelativePath = (files: StagedFile[]): StagedFile[] => {
    const latest: Map<string, StagedFile> = new Map();

    for (const file of files) {
        latest.set(file.rel, file);
    }

    return sortStringsBy(latest.values(), (file) => file.rel);
};

const stagePayload = ({ settings, node, addon, metadata }: StageRequest): StagedFile[] => {
    const root = settings.paths.stage;
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });

    const staged = byRelativePath([
        writeInto(root, join("bin", settings.binaryName), renderLauncher(settings), EXECUTABLE_MODE),
        ...stageNodeBinary(settings, root, node),
        ...stageRuntimeFiles(settings, root),
        ...stageAddon(settings, root, addon),
        ...stageGlitter(settings, root),
        ...stageCatalogs(settings, root),
        ...stageExtraFiles(settings, root, metadata),
        ...stageMetadata(settings, root, metadata),
        ...stageIcons(settings, root),
        ...stageSchemas(settings, root),
    ]);

    assertStagedArchitecture(settings, staged);

    return staged;
};

const withoutDbusActivation = (desktopEntry: string): string =>
    desktopEntry
        .split("\n")
        .filter((line) => line !== "DBusActivatable=true")
        .join("\n");

const stageActivation = (
    settings: DeploySettings,
    root: string,
    target: DeployTargetName,
    metadata: StagedMetadata,
): StagedFile[] => {
    if (!settings.isDbusActivatable) {
        return [];
    }

    if (target === "appimage") {
        return [
            writeInto(
                root,
                join(SHARE_APPLICATIONS, `${settings.applicationId}.desktop`),
                withoutDbusActivation(metadata.desktopEntry),
            ),
        ];
    }

    return [
        writeInto(
            root,
            join(SHARE_DBUS_SERVICES, `${settings.applicationId}.service`),
            renderDbusService(settings, PREFIX_FOR[target]),
        ),
    ];
};

const stageOverlay = (
    settings: DeploySettings,
    target: DeployTargetName,
    notices: NoticeSection[],
    metadata: StagedMetadata,
): StagedFile[] => {
    const root = join(settings.paths.overlay, target);
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    const licenseFile = settings.paths.licenseFile;
    const activation = stageActivation(settings, root, target, metadata);

    if (target === "deb") {
        return [
            ...activation,
            ...stagePackageFiles(settings, root, target),
            writeInto(root, join(SHARE_DOC, settings.binaryName, "copyright"), renderCopyright(settings, notices)),
        ];
    }

    return [
        ...activation,
        ...(target === "appimage" ? stageBuiltSchemas(settings, root) : []),
        ...(target === "rpm" ? stagePackageFiles(settings, root, target) : []),
        ...(licenseFile === null ? [] : [copyInto(root, licenseDestination(settings), licenseFile)]),
        writeInto(root, noticesDestination(settings), renderNotices(settings, notices)),
    ];
};

const stageOverlays = (
    settings: DeploySettings,
    notices: Record<DeployTargetName, NoticeSection[]>,
    metadata: StagedMetadata,
): Record<DeployTargetName, StagedFile[]> => ({
    appimage: stageOverlay(settings, "appimage", notices.appimage, metadata),
    deb: stageOverlay(settings, "deb", notices.deb, metadata),
    flatpak: stageOverlay(settings, "flatpak", notices.flatpak, metadata),
    rpm: stageOverlay(settings, "rpm", notices.rpm, metadata),
});

export {
    i18nConfigDestination,
    licenseDestination,
    nodeLicenseDestination,
    NOTICES_FILENAME,
    noticesDestination,
    renderInstalledI18nConfig,
    type StagedMetadata,
    stageOverlays,
    stagePayload,
};
