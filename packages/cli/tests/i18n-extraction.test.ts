import { runCommand } from "citty";
import { po } from "gettext-parser";
import { execFile, execFileSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempDisposableSync,
    readdirSync,
    readFileSync,
    statSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCommand } from "../dist/command.js";
import gtkx from "../dist/vitest-plugin.js";
import { installedTool } from "./invoke.js";
import { createProject, linkWorkspaceBindings } from "./project.js";

const CLI_PATH = fileURLToPath(new URL("../bin/gtkx.js", import.meta.url));
const TSC_PATH = fileURLToPath(new URL("../../../node_modules/.bin/tsc", import.meta.url));
const GETTEXT_TOOLS = ["msgcat", "msginit", "msgmerge"];
const TRACKED_PO_ENTRY = /^(LINGUAS|POTFILES\.in|[^.].*\.pot?)$/;
const T_IMPORT = 'import { t } from "@gtkx/i18n";';
const TRANS_IMPORT = 'import { Trans } from "@gtkx/i18n";';

const TYPED_SOURCES = JSON.stringify({
    compilerOptions: {
        module: "NodeNext",
        strict: true,
        skipLibCheck: true,
        allowArbitraryExtensions: true,
        types: [],
        noEmit: true,
    },
    files: ["node_modules/.gtkx/env.d.ts"],
    include: ["src"],
});

const extract = async (root: string): Promise<void> => {
    await runCommand(createCommand(), { rawArgs: ["codegen", "--cwd", root] });
};

const readMessages = (root: string) =>
    Object.values(po.parse(readFileSync(join(root, "po/org.gtkx.example.pot"))).translations)
        .flatMap((context) => Object.values(context))
        .filter((message) => message.msgid.length > 0);

const readChartMessages = (charts: string): string[] =>
    Object.keys(po.parse(readFileSync(join(charts, "po/studio-charts.pot"))).translations[""] ?? {}).filter(
        (msgid) => msgid.length > 0,
    );

const writeChartsWorkspace = (project: ReturnType<typeof createProject>) => {
    const agents = { reference: false, rules: false };

    project.write(
        "workspace/apps/recipes/package.json",
        JSON.stringify({ name: "recipes", type: "module", dependencies: { "@studio/charts": "*" } }),
    );

    project.write(
        "workspace/apps/recipes/gtkx.config.ts",
        `export default ${JSON.stringify({ applicationId: "org.gtkx.example", codegen: false, agents })};`,
    );

    project.write("workspace/apps/recipes/po/LINGUAS", "");

    project.write(
        "workspace/apps/recipes/src/index.ts",
        `${T_IMPORT}\nimport { chart } from "@studio/charts";\nexport const labels: string[] = [t("Recipes"), chart()];`,
    );

    project.write(
        "workspace/packages/charts/package.json",
        JSON.stringify({
            name: "@studio/charts",
            version: "0.1.0",
            type: "module",
            exports: "./src/index.ts",
            gtkx: { translationDomain: "studio-charts" },
            peerDependencies: { "@gtkx/i18n": "*" },
        }),
    );

    project.write(
        "workspace/packages/charts/gtkx.config.ts",
        `export default ${JSON.stringify({ codegen: false, agents })};`,
    );

    project.write("workspace/packages/charts/po/LINGUAS", "fr\n");
    mkdirSync(join(project.root, "workspace/node_modules/@studio"), { recursive: true });
    symlinkSync("../../packages/charts", join(project.root, "workspace/node_modules/@studio/charts"), "dir");

    return {
        app: join(project.root, "workspace/apps/recipes"),
        charts: join(project.root, "workspace/packages/charts"),
    };
};

const untrackedPoEntries = (entries: string[]): string[] => entries.filter((entry) => !TRACKED_PO_ENTRY.test(entry));

const saveDuringMerge = (directory: string, path: string, content: string) => {
    const saved = join(directory, "saved.po");
    writeFileSync(saved, content);

    writeFileSync(
        join(directory, "msgmerge"),
        [
            "#!/bin/sh",
            `: > "${path}"`,
            `"${installedTool("msgmerge")}" "$@"`,
            "status=$?",
            `cat "${saved}" > "${path}"`,
            'exit "$status"',
        ].join("\n"),
        { mode: 0o755 },
    );

    vi.stubEnv("PATH", `${directory}:${process.env.PATH ?? ""}`);
};

