import { isPathWithin, readOptionalElfInfo, sortStringsBy, warn } from "@gtkx/utils";
import { existsSync, rmSync } from "node:fs";
import { basename, join, posix, resolve } from "node:path";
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
import { BUILD_METADATA_FILENAMES, BUILD_NOTICES_FILENAME } from "../../internal/build-manifest.js";
import { listFilesRecursive } from "../../internal/list-files.js";
import { BUNDLE_FILENAME } from "../../vite-plugins/esm-extension.js";
import { GLITTER_DIRNAME } from "../../vite-plugins/native.js";
import { renderCopyright } from "../freedesktop/copyright.js";
import { renderDbusService } from "../freedesktop/dbus-service.js";
import { findGlitterCopies, isGlitterIntrospection, shareGlitter } from "../glitter.js";
import { BINDING_FILENAME } from "../native-addon.js";
import { type NfpmPackager, packageNameFor } from "../nfpm/config.js";
import { renderNotices } from "../notices/render.js";
import { elfMachineFor } from "../settings/arch.js";
import { copyInto, EXECUTABLE_MODE, executableModeFor, linkInto, writeInto } from "./copy-tree.js";
import { stageIcons } from "./icons.js";
import { NODE_FILENAME, renderLauncher } from "./launcher.js";

type StageRequest = {
    settings: DeploySettings;
    node: NodeRuntime | null;
    addon: string | null;
    metadata: StagedMetadata;
};

type OverlayRequest = Omit<StageRequest, "node"> & {
    notices: Record<DeployTargetName, NoticeSection[]>;
};

type StagedMetadata = {
    desktopEntry: string;
    metainfo: string;
    mimePackage: string | null;
};

const DIST_ICONS_DIR = "icons";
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
const licenseDirFor = (name: string): string => `${SHARE_LICENSES}/${name}`;
const licenseDestination = (name: string): string => `${licenseDirFor(name)}/LICENSE`;
const noticesDestination = (name: string): string => `${licenseDirFor(name)}/${NOTICES_FILENAME}`;
const isIconAsset = (rel: string): boolean => rel === DIST_ICONS_DIR || rel.startsWith(`${DIST_ICONS_DIR}/`);
const isLocaleAsset = (rel: string): boolean => rel === LOCALE_DIRNAME || rel.startsWith(`${LOCALE_DIRNAME}/`);

const nodeLicenseDestination = (settings: DeploySettings): string =>
    `${licenseDirFor(settings.binaryName)}/${NODE_FILENAME}/${NODE_LICENSE_FILENAME}`;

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
                !isGlitterIntrospection([GLITTER_DIRNAME], file.rel) &&
                !isLocaleAsset(file.rel),
        )
        .map((file) => copyInto(root, join(libDirFor(settings), file.rel), file.absPath));
};

const stageAddon = (settings: DeploySettings, root: string, addon: string | null): StagedFile[] =>
    addon === null ? [] : [copyInto(root, join(libDirFor(settings), BINDING_FILENAME), addon)];

const stageExtraFile = (settings: DeploySettings, root: string, file: DeployExtraFile): StagedFile => {
    if (file.linkTarget !== null) {
        return linkInto(root, file.destination, file.linkTarget);
    }

    const source = resolve(settings.paths.root, file.source);

    return copyInto(root, file.destination, source, file.mode ?? executableModeFor(source));
};

const stageGlitter = (settings: DeploySettings, root: string): StagedFile[] => {
    const copy = join(libDirFor(settings), GLITTER_DIRNAME);

    return settings.glitter
        .flatMap(({ dir }) => listFilesRecursive(dir))
        .map(({ rel, absPath }) => ({ rel: join(copy, rel), absPath }))
        .filter(({ rel }) => !isGlitterIntrospection([copy], rel))
        .map(({ rel, absPath }) => copyInto(root, rel, absPath, executableModeFor(absPath)));
};

const retargetAddons = (addon: string, files: DeployExtraFile[]): DeployExtraFile[] =>
    files.map((file) =>
        file.linkTarget === null && basename(file.destination) === BINDING_FILENAME ? { ...file, source: addon } : file,
    );

const architectureMismatch = (settings: DeploySettings, file: StagedFile): Error =>
    new Error(
        `Cannot deploy ${file.rel} for ${settings.arch.node}: it was built for another architecture. ` +
            "Run the `gtkx build` that wrote it again. Dropping --skip-build does so for the app itself.",
    );

