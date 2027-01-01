export { indexBeforeOrEnd, longestIncreasingBy, remove, sortStrings, sortStringsBy, uniqBy } from "./array/index.ts";
export { cacheRoot } from "./cache-root.ts";
export { CHANGED_VARIABLES } from "./changed-variables.ts";
export { type AnyClass, getParentClass, walkClassChain } from "./class/index.ts";
export { dataDirs, XDG_DATA_DIRS_DEFAULT } from "./data-dirs.ts";
export {
    cachedDigest,
    cacheDir,
    type DigestRequest,
    downloadFile,
    fetchText,
    fillAtomically,
    publishedDigest,
    readCachedDigest,
    writeAtomically,
} from "./download.ts";
export {
    APPLICATION_ID_IN_USE,
    CONSTRUCT_ONLY_PROP_CHANGE,
    errorCode,
    errorMessage,
    formatChildProcessError,
    normalizeError,
} from "./error/index.ts";
export {
    endFastRefresh,
    isFastRefreshing,
    type RefusedChange,
    type RefusedChangeHandler,
    refuseChange,
    startFastRefresh,
} from "./fast-refresh.ts";
export { type ElfInfo, glibcMinimumForFiles, readElfInfo, readOptionalElfInfo } from "./elf.ts";
export {
    combineGlitter,
    downloadGlitter,
    downloadGlitterFlatpak,
    downloadGlitterGir,
    findGlitterPackage,
    findGlitterPlatform,
    GLITTER_LIBRARIES,
    GLITTER_PACKAGE,
    GLITTER_RANGE,
    GLITTER_SOURCES_URL,
    GLITTER_VERSION,
    type GlitterPackage,
    glitterPlatformPackage,
    libraryArchivesFor,
} from "./glitter.ts";
export { isGtkxPackage } from "./gtkx-package.ts";
export { installedDirectory } from "./installed-directory.ts";
export { getIndent, indentOf } from "./json/index.ts";
export { createLogger, error, formatCauses, info, logger, Logger, warn } from "./log/index.ts";
export { type AllUnionFields, type DistributedOmit, omit, pickBy } from "./object/index.ts";
export { isPathInside, isPathWithin, toPosixPath } from "./path.ts";
export { isDeepEqual, isPlainObject, isRecord } from "./predicate/index.ts";
export {
    type CleanupDirectoryIdentity,
    cleanupDirectoryIdentity,
    type ExternalTool,
    HEADLESS_DISPLAY_TOOLS,
    type ProcessIdentity,
    readProcessIdentity,
    exitCodeForSignal,
    installGracefulShutdown,
    isProcessAlive,
    missingToolLines,
    readProcessStatFields,
    removeCleanupDirectory,
    resolveExecutable,
    tryResolveExecutable,
} from "./process/index.ts";
export { getProgramName } from "./program-name.ts";
export {
    BINDINGS_FUTURE_RE,
    createRuntimeFuture,
    readProjectFuture,
    RUNTIME_FLAGS,
    type RuntimeFuture,
} from "./project-future.ts";
export { readProjectLibraries } from "./project-libraries.ts";
export { drain } from "./set/index.ts";
export {
    escapeIdentifierStart,
    sanitizeIdentifier,
    sanitizeTypeIdentifier,
    sourceStringLiteral,
    toCamelIdentifier,
    unsanitizeIdentifier,
} from "./source/index.ts";
export { camelCase, kebabCase, lowerFirst, pascalCase, upperFirst } from "./string/index.ts";
export { TEST_NOTIFICATIONS_SERVICE } from "./test-notifications.ts";
export { connectWayland, readWaylandString, type WaylandClient } from "./wayland/index.ts";
export { once } from "es-toolkit/function";
export type { Primitive } from "type-fest";
