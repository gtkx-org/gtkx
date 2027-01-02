/// <reference types="@gtkx/react/env" />
import type * as GtkSource from "@gtkx/gi/gtksource";
import type { ReactElement, Ref } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import { ParamFlags, paramSpecObject } from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow, AdwStyleManager, AdwToggle, AdwToggleGroup } from "@gtkx/jsx/adw";
import { GtkBox, GtkDropDown, GtkLabel, GtkSingleSelection, GtkStringList, GtkSwitch } from "@gtkx/jsx/gtk";
import { GtkSourceCompletion, GtkSourceSpaceDrawer, GtkSourceView } from "@gtkx/jsx/gtksource";
import { createElementComponent, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, render } from "@gtkx/testing";
import { Activity, createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getChildLabels } from "../helpers/child-labels.js";

type SelectionHolder = InstanceType<typeof SelectionHolder>;
type ToolbarHolder = InstanceType<typeof ToolbarHolder>;
type ChoiceHolder = InstanceType<typeof ChoiceHolder>;
type SwitchHolder = InstanceType<typeof SwitchHolder>;
type ViewHolder = InstanceType<typeof ViewHolder>;

const AbandonedRender = (): ReactElement => {
    throw new Error("The render was abandoned");
};

const viewNames = (views: Adw.ToggleGroup | undefined): (string | undefined)[] =>
    Array.from({ length: views?.getNToggles() ?? 0 }, (_, index) => views?.getToggle(index)?.getName());

class SelectionHolderBase extends Gtk.Widget {
    readonly #selection = new Gtk.SingleSelection();

    get selection(): Gtk.SingleSelection {
        return this.#selection;
    }
}

const SelectionHolder = registerClass(SelectionHolderBase, {
    typeName: "GtkxSelectionHolder",
    properties: {
        selection: paramSpecObject("selection", null, null, Gtk.SingleSelection, ParamFlags.READABLE),
    },
});

const SelectionHolderElement = createElementComponent<{
    ref?: Ref<SelectionHolder | null>;
    selection?: ReactElement;
}>("GtkxSelectionHolder", SelectionHolder);

class ToolbarHolderBase extends Gtk.Widget {
    readonly #toolbar = new Gtk.Box();

    get toolbar(): Gtk.Box {
        return this.#toolbar;
    }
}

const ToolbarHolder = registerClass(ToolbarHolderBase, {
    typeName: "GtkxToolbarHolder",
    properties: {
        toolbar: paramSpecObject("toolbar", null, null, Gtk.Box, ParamFlags.READABLE),
    },
});

const ToolbarHolderElement = createElementComponent<{
    ref?: Ref<ToolbarHolder | null>;
    toolbar?: ReactElement;
}>("GtkxToolbarHolder", ToolbarHolder);

class ChoiceHolderBase extends Gtk.Widget {
    readonly #choice = Gtk.DropDown.newFromStrings(["One", "Two"]);

    get choice(): Gtk.DropDown {
        return this.#choice;
    }
}

const ChoiceHolder = registerClass(ChoiceHolderBase, {
    typeName: "GtkxChoiceHolder",
    properties: {
        choice: paramSpecObject("choice", null, null, Gtk.DropDown, ParamFlags.READABLE),
    },
});

const ChoiceHolderElement = createElementComponent<{
    ref?: Ref<ChoiceHolder | null>;
    choice?: ReactElement;
}>("GtkxChoiceHolder", ChoiceHolder);

class SwitchHolderBase extends Gtk.Widget {
    readonly #toggle = new Gtk.Switch();

    get toggle(): Gtk.Switch {
        return this.#toggle;
    }
}

const SwitchHolder = registerClass(SwitchHolderBase, {
    typeName: "GtkxSwitchHolder",
    properties: {
        toggle: paramSpecObject("toggle", null, null, Gtk.Switch, ParamFlags.READABLE),
    },
});

const SwitchHolderElement = createElementComponent<{
    ref?: Ref<SwitchHolder | null>;
    toggle?: ReactElement;
}>("GtkxSwitchHolder", SwitchHolder);

class ViewHolderBase extends Gtk.Widget {
    readonly #views = new Adw.ToggleGroup();

    get views(): Adw.ToggleGroup {
        return this.#views;
    }
}