const interceptGettext = (root: string, directory: string) => {
    const calls = join(directory, "calls");
    const entries = join(directory, "po-entries");
    const interruptedCall = join(directory, "interrupted-call");

    for (const tool of GETTEXT_TOOLS) {
        writeFileSync(
            join(directory, tool),
            [
                "#!/bin/sh",
                `call=$(($(cat "${calls}") + 1))`,
                `echo "$call" > "${calls}"`,
                `ls -A "${join(root, "po")}" >> "${entries}"`,
                `if [ "$call" = "$(cat "${interruptedCall}")" ]; then kill -KILL "$PPID"; exit 1; fi`,
                `exec "${installedTool(tool)}" "$@"`,
            ].join("\n"),
            { mode: 0o755 },
        );
    }

    return {
        run: async (args: string[], interruptAt = 0): Promise<number> => {
            writeFileSync(calls, "0");
            writeFileSync(interruptedCall, String(interruptAt));

            await promisify(execFile)(process.execPath, [CLI_PATH, ...args], {
                env: { ...process.env, PATH: `${directory}:${process.env.PATH ?? ""}` },
            });

            return Number(readFileSync(calls, "utf8"));
        },
        poEntriesDuringRuns: (): string[] => readFileSync(entries, "utf8").split("\n").filter(Boolean),
    };
};

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("translation extraction", () => {
    it("merges repeated messages and preserves references to filenames containing spaces", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");

        project.write(
            "src/a.ts",
            `${T_IMPORT}\nt("first", "Shared text");\nt("button", "Open", { context: "button" });\nt("%s files");`,
        );

        project.write(
            "src/z space.ts",
            `${T_IMPORT}\nt("second", "Shared text");\nt("first", "Shared text");\nt("%s files");`,
        );

        await extract(project.root);

        expect(
            readMessages(project.root).map((message) => [
                message.msgctxt ?? "",
                message.msgid,
                message.comments?.reference?.replaceAll("\n", " "),
                message.comments?.flag ?? "",
            ]),
        ).toEqual([
            ["", "Shared text", "src/a.ts:2 \u2068src/z space.ts\u2069:2 \u2068src/z space.ts\u2069:3", ""],
            ["", "%s files", "src/a.ts:4 \u2068src/z space.ts\u2069:4", "javascript-format"],
            ["button", "Open", "src/a.ts:3", ""],
        ]);

        const path = join(project.root, "po/org.gtkx.example.pot");
        const previous = readFileSync(path, "utf8");
        const timestamp = new Date("2000-01-01T00:00:00Z");
        utimesSync(path, timestamp, timestamp);
        await extract(project.root);
        expect(readFileSync(path, "utf8")).toBe(previous);
        expect(statSync(path).mtimeMs).toBe(timestamp.getTime());
    });

    it("retains metadata comments and leaves unchanged catalog templates untouched", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");
        project.write("src/messages.ts", `${T_IMPORT}\nt("Source text");\nt("Metadata title");`);

        project.write(
            "po/org.gtkx.example.pot",
            `msgid ""
msgstr ""
"Content-Type: text/plain; charset=UTF-8\\n"

#. Application title
#: po/.gtkx-metadata/org.gtkx.example.template.desktop:1
msgid "Metadata title"
msgstr ""

#: src/removed.ts:1
msgid "Removed source"
msgstr ""
`,
        );

        await extract(project.root);

        expect(readMessages(project.root)).toEqual([
            expect.objectContaining({ msgid: "Source text", comments: { reference: "src/messages.ts:2" } }),
            expect.objectContaining({
                msgid: "Metadata title",
                comments: {
                    extracted: "Application title",
                    reference: "src/messages.ts:3 po/.gtkx-metadata/org.gtkx.example.template.desktop:1",
                },
            }),
        ]);

        const path = join(project.root, "po/org.gtkx.example.pot");

        const previous = readFileSync(path, "utf8").replace(
            /^"POT-Creation-Date: .*\\n"$/m,
            '"POT-Creation-Date: 2000-01-01 00:00+0000\\n"',
        );

        project.write("po/org.gtkx.example.pot", previous);
        const timestamp = new Date("2000-01-01T00:00:00Z");
        utimesSync(path, timestamp, timestamp);
        await extract(project.root);
        expect(readFileSync(path, "utf8")).toBe(previous);
        expect(statSync(path).mtimeMs).toBe(timestamp.getTime());
    });

    it("adds non-ASCII messages to a template without a UTF-8 charset", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "fr\n");
        project.write("src/messages.ts", `${T_IMPORT}\nt("Open “{{name}}”…", { name: "notes" });`);

        project.write(
            "po/org.gtkx.example.pot",
            `msgid ""
msgstr ""
"Content-Type: text/plain; charset=CHARSET\\n"

#: po/.gtkx-metadata/org.gtkx.example.template.desktop:1
msgid "Metadata title"
msgstr ""
`,
        );

        await extract(project.root);

        expect(readMessages(project.root).map((message) => message.msgid)).toEqual([
            "Open “{{name}}”…",
            "Metadata title",
        ]);

        expect(po.parse(readFileSync(join(project.root, "po/fr.po"))).translations[""]).toHaveProperty(
            "Open “{{name}}”…",
        );
    });

    it("writes the same catalog template from codegen and deploy", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "Example",
                summary: "Exercises the catalog template",
                categories: ["Utility"],
                keywords: ["example", "catalog"],
                description: ["An example application whose metadata shares the template with its source messages."],
                developer: { id: "dev.gtkx", name: "GTKX" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        project.write("LICENSE", "MIT License\n");

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
        );

        project.write("po/LINGUAS", "");

        project.write(
            "org.gtkx.example.gschema.xml",
            `<schemalist gettext-domain="org.gtkx.example"><schema id="org.gtkx.example" path="/org/gtkx/example/">
                <key name="count" type="u"><default>1</default><summary>Example count</summary></key>
            </schema></schemalist>`,
        );

        project.write(
            "src/messages.ts",
            `${T_IMPORT}\nimport "../org.gtkx.example.gschema.xml";\nt("Example");\nt("A source message long enough that GNU gettext wraps it across several lines of the template");`,
        );

        const path = join(project.root, "po/org.gtkx.example.pot");

        const deploy = () =>
            runCommand(createCommand(), {
                rawArgs: ["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"],
            });

        await deploy();
        expect(readFileSync(path, "utf8")).toMatch(/^#: org\.gtkx\.example\.gschema\.xml:2\nmsgid "Example count"$/m);

        const template = readFileSync(path, "utf8").replace(
            /^"POT-Creation-Date: .*\\n"$/m,
            '"POT-Creation-Date: 2000-01-01 00:00+0000\\n"',
        );

        project.write("po/org.gtkx.example.pot", template);
        const timestamp = new Date("2000-01-01T00:00:00Z");
        utimesSync(path, timestamp, timestamp);
        await extract(project.root);
        await deploy();
        expect(readFileSync(path, "utf8")).toBe(template);
        expect(statSync(path).mtimeMs).toBe(timestamp.getTime());
    });

    it("preserves source strings, contexts, plurals, references, and native format flags", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");

        project.write(
            "src/messages.tsx",
            [
                T_IMPORT,
                't("asserted" as const);',
                "t(`template`);",
                't("open", "Open", { context: "button" });',
                't("files", { count, defaultValue_one: "{{count}} file", defaultValue_other: "{{count}} files" });',
                't("%s files");',
                't("options", { interpolation() {} });',
                't("satisfied" satisfies string);',
            ].join("\n"),
        );

        await extract(project.root);

        expect(
            readMessages(project.root).map((message) => [
                message.msgctxt ?? "",
                message.msgid,
                message.msgid_plural ?? "",
                message.comments?.reference,
                message.comments?.flag ?? "",
            ]),
        ).toEqual([
            ["", "asserted", "", "src/messages.tsx:2", ""],
            ["", "template", "", "src/messages.tsx:3", ""],
            ["", "{{count}} file", "{{count}} files", "src/messages.tsx:5", ""],
            ["", "%s files", "", "src/messages.tsx:6", "javascript-format"],
            ["", "options", "", "src/messages.tsx:7", ""],
            ["", "satisfied", "", "src/messages.tsx:8", ""],
            ["button", "Open", "", "src/messages.tsx:4", ""],
        ]);

        expect(po.parse(readFileSync(join(project.root, "po/org.gtkx.example.pot"))).headers).toMatchObject({
            "Project-Id-Version": "org.gtkx.example",
        });
    });

    it("gives translators the Translators: comments that precede each message", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "fr\n");

        project.write(
            "src/messages.tsx",
            `import { t, useTranslation, Trans } from "@gtkx/i18n";
// Translators: Default name of a new recording; {{index}} is its number.
const name = \`\${t("Recording {{index}}", { index })}.ogg\`;
/* Translators: shown for a recording modified
   the day before. */
t("Yesterday");
// Not for translators
t("Untagged");
// Translators: lost because code comes between
setTitle(
    t("Detached"));
const open = /* Translators: a menu command */ t("Open", { context: "menu" });
// Translators: {{count}} is the number of recordings
t("{{count}} recording", { count, defaultValue_one: "{{count}} recording", defaultValue_other: "{{count}} recordings" });
function About() {
    const { t } = useTranslation();
    return <AdwAboutDialog
        // Translators: Replace this with your names, one per line.
        translatorCredits={t("translator-credits")}
    >
        {/* Translators: the recording's file name follows */}
        <Trans i18nKey="renamed">Renamed</Trans>
    </AdwAboutDialog>;
}
// Translators: a second place that shows the same message
t("Yesterday");`,
        );

        await extract(project.root);

        expect(
            readMessages(project.root).map((message) => [
                message.msgctxt ?? "",
                message.msgid,
                message.comments?.extracted,
            ]),
        ).toEqual([
            ["", "Recording {{index}}", "Translators: Default name of a new recording; {{index}} is its number."],
            [
                "",
                "Yesterday",
                "Translators: shown for a recording modified\nthe day before.\nTranslators: a second place that shows the same message",
            ],
            ["", "Untagged", undefined],
            ["", "Detached", undefined],
            ["", "{{count}} recording", "Translators: {{count}} is the number of recordings"],
            ["", "translator-credits", "Translators: Replace this with your names, one per line."],
            ["", "Renamed", "Translators: the recording's file name follows"],
            ["menu", "Open", "Translators: a menu command"],
        ]);

        expect(
            po.parse(readFileSync(join(project.root, "po/fr.po"))).translations[""]?.["translator-credits"]?.comments
                ?.extracted,
        ).toBe("Translators: Replace this with your names, one per line.");

        const path = join(project.root, "po/org.gtkx.example.pot");
        const previous = readFileSync(path, "utf8");
        const timestamp = new Date("2000-01-01T00:00:00Z");
        utimesSync(path, timestamp, timestamp);
        await extract(project.root);
        expect(readFileSync(path, "utf8")).toBe(previous);
        expect(statSync(path).mtimeMs).toBe(timestamp.getTime());
    });

    it("keeps the messages of Storybook stories out of the catalogs", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "fr\n");

        project.write(
            ".storybook/main.ts",
            'export default { stories: ["src/**/*.stories.tsx", "src/demos/*.tsx", "../ui/src/**/*.stories.tsx"] };',
        );

        project.write("src/button.tsx", `${T_IMPORT}\nexport const label = t("Save");`);

        project.write(
            "src/button.stories.tsx",
            `${T_IMPORT}\nexport default { args: { label: t("Save"), document: t("Story fixture document") } };`,
        );

        project.write("src/demos/gallery.tsx", `${T_IMPORT}\nexport const title = t("Demo gallery");`);
        await extract(project.root);

        expect(readMessages(project.root).map((message) => [message.msgid, message.comments?.reference])).toEqual([
            ["Save", "src/button.tsx:2"],
        ]);

        expect(Object.keys(po.parse(readFileSync(join(project.root, "po/fr.po"))).translations[""] ?? {})).toEqual([
            "",
            "Save",
        ]);

        expect(readFileSync(join(project.root, "po/POTFILES.in"), "utf8")).toBe("src/button.tsx\nsrc/index.ts\n");

        expect(readFileSync(join(project.root, "node_modules/.gtkx/i18n-resources.d.ts"), "utf8")).toContain(
            "Story fixture document",
        );
    });

    it("extracts the summaries and descriptions of imported GSettings schemas", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "fr\n");

        project.write(
            "po/fr.po",
            `msgid ""
msgstr ""
"Language: fr\\n"
"MIME-Version: 1.0\\n"
"Content-Type: text/plain; charset=UTF-8\\n"
"Content-Transfer-Encoding: 8bit\\n"
"Plural-Forms: nplurals=2; plural=(n > 1);\\n"

msgid "Lap length"
msgstr "Durée d’un tour"
`,
        );

        project.write(
            "data/org.gtkx.example.gschema.xml",
            `<?xml version="1.0" encoding="UTF-8"?>
<schemalist gettext-domain="org.gtkx.example">
  <schema id="org.gtkx.example" path="/org/gtkx/example/">
    <key name="lap-length" type="u">
      <default>25</default>
      <!-- Translators: a lap is one work session -->
      <summary>Lap length</summary>
      <description>The length of a work lap in minutes.</description>
    </key>
  </schema>
</schemalist>
`,
        );

        project.write(
            "src/index.ts",
            `${T_IMPORT}\nimport settings from "../data/org.gtkx.example.gschema.xml";\nexport default [settings, t("Start")];`,
        );

        await extract(project.root);

        expect(
            readMessages(project.root).map((message) => [
                message.msgid,
                message.comments?.reference,
                message.comments?.extracted,
            ]),
        ).toEqual([
            ["Start", "src/index.ts:3", undefined],
            ["Lap length", "data/org.gtkx.example.gschema.xml:7", "Translators: a lap is one work session"],
            ["The length of a work lap in minutes.", "data/org.gtkx.example.gschema.xml:8", undefined],
        ]);

        expect(po.parse(readFileSync(join(project.root, "po/fr.po"))).translations[""]?.["Lap length"]?.msgstr).toEqual(
            ["Durée d’un tour"],
        );

        expect(readFileSync(join(project.root, "po/fr.po"), "utf8")).not.toContain("#~");

        expect(readFileSync(join(project.root, "po/POTFILES.in"), "utf8")).toBe(
            "data/org.gtkx.example.gschema.xml\nsrc/index.ts\n",
        );
    });

    it("extracts the messages, asset imports and schemas of workspace packages the application uses", async () => {
        using project = createProject();
        const app = join(project.root, "workspace/apps/recipes");

        project.write(
            "workspace/apps/recipes/package.json",
            JSON.stringify({
                name: "recipes",
                type: "module",
                dependencies: { "@lib/kit": "*", "@studio/ui": "*" },
            }),
        );

        project.write(
            "workspace/apps/recipes/gtkx.config.ts",
            'export default { applicationId: "org.gtkx.example", codegen: false, agents: { reference: false, rules: false } };',
        );

        project.write("workspace/apps/recipes/tsconfig.json", TYPED_SOURCES);
        project.write("workspace/apps/recipes/po/LINGUAS", "");

        project.write(
            "workspace/apps/recipes/src/index.ts",
            `${T_IMPORT}\nimport { confirmation } from "@studio/ui";\nexport const labels: string[] = [t("Recipes"), ...confirmation("Pasta")];`,
        );

        const packageManifest = (name: string, manifest: Record<string, unknown>) =>
            JSON.stringify({ name, version: "0.1.0", type: "module", exports: "./src/index.ts", ...manifest });

        project.write(
            "workspace/packages/ui/package.json",
            packageManifest("@studio/ui", {
                dependencies: { "@studio/tokens": "*" },
                peerDependencies: { "@gtkx/i18n": "*", "@gtkx/react": "*" },
            }),
        );

        project.write(
            "workspace/packages/ui/src/index.ts",
            `${T_IMPORT}
import { accent } from "@studio/tokens";
import starIcon from "./icons/scalable/actions/studio-star-symbolic.svg?icon=studio-star-symbolic";
import settings from "../data/org.studio.ui.gschema.xml";
export { settings };
export const confirmation = (name: string): string[] => [t("Delete {{name}}?", { name }), accent, starIcon];`,
        );

        project.write(
            "workspace/packages/ui/src/index.stories.ts",
            `${T_IMPORT}\nexport default { title: t("Story fixture") };`,
        );

        project.write(
            "workspace/packages/ui/data/org.studio.ui.gschema.xml",
            `<schemalist gettext-domain="org.gtkx.example">
  <schema id="org.studio.ui" path="/org/studio/ui/">
    <key name="show-ratings" type="b"><default>true</default><summary>Show ratings</summary></key>
  </schema>
</schemalist>
`,
        );

        project.write(
            "workspace/packages/tokens/package.json",
            packageManifest("@studio/tokens", { peerDependencies: { "@gtkx/react": "*" } }),
        );

        project.write(
            "workspace/packages/tokens/src/index.ts",
            `${T_IMPORT}\nexport const accent: string = t("Accent");`,
        );

        project.write(
            "workspace/node_modules/@lib/kit/package.json",
            packageManifest("@lib/kit", { peerDependencies: { "@gtkx/i18n": "*" } }),
        );

        project.write(
            "workspace/node_modules/@lib/kit/src/index.ts",
            `${T_IMPORT}\nexport const kit = t("Published");`,
        );

        mkdirSync(join(project.root, "workspace/node_modules/@studio"));

        for (const name of ["tokens", "ui"]) {
            symlinkSync(`../../packages/${name}`, join(project.root, "workspace/node_modules/@studio", name), "dir");
        }

        await extract(app);

        expect(readMessages(app).map((message) => [message.msgid, message.comments?.reference])).toEqual([
            ["Accent", "../../packages/tokens/src/index.ts:2"],
            ["Delete {{name}}?", "../../packages/ui/src/index.ts:6"],
            ["Recipes", "src/index.ts:3"],
            ["Show ratings", "../../packages/ui/data/org.studio.ui.gschema.xml:3"],
        ]);

        expect(readFileSync(join(app, "po/POTFILES.in"), "utf8")).toBe(
            [
                "../../packages/tokens/src/index.ts",
                "../../packages/ui/data/org.studio.ui.gschema.xml",
                "../../packages/ui/src/index.ts",
                "src/index.ts",
                "",
            ].join("\n"),
        );

        await expect(
            promisify(execFile)(TSC_PATH, ["-p", ".", "--pretty", "false"], { cwd: app, timeout: 180_000 }),
        ).resolves.toMatchObject({ stdout: "" });
    });

    it("extracts the messages of a package's translation domain into its own catalogs, not the application's", async () => {
        using project = createProject();
        const { app, charts } = writeChartsWorkspace(project);

        project.write(
            "workspace/packages/charts/src/index.ts",
            `${T_IMPORT}
import { useTranslation } from "@gtkx/i18n";
export const chart = (): string => t("No data", { ns: "studio-charts" });
export const close = (): string => t("Close");
export const useLegend = (): string => {
    const { t } = useTranslation("studio-charts");
    return t("Legend");
};`,
        );

        await extract(app);
        await extract(charts);
        expect(readMessages(app).map((message) => message.msgid)).toEqual(["Close", "Recipes"]);
        expect(readChartMessages(charts)).toEqual(["No data", "Close", "Legend"]);
        expect(po.parse(readFileSync(join(charts, "po/fr.po"))).headers.Language).toBe("fr");
    });

    it("extracts the schema texts of a package with its own translation domain into its own catalogs, not the application's", async () => {
        using project = createProject();
        const { app, charts } = writeChartsWorkspace(project);

        project.write(
            "workspace/packages/charts/data/org.studio.charts.gschema.xml",
            `<schemalist gettext-domain="studio-charts">
  <schema id="org.studio.charts" path="/org/studio/charts/">
    <key name="compact" type="b"><default>false</default><summary>Show compact charts</summary></key>
  </schema>
</schemalist>
`,
        );

        project.write(
            "workspace/packages/charts/src/index.ts",
            `${T_IMPORT}
import settings from "../data/org.studio.charts.gschema.xml";
export { settings };
export const chart = (): string => t("No data", { ns: "studio-charts" });`,
        );

        await extract(app);
        await extract(charts);
        expect(readMessages(app).map((message) => message.msgid)).toEqual(["Recipes"]);
        expect(readChartMessages(charts)).toEqual(["No data", "Show compact charts"]);
    });

    it("updates the translation types of a package with its own translation domain", async () => {
        using project = createProject();
        const { app, charts } = writeChartsWorkspace(project);

        const writeLegend = (text: string) => {
            project.write(
                "workspace/packages/charts/src/index.ts",
                `import { useTranslation } from "@gtkx/i18n";
export const chart = (): string => {
    const { t } = useTranslation("studio-charts");
    return t(${JSON.stringify(text)});
};`,
            );
        };

        project.write("workspace/packages/charts/tsconfig.json", TYPED_SOURCES);
        writeLegend("Legend");
        await extract(charts);
        writeLegend("Key");
        await extract(app);

        await expect(
            promisify(execFile)(TSC_PATH, ["-p", ".", "--pretty", "false"], { cwd: charts, timeout: 180_000 }),
        ).resolves.toMatchObject({ stdout: "" });
    });

    it("extracts imported hooks and components while ignoring shadowed bindings", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");

        project.write(
            "src/messages.tsx",
            `import { t, useTranslation, Trans, TransWithoutContext } from "@gtkx/i18n";
t("Imported message");
function App() {
    const { t } = useTranslation("translation", { keyPrefix: "menu" });
    t("title", "Menu title");
    return <><Trans i18nKey="component" defaults="Component text" />
        <TransWithoutContext i18nKey="simple">Simple text</TransWithoutContext></>;
}
function Local(t, Trans) {
    t(dynamic, options);
    return <Trans {...props} />;
}`,
        );

        await extract(project.root);

        expect(readMessages(project.root).map((message) => [message.msgid, message.comments?.reference])).toEqual([
            ["Imported message", "src/messages.tsx:2"],
            ["Menu title", "src/messages.tsx:5"],
            ["Component text", "src/messages.tsx:6"],
            ["Simple text", "src/messages.tsx:7"],
        ]);
    });

    it.each([
        ["an imported alias", 'import { t as translate } from "@gtkx/i18n";\ntranslate("key");'],
        ["a local alias", `${T_IMPORT}\nconst translate = t; translate("key");`],
        [
            "an aliased hook",
            'import { useTranslation as useI18n } from "@gtkx/i18n";\nconst { t } = useI18n(); t("key");',
        ],
        ["a namespace member", 'import * as i18n from "@gtkx/i18n";\ni18n.t("key");'],
        [
            "the hook's i18n instance",
            'import { useTranslation } from "@gtkx/i18n";\nconst { i18n } = useTranslation(); i18n.t("key");',
        ],
        ["a wrapped callee", `${T_IMPORT}\n(t)("key");`],
        ["an optional call", `${T_IMPORT}\nt?.("key");`],
        ["a tagged template", `${T_IMPORT}\nt\`key\`;`],
        ["a dynamic key", `${T_IMPORT}\nt(key);`],
        ["a key typed as any string", `${T_IMPORT}\nexport const translate = (key: string) => t(key);`],
        [
            "a union key with a default text",
            `${T_IMPORT}\nexport const translate = (key: "Open" | "Close") => t(key, "Default");`,
        ],
        [
            "a union key with plural source strings",
            `${T_IMPORT}\nexport const translate = (key: "a" | "b") => t(key, { count, defaultValue_one: "One", defaultValue_other: "Many" });`,
        ],
        [
            "a union component key with children",
            `${TRANS_IMPORT}\nexport const Label = ({ text }: { text: "a" | "b" }) => <Trans i18nKey={text}>Default</Trans>;`,
        ],
        ["a parenthesized key", `${T_IMPORT}\nt(("key"));`],
        ["a non-null wrapper", `${T_IMPORT}\nt("key"!);`],
        ["dynamic options", `${T_IMPORT}\nt("key", options);`],
        ["wrapped options", `${T_IMPORT}\nt("key", { defaultValue: "Hello" } as const);`],
        ["spread options", `${T_IMPORT}\nt("key", { ...options });`],
        ["a dynamic default", `${T_IMPORT}\nt("key", { defaultValue: value });`],
        ["a dynamic context", `${T_IMPORT}\nt("key", { context: value });`],
        ["a source string method", `${T_IMPORT}\nt("key", { defaultValue() {} });`],
        ["one source string for both plural forms", `${T_IMPORT}\nt("{{count}} day", "{{count}} days", { count });`],
        ["a count message without plural source strings", `${T_IMPORT}\nt("{{count}} installed", { count });`],
        [
            "a component alias",
            'import { Trans as Translation } from "@gtkx/i18n";\nconst element = <Translation i18nKey="key" />;',
        ],
        ["spread component properties", `${TRANS_IMPORT}\nconst element = <Trans i18nKey="key" {...props} />;`],
        ["a dynamic component key", `${TRANS_IMPORT}\nconst element = <Trans i18nKey={key} />;`],
    ])("rejects %s", async (_name, source) => {
        using project = createProject();
        project.write("po/LINGUAS", "");
        project.write("src/messages.tsx", source);
        await expect(extract(project.root)).rejects.toThrow();
    });

    it("extracts every message of a key typed as a union, also when another file declares it", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");

        project.write(
            "src/alerts.ts",
            'export const ALERTS = { full: "Disk full", offline: "Offline" } as const;\nexport type Level = "Low" | "High";',
        );

        project.write(
            "src/titles.tsx",
            `import { t, Trans } from "@gtkx/i18n";
import { ALERTS, type Level } from "./alerts.js";
const TITLES = { suspended: "Suspended", resumed: "Resumed" } as const;
export const title = (code: keyof typeof TITLES): string => t(TITLES[code]);
export const alert = (code: keyof typeof ALERTS): string => t(ALERTS[code], { context: "alert" });
export const level = (value: Level): string => t(value);
export const command = (isOpen: boolean): string => t(isOpen ? "Close" : "Open");
export const Title = ({ code }: { code: keyof typeof TITLES }) => <Trans i18nKey={TITLES[code]} />;`,
        );

        await extract(project.root);

        const messages = readMessages(project.root).map((message) => [
            message.msgctxt ?? "",
            message.msgid,
            message.comments?.reference?.replaceAll("\n", " "),
        ]);

        expect(messages.toSorted((left, right) => String(left[1]).localeCompare(String(right[1])))).toEqual([
            ["", "Close", "src/titles.tsx:7"],
            ["alert", "Disk full", "src/titles.tsx:5"],
            ["", "High", "src/titles.tsx:6"],
            ["", "Low", "src/titles.tsx:6"],
            ["alert", "Offline", "src/titles.tsx:5"],
            ["", "Open", "src/titles.tsx:7"],
            ["", "Resumed", "src/titles.tsx:4 src/titles.tsx:8"],
            ["", "Suspended", "src/titles.tsx:4 src/titles.tsx:8"],
        ]);
    });

    it("extracts the messages of files whose names hold glob syntax", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");
        project.write("src/pages/[id].ts", `${T_IMPORT}\nt("Details");`);
        project.write("src/(shared)/{a,b}.ts", `${T_IMPORT}\nt("Shared");`);
        await extract(project.root);

        expect(
            readMessages(project.root)
                .map((message) => message.msgid)
                .toSorted(),
        ).toEqual(["Details", "Shared"]);
    });

    it("extracts the messages of a file that is saved while they are extracted", async () => {
        using project = createProject();
        const progress = { isExtracting: true };
        project.write("po/LINGUAS", "");
        project.write("src/messages.ts", `${T_IMPORT}\nt("Hello");`);

        const extraction = extract(project.root).finally(() => {
            progress.isExtracting = false;
        });

        const save = async () => {
            for (let line = 1; progress.isExtracting; line += 1) {
                project.write("src/messages.ts", `${"\n".repeat(line)}${T_IMPORT}\nt("Hello");`);
                await setImmediate();
            }
        };

        await Promise.all([extraction, save()]);
        expect(readMessages(project.root).map((message) => message.msgid)).toEqual(["Hello"]);
    });

    it("gives the source lines in xgettext's warnings", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");

        project.write(
            "data/org.gtkx.example.gschema.xml",
            `<schemalist><schema id="org.gtkx.example" path="/org/gtkx/example/">
                <key name="value" type="b"><default>true</default><summary>Delete List</summary></key>
            </schema></schemalist>`,
        );

        project.write(
            "src/labels.ts",
            `${T_IMPORT}
import "../data/org.gtkx.example.gschema.xml";
export const deleteCard = () => t("Delete Card");
// Translators: a menu item
export const deleteCards = (count: number) =>
    t("Delete {{count}} Cards", { count, defaultValue_one: "Delete Card", defaultValue_other: "Delete {{count}} Cards" });

export const deleteLists = (count: number) =>
    t("Delete {{count}} Lists", { count, defaultValue_one: "Delete List", defaultValue_other: "Delete {{count}} Lists" });`,
        );

        const { stderr } = await promisify(execFile)(process.execPath, [CLI_PATH, "codegen", "--cwd", project.root]);

        expect([...stderr.matchAll(/^\s+(\S+:\d+): /gm)].map((match) => match[1])).toEqual([
            "src/labels.ts:3",
            "src/labels.ts:6",
            "data/org.gtkx.example.gschema.xml:2",
            "src/labels.ts:9",
        ]);
    });

    it("keeps written-out plural forms that read the same in English for languages that need two", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "it\n");

        project.write(
            "src/messages.ts",
            `${T_IMPORT}\nt("{{count}} installed", { count, defaultValue_one: "{{count}} installed", defaultValue_other: "{{count}} installed" });`,
        );

        project.write(
            "src/selection.tsx",
            `${TRANS_IMPORT}\nexport const Selection = ({ count }) => <Trans i18nKey="{{count}} selected" count={count} tOptions={{ defaultValue_one: "{{count}} selected", defaultValue_other: "{{count}} selected" }} />;`,
        );

        await extract(project.root);

        expect(readMessages(project.root).map((message) => [message.msgid, message.msgid_plural])).toEqual([
            ["{{count}} installed", "{{count}} installed"],
            ["{{count}} selected", "{{count}} selected"],
        ]);

        const italian = po.parse(readFileSync(join(project.root, "po/it.po")));
        expect(italian.headers["Plural-Forms"]).toMatch(/nplurals=2/);

        expect(italian.translations[""]?.["{{count}} installed"]).toMatchObject({
            msgid_plural: "{{count}} installed",
            msgstr: ["", ""],
        });
    });

    it("gives a catalog created before the first plural message the placeholder plural rule", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "ar\n");
        project.write("src/messages.ts", `${T_IMPORT}\nt("Inbox");`);
        await extract(project.root);

        project.write(
            "src/messages.ts",
            `${T_IMPORT}\nt("Inbox");\nt("{{count}} unread", { count, defaultValue_one: "{{count}} unread", defaultValue_other: "{{count}} unread" });`,
        );

        await extract(project.root);
        const arabic = po.parse(readFileSync(join(project.root, "po/ar.po")));
        expect(arabic.headers["Plural-Forms"]).toBe("nplurals=INTEGER; plural=EXPRESSION;");
        expect(arabic.translations[""]?.["{{count}} unread"]?.msgid_plural).toBe("{{count}} unread");
    });

    it("adds the plural rule of its locale to an existing catalog without one before merging", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "ar\nit\n");

        for (const locale of ["ar", "it"]) {
            project.write(
                `po/${locale}.po`,
                `msgid ""\nmsgstr ""\n"Language: ${locale}\\n"\n"Content-Type: text/plain; charset=UTF-8\\n"\n\nmsgid "Inbox"\nmsgstr "${locale}: Inbox"\n`,
            );
        }

        project.write(
            "src/messages.ts",
            `${T_IMPORT}\nt("Inbox");\nt("{{count}} unread", { count, defaultValue_one: "{{count}} unread", defaultValue_other: "{{count}} unread" });`,
        );

        await extract(project.root);
        const catalogs = ["ar", "it"].map((locale) => po.parse(readFileSync(join(project.root, `po/${locale}.po`))));

        expect(catalogs.map((catalog) => catalog.headers["Plural-Forms"])).toEqual([
            "nplurals=INTEGER; plural=EXPRESSION;",
            "nplurals=2; plural=(n != 1);",
        ]);

        expect(catalogs.map((catalog) => catalog.translations[""]?.["Inbox"]?.msgstr)).toEqual([
            ["ar: Inbox"],
            ["it: Inbox"],
        ]);

        expect(() =>
            execFileSync("msgfmt", ["--check", "--output-file=/dev/null", join(project.root, "po/it.po")], {
                stdio: "pipe",
            }),
        ).not.toThrow();
    });

    it("keeps po to its tracked files while codegen updates the catalogs and after an interrupted run", async () => {
        using project = createProject();
        using tools = mkdtempDisposableSync(join(tmpdir(), "gtkx-gettext-tools-"));
        project.write("po/LINGUAS", "de\n");
        project.write("src/a.ts", `${T_IMPORT}\nt("Shared text");`);
        const gettext = interceptGettext(project.root, tools.path);
        const codegen = ["codegen", "--cwd", project.root];
        await gettext.run(codegen);
        const calls = await gettext.run(codegen);

        for (const call of [1, calls]) {
            await expect(gettext.run(codegen, call)).rejects.toThrow();
        }

        expect(untrackedPoEntries(gettext.poEntriesDuringRuns())).toEqual([]);
        expect(untrackedPoEntries(readdirSync(join(project.root, "po")))).toEqual([]);
    });

    it("keeps po to its tracked files while deploy updates the catalogs and after an interrupted run", async () => {
        using project = createProject({
            applicationIcon: "icon.svg",
            deploy: {
                name: "Example",
                summary: "Exercises the catalog template",
                categories: ["Utility"],
                description: ["An example application whose metadata shares the template with its source messages."],
                developer: { id: "dev.gtkx", name: "GTKX" },
                license: "MIT",
                node: { source: "host", shouldStrip: false },
            },
        });

        linkWorkspaceBindings(project.root);
        using tools = mkdtempDisposableSync(join(tmpdir(), "gtkx-gettext-tools-"));
        project.write("LICENSE", "MIT License\n");

        project.write(
            "icon.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
        );

        project.write("po/LINGUAS", "de\n");
        project.write("src/messages.ts", `${T_IMPORT}\nt("Example");`);
        const gettext = interceptGettext(project.root, tools.path);
        const deploy = ["deploy", "--cwd", project.root, "--print-manifests", "--target", "deb"];
        const calls = await gettext.run(deploy);
        await expect(gettext.run(deploy, calls)).rejects.toThrow();
        expect(untrackedPoEntries(gettext.poEntriesDuringRuns())).toEqual([]);
        expect(untrackedPoEntries(readdirSync(join(project.root, "po")))).toEqual([]);
    });

    it("leaves po untouched when a test run starts but updates the translation types", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "it\n");
        project.write("src/messages.ts", `${T_IMPORT}\nt("First text");`);
        await extract(project.root);
        const po = join(project.root, "po");
        const contents = () => readdirSync(po).map((name) => [name, readFileSync(join(po, name), "utf8")]);
        const previous = contents();
        project.write("src/messages.ts", `${T_IMPORT}\n\nt("First text");\nt("Second text");`);

        const server = await createServer({
            configFile: false,
            root: project.root,
            plugins: gtkx(),
            server: { middlewareMode: true, ws: false },
            appType: "custom",
        });

        await server.close();
        expect(contents()).toEqual(previous);

        expect(readFileSync(join(project.root, "node_modules/.gtkx/i18n-resources.d.ts"), "utf8")).toContain(
            '"Second text"',
        );
    });

    it("updates the translation types in commands that start together", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "it\n");
        project.write("src/messages.ts", `${T_IMPORT}\nt("Source text");`);

        project.write(
            "slow-writes.mjs",
            `import fs from "node:fs";
            import { syncBuiltinESMExports } from "node:module";
            const { writeFileSync } = fs;
            fs.writeFileSync = (path, ...rest) => {
                if (String(path).endsWith("/en/translation.json")) {
                    writeFileSync(path, "");
                    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
                }
                writeFileSync(path, ...rest);
            };
            syncBuiltinESMExports();`,
        );

        const start = () =>
            promisify(execFile)(process.execPath, [
                "--import",
                join(project.root, "slow-writes.mjs"),
                CLI_PATH,
                "codegen",
                "--cwd",
                project.root,
            ]);

        await Promise.all([start(), start()]);

        expect(readFileSync(join(project.root, "node_modules/.gtkx/i18n-resources.d.ts"), "utf8")).toContain(
            '"Source text"',
        );
    });

    it("keeps a locale's catalog before the application has any messages", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "fr\n");
        await extract(project.root);
        await extract(project.root);
        expect(po.parse(readFileSync(join(project.root, "po/fr.po"))).headers.Language).toBe("fr");
    });

    it("leaves catalogs untouched when only their template creation date differs", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "fr\n");
        project.write("src/messages.ts", `${T_IMPORT}\nt("Source text");`);
        await extract(project.root);
        const path = join(project.root, "po/fr.po");

        const previous = readFileSync(path, "utf8").replace(
            /^"POT-Creation-Date: .*\\n"$/m,
            '"POT-Creation-Date: 2000-01-01 00:00+0000\\n"',
        );

        project.write("po/fr.po", previous);
        const timestamp = new Date("2000-01-01T00:00:00Z");
        utimesSync(path, timestamp, timestamp);
        await extract(project.root);
        expect(readFileSync(path, "utf8")).toBe(previous);
        expect(statSync(path).mtimeMs).toBe(timestamp.getTime());
    });

    it("keeps a catalog that is saved while messages are merged into it", async () => {
        using project = createProject();
        using tools = mkdtempDisposableSync(join(tmpdir(), "gtkx-gettext-tools-"));
        project.write("po/LINGUAS", "fr\n");
        project.write("src/messages.ts", `${T_IMPORT}\nt("First text");`);
        await extract(project.root);
        const path = join(project.root, "po/fr.po");

        const saved = readFileSync(path, "utf8").replace(
            'msgid "First text"\nmsgstr ""',
            'msgid "First text"\nmsgstr "Premier texte"',
        );

        project.write("src/messages.ts", `${T_IMPORT}\nt("First text");\nt("Second text");`);
        saveDuringMerge(tools.path, path, saved);
        await extract(project.root);
        expect(readFileSync(path, "utf8")).toBe(saved);
        vi.unstubAllEnvs();
        await extract(project.root);
        const messages = po.parse(readFileSync(path)).translations[""];
        expect(messages?.["First text"]?.msgstr).toEqual(["Premier texte"]);
        expect(messages?.["Second text"]?.msgstr).toEqual([""]);
    });

    it("reports an empty catalog instead of failing to read its header", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "fr\n");
        project.write("po/fr.po", "");
        project.write("src/messages.ts", `${T_IMPORT}\nt("Source text");`);
        await expect(extract(project.root)).rejects.not.toBeInstanceOf(TypeError);
        expect(readFileSync(join(project.root, "po/fr.po"), "utf8")).toBe("");
    });

    it("preserves the rejection of angle-bracket type assertions", async () => {
        using project = createProject();
        project.write("po/LINGUAS", "");
        project.write("src/messages.ts", `${T_IMPORT}\nt(<string>"key");`);
        await expect(extract(project.root)).rejects.toThrow();
    });
});
