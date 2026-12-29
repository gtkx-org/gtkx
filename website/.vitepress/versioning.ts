import packageManifest from "../../packages/create-gtkx/package.json" with { type: "json" };
import manifest from "../versions.json" with { type: "json" };

type DocumentationItem = {
    text: string;
    path: string;
};

type DocumentationGroup = {
    text: string;
    items: DocumentationItem[];
};

type VersionStatus = "current" | "prerelease" | "old";
type ReferenceSource = { source: "worktree" } | { source: "tag"; tag: string; commit: string };

type DocumentationVersion = {
    id: string;
    label: string;
    prefix: string;
    aliases: string[];
    status: VersionStatus;
    examplesRef: string;
    reference: ReferenceSource;
};

type VersionLink = {
    href: string;
    samePage: boolean;
};

type VersionPageLookup = (version: DocumentationVersion, path: string) => boolean;

const GUIDE_ROOT = "guide/getting-started";
const TUTORIAL_ROOT = "tutorial/";
const REFERENCE_ROOT = "reference/";

const guideGroups: DocumentationGroup[] = [
    {
        text: "Introduction",
        items: [
            { text: "Getting Started", path: GUIDE_ROOT },
            { text: "Why GTKX", path: "guide/why-gtkx" },
        ],
    },
    {
        text: "Building Interfaces",
        items: [
            { text: "JSX Elements", path: "guide/jsx-elements" },
            { text: "Components", path: "guide/components" },
            { text: "Controlled Props", path: "guide/controlled-props" },
            { text: "CSS", path: "guide/css" },
            { text: "Actions and Shortcuts", path: "guide/actions" },
            { text: "Modals and Portals", path: "guide/modals-and-portals" },
            { text: "Navigation", path: "guide/navigation" },
            { text: "Split View Navigator", path: "guide/split-view-navigator" },
            { text: "Tab View Navigator", path: "guide/tab-view-navigator" },
            { text: "Adaptive Layouts", path: "guide/adaptive-layouts" },
            { text: "Forms", path: "guide/forms" },
            { text: "Animations", path: "guide/animations" },
            { text: "Internationalization", path: "guide/internationalization" },
        ],
    },
    {
        text: "Application and Native APIs",
        items: [
            { text: "Application Lifecycle", path: "guide/application-lifecycle" },
            { text: "Native State", path: "guide/native-state" },
            { text: "Settings", path: "guide/settings" },
            { text: "Calling Native APIs", path: "guide/calling-native-apis" },
            { text: "Error Handling", path: "guide/error-handling" },
            { text: "React Libraries", path: "guide/react-libraries" },
        ],
    },
    {
        text: "Project Setup",
        items: [
            { text: "Configuration and Codegen", path: "guide/configuration-and-codegen" },
            { text: "Assets", path: "guide/assets" },
            { text: "CLI", path: "guide/cli" },
            { text: "Workspaces", path: "guide/workspaces" },
        ],
    },
    {
        text: "Testing and Debugging",
        items: [
            { text: "Testing", path: "guide/testing" },
            { text: "Storybook", path: "guide/storybook" },
            { text: "React DevTools", path: "guide/react-devtools" },
            { text: "App Inspection (MCP)", path: "guide/mcp" },
            { text: "Troubleshooting", path: "guide/troubleshooting" },
        ],
    },
    {
        text: "Shipping and Upgrading",
        items: [
            { text: "Deploying", path: "guide/deploying" },
            { text: "Advanced Packaging", path: "guide/advanced-packaging" },
            { text: "Updating GTKX", path: "guide/updating" },
            { text: "Upgrading to 2.0", path: "guide/upgrading-to-2" },
            { text: "Upgrading to 3.0", path: "guide/upgrading-to-3" },
        ],
    },
    {
        text: "Advanced Interfaces",
        items: [
            { text: "Advanced Elements", path: "guide/advanced-elements" },
            { text: "Input and Drag and Drop", path: "guide/input" },
            { text: "Text Editing", path: "guide/text-editing" },
            { text: "Advanced Lists", path: "guide/advanced-lists" },
            { text: "Navigation State and Links", path: "guide/navigation-state" },
            { text: "Tabs Across Windows", path: "guide/tab-windows" },
            { text: "Cairo", path: "guide/cairo" },
            { text: "OpenGL", path: "guide/opengl" },
        ],
    },
    {
        text: "Advanced Platform",
        items: [
            { text: "Native Values", path: "guide/native-values" },
            { text: "Streams", path: "guide/streams" },
            { text: "Workers and Helper Processes", path: "guide/workers" },
            { text: "Command-Line Apps", path: "guide/command-line" },
            { text: "D-Bus", path: "guide/dbus" },
            { text: "Subclassing GObject", path: "guide/subclassing" },
            { text: "Advanced Configuration", path: "guide/advanced-configuration" },
            { text: "Advanced Internationalization", path: "guide/advanced-internationalization" },
            { text: "Advanced Testing", path: "guide/advanced-testing" },
        ],
    },
];

