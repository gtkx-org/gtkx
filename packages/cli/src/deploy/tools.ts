import { missingToolLines, tryResolveExecutable, warn } from "@gtkx/utils";
import { spawnSync } from "node:child_process";
import type { DeployTool } from "./types.js";
import { LIBATOMIC_SONAME } from "./node-runtime/sonames.js";
import { configuredNfpm } from "./vendored/nfpm.js";

type ToolReport = {
    missingRequired: DeployTool[];
    missingOptional: DeployTool[];
};

const FLATPAK_BUILDER_REF = "org.flatpak.Builder";
const FLATPAK_NODE_GENERATOR_COMMAND = "flatpak-node-generator";
const GENERATOR_PNPM_OPTION = "--pnpm-store-version";

const APPSTREAMCLI: DeployTool = {
    command: "appstreamcli",
    purpose: "validates the AppStream metainfo",
    isOptional: false,
};

const DESKTOP_FILE_VALIDATE: DeployTool = {
    command: "desktop-file-validate",
    purpose: "validates the desktop entry",
    isOptional: false,
};

const FILE_TOOL: DeployTool = {
    command: "file",
    purpose: "required by appimagetool to inspect the payload",
    isOptional: false,
};

const FLATPAK: DeployTool = {
    command: "flatpak",
    purpose: "installs the runtime and writes the bundle",
    isOptional: false,
};

const FLATPAK_BUILDER: DeployTool = {
    command: "flatpak-builder",
    purpose: "builds the Flatpak",
    isOptional: false,
    isPresent: () =>
        tryResolveExecutable("flatpak-builder") !== undefined || findFlatpakRef(FLATPAK_BUILDER_REF) !== null,
};

const FLATPAK_NODE_GENERATOR: DeployTool = {
    command: FLATPAK_NODE_GENERATOR_COMMAND,
    purpose: "vendors the dependencies a Flathub build installs offline",
    isOptional: false,
};

const FLATPAK_NODE_GENERATOR_PNPM: DeployTool = {
    ...FLATPAK_NODE_GENERATOR,
    isPresent: hasGeneratorPnpmSupport,
};

const LIBATOMIC: DeployTool = {
    command: LIBATOMIC_SONAME,
    purpose: "goes into the AppImage, whose Node.js loads it",
    isOptional: false,
    isPresent: () => findLibatomic() !== undefined,
};

const MSGCAT: DeployTool = {
    command: "msgcat",
    purpose: "formats the catalog template",
    isOptional: false,
};

const MSGFMT: DeployTool = {
    command: "msgfmt",
    purpose: "compiles the gettext catalogs and localized metadata",
    isOptional: false,
};

const MSGGREP: DeployTool = {
    command: "msggrep",
    purpose: "retains generated metadata while refreshing the catalog template",
    isOptional: false,
};

const MSGINIT: DeployTool = {
    command: "msginit",
    purpose: "initializes newly listed gettext catalogs",
    isOptional: false,
};

const MSGMERGE: DeployTool = {
    command: "msgmerge",
    purpose: "synchronizes translations with the catalog template",
    isOptional: false,
};

const XGETTEXT: DeployTool = {
    command: "xgettext",
    purpose: "extracts the gettext catalog template",
    isOptional: false,
};

const STRIP: DeployTool = {
    command: "strip",
    purpose: "would shrink the bundled Node.js by removing its symbols",
    isOptional: true,
};

const TAR: DeployTool = {
    command: "tar",
    purpose: "unpacks the downloaded Node.js and packaging tools",
    isOptional: false,
};

const XZ: DeployTool = {
    command: "xz",
    purpose: "decompresses the downloaded Node.js",
    isOptional: false,
};

const configuredNfpmTool = (root: string, override: string): DeployTool => ({
    command: override,
    purpose: "packages Debian and RPM targets, as set by deploy.tools.nfpm",
    isOptional: false,
    isPresent: () => tryResolveExecutable(configuredNfpm(root, override)) !== undefined,
});

const readFlatpak = (...args: string[]): string | null => {
    const flatpak = tryResolveExecutable(FLATPAK.command);

    if (flatpak === undefined) {
        return null;
    }

    const { status, stdout } = spawnSync(flatpak, args, { encoding: "utf8" });

    return status === 0 ? stdout.trim() : null;
};

const findFlatpakRef = (ref: string): string | null => readFlatpak("info", "--show-location", ref);

const findFlatpakOrigin = (ref: string): string | undefined => {
    const origin = readFlatpak("info", "--user", "--show-origin", ref);
    const remotes = readFlatpak("remotes", "--user", "--columns=name,url")?.split("\n") ?? [];

    return remotes.map((remote) => remote.split("\t")).find(([name]) => name === origin)?.[1];
};

const findSystemLibrary = (soname: string): string | undefined => {
    const entry = new RegExp(String.raw`^\t${RegExp.escape(soname)} \(libc6,(?:AArch64|x86-64)\) => (.+)$`, "m");

    return entry.exec(spawnSync("/sbin/ldconfig", ["-p"], { encoding: "utf8" }).stdout)?.[1];
};

const findLibatomic = (): string | undefined => findSystemLibrary(LIBATOMIC_SONAME);

function hasGeneratorPnpmSupport(): boolean {
    const generator = tryResolveExecutable(FLATPAK_NODE_GENERATOR_COMMAND);

    if (generator === undefined) {
        return false;
    }

    const help = spawnSync(generator, ["--help"], { encoding: "utf8" });

    return help.error === undefined && help.output.join("").includes(GENERATOR_PNPM_OPTION);
}

const isToolPresent = (tool: DeployTool): boolean =>
    tool.isPresent === undefined ? tryResolveExecutable(tool.command) !== undefined : tool.isPresent();

const uniqueTools = (tools: DeployTool[]): DeployTool[] =>
    new Map(tools.map((tool) => [tool.command, tool])).values().toArray();

const probeTools = (tools: DeployTool[]): ToolReport => {
    const missing = uniqueTools(tools).filter((tool) => !isToolPresent(tool));

    return {
        missingRequired: missing.filter((tool) => !tool.isOptional),
        missingOptional: missing.filter((tool) => tool.isOptional),
    };
};

const missingToolsMessage = (report: ToolReport): string =>
    [
        "Cannot deploy without these tools:",
        "",
        ...missingToolLines(report.missingRequired),
        "",
        "Narrow the run with --target if you do not need every package format.",
    ].join("\n");

const assertTools = (report: ToolReport): void => {
    if (report.missingRequired.length > 0) {
        throw new Error(missingToolsMessage(report));
    }
};

const warnMissingOptional = (report: ToolReport): void => {
    for (const tool of report.missingOptional) {
        warn(`${tool.command} is not installed: it ${tool.purpose}`);
    }
};

export {
    APPSTREAMCLI,
    FLATPAK_NODE_GENERATOR,
    FLATPAK_NODE_GENERATOR_PNPM,
    GENERATOR_PNPM_OPTION,
    assertTools,
    configuredNfpmTool,
    DESKTOP_FILE_VALIDATE,
    FILE_TOOL,
    findFlatpakOrigin,
    findFlatpakRef,
    findLibatomic,
    findSystemLibrary,
    FLATPAK,
    FLATPAK_BUILDER,
    LIBATOMIC,
    MSGCAT,
    MSGFMT,
    MSGGREP,
    MSGINIT,
    MSGMERGE,
    probeTools,
    STRIP,
    TAR,
    warnMissingOptional,
    XGETTEXT,
    XZ,
};
