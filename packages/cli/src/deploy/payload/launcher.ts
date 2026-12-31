import { CHANGED_VARIABLES } from "@gtkx/utils";
import type { DeploySettings } from "../types.js";
import { BUNDLE_FILENAME } from "../../vite-plugins/esm-extension.js";

const NODE_FILENAME = "node";
const SHELL_SINGLE_QUOTE = "'";
const SHELL_SINGLE_QUOTE_ESCAPE = "'\"'\"'";
const DISABLE_COMPILE_CACHE_LINE = "export NODE_DISABLE_COMPILE_CACHE=1";

const compileCacheLines = ({ binaryName, versions }: DeploySettings): string[] => [
    `cache=\${XDG_CACHE_HOME:-\${HOME:-/tmp}/.cache}/${binaryName}/node`,
    `NODE_COMPILE_CACHE="$cache/${versions.packageVersion}"`,
    "export NODE_COMPILE_CACHE",
    'for entry in "$cache"/*; do',
    '    [ "$entry" = "$NODE_COMPILE_CACHE" ] || rm -rf "$entry" || :',
    "done",
];

const shellQuote = (value: string): string =>
    SHELL_SINGLE_QUOTE + value.split(SHELL_SINGLE_QUOTE).join(SHELL_SINGLE_QUOTE_ESCAPE) + SHELL_SINGLE_QUOTE;

const launcherEnvLines = (settings: DeploySettings): string[] =>
    Object.entries(settings.deploy.launcherEnv ?? {})
        .toSorted(([left], [right]) => left.localeCompare(right))
        .map(
            ([name, value]) =>
                `case " $${CHANGED_VARIABLES} " in *" ${name} "*) ;; *) export ${name}=${shellQuote(value)} ;; esac`,
        );

const launcherCommand = (settings: DeploySettings, libDir: string): string =>
    [
        `"${libDir}/${NODE_FILENAME}"`,
        ...(settings.deploy.nodeFlags ?? []).map(shellQuote),
        `"${libDir}/${BUNDLE_FILENAME}"`,
        '"$@"',
    ].join(" ");

const renderLauncher = (settings: DeploySettings): string => {
    const libDir = `$prefix/lib/${settings.binaryName}`;
    const shouldUseCompileCache = settings.deploy.node?.shouldUseCompileCache !== false;

    return [
        "#!/bin/sh",
        "set -e",
        'self=$(readlink -f "$0")',
        'prefix=$(dirname "$(dirname "$self")")',
        ...(shouldUseCompileCache ? compileCacheLines(settings) : [DISABLE_COMPILE_CACHE_LINE]),
        ...launcherEnvLines(settings),
        `exec ${launcherCommand(settings, libDir)}`,
        "",
    ].join("\n");
};

export { DISABLE_COMPILE_CACHE_LINE, NODE_FILENAME, renderLauncher };
