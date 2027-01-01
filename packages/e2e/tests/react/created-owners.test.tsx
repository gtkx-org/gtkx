import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox } from "@gtkx/jsx/gtk";
import { isNativeHandleAlive, type NativeHandle } from "@gtkx/runtime/internal";
import { cleanup, render, type RenderResult, screen, waitFor } from "@gtkx/testing";
import { createRef } from "react";
import { expect, it } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { type CreateOwner, EMPTIED_OWNERS, KEPT_OWNERS } from "../helpers/created-owners.js";
import { PagesList } from "../helpers/model-owners.js";
import { finalizationWitness, gcUntil } from "../helpers/native-utils.js";

type RemovedOwner = { wrapper: WeakRef<object>; witness: NativeHandle };

const renderBox = async (): Promise<{ box: Gtk.Box; rerender: RenderResult["rerender"] }> => {
    const ref = createRef<Gtk.Box>();
    const { rerender } = await render(<GtkBox ref={ref} />);

    if (ref.current === null) {
        throw new Error("The box was not mounted");
    }

    return { box: ref.current, rerender };
};

const showPagesOfRemoved = async (create: CreateOwner): Promise<RemovedOwner> => {
    const { box, rerender } = await renderBox();
    const { owner, model, remove } = create(box);

    await rerender(
        <GtkBox>
            <PagesList model={model} />
        </GtkBox>,
    );

    expect(await screen.findAllByText("Row")).toHaveLength(2);
    remove();

    return { wrapper: new WeakRef(owner), witness: finalizationWitness(owner) };
};

const addStackInParent = (box: Gtk.Box): { pages: Gtk.SelectionModel; parentWitness: NativeHandle } => {
    const parent = new Gtk.Box();
    const stack = new Adw.ViewStack();
    stack.add(new Gtk.Label({ label: "First" }));
    parent.append(stack);
    box.append(parent);

    return { pages: stack.getPages(), parentWitness: finalizationWitness(parent) };
};

const removeFirstChild = (box: Gtk.Box): void => {
    const child = box.getFirstChild();

    if (child !== null) {
        box.remove(child);
    }
};

it.each(Object.entries(KEPT_OWNERS))(
    "a list goes on showing the model of an %s that the application created and removed",
    async (_, create) => {
        const criticals = await collectCriticals(async () => {
            const { wrapper, witness } = await showPagesOfRemoved(create);
            await gcUntil(() => !isNativeHandleAlive(witness), 20);
            expect(wrapper.deref()).toBeUndefined();
            expect(isNativeHandleAlive(witness)).toBe(true);
            expect(await screen.findAllByText("Row")).toHaveLength(2);
            await cleanup();
            await gcUntil(() => !isNativeHandleAlive(witness));
            expect(isNativeHandleAlive(witness)).toBe(false);
        });

        expect(criticals).toEqual([]);
    },
);

it.each(Object.entries(EMPTIED_OWNERS))(
    "a list is emptied when an %s that the application created and removed goes away",
    async (_, create) => {
        const criticals = await collectCriticals(async () => {
            const { witness } = await showPagesOfRemoved(create);
            await gcUntil(() => !isNativeHandleAlive(witness));
            expect(isNativeHandleAlive(witness)).toBe(false);

            await waitFor(() => {
                expect(screen.queryAllByText("Row")).toEqual([]);
            });
        });

        expect(criticals).toEqual([]);
    },
);

it("a list created after garbage collection goes on showing the pages of a removed stack", async () => {
    const { box } = await renderBox();
    const { pages, parentWitness } = addStackInParent(box);
    await gcUntil(() => false, 20);
    box.append(new Gtk.ListView({ model: pages, factory: new Gtk.SignalListItemFactory() }));
    removeFirstChild(box);
    await gcUntil(() => !isNativeHandleAlive(parentWitness));
    expect(isNativeHandleAlive(parentWitness)).toBe(false);
    expect(pages.getNItems()).toBe(1);
});
