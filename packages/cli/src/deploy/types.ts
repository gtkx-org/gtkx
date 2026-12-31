import type { Config } from "@gtkx/config";
import type { ExternalTool } from "@gtkx/utils";
import type { ResolvedApplicationIcon } from "../internal/icon-path.js";
import type { GlitterRelease } from "./glitter.js";

type DeployConfig = NonNullable<Config["deploy"]>;
type DeployArchName = NonNullable<DeployConfig["architectures"]>[number];
type DeployTargetName = NonNullable<DeployConfig["targets"]>[number];

type DeployTool = ExternalTool & {
    isOptional: boolean;
    isPresent?: () => boolean;
};

type StagedFile = {
    rel: string;
    abs: string;
    mode: number;
    linkTarget: string | null;
};

type NodeRuntime = {
    path: string;
    licenseFile: string | null;
    version: string;
    glibcMinimum: string | null;
    isStripped: boolean;
};

type Notice = {
    subject: string;
    license: string;
    source: string | null;
    copyright: string[];
    text: string | null;
};

type NoticeSection = {
    title: string;
    files: string[];
    summary: string[];
    notices: Notice[];
};

type DeployDeveloper = {
    id: string | null;
    name: string;
    email: string | null;
};

type DeployScreenshot = {
    url: string;
    caption: string | null;
    isDefault: boolean;
};

type DeployRelease = {
    version: string;
    date: string;
    type: string | null;
    urgency: string | null;
    notes: string[];
    url: string | null;
};

type DeployFileAssociation = {
    extension: string;
    mimeType: string;
    description: string | null;
};

type DeployExtraFile = {
    destination: string;
    source: string;
    mode: number | null;
    linkTarget: string | null;
};

type DeployDesktopAction = {
    id: string;
    name: string;
    args: string[];
    icon: string | null;
};

type DeployVersions = {
    version: string;
    upstream: string;
    packageVersion: string;
    debRevision: string;
    rpmRelease: string;
    epoch: number | null;
};

type DeployArch = {
    deb: string;
    rpm: string;
    flatpak: string;
    appimage: string;
    node: DeployArchName;
};

type DeployPaths = {
    root: string;
    dist: string;
    outDir: string;
    metadata: string;
    runtime: string;
    stage: string;
    overlay: string;
    targets: string;
    output: string;
    applicationIcon: ResolvedApplicationIcon;
    licenseFile: string | null;
    schemaFiles: string[];
    librarySchemaFiles: string[];
};

type DeploySettings = {
    applicationId: string;
    programName: string;
    configFile: string;
    binaryName: string;
    name: string;
    genericName: string | null;
    summary: string;
    description: string[];
    keywords: string[];
    categories: string[];
    mimeTypes: string[];
    developer: DeployDeveloper;
    license: string;
    metadataLicense: string;
    copyright: string;
    homepage: string | null;
    urls: Record<string, string>;
    screenshots: DeployScreenshot[];
    branding: { light: string; dark: string } | null;
    contentRating: Record<string, string>;
    releases: DeployRelease[];
    execArgs: string[];
    execToken: string | null;
    fileAssociations: DeployFileAssociation[];
    protocols: string[];
    desktopActions: DeployDesktopAction[];
    desktopEntry: Record<string, string>;
    isDbusActivatable: boolean;
    extraFiles: DeployExtraFile[];
    packageFiles: { deb: DeployExtraFile[]; rpm: DeployExtraFile[] };
    versions: DeployVersions;
    arch: DeployArch;
    paths: DeployPaths;
    glitter: GlitterRelease[];
    libraries: string[];
    sharedLibraries: Record<string, string[]>;
    minimumLibraryVersions: Record<string, string>;
    areModulePathsFromRoot: boolean;
    deploy: DeployConfig;
};

type DeployPayload = {
    settings: DeploySettings;
    node: NodeRuntime | null;
    stage: StagedFile[];
    notices: Record<DeployTargetName, NoticeSection[]>;
    overlays: Record<DeployTargetName, StagedFile[]>;
};

type DeployManifest = {
    path: string;
    contents: string;
};

type DeployArtifact = {
    path: string;
    size: number;
};

type DeployTarget = {
    name: DeployTargetName;
    prefix: string;
    isHostOnly: boolean;
    areCategoriesRequired: boolean;
    tools: DeployTool[];
    render: (payload: DeployPayload) => Promise<DeployManifest[]>;
    pack: (payload: DeployPayload, manifests: DeployManifest[]) => Promise<DeployArtifact[]>;
};

export type {
    DeployArch,
    DeployArchName,
    DeployArtifact,
    DeployConfig,
    DeployDesktopAction,
    DeployDeveloper,
    DeployExtraFile,
    DeployFileAssociation,
    DeployManifest,
    DeployPaths,
    DeployPayload,
    DeployRelease,
    DeployScreenshot,
    DeploySettings,
    DeployTarget,
    DeployTargetName,
    DeployTool,
    DeployVersions,
    NodeRuntime,
    Notice,
    NoticeSection,
    StagedFile,
};