const v1GuideGroups: DocumentationGroup[] = [
    {
        text: "Introduction",
        items: [
            { text: "Why GTKX", path: "guide/why-gtkx" },
            { text: "Getting Started", path: GUIDE_ROOT },
        ],
    },
    {
        text: "Building Interfaces",
        items: [
            { text: "Modals and Portals", path: "guide/modals-and-portals" },
            { text: "Components", path: "guide/components" },
            { text: "CSS", path: "guide/css" },
            { text: "Navigation", path: "guide/navigation" },
            { text: "Forms", path: "guide/forms" },
            { text: "Animations", path: "guide/animations" },
            { text: "Internationalization", path: "guide/internationalization" },
        ],
    },
    {
        text: "Project Setup",
        items: [{ text: "Configuration and Codegen", path: "guide/configuration-and-codegen" }],
    },
    {
        text: "Native Integration",
        items: [
            { text: "Async Operations", path: "guide/async-operations" },
            { text: "Error Handling", path: "guide/error-handling" },
            { text: "Subclassing GObject", path: "guide/subclassing" },
            { text: "Cairo", path: "guide/cairo" },
            { text: "OpenGL", path: "guide/opengl" },
        ],
    },
    {
        text: "Development Tools",
        items: [
            { text: "Testing", path: "guide/testing" },
            { text: "App Inspection (MCP)", path: "guide/mcp" },
        ],
    },
    {
        text: "Shipping and Upgrading",
        items: [
            { text: "Deploying", path: "guide/deploying" },
            { text: "Upgrading to 2.0", path: "guide/upgrading-to-2" },
        ],
    },
];

const guideGroupsByVersion = new Map<string, DocumentationGroup[]>([["1.6", v1GuideGroups]]);

const guidePointerPaths: string[] = [
    "guide/async-operations",
    "guide/comparisons",
    "guide/scaffold-options",
    "guide/subclassing-advanced",
];

const tutorialGroups: DocumentationGroup[] = [
    {
        text: "Build Notes",
        items: [
            { text: "Introduction", path: TUTORIAL_ROOT },
            { text: "Create a Window", path: "tutorial/your-first-window" },
            { text: "List the Notes", path: "tutorial/the-notes-folder" },
            { text: "Edit a Note", path: "tutorial/the-note-editor" },
            { text: "Save and Watch Files", path: "tutorial/saving-and-watching" },
            { text: "Render the Preview", path: "tutorial/the-markdown-preview" },
            { text: "Adapt the Layout", path: "tutorial/an-adaptive-layout" },
            { text: "Add Menus and Shortcuts", path: "tutorial/actions-menus-shortcuts" },
        ],
    },
    {
        text: "Extend Notes",
        items: [
            { text: "Search in a Worker", path: "tutorial/search-in-a-worker" },
            { text: "Filter by Tag", path: "tutorial/tags-and-front-matter" },
            { text: "Rename, Trash, and Undo", path: "tutorial/trash-and-toasts" },
            { text: "Add Preferences", path: "tutorial/preferences-and-theming" },
            { text: "Complete Note Links", path: "tutorial/note-links" },
        ],
    },
    {
        text: "Test and Ship",
        items: [
            { text: "Develop the Preview in Storybook", path: "tutorial/storybook" },
            { text: "Test the App", path: "tutorial/testing" },
            { text: "Translate the App", path: "tutorial/internationalization" },
            { text: "Package the App", path: "tutorial/packaging" },
            { text: "Prepare for Flathub", path: "tutorial/flatpak" },
        ],
    },
];