const assertStagedArchitecture = (settings: DeploySettings, staged: StagedFile[]): void => {
    const expected = elfMachineFor(settings.arch.node);
    const node = join(libDirFor(settings), NODE_FILENAME);
    const copies = findGlitterCopies(staged.map((file) => file.rel));

    const binaries = staged.filter(
        ({ rel, linkTarget }) =>
            linkTarget === null &&
            (rel === node || basename(rel) === BINDING_FILENAME || copies.some((copy) => isPathWithin(copy, rel))),
    );

    for (const file of binaries) {
        const machine = readOptionalElfInfo(file.abs)?.machine;

        if (machine !== undefined && machine !== expected) {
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

const stageExtraFiles = (
    settings: DeploySettings,
    root: string,
    addon: string | null,
    files: DeployExtraFile[],
): StagedFile[] => {
    const packaged = shareGlitter(settings, files);

    return (addon === null ? packaged : retargetAddons(addon, packaged)).map((file) =>
        stageExtraFile(settings, root, file),
    );
};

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

    settings.extraFiles.forEach((file) => {
        warnMetadataCollision(settings, metadata, file);
    });

    const staged = byRelativePath([
        writeInto(root, join("bin", settings.binaryName), renderLauncher(settings), EXECUTABLE_MODE),
        ...stageNodeBinary(settings, root, node),
        ...stageRuntimeFiles(settings, root),
        ...stageAddon(settings, root, addon),
        ...stageGlitter(settings, root),
        ...stageCatalogs(settings, root),
        ...stageExtraFiles(settings, root, addon, settings.extraFiles),
        ...stageMetadata(settings, root, metadata),
        ...stageIcons(settings, root),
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

const clearOverlay = (settings: DeploySettings, target: DeployTargetName): string => {
    const root = join(settings.paths.overlay, target);
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });

    return root;
};

const stageOverlay = (
    { settings, metadata, notices }: OverlayRequest,
    target: Exclude<DeployTargetName, NfpmPackager>,
): StagedFile[] => {
    const root = clearOverlay(settings, target);
    const { binaryName, paths } = settings;

    return [
        ...stageActivation(settings, root, target, metadata),
        ...(paths.licenseFile === null ? [] : [copyInto(root, licenseDestination(binaryName), paths.licenseFile)]),
        writeInto(root, noticesDestination(binaryName), renderNotices(settings, notices[target])),
    ];
};

const isExtraFile = (settings: DeploySettings, packager: NfpmPackager, destination: string): boolean => {
    const installed = posix.resolve(PREFIX_FOR[packager], destination);

    return [...settings.extraFiles, ...settings.packageFiles[packager]].some(
        (file) => posix.resolve(PREFIX_FOR[packager], file.destination) === installed,
    );
};

const stagePackageNotices = (
    settings: DeploySettings,
    root: string,
    packager: NfpmPackager,
    notices: NoticeSection[],
): StagedFile[] => {
    const name = packageNameFor(settings, packager);
    const isDeb = packager === "deb";
    const destination = isDeb ? join(SHARE_DOC, name, "copyright") : noticesDestination(name);
    const contents = isDeb ? renderCopyright(settings, notices) : renderNotices(settings, notices);
    const besideBundle = join(libDirFor(settings), BUILD_NOTICES_FILENAME);

    return isExtraFile(settings, packager, destination)
        ? [writeInto(root, besideBundle, contents)]
        : [
              writeInto(root, destination, contents),
              linkInto(root, besideBundle, posix.relative(libDirFor(settings), destination)),
          ];
};

const stagePackageOverlay = (
    { settings, addon, metadata, notices }: OverlayRequest,
    packager: NfpmPackager,
): StagedFile[] => {
    const root = clearOverlay(settings, packager);
    const { licenseFile } = settings.paths;
    const license = licenseDestination(packageNameFor(settings, packager));

    const generated = [
        ...(packager === "deb" || licenseFile === null ? [] : [copyInto(root, license, licenseFile)]),
        ...stagePackageNotices(settings, root, packager, notices[packager]),
    ];

    return [
        ...stageActivation(settings, root, packager, metadata),
        ...stageExtraFiles(settings, root, addon, settings.packageFiles[packager]),
        ...generated.filter((file) => !isExtraFile(settings, packager, file.rel)),
    ];
};

const stageOverlays = (request: OverlayRequest): Record<DeployTargetName, StagedFile[]> => {
    const overlays = {
        appimage: stageOverlay(request, "appimage"),
        deb: stagePackageOverlay(request, "deb"),
        flatpak: stageOverlay(request, "flatpak"),
        rpm: stagePackageOverlay(request, "rpm"),
    };

    assertStagedArchitecture(request.settings, Object.values(overlays).flat());

    return overlays;
};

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
