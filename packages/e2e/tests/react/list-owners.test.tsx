import type * as Adw from "@gtkx/gi/adw";
import type { ComponentType, ReactElement, ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwComboRow } from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkDropDown,
    GtkGridView,
    GtkLabel,
    GtkListBox,
    GtkListView,
    GtkSignalListItemFactory,
} from "@gtkx/jsx/gtk";
import { render, screen, waitFor } from "@gtkx/testing";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createRef } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { CREATED_OWNERS } from "../helpers/created-owners.js";
import { ItemFactory } from "../helpers/list-view-render.js";
import { MODEL_OWNERS, type ModelOwnerProps } from "../helpers/model-owners.js";
import { gcUntil } from "../helpers/native-utils.js";

type ListWidget = Gtk.ListView | Gtk.GridView | Gtk.ColumnView | Gtk.DropDown | Adw.ComboRow;

type ListProps = {
    ref?: (widget: ListWidget | null) => void;
    model: Gtk.SelectionModel;
    factory: ReactElement;
    onNotify?: () => void;
};

type ListCase = { name: string; element: (props: ListProps) => ReactNode };

const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CLI = fileURLToPath(new URL("../../../cli/bin/gtkx.js", import.meta.url));
const QUIT_FIXTURE = "tests/fixtures/list-owner-quit.tsx";
const QUIT_OUTPUT = "out-tsc/list-owner-quit";
const CREATED_QUIT_FIXTURE = "tests/fixtures/created-owner-quit.tsx";
const CREATED_QUIT_OUTPUT = "out-tsc/created-owner-quit";
const run = promisify(execFile);

const LIST_CASES: ListCase[] = [
    {
        name: "GtkListView",
        element: ({ ref, model, factory, onNotify }) => (
            <GtkListView ref={ref} model={model} factory={factory} onNotifyModel={onNotify} />
        ),
    },
    {
        name: "GtkGridView",
        element: ({ ref, model, factory, onNotify }) => (
            <GtkGridView ref={ref} model={model} factory={factory} onNotifyModel={onNotify} />
        ),
    },
    {
        name: "GtkColumnView",
        element: ({ ref, model, factory, onNotify }) => (
            <GtkColumnView ref={ref} model={model} onNotifyModel={onNotify}>
                <GtkColumnViewColumn title="Name" factory={factory} />
            </GtkColumnView>
        ),
    },
    {
        name: "GtkDropDown",
        element: ({ ref, model, factory, onNotify }) => (
            <GtkDropDown
                ref={ref}
                model={model}
                factory={factory}
                onNotifyModel={onNotify}
                onNotifySelected={onNotify}
            />
        ),
    },
    {
        name: "AdwComboRow",
        element: ({ ref, model, factory, onNotify }) => (
            <GtkListBox>
                <AdwComboRow
                    ref={ref}
                    model={model}
                    factory={factory}
                    onNotifyModel={onNotify}
                    onNotifySelected={onNotify}
                />
            </GtkListBox>
        ),
    },
];

const requireWidget = <T extends Gtk.Widget>(widget: T | null): T => {
    if (widget === null) {
        throw new Error("The widget was not mounted");
    }

    return widget;
};

async function unmountListedOwner(Owner: ComponentType<ModelOwnerProps>): Promise<WeakRef<Gtk.Widget>[]> {
    const list = createRef<Gtk.ListView>();
    const owner = createRef<Gtk.Widget>();

    const { rerender } = await render(
        <GtkBox>
            <Owner listRef={list} ownerRef={owner} />
        </GtkBox>,
    );

    await screen.findAllByText("Row");
    const widgets = [requireWidget(owner.current), requireWidget(list.current)];
    const shownList = requireWidget(list.current);
    expect(shownList.getModel()?.getNItems()).toBeGreaterThan(0);
    await rerender(<GtkLabel>Unmounted</GtkLabel>);
    expect(shownList.getModel()).toBeNull();

    return widgets.map((widget) => new WeakRef(widget));
}