const tasksTutorialItems: DocumentationItem[] = [
    { text: "Introduction", path: TUTORIAL_ROOT },
    { text: "Create a Window", path: "tutorial/your-first-window" },
    { text: "Display Tasks", path: "tutorial/a-list-of-tasks" },
    { text: "Add Tasks", path: "tutorial/the-task-store" },
    { text: "Complete, Star, and Delete Tasks", path: "tutorial/completing-and-deleting" },
    { text: "Save Tasks", path: "tutorial/saving-to-disk" },
    { text: "Add Lists and a Sidebar", path: "tutorial/lists-and-the-sidebar" },
    { text: "Adapt the Layout", path: "tutorial/an-adaptive-layout" },
    { text: "Filter and Search Tasks", path: "tutorial/smart-views-and-search" },
    { text: "Edit Tasks", path: "tutorial/the-task-editor" },
    { text: "Add Menus and Shortcuts", path: "tutorial/actions-menus-shortcuts" },
    { text: "Add Undo and Delete Confirmation", path: "tutorial/trash-and-toasts" },
    { text: "Add Preferences", path: "tutorial/preferences-and-theming" },
    { text: "Reorder Tasks", path: "tutorial/drag-to-reorder" },
    { text: "Send Reminders", path: "tutorial/reminders" },
    { text: "Test the App", path: "tutorial/testing" },
    { text: "Package the App", path: "tutorial/packaging" },
    { text: "Translate the App", path: "tutorial/internationalization" },
    { text: "Prepare for Flathub", path: "tutorial/flatpak" },
];

const tutorialGroupsByVersion = new Map<string, DocumentationGroup[]>([
    ["1.6", [{ text: "Tutorial", items: tasksTutorialItems }]],
]);

const tutorialPointerPaths: string[] = [
    "tutorial/a-list-of-tasks",
    "tutorial/the-task-store",
    "tutorial/completing-and-deleting",
    "tutorial/saving-to-disk",
    "tutorial/lists-and-the-sidebar",
    "tutorial/smart-views-and-search",
    "tutorial/the-task-editor",
    "tutorial/drag-to-reorder",
    "tutorial/reminders",
    "tutorial/fast-refresh",
    "tutorial/mcp",
];

const STATUSES: ReadonlySet<string> = new Set<VersionStatus>(["current", "prerelease", "old"]);
const packageVersion = packageManifest.version;
const retentionPolicy: string = manifest.retention;

const versionGuideGroups = (version: DocumentationVersion): DocumentationGroup[] =>
    guideGroupsByVersion.get(version.id) ?? guideGroups;

const versionGuideItems = (version: DocumentationVersion): DocumentationItem[] =>
    versionGuideGroups(version)
        .flatMap((group) => group.items)
        .filter((item) => item.path.startsWith("guide/"));

const versionTutorialGroups = (version: DocumentationVersion): DocumentationGroup[] =>
    tutorialGroupsByVersion.get(version.id) ?? tutorialGroups;

const versionTutorialItems = (version: DocumentationVersion): DocumentationItem[] =>
    versionTutorialGroups(version).flatMap((group) => group.items);

const versionDocumentationItems = (version: DocumentationVersion): DocumentationItem[] => [
    ...versionGuideItems(version),
    ...versionTutorialItems(version),
];

const isVersionStatus = (value: string): value is VersionStatus => STATUSES.has(value);

const toStatus = (value: string): VersionStatus => {
    if (isVersionStatus(value)) {
        return value;
    }

    throw new Error(`versions.json declares the unknown status "${value}".`);
};

