import { defineConfig } from "@gtkx/config";

export default defineConfig({
    libraries: ["GtkSource-5"],
    applicationId: "dev.gtkx.Notes",
    applicationIcon: "data/icons",
    deploy: {
        name: "Notes",
        genericName: "Markdown Notes",
        summary: "Write Markdown notes kept as plain files",
        description: [
            "Notes keeps each note as a Markdown file in a folder, so notes sync with any tool and outlive the app.",
            "It previews Markdown, searches the full text, filters by tag, completes links to other notes, " +
                "and shows changes made by other editors or sync tools as they happen.",
        ],
        categories: ["Utility", "TextEditor"],
        keywords: ["Notes", "Markdown", "Notebook", "Writing"],
        urls: {
            bugtracker: "https://github.com/gtkx-org/gtkx/issues",
            "vcs-browser": "https://github.com/gtkx-org/gtkx",
        },
        screenshots: [
            {
                file: "assets/screenshot.png",
                caption: "Reading a note as rendered Markdown",
                isDefault: true,
            },
            {
                file: "assets/screenshot-editor.png",
                caption: "Writing Markdown with syntax highlighting",
            },
        ],
        releases: [
            {
                version: "1.0.0",
                date: "2026-11-07",
                notes: ["Initial release."],
            },
        ],
        branding: { light: "#f8e45c", dark: "#865e3c" },
        isDbusActivatable: true,
        screenshotBaseUrl:
            "https://raw.githubusercontent.com/gtkx-org/gtkx/main/tutorial",
        targets: ["flatpak", "deb", "rpm", "appimage"],
        depends: { deb: ["libgtksourceview-5-0"] },
        flatpak: {
            finishArgs: ["--filesystem=xdg-documents/Notes:create"],
        },
    },
    future: {
        v3ControlledRestore: true,
        v3SettingWriteErrors: true,
        v3ToastShowErrors: true,
        v3StyleManagerElementErrors: true,
        v3ChildPlacementErrors: true,
        v3CollectWrappers: true,
        v3UntouchedEnvironment: true,
        v3PointerCrossings: true,
        v3RealKeyEvents: true,
        v3SpokenNames: true,
        v3SignalHandlerArguments: true,
        v3InterfaceMethodPrecedence: true,
        v3NullArrayReturns: true,
        v3NullableGetters: true,
        v3UseGlitter: true,
        v3KeptSplitViewContent: true,
        v3WiderPropTypes: true,
        v3NullableReturns: true,
        v3KeptExpandedIds: true,
        v3ExactNavigationTypes: true,
        v3TypedFormChoices: true,
        v3ClosedReplyDescriptors: true,
        v3IgnoredViteConfig: true,
        v3ExactOutputTypes: true,
        v3OptionalSchemaPath: true,
        v3ExactItemIds: true,
        v3ExactPropTypes: true,
        v3InvalidTextErrors: true,
        v3AsyncVfuncs: true,
        v3ExactHandlerTypes: true,
        v3ProvidedObjectErrors: true,
    },
});