const ViewHolder = registerClass(ViewHolderBase, {
    typeName: "GtkxViewHolder",
    properties: {
        views: paramSpecObject("views", null, null, Adw.ToggleGroup, ParamFlags.READABLE),
    },
});

const ViewHolderElement = createElementComponent<{
    ref?: Ref<ViewHolder | null>;
    views?: ReactElement;
}>("GtkxViewHolder", ViewHolder);

describe("parent-owned objects", () => {
    it("configures the object its parent owns instead of creating one", async () => {
        const view = createRef<GtkSource.View>();
        const completion = createRef<GtkSource.Completion>();

        const app = (pageSize: number) => (
            <GtkSourceView
                ref={view}
                completion={<GtkSourceCompletion ref={completion} pageSize={pageSize} showIcons={false} />}
            />
        );

        const { rerender } = await render(app(3));
        const owned = view.current?.getCompletion();
        expect(completion.current).toBe(owned);
        expect(owned?.getPageSize()).toBe(3);
        expect(owned).toHaveObjectProperty("showIcons", false);
        await rerender(app(8));
        expect(view.current?.getCompletion()).toBe(owned);
        expect(owned?.getPageSize()).toBe(8);
    });

    it("configures the object once an Activity reveals an element React committed while hidden", async () => {
        const view = createRef<GtkSource.View>();

        const app = (mode: "hidden" | "visible") => (
            <Activity mode={mode}>
                <GtkSourceView ref={view} completion={<GtkSourceCompletion pageSize={3} />} />
            </Activity>
        );

        const { rerender } = await render(app("hidden"));
        await rerender(app("visible"));
        expect(view.current?.getCompletion().getPageSize()).toBe(3);
    });

    it("restores the default of a prop the element stops passing", async () => {
        const view = createRef<GtkSource.View>();

        const { rerender } = await render(
            <GtkSourceView ref={view} completion={<GtkSourceCompletion pageSize={3} />} />,
        );

        await rerender(<GtkSourceView ref={view} completion={<GtkSourceCompletion />} />);
        expect(view.current?.getCompletion().getPageSize()).toBe(5);
    });

    it("replaces handlers on rerender and disconnects them when the element is removed", async () => {
        const view = createRef<GtkSource.View>();
        const completion = createRef<GtkSource.Completion>();
        const first = vi.fn();
        const second = vi.fn();

        const app = (onNotifyPageSize: (pageSize: number) => void) => (
            <GtkSourceView
                ref={view}
                completion={<GtkSourceCompletion ref={completion} pageSize={3} onNotifyPageSize={onNotifyPageSize} />}
            />
        );

        const { rerender } = await render(app(first));
        const owned = view.current?.getCompletion();
        await act(() => owned?.setPageSize(4));
        expect(first).toHaveBeenLastCalledWith(4, owned);
        await rerender(app(second));
        await act(() => owned?.setPageSize(6));
        expect(second).toHaveBeenLastCalledWith(6, owned);
        expect(first).toHaveBeenCalledOnce();
        await rerender(<GtkSourceView ref={view} />);
        expect(completion.current).toBeNull();
        expect(view.current?.getCompletion()).toBe(owned);
        expect(owned?.getPageSize()).toBe(6);
        await act(() => owned?.setPageSize(7));
        expect(second).toHaveBeenCalledOnce();
    });

    it("disconnects handlers without touching the object when the parent unmounts", async () => {
        const view = createRef<GtkSource.View>();
        const onNotifyPageSize = vi.fn();

        const { unmount } = await render(
            <GtkSourceView
                ref={view}
                completion={<GtkSourceCompletion pageSize={3} onNotifyPageSize={onNotifyPageSize} />}
            />,
        );

        const owned = view.current?.getCompletion();
        await unmount();
        expect(owned?.getPageSize()).toBe(3);
        owned?.setPageSize(4);
        expect(onNotifyPageSize).not.toHaveBeenCalled();
    });

    it("adopts the same object again when the element's key changes", async () => {
        const view = createRef<GtkSource.View>();
        const completion = createRef<GtkSource.Completion>();

        const app = (key: string, pageSize: number) => (
            <GtkSourceView
                ref={view}
                completion={<GtkSourceCompletion key={key} ref={completion} pageSize={pageSize} />}
            />
        );

        const { rerender } = await render(app("first", 3));
        const owned = view.current?.getCompletion();
        await rerender(app("second", 9));
        expect(completion.current).toBe(owned);
        expect(owned?.getPageSize()).toBe(9);
    });

    it("removes the objects JSX created for an element's props and keeps its values", async () => {
        const holder = createRef<SelectionHolder>();
        const list = createRef<Gtk.StringList>();

        const { rerender } = await render(
            <SelectionHolderElement
                ref={holder}
                selection={
                    <GtkSingleSelection autoselect={false} model={<GtkStringList ref={list} strings={["One"]} />} />
                }
            />,
        );

        const owned = holder.current?.selection;
        expect(owned?.getModel()).toBe(list.current);
        expect(owned?.getAutoselect()).toBe(false);
        await rerender(<SelectionHolderElement ref={holder} />);
        expect(holder.current?.selection).toBe(owned);
        expect(owned?.getModel()).toBeNull();
        expect(owned?.getAutoselect()).toBe(false);
    });

    it("keeps the model of a list widget whose parent stays when the element is removed", async () => {
        const holder = createRef<ChoiceHolder>();
        const { rerender } = await render(<ChoiceHolderElement ref={holder} choice={<GtkDropDown enableSearch />} />);
        const model = holder.current?.choice.getModel();
        expect(model?.getNItems()).toBe(2);
        await rerender(<ChoiceHolderElement ref={holder} />);
        expect(holder.current?.choice.getModel()).toBe(model);
    });

    it("starts at its default values and keeps the user's changes when the element renders again", async () => {
        const choice = createRef<Gtk.DropDown>();
        const toggle = createRef<Gtk.Switch>();

        const app = () => (
            <GtkBox>
                <ChoiceHolderElement choice={<GtkDropDown ref={choice} defaultSelected={1} />} />
                <SwitchHolderElement toggle={<GtkSwitch ref={toggle} defaultActive />} />
            </GtkBox>
        );

        const { rerender } = await render(app());
        expect(choice.current?.getSelected()).toBe(1);
        expect(toggle.current?.getActive()).toBe(true);

        await act(() => {
            choice.current?.setSelected(0);
            toggle.current?.setActive(false);
        });

        await rerender(app());
        expect(choice.current?.getSelected()).toBe(0);
        expect(toggle.current?.getActive()).toBe(false);
    });

    it("follows a value its handler renders", async () => {
        const choice = createRef<Gtk.DropDown>();

        const Choice = () => {
            const [selected, setSelected] = useState(1);

            return (
                <ChoiceHolderElement
                    choice={<GtkDropDown ref={choice} selected={selected} onNotifySelected={setSelected} />}
                />
            );
        };

        await render(<Choice />);
        expect(choice.current?.getSelected()).toBe(1);
        await act(() => choice.current?.setSelected(0));
        expect(choice.current?.getSelected()).toBe(0);
    });

    it.runIf(future.v3ControlledRestore)(
        "returns to the value it renders when its handler ignores a change",
        async () => {
            const choice = createRef<Gtk.DropDown>();
            const select = vi.fn();

            const app = (selected: number) => (
                <ChoiceHolderElement
                    choice={
                        <GtkDropDown ref={choice} selected={selected} onNotifySelected={(value) => select(value)} />
                    }
                />
            );

            const { rerender } = await render(app(1));
            await act(() => choice.current?.setSelected(0));
            expect(select).toHaveBeenCalledWith(0);
            expect(choice.current?.getSelected()).toBe(1);
            await rerender(app(0));
            expect(choice.current?.getSelected()).toBe(0);
        },
    );

    it("places the children of the element in the object and removes them with the element", async () => {
        const holder = createRef<ToolbarHolder>();

        const app = (names: string[]) => (
            <ToolbarHolderElement
                ref={holder}
                toolbar={
                    <GtkBox>
                        {names.map((name) => (
                            <GtkLabel key={name} label={name} />
                        ))}
                    </GtkBox>
                }
            />
        );

        const { rerender } = await render(app(["Cut", "Copy"]));
        const toolbar = holder.current?.toolbar;
        expect(getChildLabels(toolbar)).toEqual(["Cut", "Copy"]);
        await rerender(app(["Paste", "Copy"]));
        expect(getChildLabels(toolbar)).toEqual(["Paste", "Copy"]);
        await rerender(<ToolbarHolderElement ref={holder} />);
        expect(holder.current?.toolbar).toBe(toolbar);
        expect(getChildLabels(toolbar)).toEqual([]);
    });

    it("places a child beside one that an Activity hides", async () => {
        const holder = createRef<ViewHolder>();

        const app = (mode: "hidden" | "visible", hasDay: boolean) => (
            <ViewHolderElement
                ref={holder}
                views={
                    <AdwToggleGroup>
                        {hasDay && <AdwToggle name="day" label="Day" />}
                        <Activity mode={mode}>
                            <AdwToggle name="week" label="Week" />
                        </Activity>
                        <AdwToggle name="month" label="Month" />
                    </AdwToggleGroup>
                }
            />
        );

        const { rerender } = await render(app("hidden", false));
        await rerender(app("hidden", true));
        expect(viewNames(holder.current?.views)).toEqual(["day", "month"]);
        await rerender(app("visible", true));
        expect(viewNames(holder.current?.views)).toEqual(["day", "week", "month"]);
    });

    it("rejects a child the object cannot hold", async () => {
        await expect(
            render(
                <ToolbarHolderElement
                    toolbar={
                        <GtkBox>
                            <GtkStringList />
                        </GtkBox>
                    }
                />,
            ),
        ).rejects.toThrow();
    });

    it("rejects text the object cannot hold", async () => {
        await expect(render(<ToolbarHolderElement toolbar={<GtkBox>Cut</GtkBox>} />)).rejects.toThrow();
    });

    it("rejects an element of a class the parent does not hold there", async () => {
        await expect(render(<GtkSourceView completion={<GtkSourceSpaceDrawer />} />)).rejects.toThrow();
    });

    describe("AdwApplication styleManager", () => {
        afterEach(() => {
            Adw.StyleManager.getDefault().setColorScheme(Adw.ColorScheme.DEFAULT);
        });

        it("sets the color scheme through the application's style manager", async () => {
            const styleManager = createRef<Adw.StyleManager>();

            const app = (colorScheme: Adw.ColorScheme) => (
                <AdwApplication
                    flags={Gio.ApplicationFlags.NON_UNIQUE}
                    styleManager={<AdwStyleManager ref={styleManager} colorScheme={colorScheme} />}
                >
                    <AdwApplicationWindow />
                </AdwApplication>
            );

            const { rerender } = await render(app(Adw.ColorScheme.FORCE_DARK), { container: rootElement });
            expect(styleManager.current).toBe(Adw.StyleManager.getDefault());
            expect(styleManager.current?.getDark()).toBe(true);
            await rerender(app(Adw.ColorScheme.FORCE_LIGHT));
            expect(styleManager.current?.getColorScheme()).toBe(Adw.ColorScheme.FORCE_LIGHT);
            expect(styleManager.current?.getDark()).toBe(false);
        });

        it("leaves the style manager untouched when React abandons the render", async () => {
            const onNotifyColorScheme = vi.fn();

            await expect(
                render(
                    <>
                        <AdwApplication
                            flags={Gio.ApplicationFlags.NON_UNIQUE}
                            styleManager={
                                <AdwStyleManager
                                    colorScheme={Adw.ColorScheme.FORCE_DARK}
                                    onNotifyColorScheme={onNotifyColorScheme}
                                />
                            }
                        />
                        <AbandonedRender />
                    </>,
                    { container: rootElement },
                ),
            ).rejects.toThrow();

            const styleManager = Adw.StyleManager.getDefault();
            expect(styleManager.getColorScheme()).toBe(Adw.ColorScheme.DEFAULT);
            styleManager.setColorScheme(Adw.ColorScheme.PREFER_DARK);
            expect(onNotifyColorScheme).not.toHaveBeenCalled();
        });

        it("rejects a construct-only prop, which the existing object can no longer take", async () => {
            await expect(
                render(
                    <AdwApplication
                        flags={Gio.ApplicationFlags.NON_UNIQUE}
                        styleManager={<AdwStyleManager display={Gdk.Display.getDefault()} />}
                    />,
                    { container: rootElement },
                ),
            ).rejects.toThrow();
        });
    });
});