const toPrefix = (value: string): string => {
    if (value === "" || /^\/[A-Za-z0-9][A-Za-z0-9.-]*$/.test(value)) {
        return value;
    }

    throw new Error(`versions.json declares the invalid prefix "${value}".`);
};

const toAliases = (value: unknown): string[] => {
    if (value === undefined) {
        return [];
    }

    if (!Array.isArray(value)) {
        throw new TypeError("Documentation aliases must be an array of prefixes.");
    }

    return value.map((alias: unknown) => {
        if (typeof alias !== "string" || alias === "") {
            throw new TypeError("Documentation aliases must be nonempty prefixes.");
        }

        return toPrefix(alias);
    });
};

const versionId = (version: string): string => version.split(".", 2).join(".");

const versionLabel = (version: string): string => {
    const at = version.indexOf("-");
    const core = at === -1 ? version : version.slice(0, at);
    const prerelease = at === -1 ? "" : version.slice(at + 1);
    const [major = "0", minor = "0"] = core.split(".", 2);
    const base = `${major}.${minor}`;

    return prerelease ? `${base} ${prerelease.replaceAll(".", " ")}` : `${base} stable`;
};

const toReference = (reference: { source: string; tag: string; commit: string }): ReferenceSource => {
    if (reference.source === "worktree") {
        return { source: "worktree" };
    }

    if (reference.source === "tag" && reference.tag !== "" && reference.commit !== "") {
        return { source: "tag", tag: reference.tag, commit: reference.commit };
    }

    throw new Error(`versions.json declares an unusable reference source "${reference.source}".`);
};

const assertUnique = (values: string[], field: string): void => {
    if (new Set(values).size !== values.length) {
        throw new Error(`versions.json declares a duplicate ${field}.`);
    }
};

const assertExactlyOne = (matches: readonly DocumentationVersion[], description: string): void => {
    if (matches.length !== 1) {
        throw new Error(`versions.json must declare exactly one ${description}, found ${String(matches.length)}.`);
    }
};

const assertAtMostOne = (matches: readonly DocumentationVersion[], description: string): void => {
    if (matches.length > 1) {
        throw new Error(`versions.json must declare at most one ${description}, found ${String(matches.length)}.`);
    }
};

const assertAvailablePrefixes = (entries: readonly DocumentationVersion[]): void => {
    const reserved = new Set(["guide", "tutorial", "reference", "contributing", "blog", "assets", "fonts"]);
    const prefixes = entries.flatMap((version) => [version.prefix, ...version.aliases]);

    if (prefixes.some((prefix) => reserved.has(prefix.slice(1)))) {
        throw new Error("A documentation prefix or alias collides with a site directory.");
    }
};

const toVersion = (version: (typeof manifest.versions)[number]): DocumentationVersion => {
    const reference = toReference(version.reference);
    const isWorktree = reference.source === "worktree";

    if (isWorktree && (version.id !== "" || version.label !== "")) {
        throw new Error(
            "versions.json must leave the working-tree version's id and label empty: both derive from the create-gtkx version.",
        );
    }

    return {
        id: isWorktree ? versionId(packageVersion) : version.id,
        label: isWorktree ? versionLabel(packageVersion) : version.label,
        prefix: toPrefix(version.prefix),
        aliases: toAliases("aliases" in version ? version.aliases : undefined),
        status: toStatus(version.status),
        examplesRef: version.examplesRef,
        reference,
    };
};

