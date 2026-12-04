import type { DocumentationGroup } from "./versioning.js";

const CONTRIBUTING_ROOT = "contributing/";

const contributingGroups: DocumentationGroup[] = [
    {
        text: "Contributing",
        items: [
            { text: "Overview", path: CONTRIBUTING_ROOT },
            { text: "Development Principles", path: "contributing/principles" },
            { text: "Development Setup", path: "contributing/development" },
            { text: "Architecture", path: "contributing/architecture" },
            { text: "Testing", path: "contributing/testing" },
            { text: "Maintaining Documentation", path: "contributing/documentation" },
        ],
    },
    {
        text: "Internals",
        items: [
            { text: "Code Generation", path: "contributing/code-generation" },
            { text: "Native Runtime", path: "contributing/native-runtime" },
            { text: "React Renderer", path: "contributing/react-renderer" },
            { text: "Native Ownership Boundaries", path: "contributing/native-ownership" },
        ],
    },
    {
        text: "Maintainers",
        items: [{ text: "Publishing Releases", path: "contributing/releases" }],
    },
];

const contributingPointerPaths: string[] = ["contributing/tech-stack"];

export { CONTRIBUTING_ROOT, contributingGroups, contributingPointerPaths };
