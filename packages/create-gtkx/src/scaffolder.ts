import * as p from "@clack/prompts";
import { APPLICATION_ID_MAX_LENGTH, isValidApplicationId } from "@gtkx/config/internal";
import {
    errorMessage,
    GLITTER_PACKAGE,
    GLITTER_RANGE,
    HEADLESS_DISPLAY_TOOLS,
    isGtkxPackage,
    missingToolLines,
    tryResolveExecutable,
    upperFirst,
} from "@gtkx/utils";
import { execFileSync } from "node:child_process";
import {
    lstatSync,
    mkdirSync,
    mkdtempDisposableSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { addDependency, detectPackageManager as nypmDetectPackageManager, installDependencies } from "nypm";
import { gte, maxSatisfying } from "semver";
import { x } from "tinyexec";
import packageManifest from "../package.json" with { type: "json" };
import {
    PACKAGE_MANAGER_CONFIG_FILES,
    enclosingWorkspace,
    isClassicYarn,
    isClassicYarnPin,
    nearestDirectory,
    packageManagerPin,
    type Workspace,
    writePackageManagerSettings,
} from "./build-allowance.js";
import { OperationCanceledError, ScaffoldAbortedError } from "./errors.js";
import { updateManifest } from "./manifest.js";
import {
    isKnownPackageManager,
    PACKAGE_MANAGER_VALUES,
    PACKAGE_MANAGERS,
    type PackageManager,
} from "./package-managers.js";
import { isValidPackageName, packageNameFromDirectory, withoutAccents } from "./project-name.js";
import { assertCompleteRelease, readReleases, type RegistryClient } from "./registry.js";
import { listTemplates, renderFile, type TemplateContext } from "./templates.js";
import { addWorkspaceMcpServer } from "./workspace-mcp.js";

type CreateOptions = {
    name?: string | undefined;
    applicationId?: string | undefined;
    displayName?: string | undefined;
    packageManager?: string | undefined;
    isTypescript?: boolean | undefined;
    shouldIncludeTesting?: boolean | undefined;
    isInteractive?: boolean | undefined;
    shouldOverwrite?: boolean | undefined;
    shouldInstallDependencies?: boolean | undefined;
};

type ResolvedOptions = {
    target: string;
    root: string;
    name: string;
    displayName: string;
    applicationId: string;
    packageManager: PackageManager;
    workspace: Workspace | null;
    isTypescript: boolean;
    shouldIncludeTesting: boolean;
    shouldInitializeGit: boolean;
    shouldInstallDependencies: boolean;
};

type DependencyVersions = Record<"dependencies" | "devDependencies", Record<string, string>>;
type ScaffoldFile = { destination: string; contents: string };
type ScaffoldChanges = string[];

type ScaffoldPlan = {
    files: ScaffoldFile[];
    replaceDestinations: string[];
    changes: ScaffoldChanges;
    packageManagerPin: string | null;
};

type Progress = {
    stop: (message: string) => void;
    error: (message: string) => void;
};

type SpinnerStep<T> = {
    pending: string;
    done: string;
    failed: string;
    run: () => Promise<T> | T;
    explain?: (() => void) | undefined;
};

const selfVersion = packageManifest.version;
const GTKX_RANGE = `^${selfVersion}`;
const ICON_TEMPLATE_NAME = "icon.svg";
const TYPESCRIPT_VERSION = "^6.0.3";

const DEPENDENCY_RANGES: Record<string, string | undefined> = {
    ...(JSON.parse(readFileSync(new URL("../dependency-ranges.json", import.meta.url), "utf8")) as Record<
        string,
        string
    >),
    [GLITTER_PACKAGE]: GLITTER_RANGE,
    typescript: TYPESCRIPT_VERSION,
};

const DEPENDENCIES = ["@gtkx/cairo", "@gtkx/css", "@gtkx/runtime", "@gtkx/react", "react"];

const DEV_DEPENDENCIES = [
    "@gtkx/cli",
    "@gtkx/config",
    GLITTER_PACKAGE,
    "@gtkx/mcp",
    "@gtkx/testing",
    "@types/react",
    "vite",
];

const TYPESCRIPT_DEV_DEPENDENCIES = ["@types/node", "typescript"];
const TESTING_DEV_DEPENDENCIES = ["vitest"];

const DEV_COMMAND: Record<PackageManager, string> = Object.fromEntries(
    PACKAGE_MANAGERS.map((manager) => [manager.value, manager.devCommand]),
) as Record<PackageManager, string>;

const INSTALL_COMMAND: Record<PackageManager, string> = Object.fromEntries(
    PACKAGE_MANAGERS.map((manager) => [manager.value, manager.installCommand]),
) as Record<PackageManager, string>;

const RUN_COMMAND: Record<PackageManager, string> = Object.fromEntries(
    PACKAGE_MANAGERS.map((manager) => [manager.value, manager.runCommand]),
) as Record<PackageManager, string>;

const TEST_COMMAND: Record<PackageManager, string> = Object.fromEntries(
    PACKAGE_MANAGERS.map((manager) => [manager.value, manager.testCommand]),
) as Record<PackageManager, string>;

const INHERITED_SCRIPT_POLICY_VARS = ["npm_config_allow_scripts", "npm_config_allow-scripts"];
const LENIENT_PNPM_BUILDS_ENV = { pnpm_config_strict_dep_builds: "false" };
const TESTING_TEMPLATES = new Set(["vitest.config.ts", "tests/app.test.tsx"]);
const TYPESCRIPT_TEMPLATES = new Set(["tsconfig.json", "src/gtkx-env.d.ts"]);
const APPLICATION_ID_FORMAT_ERROR = "Application ID must be reverse domain notation (e.g., com.example.myapp)";
const PACKAGE_NAME_FORMAT_ERROR = "Package name must be a valid npm package name: lowercase, no spaces (e.g., my-app)";
const APPLICATION_ID_PREFIX = "com.";
const APPLICATION_ID_SUFFIX = ".app";

const APPLICATION_ID_SEGMENT_LIMIT =
    APPLICATION_ID_MAX_LENGTH - APPLICATION_ID_PREFIX.length - APPLICATION_ID_SUFFIX.length;

const HOME_PREFIX = /^~(?=$|\/)/;

const displayNameFromDirectory = (directoryName: string): string =>
    directoryName
        .split(/[\s._-]+/)
        .filter((part) => part.length > 0)
        .map(upperFirst)
        .join(" ");

const gitConfigValue = (key: string): string | null => {
    const git = tryResolveExecutable("git");

    if (git === undefined) {
        return null;
    }

    try {
        return execFileSync(git, ["config", "--get", key], { encoding: "utf8" }).trim() || null;
    } catch {
        return null;
    }
};

const compactIdentifier = (name: string): string => withoutAccents(name).replaceAll(/[^A-Za-z0-9_]/g, "");

const applicationIdSegment = (directoryName: string, name: string): string => {
    const compact = compactIdentifier(directoryName) || compactIdentifier(name);
    const segment = /^[A-Za-z_]/.test(compact) ? compact : `_${compact}`;

    return segment.slice(0, APPLICATION_ID_SEGMENT_LIMIT);
};

const suggestApplicationId = (directoryName: string, name: string): string =>
    `${APPLICATION_ID_PREFIX}${applicationIdSegment(directoryName, name)}${APPLICATION_ID_SUFFIX}`;

const expandHome = (target: string): string => target.replace(HOME_PREFIX, homedir);
const getDirectoryName = (target: string): string => basename(resolve(process.cwd(), target));

const isDirEmpty = (dir: string): boolean => {
    const entries = readdirSync(dir);

    return entries.length === 0 || (entries.length === 1 && entries[0] === ".git");
};

const shouldInitializeGit = (root: string): boolean => {
    const entry = lstatSync(root, { throwIfNoEntry: false });

    return entry === undefined || (entry.isDirectory() && readdirSync(root).length === 0);
};

const getDevDependencies = ({
    isTypescript,
    shouldIncludeTesting,
}: Pick<ResolvedOptions, "isTypescript" | "shouldIncludeTesting">): string[] => {
    const devDeps = [...DEV_DEPENDENCIES];

    if (isTypescript) {
        devDeps.push(...TYPESCRIPT_DEV_DEPENDENCIES);
    }

    if (shouldIncludeTesting) {
        devDeps.push(...TESTING_DEV_DEPENDENCIES);
    }

    return devDeps;
};

const isCancellation = (value: unknown): value is typeof p.CANCEL_SYMBOL => p.isCancel(value);

const guardCancellation = <T>(value: T | typeof p.CANCEL_SYMBOL): T => {
    if (isCancellation(value)) {
        p.cancel("Operation canceled");
        throw new OperationCanceledError();
    }

    return value;
};

const validatePackageNameFormat = (value: string): string | undefined =>
    isValidPackageName(value) ? undefined : PACKAGE_NAME_FORMAT_ERROR;

const validatePackageNameInput = (value: string | undefined): string | undefined =>
    value ? validatePackageNameFormat(value) : "Package name is required";

const validatePackageNameAnswer = (value: string | undefined): string | undefined =>
    value ? validatePackageNameFormat(value) : undefined;

const validateApplicationIdFormat = (value: string): string | undefined =>
    isValidApplicationId(value) ? undefined : APPLICATION_ID_FORMAT_ERROR;

const validateApplicationIdInput = (value: string | undefined): string | undefined =>
    value ? validateApplicationIdFormat(value) : "Application ID is required";

const validateApplicationIdAnswer = (value: string | undefined): string | undefined =>
    value ? validateApplicationIdFormat(value) : undefined;

const validateDisplayName = (value: string | undefined): string | undefined => {
    if (value === undefined || value.trim().length === 0) {
        return "Display name is required";
    }

    return value.includes("\n") || value.includes("\r") ? "Display name must be a single line" : undefined;
};

const validateDisplayNameAnswer = (value: string | undefined): string | undefined =>
    value ? validateDisplayName(value) : undefined;

const fail = (message: string): never => {
    p.log.error(message);
    throw new ScaffoldAbortedError(message);
};

const requestedPackageManager = (value: string | undefined): PackageManager | undefined => {
    if (value === undefined) {
        return undefined;
    }

    if (!isKnownPackageManager(value)) {
        return fail(`Unknown package manager "${value}". Expected one of: ${PACKAGE_MANAGER_VALUES.join(", ")}`);
    }

    return value;
};

const validateTargetDir = (target: string): string | undefined =>
    target ? undefined : "Project directory is required";

const validateTargetAnswer = (value: string | undefined): string | undefined =>
    validateTargetDir(expandHome(value ?? ""));

const promptTarget = async (): Promise<string> =>
    guardCancellation(
        await p.text({
            message: "Project directory",
            placeholder: "my-app",
            validate: validateTargetAnswer,
        }),
    );

const promptPackageName = async (derived: string): Promise<string> =>
    guardCancellation(
        await p.text({
            message: "Package name",
            ...(derived === "" ? {} : { placeholder: derived, defaultValue: derived }),
            validate: derived === "" ? validatePackageNameInput : validatePackageNameAnswer,
        }),
    );

const promptApplicationId = async (directoryName: string, name: string): Promise<string> => {
    const defaultApplicationId = suggestApplicationId(directoryName, name);

    return guardCancellation(
        await p.text({
            message: "Application ID",
            placeholder: defaultApplicationId,
            defaultValue: defaultApplicationId,
            validate: validateApplicationIdAnswer,
        }),
    );
};

const promptDisplayName = async (directoryName: string): Promise<string> => {
    const defaultDisplayName = displayNameFromDirectory(directoryName);

    return guardCancellation(
        await p.text({
            message: "Display name",
            placeholder: defaultDisplayName,
            defaultValue: defaultDisplayName,
            validate: validateDisplayNameAnswer,
        }),
    );
};

const packageManagerOption = (manager: (typeof PACKAGE_MANAGERS)[number], detected: PackageManager | undefined) => {
    let hint: string | undefined;

    if (detected === manager.value) {
        hint = "detected";
    } else if (manager.isRecommended) {
        hint = "recommended";
    }

    return { value: manager.value, label: manager.label, ...(hint !== undefined && { hint }) };
};

const detectedPackageManager = async (): Promise<PackageManager | undefined> => {
    try {
        const detected = await nypmDetectPackageManager(process.cwd(), { includeParentDirs: true });

        return detected && isKnownPackageManager(detected.name) ? detected.name : undefined;
    } catch {
        return undefined;
    }
};

const promptPackageManager = async (): Promise<PackageManager> => {
    const detected = await detectedPackageManager();
    const initial: PackageManager = detected ?? "pnpm";

    return guardCancellation(
        await p.select<PackageManager>({
            message: "Package manager",
            options: PACKAGE_MANAGERS.map((manager) => packageManagerOption(manager, detected)),
            initialValue: initial,
        }),
    );
};

const isOptionEnabled = async (
    isEnabled: boolean | undefined,
    isInteractive: boolean | undefined,
    message: string,
): Promise<boolean> =>
    isEnabled ?? (!isInteractive || guardCancellation(await p.confirm({ message, initialValue: true })));

const formatFileList = (heading: string, files: string[]): string => {
    const indentedFiles = files.map((file) => `  ${file}`).join("\n");

    return `${heading}:\n${indentedFiles}`;
};

const reportPlannedChanges = (changes: ScaffoldChanges): void => {
    if (changes.length > 0) {
        p.log.info(formatFileList("Scaffold files to replace", changes));
    }
};

const reportCompletedChanges = (changes: ScaffoldChanges): void => {
    if (changes.length > 0) {
        p.log.success(formatFileList("Replaced scaffold files", changes));
    }
};

const confirmOverwrite = async (target: string, changes: ScaffoldChanges): Promise<void> => {
    reportPlannedChanges(changes);

    const shouldReplace = guardCancellation(
        await p.confirm({
            message: `Directory "${target}" is not empty. Replace scaffold files?`,
            initialValue: false,
        }),
    );

    if (!shouldReplace) {
        fail(`Directory "${target}" is not empty`);
    }
};

const refuseNonEmptyDirectory = (target: string, changes: ScaffoldChanges): never => {
    const heading = `Directory "${target}" is not empty. Pass --overwrite to`;

    return fail(
        changes.length === 0
            ? `${heading} scaffold into it`
            : formatFileList(`${heading} replace these scaffold files`, changes),
    );
};

const acceptNonEmptyDirectory = async (
    target: string,
    options: CreateOptions,
    changes: ScaffoldChanges,
): Promise<void> => {
    if (options.isInteractive) {
        await confirmOverwrite(target, changes);

        return;
    }

    if (options.shouldOverwrite === true) {
        reportPlannedChanges(changes);

        return;
    }

    refuseNonEmptyDirectory(target, changes);
};

const assertTargetIsDirectory = (root: string, target: string): void => {
    const stats = lstatSync(root, { throwIfNoEntry: false });

    if (stats?.isSymbolicLink()) {
        fail(`Cannot scaffold through a symbolic link: ${root}`);
    }

    if (stats !== undefined && !stats.isDirectory()) {
        fail(`Target "${target}" is not a directory`);
    }
};

const validateTargetAvailability = async (
    root: string,
    target: string,
    options: CreateOptions,
    changes: ScaffoldChanges,
): Promise<void> => {
    const stats = statSync(root, { throwIfNoEntry: false });

    if (stats === undefined || isDirEmpty(root)) {
        return;
    }

    await acceptNonEmptyDirectory(target, options, changes);
};

const resolveTarget = async (options: CreateOptions): Promise<string> => {
    if (options.name === undefined && options.isInteractive) {
        return expandHome(await promptTarget());
    }

    const target = expandHome(options.name ?? "");
    const error = validateTargetDir(target);

    return error === undefined ? target : fail(error);
};

const resolvePackageName = async (options: CreateOptions, directoryName: string): Promise<string> => {
    const derived = packageNameFromDirectory(directoryName);

    if (derived === directoryName) {
        return derived;
    }

    if (options.isInteractive) {
        return promptPackageName(derived);
    }

    return derived === ""
        ? fail(
              `Directory name "${directoryName}" has no Latin letters or numbers to derive a package name from. ` +
                  "Rename it, or run interactively to enter a package name",
          )
        : derived;
};

const resolveApplicationId = async (options: CreateOptions, directoryName: string, name: string): Promise<string> => {
    const applicationId =
        options.applicationId ??
        (options.isInteractive
            ? await promptApplicationId(directoryName, name)
            : suggestApplicationId(directoryName, name));

    const error = validateApplicationIdInput(applicationId);

    return error === undefined ? applicationId : fail(error);
};

const resolveDisplayName = async (options: CreateOptions, directoryName: string): Promise<string> => {
    const value =
        options.displayName ??
        (options.isInteractive ? await promptDisplayName(directoryName) : displayNameFromDirectory(directoryName));

    const error = validateDisplayName(value);

    return error === undefined ? value.trim() : fail(error);
};

const resolvePackageManager = async (
    requested: PackageManager | undefined,
    options: CreateOptions,
): Promise<PackageManager> => {
    if (requested !== undefined) {
        return requested;
    }

    if (options.isInteractive) {
        return promptPackageManager();
    }

    return (await detectedPackageManager()) ?? "pnpm";
};

const resolveOptions = async (options: CreateOptions): Promise<ResolvedOptions> => {
    const requested = requestedPackageManager(options.packageManager);
    const target = await resolveTarget(options);
    const directoryName = getDirectoryName(target);
    const name = await resolvePackageName(options, directoryName);
    const displayName = await resolveDisplayName(options, directoryName);
    const applicationId = await resolveApplicationId(options, directoryName, name);
    const root = resolve(process.cwd(), target);
    const shouldInitialize = shouldInitializeGit(root);
    const packageManager = await resolvePackageManager(requested, options);
    const workspace = enclosingWorkspace(root, packageManager);
    const isTypescript = await isOptionEnabled(options.isTypescript, options.isInteractive, "Use TypeScript?");

    const shouldIncludeTesting = await isOptionEnabled(
        options.shouldIncludeTesting,
        options.isInteractive,
        "Include testing setup (Vitest)?",
    );

    return {
        target,
        root,
        name,
        displayName,
        applicationId,
        packageManager,
        workspace,
        isTypescript,
        shouldIncludeTesting,
        shouldInitializeGit: shouldInitialize && workspace === null,
        shouldInstallDependencies: options.shouldInstallDependencies !== false,
    };
};

const isTemplateIncluded = (templateRelativePath: string, resolved: ResolvedOptions): boolean => {
    if (TESTING_TEMPLATES.has(templateRelativePath)) {
        return resolved.shouldIncludeTesting;
    }

    if (TYPESCRIPT_TEMPLATES.has(templateRelativePath)) {
        return resolved.isTypescript;
    }

    return true;
};

const destinationPath = (template: string, resolved: ResolvedOptions): string => {
    const scriptPath = resolved.isTypescript ? template : template.replace(/\.tsx$/, ".jsx").replace(/\.ts$/, ".js");

    return scriptPath.endsWith(ICON_TEMPLATE_NAME)
        ? `${scriptPath.slice(0, -ICON_TEMPLATE_NAME.length)}${resolved.applicationId}.svg`
        : scriptPath;
};

const scriptCommands = ({
    packageManager,
    isTypescript,
    shouldIncludeTesting,
}: Pick<ResolvedOptions, "packageManager" | "isTypescript" | "shouldIncludeTesting">): string[] => [
    ...["dev", "build", "codegen", ...(isTypescript ? ["typecheck"] : [])].map(
        (script) => `${RUN_COMMAND[packageManager]} ${script}`,
    ),
    ...(shouldIncludeTesting ? [TEST_COMMAND[packageManager]] : []),
];

const templateContext = (resolved: ResolvedOptions): TemplateContext => ({
    name: resolved.name,
    applicationId: resolved.applicationId,
    displayName: resolved.displayName,
    shouldIncludeTesting: resolved.shouldIncludeTesting,
    isTypescript: resolved.isTypescript,
    importExtension: resolved.isTypescript ? ".js" : ".jsx",
    developerName: gitConfigValue("user.name") ?? resolved.displayName,
    developerEmail: gitConfigValue("user.email"),
    packageManager: resolved.packageManager,
    scriptCommands: scriptCommands(resolved),
});

const assertSafeAncestor = (ancestor: string): void => {
    const entry = lstatSync(ancestor, { throwIfNoEntry: false });

    if (entry?.isSymbolicLink()) {
        fail(`Cannot scaffold through a symbolic link: ${ancestor}`);
    }

    if (entry !== undefined && !entry.isDirectory()) {
        fail(`Cannot scaffold through a non-directory path: ${ancestor}`);
    }
};

const assertSafeAncestors = (root: string, relativePath: string): void => {
    let ancestor = root;
    const segments = relativePath.split(sep);
    const ancestorSegments = segments.slice(0, -1);

    for (const segment of ancestorSegments) {
        ancestor = join(ancestor, segment);
        assertSafeAncestor(ancestor);
    }
};

const hasReplaceableDestination = (destination: string): boolean => {
    const entry = lstatSync(destination, { throwIfNoEntry: false });
    const isReplaceable = entry === undefined || entry.isFile() || entry.isSymbolicLink();

    if (!isReplaceable) {
        fail(`Cannot replace scaffold file because its destination is not a file: ${destination}`);
    }

    return entry !== undefined;
};

const hasExistingDestination = (root: string, destination: string): boolean => {
    assertSafeAncestors(root, relative(root, destination));

    return hasReplaceableDestination(destination);
};

const plannedScaffoldFiles = async (root: string, resolved: ResolvedOptions): Promise<ScaffoldFile[]> => {
    const context = templateContext(resolved);
    const files: ScaffoldFile[] = [];

    for (const template of listTemplates()) {
        if (isTemplateIncluded(template, resolved)) {
            files.push({
                destination: join(root, destinationPath(template, resolved)),
                contents: await renderFile(template, context),
            });
        }
    }

    return files;
};

const configDestinations = (root: string, resolved: ResolvedOptions): string[] =>
    resolved.workspace === null
        ? PACKAGE_MANAGER_CONFIG_FILES[resolved.packageManager].map((file) => join(root, file))
        : [];

const planScaffoldProject = async (root: string, resolved: ResolvedOptions): Promise<ScaffoldPlan> => {
    const files = await plannedScaffoldFiles(root, resolved);

    for (const destination of configDestinations(root, resolved)) {
        hasExistingDestination(root, destination);
    }

    const replaceDestinations = files
        .map((file) => file.destination)
        .filter((destination) => hasExistingDestination(root, destination));

    return {
        files,
        replaceDestinations,
        changes: replaceDestinations.map((destination) => relative(root, destination)),
        packageManagerPin: packageManagerPin(root, resolved.packageManager, resolved.workspace !== null),
    };
};

const scaffoldProject = (root: string, plan: ScaffoldPlan): void => {
    for (const destination of plan.replaceDestinations) {
        rmSync(destination);
    }

    for (const file of plan.files) {
        mkdirSync(dirname(file.destination), { recursive: true });
        writeFileSync(file.destination, file.contents);
    }

    const pin = plan.packageManagerPin;

    if (pin !== null) {
        updateManifest(root, (manifest) => {
            manifest.packageManager = pin;
        });
    }
};

const withoutInheritedScriptPolicy = async (run: () => Promise<void>): Promise<void> => {
    const saved = INHERITED_SCRIPT_POLICY_VARS.map((key) => [key, process.env[key]] as const);

    for (const [key] of saved) {
        Reflect.deleteProperty(process.env, key);
    }

    try {
        await run();
    } finally {
        for (const [key, value] of saved) {
            if (value !== undefined) {
                process.env[key] = value;
            }
        }
    }
};

const dependencyVersions = (names: string[], gtkxRange: string): Record<string, string> =>
    Object.fromEntries(
        names.map((dependency) => {
            if (isGtkxPackage(dependency)) {
                return [dependency, gtkxRange];
            }

            const range = DEPENDENCY_RANGES[dependency];

            if (range === undefined) {
                throw new Error(`No supported version range for ${dependency}`);
            }

            return [dependency, range];
        }),
    );

const dependencyArguments = (versions: Record<string, string>): string[] =>
    Object.entries(versions).map(([name, version]) => `${name}@${version}`);

const declaredDependencies = (value: unknown): Record<string, unknown> =>
    typeof value === "object" && value !== null ? { ...value } : {};

const writeDependencies = (root: string, { dependencies, devDependencies }: DependencyVersions): void => {
    updateManifest(root, (manifest) => {
        manifest.dependencies = {
            ...dependencies,
            ...declaredDependencies(manifest.dependencies),
        };

        manifest.devDependencies = {
            ...devDependencies,
            ...declaredDependencies(manifest.devDependencies),
        };
    });
};

const formatRecovery = (resolved: ResolvedOptions): string =>
    `To finish setup, run ${INSTALL_COMMAND[resolved.packageManager]} in ${resolved.root}.`;

const startProgress = (message: string): Progress => {
    if (process.stdout.isTTY) {
        const spinner = p.spinner();
        spinner.start(message);

        return spinner;
    }

    p.log.step(message);

    return { stop: (done) => p.log.step(done), error: (failed) => p.log.error(failed) };
};

const runWithSpinner = async <T>(step: SpinnerStep<T>): Promise<T> => {
    const progress = startProgress(step.pending);

    try {
        const result = await step.run();
        progress.stop(step.done);

        return result;
    } catch (error) {
        progress.error(step.failed);
        p.log.error(errorMessage(error));
        step.explain?.();
        throw new ScaffoldAbortedError(step.failed);
    }
};

const printWorkspaceAllowances = ({ root, packageManager, workspace }: ResolvedOptions): void => {
    const installed = workspace === null ? null : enclosingWorkspace(root, packageManager);

    if (installed === null || installed.missingSettings.length === 0) {
        return;
    }

    p.log.warn(
        `The ${installed.packageManager} workspace lacks settings this app needs. ` +
            `Set these entries, then run ${INSTALL_COMMAND[installed.packageManager]}:\n\n` +
            installed.missingSettings
                .map(
                    ({ file, section, entries }) =>
                        `${section === null ? file : `${file} (under ${section})`}:\n${entries}`,
                )
                .join("\n\n"),
    );
};

const hasMissingAllowances = (resolved: ResolvedOptions): boolean =>
    resolved.workspace?.packageManager === "pnpm" && resolved.workspace.missingSettings.length > 0;

const installAllDependencies = async (resolved: ResolvedOptions, versions: DependencyVersions): Promise<void> => {
    const { root, packageManager, workspace } = resolved;
    const env = hasMissingAllowances(resolved) ? LENIENT_PNPM_BUILDS_ENV : {};

    await runWithSpinner({
        pending: "Installing dependencies...",
        done: "Dependencies installed",
        failed: "Failed to install dependencies",
        run: async () => {
            try {
                await withoutInheritedScriptPolicy(async () => {
                    const options = { cwd: root, packageManager, env, silent: true };

                    if (packageManager === "yarn" && workspace !== null && isClassicYarn(workspace.root)) {
                        await installDependencies(options);

                        return;
                    }

                    await addDependency(dependencyArguments(versions.dependencies), options);
                    await addDependency(dependencyArguments(versions.devDependencies), { ...options, dev: true });
                });
            } catch (error) {
                writeDependencies(root, versions);
                throw error;
            }
        },
        explain: () => {
            printWorkspaceAllowances(resolved);
            p.log.info(formatRecovery(resolved));
        },
    });
};

const isInsideGitRepository = (root: string): boolean => {
    const git = tryResolveExecutable("git");

    if (git === undefined) {
        return false;
    }

    try {
        execFileSync(git, ["-C", root, "rev-parse", "--show-toplevel"], { stdio: "ignore" });

        return true;
    } catch {
        return false;
    }
};

const initializeGitRepo = async (root: string, shouldInitialize: boolean): Promise<void> => {
    if (!shouldInitialize || isInsideGitRepository(root)) {
        return;
    }

    const progress = startProgress("Initializing git repository...");

    try {
        const opts = { nodeOptions: { cwd: root }, throwOnError: true } as const;
        await x("git", ["init"], opts);
        await x("git", ["add", "-A"], opts);
        await x("git", ["commit", "-m", "Initial commit"], opts);
        progress.stop("Git repository initialized");
    } catch {
        progress.error("Failed to initialize git repository");
    }
};

const missingHeadlessToolsNote = (): string => {
    const missing = Object.values(HEADLESS_DISPLAY_TOOLS).filter(
        (tool) => tryResolveExecutable(tool.command) === undefined,
    );

    return missing.length === 0
        ? ""
        : ["", "", "To run tests, install these tools:", ...missingToolLines(missing)].join("\n");
};

const addRootMcpServer = ({ workspace, name, root }: ResolvedOptions): void => {
    if (workspace === null) {
        return;
    }

    const result = addWorkspaceMcpServer(workspace, name);

    if (result.kind === "added") {
        p.log.info(
            `Added the MCP server "${result.key}" to ${result.path}, so an AI client opened at the workspace ` +
                "root reaches this app.",
        );
    } else if (result.kind === "shared") {
        p.log.info(
            `The MCP server "${result.key}" in ${result.path} drives every running GTKX app, including this one, ` +
                `so no server was added for it. To look up this app's bindings, pass projectRoot "${root}" to its ` +
                "reference tools.",
        );
    } else if (result.kind === "unreadable") {
        p.log.warn(
            `Could not add this app's MCP server to ${result.path}: ${result.reason}. For an AI client opened ` +
                `at the workspace root, add this entry under "mcpServers":\n\n` +
                JSON.stringify({ [result.key]: result.server }, null, 4),
        );
    }
};

const printNextSteps = (resolved: ResolvedOptions): void => {
    const devCmd = DEV_COMMAND[resolved.packageManager];
    const installStep = resolved.shouldInstallDependencies ? "" : `${INSTALL_COMMAND[resolved.packageManager]}\n`;
    const testingNote = resolved.shouldIncludeTesting ? missingHeadlessToolsNote() : "";
    p.note(`${installStep}${devCmd}${testingNote}`, `Run in ${resolved.root}`);
};

const packageManagerCommand = (name: PackageManager): RegistryClient["command"] =>
    name !== "npm" && tryResolveExecutable("corepack") !== undefined ? ["corepack", name] : [name];

const readInstallableRange = async (client: RegistryClient, names: string[]): Promise<string> => {
    const releases = await readReleases(client, names);
    const published = releases.flatMap(({ versions }) => versions);
    const newest = maxSatisfying(published, GTKX_RANGE) ?? selfVersion;

    if (releases.every(({ distTags: { latest } }) => latest !== undefined && gte(latest, newest))) {
        return GTKX_RANGE;
    }

    assertCompleteRelease(releases, selfVersion);

    return newest === selfVersion ? GTKX_RANGE : selfVersion;
};

const findInstallableRange = async (
    { packageManager, root, workspace }: ResolvedOptions,
    pin: string | null,
    names: string[],
): Promise<string> => {
    const isYarnClassic =
        packageManager === "yarn" && (workspace === null ? isClassicYarnPin(pin) : isClassicYarn(workspace.root));

    const client: RegistryClient = {
        name: packageManager,
        command: packageManagerCommand(packageManager),
        root: workspace?.root ?? nearestDirectory(root),
        isYarnClassic,
    };

    if (packageManager !== "yarn" || isYarnClassic || workspace !== null) {
        return readInstallableRange(client, names);
    }

    using project = mkdtempDisposableSync(join(client.root, ".create-gtkx-"));
    writeFileSync(join(project.path, "package.json"), JSON.stringify({ packageManager: pin }));

    return await readInstallableRange({ ...client, root: project.path }, names);
};

const checkInstallableRelease = async (
    resolved: ResolvedOptions,
    pin: string | null,
    devDependencies: string[],
): Promise<string> =>
    runWithSpinner({
        pending: "Checking the GTKX release...",
        done: "GTKX release found",
        failed: "Cannot install GTKX",
        run: () => findInstallableRange(resolved, pin, [...DEPENDENCIES, ...devDependencies].filter(isGtkxPackage)),
        explain: () => {
            p.log.info("No project was created. To create one without installing it, pass --skip-install.");
        },
    });

const createProjectStructure = async (root: string, resolved: ResolvedOptions, plan: ScaffoldPlan): Promise<void> => {
    await runWithSpinner({
        pending: "Creating project structure...",
        done: "Project structure created",
        failed: "Failed to create the project structure",
        run: () => {
            mkdirSync(root, { recursive: true });
            scaffoldProject(root, plan);

            if (resolved.workspace === null) {
                writePackageManagerSettings(root, resolved.packageManager);
            }
        },
    });
};

const scaffold = async (options: CreateOptions = {}): Promise<void> => {
    p.intro("Create GTKX App");
    const resolved = await resolveOptions(options);
    const { root } = resolved;
    const devDeps = getDevDependencies(resolved);
    assertTargetIsDirectory(root, resolved.target);
    const plan = await planScaffoldProject(root, resolved);
    await validateTargetAvailability(root, resolved.target, options, plan.changes);

    const gtkxRange = resolved.shouldInstallDependencies
        ? await checkInstallableRelease(resolved, plan.packageManagerPin, devDeps)
        : GTKX_RANGE;

    const versions: DependencyVersions = {
        dependencies: dependencyVersions(DEPENDENCIES, gtkxRange),
        devDependencies: dependencyVersions(devDeps, gtkxRange),
    };

    await createProjectStructure(root, resolved, plan);
    writeDependencies(root, versions);
    reportCompletedChanges(plan.changes);
    addRootMcpServer(resolved);

    if (resolved.shouldInstallDependencies) {
        await installAllDependencies(resolved, versions);
    }

    await initializeGitRepo(root, resolved.shouldInitializeGit);
    printWorkspaceAllowances(resolved);
    printNextSteps(resolved);
};

export { scaffold };