const readVersions = (): readonly DocumentationVersion[] => {
    if (packageVersion === "") {
        throw new Error("create-gtkx must declare the package version the working-tree id and label derive from.");
    }

    const parsed = manifest.versions.map(toVersion);

    assertUnique(
        parsed.map((version) => version.id),
        "version id",
    );

    assertUnique(
        parsed.flatMap((version) => [version.prefix, ...version.aliases]),
        "version prefix or alias",
    );

    assertAvailablePrefixes(parsed);

    assertExactlyOne(
        parsed.filter((version) => version.status === "current"),
        "current version",
    );

    assertExactlyOne(
        parsed.filter((version) => version.status === "current" && version.prefix === ""),
        "current version served without a prefix",
    );

    assertExactlyOne(
        parsed.filter((version) => version.prefix === ""),
        "version served without a prefix",
    );

    assertExactlyOne(
        parsed.filter((version) => version.reference.source === "worktree"),
        "version whose reference is built from the working tree",
    );

    assertAtMostOne(
        parsed.filter((version) => version.status === "prerelease"),
        "pre-release version",
    );

    assertAtMostOne(
        parsed.filter((version) => version.status === "old"),
        "superseded version",
    );

    return parsed;
};

const versions = readVersions();

const findVersion = (isMatch: (version: DocumentationVersion) => boolean): DocumentationVersion => {
    const found = versions.find(isMatch);

    if (!found) {
        throw new Error("versions.json must declare a version matching the requested criteria.");
    }

    return found;
};

const currentVersion = findVersion((version) => version.status === "current" && version.prefix === "");
const rootVersion = currentVersion;
const featuredVersion = versions.find((version) => version.status === "prerelease") ?? currentVersion;

const versionById = (id: string): DocumentationVersion => findVersion((version) => version.id === id);
const documentationLink = (version: DocumentationVersion, path: string): string => `${version.prefix}/${path}`;

const isVersionPath = (pathname: string, version: DocumentationVersion): boolean =>
    version.prefix !== "" && (pathname === version.prefix || pathname.startsWith(`${version.prefix}/`));

const versionForPath = (path: string): DocumentationVersion => {
    const pathname = path.split(/[?#]/, 1)[0] ?? "";

    return versions.find((version) => isVersionPath(pathname, version)) ?? rootVersion;
};

const normalizeDocumentationPath = (path: string): string => {
    const pathname = path.split(/[?#]/, 1)[0] ?? "";
    const version = versionForPath(pathname);
    const withoutPrefix = version.prefix === "" ? pathname : pathname.slice(version.prefix.length);

    return withoutPrefix
        .replace(/^\/+/, "")
        .replace(/\/index(?:\.html)?$/, "/")
        .replace(/\.html$/, "");
};

const isDocumentationPath = (path: string): boolean => {
    const pathname = path.startsWith("/") ? path : `/${path}`;

    return /^(guide|tutorial|reference)\//.test(normalizeDocumentationPath(pathname));
};

const sectionRoot = (path: string): string | undefined => {
    if (path.startsWith(TUTORIAL_ROOT)) {
        return TUTORIAL_ROOT;
    }

    return path.startsWith(REFERENCE_ROOT) ? REFERENCE_ROOT : undefined;
};

const counterpartPath = (
    path: string,
    target: DocumentationVersion,
    hasPage: VersionPageLookup,
): string | undefined => {
    if (hasPage(target, path)) {
        return path;
    }

    const root = sectionRoot(path);

    return root !== undefined && hasPage(target, root) ? root : undefined;
};

const resolveVersionPath = (currentPath: string, target: DocumentationVersion, hasPage: VersionPageLookup): string => {
    const path = normalizeDocumentationPath(currentPath);

    return documentationLink(target, counterpartPath(path, target, hasPage) ?? GUIDE_ROOT);
};

export {
    currentVersion,
    type DocumentationGroup,
    type DocumentationItem,
    documentationLink,
    type DocumentationVersion,
    featuredVersion,
    GUIDE_ROOT,
    guidePointerPaths,
    isDocumentationPath,
    normalizeDocumentationPath,
    packageVersion,
    REFERENCE_ROOT,
    resolveVersionPath,
    retentionPolicy,
    rootVersion,
    TUTORIAL_ROOT,
    tutorialPointerPaths,
    versionById,
    versionDocumentationItems,
    versionForPath,
    versionGuideGroups,
    versionGuideItems,
    type VersionLink,
    versions,
    versionTutorialGroups,
    versionTutorialItems,
};
