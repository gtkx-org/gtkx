import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withSession, withMcpClient, callTool, writeWidgetApp, queryWidgets, stopWhenTestEnds } from "./invoke.js";
import { createProject, linkWorkspaceBindings } from "./project.js";

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("gtkx mcp", () => {
    it("summarizes widgets by their accessible name and effective sensitivity and reads boxed properties as text", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gdk from "@gtkx/gi/gdk";
            import { GtkBox, GtkButton, GtkColorDialog, GtkColorDialogButton, GtkLabel } from "@gtkx/jsx/gtk";
            const accent = new Gdk.RGBA({ red: 1, green: 0.5, blue: 0, alpha: 1 });
            export const Content = () => (
                <GtkBox>
                    <GtkButton iconName="list-add-symbolic" tooltipText="New Note" />
                    <GtkColorDialogButton tooltipText="Accent" rgba={accent} dialog={<GtkColorDialog />} />
                    <GtkLabel label="0.3048" accessibleLabel="Result value" />
                    <GtkBox sensitive={false}>
                        <GtkButton label="Locked" />
                    </GtkBox>
                </GtkBox>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                expect(await queryWidgets(client, { by: "name", value: "New Note" })).toEqual([
                    expect.objectContaining({ type: "Button", name: "New Note", isSensitive: true }),
                ]);

                expect(
                    await queryWidgets(client, { by: "role", value: "button", options: { name: "Locked" } }),
                ).toEqual([expect.objectContaining({ name: "Locked", isSensitive: false })]);

                expect(await queryWidgets(client, { by: "name", value: "Result value" })).toEqual([
                    expect.objectContaining({ type: "Label", text: "0.3048" }),
                ]);

                const [swatch] = await queryWidgets(client, { by: "name", value: "Accent" });

                const props = await callTool(client, "gtkx_get_widget_props", {
                    widgetId: swatch?.id,
                    properties: ["rgba"],
                    maxDepth: 0,
                });

                expect(JSON.parse(props.text)).toMatchObject({
                    properties: { rgba: { type: "GdkRGBA", value: "rgb(255,128,0)" } },
                });
            });
        });
    });

    it("compares accessible names in a walk of the window that does not repeat for each role in it", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import {
                GtkAdjustment, GtkBox, GtkButton, GtkCheckButton, GtkEntry, GtkLabel, GtkLevelBar, GtkLinkButton,
                GtkProgressBar, GtkScale, GtkSearchEntry, GtkSeparator, GtkSpinButton, GtkSwitch, GtkToggleButton,
            } from "@gtkx/jsx/gtk";
            const visits = { count: 0, label: null as Gtk.Label | null };
            const getFirstChild = Gtk.Widget.prototype.getFirstChild;
            Gtk.Widget.prototype.getFirstChild = function (this: Gtk.Widget) {
                visits.count += 1;
                visits.label?.setLabel(String(visits.count));
                return getFirstChild.call(this);
            };
            export const Content = () => (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkLabel name="visits" ref={(label) => { visits.label = label; }} />
                    {Array.from({ length: 5 }, (_, index) => (
                        <GtkBox key={index}>
                            <GtkButton label={\`Delete \${index}\`} />
                            <GtkCheckButton label="Locked" />
                            <GtkSwitch />
                            <GtkToggleButton label="Bold" />
                            <GtkEntry />
                            <GtkSearchEntry />
                            <GtkSpinButton adjustment={<GtkAdjustment upper={10} stepIncrement={1} />} />
                            <GtkScale adjustment={<GtkAdjustment upper={10} stepIncrement={1} />} />
                            <GtkProgressBar fraction={0.5} />
                            <GtkLevelBar value={0.5} />
                            <GtkLinkButton uri="https://gtkx.dev" label="Site" />
                            <GtkSeparator />
                        </GtkBox>
                    ))}
                </GtkBox>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [counter] = await queryWidgets(client, { by: "name", value: "visits" });

                const readVisits = async (): Promise<number> => {
                    const { text } = await callTool(client, "gtkx_get_widget_props", {
                        widgetId: counter?.id,
                        properties: ["label"],
                        maxDepth: 0,
                    });

                    return Number(
                        (JSON.parse(text) as { properties: { label: { value: string } } }).properties.label.value,
                    );
                };

                const query = { by: "role", value: "button", options: { name: "Delete 3" } };
                const beforeRoleQuery = await readVisits();
                expect(await queryWidgets(client, query)).toHaveLength(1);
                const beforeNameQuery = await readVisits();

                expect(await queryWidgets(client, { by: "name", value: "Delete 3" })).toContainEqual(
                    expect.objectContaining({ type: "Button" }),
                );

                const afterNameQuery = await readVisits();
                expect((afterNameQuery - beforeNameQuery) / (beforeNameQuery - beforeRoleQuery)).toBeLessThan(4);
            });
        });
    });

    it("reports the accessible states of widgets to MCP and finds widgets of a role by them", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { ColumnView } from "@gtkx/components";
            import * as Gtk from "@gtkx/gi/gtk";
            import { GtkBox, GtkButton, GtkCheckButton, GtkLabel, GtkToggleButton } from "@gtkx/jsx/gtk";
            const items = [
                { id: "init", value: "init", children: [{ id: "shell", value: "shell" }] },
                { id: "kthreadd", value: "kthreadd", children: [{ id: "worker", value: "worker" }] },
            ];
            const columns = [
                { id: "name", title: "Name", expand: true, renderCell: ({ item }) => <GtkLabel label={item} /> },
            ];
            export const Content = () => (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkCheckButton label="Follow" active />
                    <GtkCheckButton label="Partly" inconsistent />
                    <GtkToggleButton label="Pause" />
                    <GtkButton label="Kill" />
                    <ColumnView
                        vexpand
                        items={items}
                        columns={columns}
                        defaultExpandedIds={[]}
                        defaultSelectedIds={[]}
                    />
                </GtkBox>
            );`,
        );

        const states = ({ checked, pressed, selected, expanded, busy }: Record<string, unknown>) =>
            JSON.parse(JSON.stringify({ checked, pressed, selected, expanded, busy })) as Record<string, boolean>;

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const byRole = (value: string, options: Record<string, unknown>) =>
                    queryWidgets(client, { by: "role", value, options });

                const summaries = async (value: string, options: Record<string, unknown>) =>
                    (await byRole(value, options)).map((widget) => ({ name: widget.name, ...states(widget) }));

                expect(await summaries("checkbox", { checked: true })).toEqual([{ name: "Follow", checked: true }]);
                expect(await summaries("checkbox", { name: "Partly" })).toEqual([{ name: "Partly" }]);

                expect(await summaries("toggle_button", { pressed: false })).toEqual([
                    { name: "Pause", pressed: false },
                ]);

                expect(await summaries("button", { name: "Kill" })).toEqual([{ name: "Kill" }]);

                expect(await summaries("button", { expanded: false })).toEqual([
                    { name: "init", expanded: false },
                    { name: "kthreadd", expanded: false },
                ]);

                const [expander] = await byRole("button", { name: "kthreadd" });
                await callTool(client, "gtkx_click", { widgetId: expander?.id });
                expect(await summaries("button", { expanded: true })).toEqual([{ name: "kthreadd", expanded: true }]);
                const props = await callTool(client, "gtkx_get_widget_props", { widgetId: expander?.id, maxDepth: 0 });
                expect(JSON.parse(props.text)).toMatchObject({ name: "kthreadd", expanded: true });
                const [worker] = await byRole("row", { name: "worker", exact: false });
                await callTool(client, "gtkx_click", { widgetId: worker?.id });
                expect(await summaries("row", { selected: true })).toEqual([{ name: "worker", selected: true }]);
            });
        });
    });

    it("answers MCP with dots for the text of password fields", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import { AdwPasswordEntryRow } from "@gtkx/jsx/adw";
            import { GtkBox, GtkButton, GtkEntry, GtkListBox, GtkPasswordEntry } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkPasswordEntry accessibleLabel="Password" text="secret-1" />
                    <GtkEntry accessibleLabel="Token" visibility={false} text="secret-2" />
                    <GtkEntry accessibleLabel="Pin" visibility={false} invisibleChar={0} text="secret-4" />
                    <GtkEntry accessibleLabel="User" text="ada" />
                    <GtkListBox>
                        <AdwPasswordEntryRow
                            title="Passphrase"
                            text="secret-3"
                            suffix={<GtkButton label="Generate" />}
                        />
                    </GtkListBox>
                </GtkBox>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const hidden = expect.stringMatching(/^(.)\1{7}$/u) as string;

                const inspect = (widgetId: unknown) =>
                    callTool(client, "gtkx_get_widget_props", { widgetId, properties: ["text"] });

                const fields = await queryWidgets(client, { by: "role", value: "text_box" });

                expect(fields.map(({ name, text }) => [name, text])).toEqual([
                    ["Password", hidden],
                    ["Token", hidden],
                    ["Pin", " ".repeat(8)],
                    ["User", "ada"],
                    ["Passphrase", hidden],
                ]);

                const [row] = await queryWidgets(client, { by: "role", value: "list_item" });
                expect(row?.text).toEqual(hidden);
                const password = await inspect(fields[0]?.id);
                expect(JSON.parse(password.text)).toMatchObject({ properties: { text: { value: hidden } } });

                for (const widget of [...fields, row]) {
                    expect((await inspect(widget?.id)).text).not.toContain("secret-");
                }

                const [reveal] = await queryWidgets(client, {
                    by: "role",
                    value: "button",
                    options: { name: "Show Password" },
                });

                await callTool(client, "gtkx_click", { widgetId: reveal?.id });
                expect((await inspect(row?.id)).text).not.toContain("secret-");
                const { text: tree } = await callTool(client, "gtkx_get_widget_tree", {});
                expect(tree).toContain("Generate");
                expect(tree).not.toContain("secret-");
            });
        });
    });

    it("says over MCP that a widget in a hidden parent, a closed popover or another stack page is not visible", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkBox, GtkLabel, GtkMenuButton, GtkPopover, GtkStack, GtkStackPage } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <GtkBox name="content">
                    <GtkLabel label="Shown" />
                    <GtkMenuButton
                        label="Account"
                        popover={<GtkPopover><GtkLabel label="In a popover" /></GtkPopover>}
                    />
                    <GtkBox visible={false}><GtkLabel label="In a hidden box" /></GtkBox>
                    <GtkStack>
                        <GtkStackPage name="first"><GtkLabel label="On the first page" /></GtkStackPage>
                        <GtkStackPage name="second"><GtkLabel label="On the second page" /></GtkStackPage>
                    </GtkStack>
                </GtkBox>
            );`,
        );

        type Summary = { id: string; text: string | null; isVisible: boolean; children: Summary[] };
        const flatten = (summary: Summary): Summary[] => [summary, ...summary.children.flatMap(flatten)];

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [content] = await queryWidgets(client, { by: "name", value: "content" });
                const answer = await callTool(client, "gtkx_get_widget_props", { widgetId: content?.id, maxDepth: 20 });
                const labels = flatten(JSON.parse(answer.text) as Summary);
                const labelWith = (text: string) => labels.find((label) => label.text === text);
                expect(labelWith("Shown")?.isVisible).toBe(true);
                expect(labelWith("On the first page")?.isVisible).toBe(true);

                for (const text of ["In a popover", "In a hidden box", "On the second page"]) {
                    const hidden = labelWith(text);
                    expect(hidden?.isVisible).toBe(false);

                    const own = await callTool(client, "gtkx_get_widget_props", {
                        widgetId: hidden?.id,
                        properties: ["visible"],
                    });

                    expect(JSON.parse(own.text)).toMatchObject({
                        isVisible: false,
                        properties: { visible: { value: true } },
                    });
                }
            });
        });
    });

    it("shortens long texts in MCP answers, and returns more of them when asked", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkBox, GtkLabel, GtkPasswordEntry, GtkScrolledWindow, GtkTextBuffer, GtkTextView } from "@gtkx/jsx/gtk";
            const log = "a line of a log file\\n".repeat(600_000);
            export const Content = () => (
                <GtkBox>
                    <GtkScrolledWindow>
                        <GtkTextView name="log" buffer={<GtkTextBuffer text={log} />} />
                    </GtkScrolledWindow>
                    <GtkLabel name="paragraph" label={"word ".repeat(1000)} wrap />
                    <GtkPasswordEntry name="password" text={"secret".repeat(500)} />
                </GtkBox>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const answer = await callTool(client, "gtkx_query_widgets", { by: "name", value: "log" });
                expect(answer.text.length).toBeLessThan(5000);
                const [log] = await queryWidgets(client, { by: "name", value: "log" });
                expect(log?.text).toMatch(/^(a line of a log file\n){47}.*12599000/su);
                const [paragraph] = await queryWidgets(client, { by: "name", value: "paragraph" });
                expect(paragraph?.name?.length).toBeLessThan(1100);
                expect(paragraph?.text?.length).toBeLessThan(1100);

                const readText = async (widgetId: string | undefined, maxTextLength: number) =>
                    (
                        JSON.parse(
                            (await callTool(client, "gtkx_get_widget_props", { widgetId, maxTextLength })).text,
                        ) as { text: string }
                    ).text;

                expect(await readText(paragraph?.id, 5000)).toBe("word ".repeat(1000));
                expect((await readText(log?.id, 50_000)).startsWith("a line of a log file\n".repeat(2000))).toBe(true);
                const [password] = await queryWidgets(client, { by: "name", value: "password" });
                expect(password?.text?.length).toBeLessThan(1100);
                expect(password?.text).not.toContain("secret");

                expect(
                    await callTool(client, "gtkx_get_widget_props", { widgetId: log?.id, maxTextLength: 20_000_000 }),
                ).toMatchObject({ isError: true });

                expect(await readText(log?.id, 4)).toMatch(/^a li/u);
            });
        });
    });

    it("reports accessible names, descriptions, invalid and required fields to MCP", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import { GtkBox, GtkButton, GtkEntry } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkButton iconName="edit-delete-symbolic" />
                    <GtkButton iconName="edit-delete-symbolic" accessibleLabel="Delete" />
                    <GtkEntry
                        accessibleLabel="User"
                        accessibleDescription="Enter a user name"
                        accessibleInvalid={Gtk.AccessibleInvalidState.TRUE}
                        accessibleRequired
                    />
                </GtkBox>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const user = { name: "User", description: "Enter a user name", invalid: true, required: true };
                const [field] = await queryWidgets(client, { by: "role", value: "text_box" });
                expect(field).toMatchObject(user);
                const props = await callTool(client, "gtkx_get_widget_props", { widgetId: field?.id, maxDepth: 0 });
                expect(JSON.parse(props.text)).toMatchObject(user);
                const { text: tree } = await callTool(client, "gtkx_get_widget_tree", {});
                expect(tree).toMatch(/<Button id="\d+" name="GtkButton" role="button">/);
                expect(tree).toMatch(/<Button id="\d+" accessible-name="Delete" name="GtkButton" role="button">/);

                expect(tree).toMatch(
                    /<Entry id="\d+" accessible-description="Enter a user name" accessible-invalid="true" accessible-name="User" accessible-required="true" name="GtkEntry" role="text_box">/,
                );
            });
        });
    });

    it("keeps retrying an MCP query for as long as its timeout option asks", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [isLoaded, setIsLoaded] = useState(false);
                return (
                    <GtkBox>
                        <GtkButton label="Load" onClicked={() => setTimeout(() => setIsLoaded(true), 3000)} />
                        {isLoaded && <GtkLabel label="Loaded" />}
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [load] = await queryWidgets(client, { by: "role", value: "button", options: { name: "Load" } });
                await callTool(client, "gtkx_click", { widgetId: load?.id });

                expect(
                    await queryWidgets(client, { by: "text", value: "Loaded", options: { timeout: 20_000 } }),
                ).toHaveLength(1);
            });
        });
    });

    it("keeps the dev session up when an MCP click makes the application throw", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        const content = (shouldThrow: boolean) =>
            `import { GtkBox, GtkButton } from "@gtkx/jsx/gtk";
            import { useLayoutEffect, useState } from "react";
            const Preview = ({ part }: { part: string }) => {
                useLayoutEffect(() => {
                    if (${String(shouldThrow)}) throw new Error(\`Showing the \${part} failed\`);
                }, []);
                return null;
            };
            export const Content = () => {
                const [isOpen, setIsOpen] = useState(false);
                return (
                    <GtkBox>
                        <GtkButton label="Open" onClicked={() => setIsOpen(true)} />
                        {isOpen && <><Preview part="header" /><Preview part="body" /></>}
                    </GtkBox>
                );
            };`;

        writeWidgetApp(project, readyPath, content(true));

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [button] = await queryWidgets(client, { by: "role", value: "button", options: { name: "Open" } });
                const click = await callTool(client, "gtkx_click", { widgetId: button?.id });
                expect(click.isError).toBe(true);
                expect(click.text).not.toBe("");
                rmSync(readyPath);
                project.write("src/content.tsx", content(false));
                await expect.poll(() => existsSync(readyPath)).toBe(true);
            });
        });
    });

    it("reports a signal handler's error from an MCP click like one from a real click, but not a misused tool", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkButton } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <GtkButton label="Save" onClicked={() => { throw new Error("Saving the card failed"); }} />
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            const session = spawn(
                process.execPath,
                [join(project.root, "node_modules/@gtkx/cli/bin/gtkx.js"), "dev", "--headless", "--size", "640x480"],
                {
                    cwd: project.root,
                    env: Object.fromEntries(
                        Object.entries(process.env).filter(
                            ([name]) => !name.startsWith("VITEST") && name !== "DISPLAY",
                        ),
                    ),
                },
            );

            let output = "";
            session.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
            session.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
            const stop = stopWhenTestEnds(session);

            try {
                await expect.poll(() => existsSync(readyPath)).toBe(true);
                const [button] = await queryWidgets(client, { by: "role", value: "button", options: { name: "Save" } });
                const misused = await callTool(client, "gtkx_type", { widgetId: button?.id, text: "typed" });
                expect(misused.isError).toBe(true);
                expect((await callTool(client, "gtkx_click", { widgetId: button?.id })).isError).toBe(true);
                await expect.poll(() => output).toContain("Saving the card failed");
                expect(output).not.toContain(misused.text);
            } finally {
                await stop();
            }
        });
    });

    it("reports the widget ID a pointer reaches when an MCP click targets a widget it cannot", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [isArchived, setIsArchived] = useState(false);
                return (
                    <GtkButton onClicked={() => setIsArchived(true)}>
                        <GtkBox canTarget={false}>
                            <GtkLabel label={isArchived ? "Archived" : "Archive"} />
                        </GtkBox>
                    </GtkButton>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [label] = await queryWidgets(client, { by: "text", value: "Archive" });
                const refused = await callTool(client, "gtkx_click", { widgetId: label?.id });
                expect(refused.isError).toBe(true);
                expect(refused.text).toContain("a pointer there lands on <Button");
                const [, widgetId] = /widget ID is "(\d+)"/.exec(refused.text) ?? [];
                expect((await callTool(client, "gtkx_click", { widgetId })).isError).toBe(false);
                expect(await queryWidgets(client, { by: "text", value: "Archived" })).toHaveLength(1);
            });
        });
    });

    it("finds and clicks accessible objects that are not widgets when an MCP query asks for them", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import { GtkBox, GtkLabel, GtkStack, GtkStackPage } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [uri, setUri] = useState<string | null>(null);
                return (
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <GtkStack>
                            <GtkStackPage name="source" title="Source"><GtkLabel label="Source text" /></GtkStackPage>
                        </GtkStack>
                        <GtkLabel
                            useMarkup
                            label={uri === null
                                ? 'Read <a href="docs:guide">the guide</a> or <a href="docs:api">the reference</a>'
                                : "Opened " + uri}
                            onActivateLink={(target) => { setUri(target); return true; }}
                        />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const queryRole = (value: string, options: Record<string, unknown>) =>
                    queryWidgets(client, { by: "role", value, options: { timeout: 0, ...options } });

                expect(await queryRole("tab_panel", {})).toEqual([]);
                const [page] = await queryRole("tab_panel", { nonWidgets: true });
                expect(page).toMatchObject({ type: "StackPage", role: "tab_panel", name: "Source" });

                expect(await queryRole("link", { nonWidgets: true })).toEqual([
                    expect.objectContaining({ name: "the guide" }),
                    expect.objectContaining({ name: "the reference", text: "the reference" }),
                ]);

                const props = await callTool(client, "gtkx_get_widget_props", {
                    widgetId: page?.id,
                    properties: ["title"],
                });

                expect(JSON.parse(props.text)).toMatchObject({
                    id: page?.id,
                    properties: { title: { value: "Source" } },
                });

                const [link] = await queryRole("link", { nonWidgets: true, name: "the reference" });
                const refused = await callTool(client, "gtkx_press_keys", { widgetId: link?.id, keys: "{Enter}" });
                const [, labelId] = /Use widget ID "(\d+)"/.exec(refused.text) ?? [];
                expect(refused.isError).toBe(true);

                expect((await callTool(client, "gtkx_get_widget_props", { widgetId: labelId })).text).toContain(
                    "Read the guide or the reference",
                );

                expect((await callTool(client, "gtkx_click", { widgetId: link?.id })).isError).toBe(false);
                expect(await queryWidgets(client, { by: "text", value: "Opened docs:api" })).toHaveLength(1);
                expect((await callTool(client, "gtkx_click", { widgetId: link?.id })).isError).toBe(true);
            });
        });
    });

    it("presses keys through MCP on a widget or the focused widget", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { AdwAlertDialog } from "@gtkx/jsx/adw";
            import { GtkBox, GtkButton, GtkEntry, GtkLabel } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [isOpen, setIsOpen] = useState(false);
                const [name, setName] = useState("");
                const [result, setResult] = useState("Waiting");
                return (
                    <GtkBox>
                        <GtkButton label="New Folder" onClicked={() => setIsOpen(true)} />
                        <GtkLabel label={result} />
                        {isOpen && (
                            <AdwAlertDialog
                                heading="New Folder"
                                defaultResponse="create"
                                closeResponse="cancel"
                                responses={[{ id: "cancel", label: "Cancel" }, { id: "create", label: "Create" }]}
                                onResponse={(id) => {
                                    setResult(id === "create" ? \`Created \${name}\` : "Cancelled");
                                    setIsOpen(false);
                                }}
                            >
                                <GtkEntry
                                    accessibleLabel="Folder name"
                                    activatesDefault
                                    onChanged={(entry) => setName(entry.getText())}
                                />
                            </AdwAlertDialog>
                        )}
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const openDialog = async () => {
                    const [button] = await queryWidgets(client, {
                        by: "role",
                        value: "button",
                        options: { name: "New Folder" },
                    });

                    await callTool(client, "gtkx_click", { widgetId: button?.id });

                    const [entry] = await queryWidgets(client, {
                        by: "role",
                        value: "text_box",
                        options: { name: "Folder name" },
                    });

                    return entry?.id;
                };

                const entryId = await openDialog();
                await callTool(client, "gtkx_type", { widgetId: entryId, text: "Invoices {2026}" });

                expect(
                    (await callTool(client, "gtkx_press_keys", { widgetId: entryId, keys: "{Enter}" })).isError,
                ).toBe(false);

                expect(await queryWidgets(client, { by: "text", value: "Created Invoices {2026}" })).toHaveLength(1);
                await openDialog();
                await callTool(client, "gtkx_press_keys", { keys: "{Escape}" });
                expect(await queryWidgets(client, { by: "text", value: "Cancelled" })).toHaveLength(1);
            });
        });
    });

    it("reports the focusable ancestor when MCP keys target a widget that cannot take focus", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { AdwActionRow, AdwEntryRow, AdwPreferencesGroup, AdwSwitchRow } from "@gtkx/jsx/adw";
            import { GtkLabel, GtkMenuButton, GtkPopover, GtkSearchEntry } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <AdwPreferencesGroup headerSuffix={<GtkSearchEntry />}>
                    <AdwEntryRow title="Greeting" />
                    <AdwSwitchRow title="Show counter" />
                    <AdwActionRow
                        title="Due"
                        suffix={<GtkMenuButton label="Set date" popover={<GtkPopover><GtkLabel label="Calendar" /></GtkPopover>} />}
                    />
                </AdwPreferencesGroup>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [entry] = await queryWidgets(client, {
                    by: "role",
                    value: "text_box",
                    options: { name: "Greeting" },
                });

                await callTool(client, "gtkx_type", { widgetId: entry?.id, text: "Hello" });

                const switches = await queryWidgets(client, {
                    by: "role",
                    value: "switch",
                    options: { name: "Show counter" },
                });

                const row = switches.find((widget) => widget.type !== "Switch");
                const inner = switches.find((widget) => widget.type === "Switch");
                const redirected = await callTool(client, "gtkx_press_keys", { widgetId: inner?.id, keys: "{Space}" });
                expect(redirected.text).toContain("The widget cannot take focus");
                expect(redirected.text).toContain(`press the keys on widget ID "${row?.id}"`);

                expect((await callTool(client, "gtkx_press_keys", { widgetId: row?.id, keys: "{Space}" })).text).toBe(
                    "Pressed keys",
                );

                expect((await callTool(client, "gtkx_press_keys", { widgetId: inner?.id, keys: "{Space}" })).text).toBe(
                    "Pressed keys",
                );

                const [search] = await queryWidgets(client, { by: "role", value: "search_box" });

                expect(
                    (await callTool(client, "gtkx_press_keys", { widgetId: search?.id, keys: "{Enter}" })).text,
                ).toBe("Pressed keys");

                const menus = await queryWidgets(client, {
                    by: "role",
                    value: "button",
                    options: { name: "Set date" },
                });

                const menu = menus.find((widget) => widget.type === "MenuButton");

                expect((await callTool(client, "gtkx_press_keys", { widgetId: menu?.id, keys: "{Enter}" })).text).toBe(
                    "Pressed keys",
                );

                const { text } = await callTool(client, "gtkx_get_widget_props", {
                    widgetId: menu?.id,
                    properties: ["active"],
                    maxDepth: 0,
                });

                expect(
                    (JSON.parse(text) as { properties: { active: { value: boolean } } }).properties.active.value,
                ).toBe(true);
            });
        });
    });

    it("reports the open popover that took the MCP keys sent to a widget that cannot take focus", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import { GtkBox, GtkEntry, GtkLabel, GtkMenuButton, GtkPopover } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkEntry accessibleLabel="Name" />
                    <GtkLabel label="Status" />
                    <GtkMenuButton
                        name="menu"
                        label="Menu"
                        popover={<GtkPopover name="popover"><GtkLabel label="Menu content" /></GtkPopover>}
                    />
                </GtkBox>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [entry] = await queryWidgets(client, {
                    by: "role",
                    value: "text_box",
                    options: { name: "Name" },
                });

                const [status] = await queryWidgets(client, { by: "text", value: "Status" });
                const [menu] = await queryWidgets(client, { by: "name", value: "menu" });
                await callTool(client, "gtkx_press_keys", { widgetId: entry?.id, keys: "a" });
                await callTool(client, "gtkx_click", { widgetId: menu?.id });
                const [popover] = await queryWidgets(client, { by: "name", value: "popover" });
                const { text } = await callTool(client, "gtkx_press_keys", { widgetId: status?.id, keys: "{Escape}" });
                expect(text).toContain(`the keys went to widget ID "${popover?.id}"`);
            });
        });
    });

    it("names modifiers MCP keys leave held and refuses to type while they are", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkEntry } from "@gtkx/jsx/gtk";
            export const Content = () => <GtkEntry name="notes" text="Draft" />;`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [entry] = await queryWidgets(client, { by: "name", value: "notes" });

                const text = async () => {
                    const { text: props } = await callTool(client, "gtkx_get_widget_props", {
                        widgetId: entry?.id,
                        properties: ["text"],
                        maxDepth: 0,
                    });

                    return (JSON.parse(props) as { properties: { text: { value: string } } }).properties.text.value;
                };

                const held = await callTool(client, "gtkx_press_keys", { widgetId: entry?.id, keys: "{Control>}" });
                expect(held.text).toContain("Control stays held");
                expect(held.text).toContain("{/Control}");
                const refused = await callTool(client, "gtkx_type", { widgetId: entry?.id, text: "a" });
                expect(refused.isError).toBe(true);
                expect(refused.text).toContain("{/Control}");
                expect(await text()).toBe("Draft");

                expect(
                    (await callTool(client, "gtkx_press_keys", { widgetId: entry?.id, keys: "{/Control}" })).text,
                ).toBe("Pressed keys");

                await callTool(client, "gtkx_type", { widgetId: entry?.id, text: "Final", clear: true });
                expect(await text()).toBe("Final");
            });
        });
    });

    it("picks a color chooser swatch with a click and with keys through MCP and says when either did nothing", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkBox, GtkColorChooserWidget, GtkLabel } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <GtkBox>
                    <GtkColorChooserWidget name="chooser" useAlpha={false} />
                    <GtkLabel label="Idle" />
                </GtkBox>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [chooser] = await queryWidgets(client, { by: "name", value: "chooser" });
                const [idle] = await queryWidgets(client, { by: "text", value: "Idle" });
                const [red] = await queryWidgets(client, { by: "role", value: "radio", options: { name: "Red" } });
                const [green] = await queryWidgets(client, { by: "role", value: "radio", options: { name: "Green" } });

                const color = async () => {
                    const { text } = await callTool(client, "gtkx_get_widget_props", {
                        widgetId: chooser?.id,
                        properties: ["rgba"],
                        maxDepth: 0,
                    });

                    return (JSON.parse(text) as { properties: { rgba: { value: string } } }).properties.rgba.value;
                };

                const click = await callTool(client, "gtkx_click", { widgetId: idle?.id });
                expect(click.isError).toBe(false);
                expect(click.text).not.toBe("Clicked");
                expect((await callTool(client, "gtkx_click", { widgetId: red?.id })).text).toBe("Clicked");
                expect(await color()).toBe("rgb(224,27,36)");
                const ignored = await callTool(client, "gtkx_press_keys", { widgetId: green?.id, keys: "x" });
                expect(ignored.text).not.toBe("Pressed keys");

                expect((await callTool(client, "gtkx_press_keys", { widgetId: green?.id, keys: "{Space}" })).text).toBe(
                    "Pressed keys",
                );

                expect(await color()).toBe("rgb(51,209,122)");
            });
        });
    });

    it("says MCP keys GTK handled were pressed under future.v3RealKeyEvents", async () => {
        using project = createProject({ future: { v3RealKeyEvents: true } });
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import { GtkBox, GtkButton, GtkLabel, GtkSearchEntry } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [query, setQuery] = useState("");
                const capture = (search: Gtk.SearchEntry | null) => {
                    const page = search?.getParent();
                    if (search && page) search.setKeyCaptureWidget(page);
                };
                return (
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <GtkSearchEntry ref={capture} onSearchChanged={(self) => setQuery(self.getText())} />
                        <GtkButton label="Other" />
                        <GtkLabel label={"Query: " + query} />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [other] = await queryWidgets(client, { by: "role", value: "button", options: { name: "Other" } });

                expect((await callTool(client, "gtkx_press_keys", { widgetId: other?.id, keys: "x" })).text).toBe(
                    "Pressed keys",
                );

                expect(await queryWidgets(client, { by: "text", value: "Query: x" })).toHaveLength(1);
            });
        });
    });

    it("names widgets as screen readers speak them under future.v3SpokenNames", async () => {
        using project = createProject({ future: { v3SpokenNames: true } });
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkExpander, GtkLabel } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <GtkExpander label="Advanced" expanded>
                    <GtkLabel label="Proxy settings" />
                </GtkExpander>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                expect(
                    await queryWidgets(client, {
                        by: "role",
                        value: "button",
                        options: { name: "Advanced Proxy settings" },
                    }),
                ).toEqual([expect.objectContaining({ type: "Expander", name: "Advanced Proxy settings" })]);
            });
        });
    });

    it("answers MCP with dots for a password that a field shows in the name of another widget", async () => {
        using project = createProject({ future: { v3SpokenNames: true } });
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import { GtkBox, GtkPasswordEntry } from "@gtkx/jsx/gtk";
            export const Content = () => (
                <GtkBox accessibleRole={Gtk.AccessibleRole.GRID_CELL}>
                    <GtkPasswordEntry text="secret-1" showPeekIcon />
                </GtkBox>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const queryByRole = (value: string, name: string) =>
                    queryWidgets(client, { by: "role", value, options: { name } });

                const [icon] = await queryByRole("img", "Show Text");
                await callTool(client, "gtkx_click", { widgetId: icon?.id });
                const [cell] = await queryByRole("grid_cell", "secret-1");
                expect(cell?.name).toMatch(/^(.)\1{7}$/u);
                const { text: props } = await callTool(client, "gtkx_get_widget_props", { widgetId: cell?.id });
                const { text: tree } = await callTool(client, "gtkx_get_widget_tree", {});
                expect(tree).toContain(`accessible-name="${String(cell?.name)}"`);

                for (const answer of [props, tree]) {
                    expect(answer).not.toContain("secret-1");
                }
            });
        });
    });

    it("says an MCP click on the label of a check button or menu item was handled", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GMenu, GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
            import { GtkBox, GtkCheckButton, GtkLabel, GtkMenuButton } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [picks, setPicks] = useState(0);
                return (
                    <GtkBox
                        actionGroups={
                            <GSimpleActionGroup
                                prefix="menu"
                                actions={<GSimpleAction name="pick" onActivate={() => setPicks((count) => count + 1)} />}
                            />
                        }
                    >
                        <GtkCheckButton name="grid" label="Grid" />
                        <GtkMenuButton name="more" label="More" menuModel={<GMenu items={[{ label: "Pick", action: "menu.pick" }]} />} />
                        <GtkLabel label={\`Picked \${picks}\`} />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [grid] = await queryWidgets(client, { by: "name", value: "grid" });
                const [gridLabel] = await queryWidgets(client, { by: "text", value: "Grid" });

                expect(await callTool(client, "gtkx_click", { widgetId: gridLabel?.id })).toEqual({
                    isError: false,
                    text: "Clicked",
                });

                const { text } = await callTool(client, "gtkx_get_widget_props", {
                    widgetId: grid?.id,
                    properties: ["active"],
                    maxDepth: 0,
                });

                expect(JSON.parse(text)).toMatchObject({ properties: { active: { value: true } } });
                const [more] = await queryWidgets(client, { by: "name", value: "more" });
                await callTool(client, "gtkx_click", { widgetId: more?.id });
                const [pickLabel] = await queryWidgets(client, { by: "text", value: "Pick" });

                expect(await callTool(client, "gtkx_click", { widgetId: pickLabel?.id })).toEqual({
                    isError: false,
                    text: "Clicked",
                });

                expect(await queryWidgets(client, { by: "text", value: "Picked 1" })).toHaveLength(1);
            });
        });
    });

    it("presses right and middle pointer buttons through MCP on the gestures listening for them", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gdk from "@gtkx/gi/gdk";
            import { GtkBox, GtkGestureClick, GtkLabel } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [events, setEvents] = useState<string[]>([]);
                const record = (event: string) => setEvents((previous) => [...previous, event]);
                return (
                    <GtkBox
                        controllers={
                            <>
                                <GtkGestureClick
                                    button={Gdk.BUTTON_SECONDARY}
                                    onPressed={() => record("menu")}
                                    onReleased={() => record("menu released")}
                                />
                                <GtkGestureClick button={Gdk.BUTTON_MIDDLE} onPressed={() => record("paste")} />
                            </>
                        }
                    >
                        <GtkLabel label="Habit" />
                        <GtkLabel label={events.join(", ") || "Idle"} />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [habit] = await queryWidgets(client, { by: "text", value: "Habit" });

                expect(await callTool(client, "gtkx_pointer", { widgetId: habit?.id, input: "[MouseRight>]" })).toEqual(
                    { isError: false, text: "Applied [MouseRight>]" },
                );

                expect(await queryWidgets(client, { by: "text", value: "menu" })).toHaveLength(1);
                await callTool(client, "gtkx_pointer", { widgetId: habit?.id, input: "[/MouseRight]" });
                await callTool(client, "gtkx_pointer", { widgetId: habit?.id, input: "[MouseMiddle]" });
                expect(await queryWidgets(client, { by: "text", value: "menu, menu released, paste" })).toHaveLength(1);
                const unknown = await callTool(client, "gtkx_pointer", { widgetId: habit?.id, input: "[MouseBack]" });
                expect(unknown.isError).toBe(true);
                expect(unknown.text).toContain('Unknown pointer input "[MouseBack]"');
            });
        });
    });

    it("reaches a canvas's drag gesture with an MCP click and a left pointer click", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkDrawingArea, GtkGestureDrag, GtkLabel, GtkBox } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [strokes, setStrokes] = useState(0);
                return (
                    <GtkBox>
                        <GtkDrawingArea
                            name="canvas"
                            contentWidth={120}
                            contentHeight={80}
                            controllers={<GtkGestureDrag onDragEnd={() => setStrokes((count) => count + 1)} />}
                        />
                        <GtkLabel label={\`Strokes \${strokes}\`} />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [canvas] = await queryWidgets(client, { by: "name", value: "canvas" });

                expect(await callTool(client, "gtkx_click", { widgetId: canvas?.id })).toEqual({
                    isError: false,
                    text: "Clicked",
                });

                await callTool(client, "gtkx_pointer", { widgetId: canvas?.id, input: "[MouseLeft]" });
                expect(await queryWidgets(client, { by: "text", value: "Strokes 2" })).toHaveLength(1);
            });
        });
    });

    it("hovers, clicks and presses a canvas at a point with MCP", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkBox, GtkDrawingArea, GtkEventControllerMotion, GtkGestureClick, GtkLabel } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [seen, setSeen] = useState("none");
                return (
                    <GtkBox>
                        <GtkDrawingArea
                            name="canvas"
                            contentWidth={120}
                            contentHeight={80}
                            hasTooltip
                            onQueryTooltip={(x, _y, _isKeyboard, tooltip) => {
                                tooltip.setText(x < 60 ? "left half" : "right half");
                                return true;
                            }}
                            controllers={
                                <>
                                    <GtkEventControllerMotion onMotion={(x, y) => setSeen(\`motion \${x},\${y}\`)} />
                                    <GtkGestureClick
                                        button={0}
                                        onPressed={(_n, x, y, self) => setSeen(\`pressed \${self.getCurrentButton()} \${x},\${y}\`)}
                                    />
                                </>
                            }
                        />
                        <GtkLabel name="seen" label={seen} />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [canvas] = await queryWidgets(client, { by: "name", value: "canvas" });

                expect(await callTool(client, "gtkx_hover", { widgetId: canvas?.id, x: 10.5, y: 5 })).toEqual({
                    isError: false,
                    text: "Hovered",
                });

                expect(await queryWidgets(client, { by: "text", value: "motion 10.5,5" })).toHaveLength(1);
                expect(await queryWidgets(client, { by: "text", value: "left half" })).toHaveLength(1);
                await callTool(client, "gtkx_click", { widgetId: canvas?.id, x: 30, y: 20 });
                expect(await queryWidgets(client, { by: "text", value: "pressed 1 30,20" })).toHaveLength(1);
                await callTool(client, "gtkx_pointer", { widgetId: canvas?.id, input: "[MouseRight]", y: 6 });
                expect(await queryWidgets(client, { by: "text", value: "pressed 3 60,6" })).toHaveLength(1);
            });
        });
    });

    it("drags across a canvas, zooms it, turns its wheel with Control and scrolls a list with MCP", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gdk from "@gtkx/gi/gdk";
            import * as Gtk from "@gtkx/gi/gtk";
            import {
                GtkAdjustment, GtkBox, GtkDrawingArea, GtkEventControllerScroll, GtkGestureDrag, GtkGestureZoom,
                GtkLabel, GtkScrolledWindow,
            } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [seen, setSeen] = useState("none");
                const [start, setStart] = useState("");
                const [scrolled, setScrolled] = useState(0);
                return (
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <GtkLabel name="seen" label={seen} />
                        <GtkLabel name="scrolled" label={\`Scrolled \${scrolled}\`} />
                        <GtkDrawingArea
                            name="canvas"
                            contentWidth={120}
                            contentHeight={80}
                            controllers={
                                <>
                                    <GtkGestureDrag
                                        onDragBegin={(x, y) => setStart(\`\${x},\${y}\`)}
                                        onDragEnd={(x, y) => setSeen(\`dragged from \${start} by \${x},\${y}\`)}
                                    />
                                    <GtkGestureZoom
                                        onScaleChanged={(scale, self) => {
                                            const [, x, y] = self.getBoundingBoxCenter();
                                            setSeen(\`scale \${scale} at \${x},\${y}\`);
                                        }}
                                    />
                                    <GtkEventControllerScroll
                                        flags={Gtk.EventControllerScrollFlags.VERTICAL}
                                        onScroll={(_dx, dy, self) => {
                                            const isZoom = (self.getCurrentEventState() & Gdk.ModifierType.CONTROL_MASK) !== 0;
                                            setSeen(\`wheel \${dy}\${isZoom ? " zooms" : ""}\`);
                                            return isZoom;
                                        }}
                                    />
                                </>
                            }
                        />
                        <GtkBox name="halves" halign={Gtk.Align.START}>
                            {["left", "right"].map((half) => (
                                <GtkDrawingArea
                                    key={half}
                                    contentWidth={60}
                                    contentHeight={20}
                                    controllers={
                                        <GtkEventControllerScroll
                                            flags={Gtk.EventControllerScrollFlags.VERTICAL}
                                            onScroll={() => {
                                                setSeen(\`wheel on the \${half}\`);
                                                return true;
                                            }}
                                        />
                                    }
                                />
                            ))}
                        </GtkBox>
                        <GtkScrolledWindow
                            name="list"
                            vexpand
                            vadjustment={<GtkAdjustment onValueChanged={(adjustment) => setScrolled(adjustment.getValue())} />}
                        >
                            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                                {Array.from({ length: 80 }, (_, index) => <GtkLabel key={index} label={\`Row \${index}\`} />)}
                            </GtkBox>
                        </GtkScrolledWindow>
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [canvas] = await queryWidgets(client, { by: "name", value: "canvas" });

                expect(
                    await callTool(client, "gtkx_drag", { widgetId: canvas?.id, dx: 40, dy: 10, startX: 5, startY: 6 }),
                ).toEqual({ isError: false, text: "Dragged" });

                expect(await queryWidgets(client, { by: "text", value: "dragged from 5,6 by 40,10" })).toHaveLength(1);

                expect(
                    await callTool(client, "gtkx_zoom", { widgetId: canvas?.id, scale: 1.5, x: 100, y: 20 }),
                ).toEqual({
                    isError: false,
                    text: "Zoomed",
                });

                expect(await queryWidgets(client, { by: "text", value: "scale 1.5 at 100,20" })).toHaveLength(1);
                const [halves] = await queryWidgets(client, { by: "name", value: "halves" });
                await callTool(client, "gtkx_scroll", { widgetId: halves?.id, y: 1, atX: 10, atY: 10 });
                expect(await queryWidgets(client, { by: "text", value: "wheel on the left" })).toHaveLength(1);
                const [row] = await queryWidgets(client, { by: "text", value: "Row 3" });

                expect(await callTool(client, "gtkx_scroll", { widgetId: row?.id, y: 120 })).toEqual({
                    isError: false,
                    text: "Scrolled",
                });

                expect(await queryWidgets(client, { by: "text", value: "Scrolled 120" })).toHaveLength(1);
                await callTool(client, "gtkx_press_keys", { widgetId: canvas?.id, keys: "{Control>}" });

                expect(await callTool(client, "gtkx_scroll", { widgetId: canvas?.id, y: -1 })).toEqual({
                    isError: false,
                    text: "Scrolled",
                });

                expect(await queryWidgets(client, { by: "text", value: "wheel -1 zooms" })).toHaveLength(1);
                await callTool(client, "gtkx_press_keys", { widgetId: canvas?.id, keys: "{/Control}" });

                expect((await callTool(client, "gtkx_scroll", { widgetId: canvas?.id, y: 1 })).text).not.toBe(
                    "Scrolled",
                );

                expect(await queryWidgets(client, { by: "text", value: "wheel 1" })).toHaveLength(1);
                const [list] = await queryWidgets(client, { by: "name", value: "list" });
                await callTool(client, "gtkx_scroll", { widgetId: list?.id, y: -120 });

                expect((await callTool(client, "gtkx_scroll", { widgetId: list?.id, y: -1 })).text).not.toBe(
                    "Scrolled",
                );
            });
        });
    });

    it("double-clicks, long-presses, swipes and rotates with MCP, and touches gestures that only take touch", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import {
                GtkBox, GtkDrawingArea, GtkGestureClick, GtkGestureDrag, GtkGestureLongPress, GtkGestureRotate,
                GtkGestureSwipe, GtkLabel,
            } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [presses, setPresses] = useState([]);
                const [seen, setSeen] = useState("none");
                const area = { contentWidth: 120, contentHeight: 60 };
                return (
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <GtkLabel label={\`presses: \${presses.join(" ")}\`} />
                        <GtkLabel label={seen} />
                        <GtkDrawingArea
                            name="photo"
                            {...area}
                            controllers={<GtkGestureClick onPressed={(count) => setPresses((all) => [...all, count])} />}
                        />
                        <GtkDrawingArea
                            name="tile"
                            {...area}
                            controllers={<GtkGestureLongPress onPressed={(x, y) => setSeen(\`held at \${x},\${y}\`)} />}
                        />
                        <GtkDrawingArea
                            name="page"
                            {...area}
                            controllers={<GtkGestureSwipe onSwipe={(x, y) => setSeen(\`swiped \${x},\${y}\`)} />}
                        />
                        <GtkDrawingArea
                            name="map"
                            {...area}
                            controllers={
                                <GtkGestureRotate onAngleChanged={(angle, delta) => setSeen(\`turned \${angle} by \${delta}\`)} />
                            }
                        />
                        <GtkDrawingArea
                            name="touch"
                            {...area}
                            controllers={
                                <>
                                    <GtkGestureClick touchOnly onPressed={(count) => setSeen(\`tapped \${count}\`)} />
                                    <GtkGestureLongPress touchOnly onPressed={() => setSeen("held by touch")} />
                                </>
                            }
                        />
                        <GtkDrawingArea
                            name="touch canvas"
                            {...area}
                            controllers={<GtkGestureDrag touchOnly onDragEnd={(x, y) => setSeen(\`dragged \${x},\${y}\`)} />}
                        />
                        <GtkDrawingArea
                            name="touch page"
                            {...area}
                            controllers={<GtkGestureSwipe touchOnly onSwipe={(x) => setSeen(\`touch swiped \${x}\`)} />}
                        />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const ids = new Map<string, string>();

                for (const name of ["photo", "tile", "page", "map", "touch", "touch canvas", "touch page"]) {
                    const [widget] = await queryWidgets(client, { by: "name", value: name });
                    ids.set(name, widget?.id ?? "");
                }

                const act = (tool: string, name: string, args: Record<string, unknown> = {}) =>
                    callTool(client, tool, { widgetId: ids.get(name), ...args });

                const expectSeen = async (text: string) => {
                    expect(await queryWidgets(client, { by: "text", value: text })).toHaveLength(1);
                };

                await act("gtkx_click", "photo", { count: 2 });
                await expectSeen("presses: 1 2");
                await act("gtkx_click", "photo", { count: 3 });
                await expectSeen("presses: 1 2 1 2 3");
                expect(await act("gtkx_click", "photo", { count: 4 })).toMatchObject({ isError: true });
                expect(await act("gtkx_long_press", "tile", { x: 20, y: 30 })).toMatchObject({ isError: false });
                await expectSeen("held at 20,30");

                expect(await act("gtkx_swipe", "page", { velocityX: 500, velocityY: -20 })).toMatchObject({
                    isError: false,
                });

                await expectSeen("swiped 500,-20");
                expect(await act("gtkx_rotate", "map", { angle: 1.5 })).toMatchObject({ isError: false });
                await expectSeen("turned 1.5 by 1.5");
                await act("gtkx_rotate", "map", { angle: 2, deltaAngle: 0.5 });
                await expectSeen("turned 2 by 0.5");

                for (const [tool, args] of [
                    ["gtkx_long_press", {}],
                    ["gtkx_swipe", { velocityX: 1, velocityY: 0 }],
                    ["gtkx_rotate", { angle: 1 }],
                ] as const) {
                    expect(await act(tool, "photo", args)).toMatchObject({ isError: true });
                }

                const touch = { pointerType: "touch" };
                expect(await act("gtkx_long_press", "touch")).toMatchObject({ isError: true });
                await act("gtkx_long_press", "touch", touch);
                await expectSeen("held by touch");
                await act("gtkx_click", "touch", { count: 2, ...touch });
                await expectSeen("tapped 2");
                await act("gtkx_drag", "touch canvas", { dx: 30, dy: 10, startX: 5, startY: 5, ...touch });
                await expectSeen("dragged 30,10");
                await act("gtkx_swipe", "touch page", { velocityX: 300, velocityY: 0, ...touch });
                await expectSeen("touch swiped 300");
            });
        });
    });

    it("slides any range with MCP and refuses a widget without a value to set, a value outside it and a disabled scale", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gtk from "@gtkx/gi/gtk";
            import { GtkAdjustment, GtkBox, GtkButton, GtkLabel, GtkProgressBar, GtkScale, GtkSpinButton } from "@gtkx/jsx/gtk";
            import { createElementComponent } from "@gtkx/react";
            import { registerClass } from "@gtkx/runtime";
            import { useState } from "react";
            class SeekBarBase extends Gtk.Widget {
                onSeek = () => {};
                vfuncSetCurrentValue(value) {
                    this.onSeek(value);
                    return true;
                }
            }
            const SeekBar = createElementComponent("ExampleSeekBar", registerClass(SeekBarBase, {
                typeName: "ExampleSeekBar",
                implements: [Gtk.AccessibleRange],
                classInit: (klass) => klass.setAccessibleRole(Gtk.AccessibleRole.SLIDER),
            }));
            export const Content = () => {
                const [volume, setVolume] = useState(0);
                const [position, setPosition] = useState(0);
                return (
                    <GtkBox>
                        <GtkScale
                            name="volume"
                            roundDigits={0}
                            adjustment={<GtkAdjustment upper={100} />}
                            onValueChanged={(self) => setVolume(self.getValue())}
                        />
                        <GtkScale name="locked" sensitive={false} adjustment={<GtkAdjustment upper={100} />} />
                        <GtkSpinButton name="copies" adjustment={<GtkAdjustment lower={1} upper={9} stepIncrement={1} />} />
                        <SeekBar
                            name="seek"
                            widthRequest={50}
                            ref={(self) => {
                                if (self) {
                                    self.onSeek = (value) => setPosition(Math.round(value));
                                }
                            }}
                            accessibleValueMin={0}
                            accessibleValueMax={60}
                            accessibleValueNow={position}
                        />
                        <GtkProgressBar name="progress" />
                        <GtkButton name="button" label="Button" />
                        <GtkLabel label={\`Volume \${volume}\`} />
                        <GtkLabel label={\`Position \${position}\`} />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [volume] = await queryWidgets(client, { by: "name", value: "volume" });
                const [locked] = await queryWidgets(client, { by: "name", value: "locked" });
                const [button] = await queryWidgets(client, { by: "name", value: "button" });

                expect(await callTool(client, "gtkx_slide", { widgetId: volume?.id, value: 42 })).toEqual({
                    isError: false,
                    text: "Slid to 42",
                });

                expect(await queryWidgets(client, { by: "text", value: "Volume 42" })).toHaveLength(1);
                const rounded = await callTool(client, "gtkx_slide", { widgetId: volume?.id, value: 57.4 });
                expect(rounded.isError).toBe(false);
                expect(rounded.text).toContain("is now 57:");
                expect(await queryWidgets(client, { by: "text", value: "Volume 57" })).toHaveLength(1);
                const [copies] = await queryWidgets(client, { by: "name", value: "copies" });
                const [seek] = await queryWidgets(client, { by: "name", value: "seek" });
                const [progress] = await queryWidgets(client, { by: "name", value: "progress" });

                expect(await callTool(client, "gtkx_slide", { widgetId: copies?.id, value: 4 })).toEqual({
                    isError: false,
                    text: "Slid to 4",
                });

                expect(await callTool(client, "gtkx_slide", { widgetId: seek?.id, value: 30 })).toEqual({
                    isError: false,
                    text: "Slid to 30",
                });

                expect(await queryWidgets(client, { by: "text", value: "Position 30" })).toHaveLength(1);

                expect((await callTool(client, "gtkx_slide", { widgetId: seek?.id, value: 44.6 })).text).toContain(
                    "is now 45:",
                );

                for (const [widgetId, value] of [
                    [button?.id, 10],
                    [progress?.id, 0.5],
                    [copies?.id, 10],
                    [seek?.id, 61],
                    [volume?.id, 150],
                    [volume?.id, -1],
                    [locked?.id, 10],
                ]) {
                    expect(await callTool(client, "gtkx_slide", { widgetId, value })).toMatchObject({ isError: true });
                }

                expect(await queryWidgets(client, { by: "text", value: "Volume 57" })).toHaveLength(1);
            });
        });
    });

    it("drags one widget onto another with MCP and says when no drop target took the drop", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gdk from "@gtkx/gi/gdk";
            import * as GObject from "@gtkx/gi/gobject";
            import { GtkBox, GtkDragSource, GtkDropTarget, GtkLabel } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            export const Content = () => {
                const [dropped, setDropped] = useState("nothing");
                return (
                    <GtkBox spacing={12}>
                        <GtkLabel
                            label="clip-a.webm"
                            controllers={
                                <GtkDragSource
                                    actions={Gdk.DragAction.COPY}
                                    onPrepare={() => Gdk.ContentProvider.newForValue("clip-a.webm")}
                                />
                            }
                        />
                        <GtkLabel
                            label={\`Track: \${dropped}\`}
                            controllers={
                                <GtkDropTarget
                                    actions={Gdk.DragAction.COPY}
                                    types={[GObject.TYPE_STRING]}
                                    onDrop={(value, x, y) => {
                                        setDropped(
                                            \`\${String(value.getString())} at \${x.toFixed(2)},\${y.toFixed(2)}\`,
                                        );
                                        return true;
                                    }}
                                />
                            }
                        />
                        <GtkLabel
                            label="Locked"
                            controllers={
                                <GtkDropTarget
                                    actions={Gdk.DragAction.COPY}
                                    types={[GObject.TYPE_STRING]}
                                    onAccept={() => false}
                                    onDrop={() => true}
                                />
                            }
                        />
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [clip] = await queryWidgets(client, { by: "text", value: "clip-a.webm" });
                const [track] = await queryWidgets(client, { by: "text", value: "Track: nothing" });

                expect(
                    await callTool(client, "gtkx_drag_and_drop", {
                        sourceWidgetId: clip?.id,
                        targetWidgetId: track?.id,
                        x: 4,
                        y: 3,
                    }),
                ).toEqual({ isError: false, text: "Dragged and dropped" });

                expect(
                    await queryWidgets(client, { by: "text", value: "Track: clip-a.webm at 4.00,3.00" }),
                ).toHaveLength(1);

                const [locked] = await queryWidgets(client, { by: "text", value: "Locked" });

                const refused = await callTool(client, "gtkx_drag_and_drop", {
                    sourceWidgetId: clip?.id,
                    targetWidgetId: locked?.id,
                });

                expect(refused.isError).toBe(false);
                expect(refused.text).not.toBe("Dragged and dropped");
            });
        });
    });

    it("holds a drag over a widget until a later call drops it on one that has appeared", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import * as Gdk from "@gtkx/gi/gdk";
            import * as GObject from "@gtkx/gi/gobject";
            import { GtkBox, GtkDragSource, GtkDropControllerMotion, GtkDropTarget, GtkLabel } from "@gtkx/jsx/gtk";
            import { useState } from "react";
            const { COPY } = Gdk.DragAction;
            export const Content = () => {
                const [isOpen, setIsOpen] = useState(false);
                const [dropped, setDropped] = useState("nothing");
                return (
                    <GtkBox spacing={12}>
                        <GtkLabel
                            label="clip-a.webm"
                            controllers={
                                <GtkDragSource content={Gdk.ContentProvider.newForValue("clip-a.webm")} />
                            }
                        />
                        <GtkLabel
                            label="Bin"
                            controllers={<GtkDropControllerMotion onEnter={() => setIsOpen(true)} />}
                        />
                        {isOpen && (
                            <GtkLabel
                                label={\`Shelf: \${dropped}\`}
                                controllers={
                                    <GtkDropTarget
                                        actions={COPY}
                                        types={[GObject.TYPE_STRING]}
                                        onDrop={(value) => {
                                            setDropped(String(value.getString()));
                                            return true;
                                        }}
                                    />
                                }
                            />
                        )}
                    </GtkBox>
                );
            };`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const [clip] = await queryWidgets(client, { by: "text", value: "clip-a.webm" });
                const [bin] = await queryWidgets(client, { by: "text", value: "Bin" });
                const hold = { sourceWidgetId: clip?.id, targetWidgetId: bin?.id, hold: true };
                expect((await callTool(client, "gtkx_drag_and_drop", { targetWidgetId: bin?.id })).isError).toBe(true);
                expect((await callTool(client, "gtkx_drag_and_drop", hold)).isError).toBe(false);
                expect((await callTool(client, "gtkx_drag_and_drop", hold)).isError).toBe(true);
                const [shelf] = await queryWidgets(client, { by: "text", value: "Shelf: nothing" });

                expect(await callTool(client, "gtkx_drag_and_drop", { targetWidgetId: shelf?.id })).toEqual({
                    isError: false,
                    text: "Dragged and dropped",
                });

                expect(await queryWidgets(client, { by: "text", value: "Shelf: clip-a.webm" })).toHaveLength(1);
                expect((await callTool(client, "gtkx_drag_and_drop", hold)).isError).toBe(false);
                expect((await callTool(client, "gtkx_drag_and_drop", { targetWidgetId: bin?.id })).isError).toBe(true);
                expect((await callTool(client, "gtkx_drag_and_drop", hold)).isError).toBe(false);
            });
        });
    });

    it("captures the shown window when MCP takes a screenshot without a window ID while a window is hidden", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");
        linkWorkspaceBindings(project.root);

        project.write(
            "src/index.tsx",
            `import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
            import { GtkLabel, GtkWindow } from "@gtkx/jsx/gtk";
            import { createRoot } from "@gtkx/react";
            import { writeFileSync } from "node:fs";
            import { useEffect } from "react";
            const Ready = () => {
                useEffect(() => writeFileSync(${JSON.stringify(readyPath)}, "ready"), []);
                return null;
            };
            createRoot().render(
                <AdwApplication applicationId="org.gtkx.example">
                    <AdwApplicationWindow title="Main" defaultWidth={300} defaultHeight={120}>
                        <Ready />
                        <GtkLabel label="Main window" />
                    </AdwApplicationWindow>
                    <GtkWindow title="Preferences" visible={false}>
                        <GtkLabel label="Preferences" />
                    </GtkWindow>
                </AdwApplication>
            );`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const result = CallToolResultSchema.parse(
                    await client.callTool({ name: "gtkx_take_screenshot", arguments: {} }),
                );

                expect(result.isError).not.toBe(true);
                expect(result.content).toEqual([expect.objectContaining({ type: "image", mimeType: "image/png" })]);
            });
        });
    });

    it("captures the whole headless display with MCP, beyond the bounds of any window", async () => {
        using project = createProject();
        const readyPath = join(project.root, "ready.txt");

        writeWidgetApp(
            project,
            readyPath,
            `import { GtkLabel } from "@gtkx/jsx/gtk";
            export const Content = () => <GtkLabel label="Small window" />;`,
        );

        await withMcpClient(project.root, async (client) => {
            await withSession("dev", project.root, readyPath, async () => {
                const capture = async (args: Record<string, unknown>) => {
                    const [image] = CallToolResultSchema.parse(
                        await client.callTool({ name: "gtkx_take_screenshot", arguments: args }),
                    ).content;

                    if (image?.type !== "image") {
                        throw new Error("The screenshot returned no image");
                    }

                    const png = Buffer.from(image.data, "base64");

                    return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
                };

                const window = await capture({});
                expect(await capture({ display: true })).toEqual({ width: 640, height: 480 });
                expect(window.width * window.height).toBeLessThan(640 * 480);
            });
        });
    });

    it("registers an application with MCP under the ID it runs with, or the configured ID when it has none", async () => {
        for (const [applicationId, registeredId] of [
            ['"org.gtkx.greeter"', "org.gtkx.greeter"],
            ["null", "org.gtkx.example"],
        ] as const) {
            using project = createProject();
            const readyPath = join(project.root, "ready.txt");
            linkWorkspaceBindings(project.root);

            project.write(
                "src/greeter.tsx",
                `import { GtkApplication, GtkApplicationWindow, GtkLabel } from "@gtkx/jsx/gtk";
                import { createRoot } from "@gtkx/react";
                import { writeFileSync } from "node:fs";
                import { useEffect } from "react";
                const Ready = () => {
                    useEffect(() => writeFileSync(${JSON.stringify(readyPath)}, "ready"), []);
                    return null;
                };
                createRoot().render(
                    <GtkApplication applicationId={${applicationId}}>
                        <GtkApplicationWindow title="Greeter">
                            <Ready />
                            <GtkLabel label="Greeter" />
                        </GtkApplicationWindow>
                    </GtkApplication>
                );`,
            );

            await withMcpClient(project.root, async (client) => {
                await withSession({ name: "dev", args: ["src/greeter.tsx"] }, project.root, readyPath, async () => {
                    const tree = await callTool(client, "gtkx_get_widget_tree", {
                        applicationId: registeredId,
                        maxDepth: 0,
                    });

                    expect(tree.isError).toBe(false);
                    expect(tree.text).toContain("Greeter");
                });
            });
        }
    });
});