describe("list widgets", () => {
    it.each(LIST_CASES)("takes the model from a removed $name without calling its handlers", async ({ element }) => {
        const strings = Gtk.StringList.new(["One", "Two"]);
        const model = Gtk.SingleSelection.new(strings);
        model.setSelected(1);
        const widgets: (ListWidget | null)[] = [];
        const onNotify = vi.fn();

        const { rerender } = await render(
            <GtkBox>
                {element({
                    ref: (widget) => widgets.push(widget),
                    model,
                    factory: <ItemFactory renderItem={() => <GtkLabel>Row</GtkLabel>} />,
                    onNotify,
                })}
            </GtkBox>,
        );

        const widget = requireWidget(widgets[0] ?? null);
        expect(widget.getModel()).toBe(model);
        onNotify.mockClear();
        await rerender(<GtkBox />);
        expect(widget.getModel()).toBeNull();
        expect(onNotify).not.toHaveBeenCalled();
        expect(model.getNItems()).toBe(2);
        expect(model.getSelected()).toBe(1);
    });

    it.each(LIST_CASES)("unbinds and tears down the rows of a removed $name", async ({ element }) => {
        const rows = { onSetup: vi.fn(), onBind: vi.fn(), onUnbind: vi.fn(), onTeardown: vi.fn() };
        const model = Gtk.SingleSelection.new(Gtk.StringList.new(["One", "Two"]));

        const { rerender } = await render(
            <GtkBox>{element({ model, factory: <GtkSignalListItemFactory {...rows} /> })}</GtkBox>,
        );

        await waitFor(() => {
            expect(rows.onBind).toHaveBeenCalled();
        });

        await rerender(<GtkBox />);
        expect(rows.onUnbind).toHaveBeenCalledTimes(rows.onBind.mock.calls.length);
        expect(rows.onTeardown).toHaveBeenCalledTimes(rows.onSetup.mock.calls.length);
    });

    it.each(Object.entries(MODEL_OWNERS))(
        "releases %s and the lists of its model unmounted with it",
        async (_, Owner) => {
            const criticals = await collectCriticals(async () => {
                const released = await unmountListedOwner(Owner);
                await gcUntil(() => released.every((widget) => widget.deref() === undefined));
                expect(released.map((widget) => widget.deref())).toEqual([undefined, undefined]);
            });

            expect(criticals).toEqual([]);
        },
    );
});

describe("an application whose lists show the model of a widget beside them", () => {
    beforeAll(async () => {
        await run(process.execPath, [CLI, "build", QUIT_FIXTURE, "--out", QUIT_OUTPUT], { cwd: PACKAGE_ROOT });
    }, 120_000);

    it.concurrent.each(Object.keys(MODEL_OWNERS))(
        "exits with status 0 beside %s",
        { timeout: 60_000 },
        async (name) => {
            const { stdout, stderr } = await run(process.execPath, [`${QUIT_OUTPUT}/bundle.mjs`], {
                cwd: PACKAGE_ROOT,
                env: { ...process.env, MODEL_OWNER: name },
            });

            expect(stdout).toBe("rows shown\nexit 0\n");
            expect(stderr).not.toContain("CRITICAL");
        },
    );
});

describe("an application that creates a list and the widget whose model it shows", () => {
    beforeAll(async () => {
        await run(process.execPath, [CLI, "build", CREATED_QUIT_FIXTURE, "--out", CREATED_QUIT_OUTPUT], {
            cwd: PACKAGE_ROOT,
        });
    }, 120_000);

    describe.each(["owner", "parent"])("and removes the %s", (removed) => {
        it.concurrent.each(Object.keys(CREATED_OWNERS))(
            "exits with status 0 with an %s",
            { timeout: 60_000 },
            async (name) => {
                const { stdout, stderr } = await run(process.execPath, [`${CREATED_QUIT_OUTPUT}/bundle.mjs`], {
                    cwd: PACKAGE_ROOT,
                    env: { ...process.env, MODEL_OWNER: name, REMOVED: removed },
                });

                expect(stdout).toBe("rows shown\nexit 0\n");
                expect(stderr).not.toContain("CRITICAL");
            },
        );
    });
});
