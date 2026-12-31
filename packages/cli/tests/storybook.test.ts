import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    callTool,
    invoke,
    queryWidgets,
    startDevSession,
    stopWhenTestEnds,
    withMcpClient,
    withSession,
} from "./invoke.js";
import { createProject, linkWorkspaceBindings } from "./project.js";

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("gtkx storybook", () => {
    it("starts a real storybook session and stops its application", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const previewPath = join(project.root, "preview.txt");
        project.write(".storybook/paths.mts", 'export const stories = ["stories/**/*.stories.tsx"];');
        project.write(".storybook/main.mts", 'import { stories } from "./paths.mjs"; export default { stories };');

        project.write(
            ".storybook/preview.tsx",
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(previewPath)}, "preview");
            export default { decorators: [(Story) => <Story />] };`,
        );

        const badge = (text: string) => `
            import { Label } from "@gtkx/gi/gtk";
            import { registerClass } from "@gtkx/runtime";
            class BadgeBase extends Label {}
            export const Badge = registerClass(BadgeBase, { typeName: "StoryBadge" });
            export const badgeText = ${JSON.stringify(text)};
        `;

        project.write("stories/badge.ts", badge("one"));

        project.write(
            "stories/example.stories.tsx",
            `import { writeFileSync } from "node:fs";
            import { badgeText } from "./badge.ts";
            writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify({ pid: process.pid, badgeText }));
            export default { title: "Example" }; export const Empty = { render: () => null };`,
        );

        const observation = () => JSON.parse(readFileSync(readyPath, "utf8")) as { pid: number; badgeText: string };

        await withSession("storybook", project.root, readyPath, async () => {
            const initial = observation();
            expect(initial.badgeText).toBe("one");
            expect(readFileSync(previewPath, "utf8")).toBe("preview");
            project.write("stories/badge.ts", badge("two"));
            await expect.poll(() => observation().badgeText).toBe("two");
            expect(observation().pid).not.toBe(initial.pid);
        });
    });

    it("reopens the selected story when the storybook runner restarts", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.txt");
        const shownPath = join(project.root, "shown.txt");
        project.write(".storybook/main.mts", 'export default { stories: ["stories/**/*.stories.tsx"] };');

        const badge = (text: string) => `
            import { Label } from "@gtkx/gi/gtk";
            import { registerClass } from "@gtkx/runtime";
            class BadgeBase extends Label {}
            export const Badge = registerClass(BadgeBase, { typeName: "SelectionBadge" });
            export const badgeText = ${JSON.stringify(text)};
        `;

        project.write("stories/badge.ts", badge("one"));

        project.write(
            "stories/example.stories.tsx",
            `import { writeFileSync } from "node:fs";
            import { badgeText } from "./badge.ts";
            writeFileSync(${JSON.stringify(readyPath)}, badgeText);
            const shown = (name) => () => { writeFileSync(${JSON.stringify(shownPath)}, name + ":" + badgeText); return null; };
            export default { title: "Example" };
            export const First = { render: shown("first") };
            export const Second = { render: shown("second") };`,
        );

        const shown = () => existsSync(shownPath) && readFileSync(shownPath, "utf8");

        await withMcpClient(project.root, async (client) => {
            await withSession("storybook", project.root, readyPath, async () => {
                await expect.poll(shown).toBe("first:one");

                const [second] = await queryWidgets(client, {
                    by: "role",
                    value: "list_item",
                    options: { name: "Second" },
                });

                await callTool(client, "gtkx_click", { widgetId: second?.id });
                await expect.poll(shown).toBe("second:one");
                project.write("stories/badge.ts", badge("two"));
                await expect.poll(shown).toBe("second:two");
            });
        });
    });

    it("restarts once when stories share a module that registers a GObject type", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.txt");
        const badgeText = (text: string) => `export const badgeText = ${JSON.stringify(text)};`;
        project.write(".storybook/main.mts", 'export default { stories: ["stories/**/*.stories.tsx"] };');
        project.write("stories/badge-text.ts", badgeText("one"));

        project.write(
            "stories/badge.ts",
            `import { Label } from "@gtkx/gi/gtk";
            import { registerClass } from "@gtkx/runtime";
            class BadgeBase extends Label {}
            export const Badge = registerClass(BadgeBase, { typeName: "NamedBadge" });
            export { badgeText } from "./badge-text.ts";`,
        );

        for (const title of ["First", "Second"]) {
            project.write(
                `stories/${title}.stories.tsx`,
                `import { writeFileSync } from "node:fs";
                import { badgeText } from "./badge.ts";
                writeFileSync(${JSON.stringify(readyPath)}, badgeText);
                export default { title: "${title}" }; export const Empty = { render: () => null };`,
            );
        }

        const shown = () => existsSync(readyPath) && readFileSync(readyPath, "utf8");
        const session = startDevSession(project.root, { name: "storybook" });
        await expect.poll(session.output).toContain("HMR enabled");
        await expect.poll(shown).toBe("one");
        project.write("stories/badge-text.ts", badgeText("two"));
        await expect.poll(shown).toBe("two");
        await session.stop();

        expect(session.output().match(/\/stories\/badge[\w-]*\.ts/g)).toEqual([
            "/stories/badge-text.ts",
            "/stories/badge.ts",
        ]);

        expect(session.output().match(/Full restart/g)).toHaveLength(1);
    });

    it("reloads stories for a created or deleted file only when they use it", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const rendersPath = join(project.root, "renders.txt");
        const addedPath = join(project.root, "added.txt");
        const renders = () => existsSync(rendersPath) && readFileSync(rendersPath, "utf8");
        project.write(".storybook/main.mts", 'export default { stories: ["stories/**/*.stories.tsx"] };');
        project.write("stories/label.ts", 'export const label = "Card";');

        project.write(
            "stories/card.stories.tsx",
            `import { appendFileSync } from "node:fs";
            import { label } from "./label.ts";
            const render = () => { appendFileSync(${JSON.stringify(rendersPath)}, label); return null; };
            export default { title: "Card" }; export const Default = { render };`,
        );

        const session = startDevSession(project.root, { name: "storybook" });
        await expect.poll(session.output).toContain("HMR enabled");
        await expect.poll(renders).toBe("Card");
        project.write("stories/notes.ts", "export const notes = 1;");
        await setTimeout(1000);
        rmSync(join(project.root, "stories/notes.ts"));
        await setTimeout(1000);
        expect(renders()).toBe("Card");

        project.write(
            "stories/added.stories.tsx",
            `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(addedPath)}, "");
            export default { title: "Added" }; export const Empty = { render: () => null };`,
        );

        await expect.poll(() => existsSync(addedPath)).toBe(true);
        rmSync(join(project.root, "stories/label.ts"));
        await expect.poll(session.output).toContain("label.ts");
        await session.stop();
    });

    it("keeps running when a file that its stories no longer import is saved or deleted", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.txt");
        const shown = () => existsSync(readyPath) && readFileSync(readyPath, "utf8");

        const stories = (label: string) =>
            `import { writeFileSync } from "node:fs";
            ${label}
            writeFileSync(${JSON.stringify(readyPath)}, label);
            export default { title: "Card" }; export const Empty = { render: () => null };`;

        project.write(".storybook/main.mts", 'export default { stories: ["stories/**/*.stories.tsx"] };');
        project.write("stories/label.ts", 'export const label = "imported";');
        project.write("stories/card.stories.tsx", stories('import { label } from "./label.ts";'));
        const session = startDevSession(project.root, { name: "storybook" });
        await expect.poll(session.output).toContain("HMR enabled");
        await expect.poll(shown).toBe("imported");
        project.write("stories/card.stories.tsx", stories('const label = "inline";'));
        await expect.poll(shown).toBe("inline");
        project.write("stories/label.ts", 'export const label = "saved";');
        await setTimeout(1000);
        rmSync(join(project.root, "stories/label.ts"));
        await setTimeout(1000);
        expect(session.output()).not.toContain("Full restart");
        project.write("stories/label.ts", 'export const label = "restored";');
        project.write("stories/card.stories.tsx", stories('import { label } from "./label.ts";'));
        await expect.poll(shown).toBe("restored");
        await session.stop();
    });

    it("skips MDX files matched by storybook patterns with a warning", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const mdxPath = join(project.root, "mdx.txt");

        project.write(
            ".storybook/main.mts",
            'export default { stories: ["stories/**/*.mdx", "stories/**/*.stories.tsx"] };',
        );

        project.write(
            ".storybook/preview.tsx",
            `import { writeFileSync } from "node:fs";
            export default { decorators: [(Story) => { writeFileSync(${JSON.stringify(readyPath)}, "ready"); return <Story />; }] };`,
        );

        project.write(
            "stories/introduction.mdx",
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(mdxPath)}, "loaded");
            export default { title: "Introduction" }; export const Docs = { render: () => null };`,
        );

        project.write(
            "stories/example.stories.tsx",
            'export default { title: "Example" }; export const Empty = { render: () => null };',
        );

        const output = await withSession("storybook", project.root, readyPath, () => Promise.resolve());
        expect(existsSync(mdxPath)).toBe(false);
        expect(output).toContain("introduction.mdx");
    });

    it("lists and reloads storybook stories of a sibling workspace package", async () => {
        using project = createProject({ codegen: true });
        const app = "workspace/apps/timer";
        const readyPath = join(project.root, "ready.txt");
        const dependencyPath = join(project.root, "dependency.txt");
        project.write("workspace/pnpm-workspace.yaml", "packages:\n  - apps/*\n  - packages/*\n");
        project.write(`${app}/package.json`, JSON.stringify({ name: "timer", type: "module" }));

        project.write(
            `${app}/gtkx.config.ts`,
            'export default { applicationId: "org.gtkx.timer", agents: { reference: false, rules: false } };',
        );

        project.write(
            `${app}/.storybook/main.mts`,
            'export default { stories: ["src/**/*.stories.tsx", "../../packages/ui/**/*.stories.tsx"] };',
        );

        const tone = "workspace/packages/ui/src/tone.ts";
        project.write(tone, 'export const tone = "accent";');

        project.write(
            "workspace/packages/ui/src/badge.stories.tsx",
            `import { writeFileSync } from "node:fs";
            import { tone } from "./tone.ts";
            writeFileSync(${JSON.stringify(readyPath)}, tone);
            export default { title: "Badge" }; export const Empty = { render: () => null };`,
        );

        project.write(
            "workspace/packages/ui/node_modules/kit/src/kit.stories.tsx",
            `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(dependencyPath)}, "kit");
            export default { title: "Kit" }; export const Empty = { render: () => null };`,
        );

        const session = spawn(
            process.execPath,
            [
                join(project.root, "node_modules/@gtkx/cli/bin/gtkx.js"),
                "storybook",
                "--cwd",
                join(project.root, app),
                "--headless",
                "--size",
                "640x480",
            ],
            {
                cwd: project.root,
                env: Object.fromEntries(
                    Object.entries(process.env).filter(([name]) => !name.startsWith("VITEST") && name !== "DISPLAY"),
                ),
            },
        );

        let output = "";
        session.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
        session.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
        const stop = stopWhenTestEnds(session);

        try {
            await expect.poll(() => existsSync(readyPath) && readFileSync(readyPath, "utf8")).toBe("accent");
            project.write(tone, 'export const tone = "warning";');
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("warning");
            await expect.poll(() => output).toContain("Stories reloaded");
            expect(output).toContain(`File changed: ${join(realpathSync(project.root), tone)}`);
        } finally {
            await stop();
        }

        expect(existsSync(dependencyPath)).toBe(false);
    });

    it("loads stories again once the component that they failed to load with is fixed", async () => {
        using project = createProject({ codegen: true });
        const readyPath = join(project.root, "ready.txt");
        const brokenPath = join(project.root, "broken.txt");
        const attemptedPath = join(project.root, "attempted.txt");

        const write = (path: string, text: string) =>
            `writeFileSync(${JSON.stringify(path)}, ${JSON.stringify(text)});`;

        const badge = (body: string) =>
            `import { writeFileSync } from "node:fs"; ${body} export const Badge = () => null;`;

        const stories = (text: string, imports = "") => `
            import { writeFileSync } from "node:fs";
            ${imports}
            import { Badge } from "./badge.tsx";
            ${write(readyPath, text)}
            export default { title: "Badge", component: Badge }; export const Empty = {};`;

        project.write(".storybook/main.mts", 'export default { stories: ["stories/**/*.stories.tsx"] };');
        project.write("stories/attempt.ts", `import { writeFileSync } from "node:fs"; ${write(attemptedPath, "")}`);
        project.write("stories/badge.tsx", badge(""));
        project.write("stories/badge.stories.tsx", stories("first"));

        await withSession("storybook", project.root, readyPath, async () => {
            project.write("stories/badge.tsx", badge(`${write(brokenPath, "")} throw new Error("Broken");`));
            await expect.poll(() => existsSync(brokenPath)).toBe(true);
            project.write("stories/badge.stories.tsx", stories("second", `import "./attempt.ts";`));
            await expect.poll(() => existsSync(attemptedPath)).toBe(true);
            expect(readFileSync(readyPath, "utf8")).toBe("first");
            project.write("stories/badge.tsx", badge(""));
            await expect.poll(() => readFileSync(readyPath, "utf8")).toBe("second");
        });
    });

    it("loads stories again once the file that a module they import could not import is created", async () => {
        using project = createProject();
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.txt");
        const attemptedPath = join(project.root, "attempted.txt");

        const attempt = (path: string, text: string) =>
            `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(path)}, ${text});`;

        project.write(".storybook/main.mts", 'export default { stories: ["stories/**/*.stories.tsx"] };');
        project.write("stories/attempt.ts", attempt(attemptedPath, `"attempted"`));
        project.write("stories/badge.ts", `import "./attempt.ts"; export { text } from "./text.ts";`);

        project.write(
            "stories/badge.stories.tsx",
            `import { text } from "./badge.ts"; ${attempt(readyPath, "text")}
            export default { title: "Badge" }; export const Empty = { render: () => null };`,
        );

        const session = startDevSession(project.root, { name: "storybook" });
        await expect.poll(session.output).toContain("HMR enabled");
        await expect.poll(() => existsSync(attemptedPath)).toBe(true);
        project.write("stories/text.ts", `export const text = "created";`);
        await expect.poll(() => existsSync(readyPath) && readFileSync(readyPath, "utf8")).toBe("created");
        await session.stop();
    });

    it("rejects storybook stories outside the workspace root", async () => {
        using project = createProject();
        const app = join(project.root, "workspace/apps/timer");
        project.write("workspace/pnpm-workspace.yaml", "packages:\n  - apps/*\n");
        project.write("workspace/apps/timer/package.json", JSON.stringify({ name: "timer", type: "module" }));

        project.write(
            "workspace/apps/timer/.storybook/main.mts",
            'export default { stories: ["../../../shared/**/*.stories.tsx"] };',
        );

        project.write(
            "shared/badge.stories.tsx",
            'export default { title: "Badge" }; export const Empty = { render: () => null };',
        );

        await expect(invoke(["storybook", "--cwd", app])).rejects.toThrow();
    });

    it("gives stories and their workers the explorer's application ID, which also names the application's icon", async () => {
        using project = createProject({ applicationIcon: "data/icons" });
        linkWorkspaceBindings(project.root);
        const readyPath = join(project.root, "ready.json");

        project.write(
            "data/icons/hicolor/scalable/apps/org.gtkx.example.svg",
            '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>',
        );

        project.write(
            "src/worker.ts",
            'import { parentPort } from "node:worker_threads";\nimport { applicationId } from "virtual:gtkx-config";\nparentPort?.postMessage(applicationId);',
        );

        project.write(
            "src/example.stories.tsx",
            `import { Display } from "@gtkx/gi/gdk";
            import { IconTheme } from "@gtkx/gi/gtk";
            import { writeFileSync } from "node:fs";
            import { Worker } from "node:worker_threads";
            import { useEffect } from "react";
            import { applicationId } from "virtual:gtkx-config";
            const Example = () => {
                useEffect(() => {
                    const hasIcon = IconTheme.getForDisplay(Display.getDefault()).hasIcon(applicationId);
                    new Worker(new URL("./worker.ts", import.meta.url)).once("message", (workerApplicationId) => {
                        const seen = { applicationId, workerApplicationId, hasIcon };
                        writeFileSync(${JSON.stringify(readyPath)}, JSON.stringify(seen));
                    });
                }, []);
                return null;
            };
            export default { title: "Example", component: Example }; export const Shown = {};`,
        );

        await withSession("storybook", project.root, readyPath, () => Promise.resolve());

        expect(JSON.parse(readFileSync(readyPath, "utf8"))).toEqual({
            applicationId: "org.gtkx.example.Storybook",
            workerApplicationId: "org.gtkx.example.Storybook",
            hasIcon: true,
        });
    });

    it.each([
        {
            name: "an application",
            config: { applicationId: "org.gtkx.example" },
            explorer: "org.gtkx.example.Storybook",
        },
        { name: "a component library", config: {}, explorer: "org.gtkx.Library.Storybook" },
    ])(
        "registers the storybook explorer of $name with MCP under its own application ID",
        async ({ config, explorer }) => {
            using project = createProject({ codegen: true });
            project.write("gtkx.config.ts", `export default ${JSON.stringify({ ...config, codegen: true })};`);
            const readyPath = join(project.root, "ready.txt");
            project.write(".storybook/main.mts", 'export default { stories: ["stories/**/*.stories.tsx"] };');

            project.write(
                "stories/example.stories.tsx",
                `import { writeFileSync } from "node:fs";
            writeFileSync(${JSON.stringify(readyPath)}, "ready");
            export default { title: "Example" }; export const Empty = { render: () => null };`,
            );

            await withMcpClient(project.root, async (client) => {
                await withSession("storybook", project.root, readyPath, async () => {
                    const apps = await client.callTool({
                        name: "gtkx_list_apps",
                        arguments: { waitForApps: true, timeout: 30_000 },
                    });

                    expect(JSON.stringify(apps)).toContain(explorer);
                });
            });
        },
    );
});
