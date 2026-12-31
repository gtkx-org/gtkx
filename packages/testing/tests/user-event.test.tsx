/// <reference types="@gtkx/react/env" />
import type { ComponentProps, ReactElement, ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwActionRow,
    AdwApplication,
    AdwApplicationWindow,
    AdwDialog,
    AdwEntryRow,
    AdwHeaderBar,
    AdwSidebar,
    AdwSidebarItem,
    AdwSidebarSection,
    AdwTabBar,
    AdwTabOverview,
    AdwTabPage,
    AdwTabView,
    AdwWindowTitle,
} from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction } from "@gtkx/jsx/gio";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkCallbackAction,
    GtkCheckButton,
    GtkDragSource,
    GtkDrawingArea,
    GtkDropDown,
    GtkDropTarget,
    GtkDropTargetAsync,
    GtkEditableLabel,
    GtkEntry,
    GtkEventControllerKey,
    GtkEventControllerMotion,
    GtkExpander,
    GtkFixed,
    GtkFixedLayoutChild,
    GtkFlowBox,
    GtkFlowBoxChild,
    GtkGestureClick,
    GtkGestureDrag,
    GtkGestureLongPress,
    GtkGestureRotate,
    GtkGestureStylus,
    GtkGestureSwipe,
    GtkGestureZoom,
    GtkGridView,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkListView,
    GtkMenuButton,
    GtkMultiSelection,
    GtkPasswordEntry,
    GtkPopover,
    GtkPopoverBin,
    GtkPopoverMenuBar,
    GtkScrolledWindow,
    GtkSearchEntry,
    GtkShortcut,
    GtkShortcutController,
    GtkShortcutTrigger,
    GtkSignalListItemFactory,
    GtkSingleSelection,
    GtkSpinButton,
    GtkStringList,
    GtkSwitch,
    GtkTextBuffer,
    GtkTextTag,
    GtkTextView,
    GtkToggleButton,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import {
    type BoundQueries,
    cleanup,
    type PointerInput,
    queryAllControllers,
    render,
    screen,
    userEvent,
    waitFor,
    within,
} from "@gtkx/testing";
import { setTimeout as delay } from "node:timers/promises";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { collectCriticals } from "./criticals.js";
import {
    callCounter,
    type CallCounter,
    renderClickButton,
    renderDragAndDropPair,
    renderGesturedLabel,
    renderShortcutHost,
    returningCallCounter,
    type ShortcutHostOptions,
    spinButtonPart,
} from "./event-render-setup.js";
import { bufferText } from "./text-buffer-helpers.js";
import { withHostWindow } from "./widget-fixtures.js";

type KeyProbeOptions = {
    ancestorPhase?: Gtk.PropagationPhase;
    ancestorResult?: boolean;
    fieldPhase?: Gtk.PropagationPhase;
};

type KeyPressHandler = NonNullable<ComponentProps<typeof GtkEventControllerKey>["onKeyPressed"]>;
type KeyPress = Parameters<KeyPressHandler>;

type KeyProbe = {
    ancestorPresses: KeyPress[];
    fieldPresses: KeyPress[];
};

type DropCapture<T> = {
    onDrop: (value: GObject.Value, x: number, y: number) => boolean;
    calls: [T, number, number][];
};

type PressCase = { name: string; child: ReactNode; find: () => Gtk.Widget; dragged: string[]; held: string[] };

const WAYLAND_SUBPIXEL = 1 / 256;
const MENU_ITEM_HOVER_DELAY = 80;
const stoppingKeyController = <GtkEventControllerKey onKeyPressed={() => Gdk.EVENT_STOP} />;

const POINTER_CLICKS = [
    ["click", (widget: Gtk.Widget) => userEvent.click(widget)],
    ["pointer", (widget: Gtk.Widget) => userEvent.pointer(widget, "[MouseLeft]")],
] as const;

const approximately = (...values: unknown[]): unknown[] =>
    values.map((value): unknown => (typeof value === "number" ? expect.closeTo(value) : value));

const withinSubpixel = (...values: unknown[]): unknown[] =>
    values.map((value): unknown =>
        typeof value === "number" ? expect.closeTo(value, -Math.log10(WAYLAND_SUBPIXEL)) : value,
    );

const editableText = (entry: Gtk.Widget): string => {
    if (!(entry instanceof Gtk.Editable)) {
        throw new TypeError("Element is not editable");
    }

    return entry.getText();
};

const setupStringRow = (item: GObject.Object): void => {
    if (item instanceof Gtk.ListItem) {
        item.setChild(new Gtk.Label());
    }
};

const setupClaimingRow = (item: GObject.Object): void => {
    if (item instanceof Gtk.ListItem) {
        const label = new Gtk.Label();
        const gesture = new Gtk.GestureClick();

        gesture.on("pressed", () => {
            gesture.setState(Gtk.EventSequenceState.CLAIMED);
        });

        label.addController(gesture);
        item.setChild(label);
    }
};

const setupDraggableRow = (item: GObject.Object): void => {
    if (item instanceof Gtk.ListItem) {
        const label = new Gtk.Label();
        const source = new Gtk.DragSource();
        source.connect("prepare", () => Gdk.ContentProvider.newForValue(label.getLabel()));
        label.addController(source);
        item.setChild(label);
    }
};

const bindStringRow = (item: GObject.Object): void => {
    const label = item instanceof Gtk.ListItem ? item.getChild() : null;
    const value = item instanceof Gtk.ListItem ? item.getItem() : null;

    if (label instanceof Gtk.Label && value instanceof Gtk.StringObject) {
        label.setLabel(value.getString() ?? "");
    }
};

const pointerTargetAt = (widget: Gtk.Widget): Gtk.Widget => {
    let target = widget;

    for (let current: Gtk.Widget | null = widget; current !== null; current = current.getParent()) {
        target = current.getCanTarget() ? target : (current.getParent() ?? target);
    }

    return target;
};

const renderScoped = async (element: ReactNode): Promise<BoundQueries> => {
    const { container } = await render(element);

    return within(container);
};

const renderMenuApp = async (log: string[], renderMenu: (menu: ReactElement) => ReactNode): Promise<void> => {
    const menu = (
        <GMenu
            items={[
                {
                    section: [
                        { label: "Archive", action: "win.archive" },
                        { label: "Rename", action: "win.rename" },
                    ],
                },
            ]}
        />
    );

    await render(
        <AdwApplication>
            <AdwApplicationWindow
                actions={["archive", "rename"].map((name) => (
                    <GSimpleAction key={name} name={name} onActivate={() => log.push(name)} />
                ))}
            >
                {renderMenu(menu)}
            </AdwApplicationWindow>
        </AdwApplication>,
        { container: rootElement },
    );
};

const renderColumn = (children: ReactNode): Promise<BoundQueries> =>
    renderScoped(<GtkBox orientation={Gtk.Orientation.VERTICAL}>{children}</GtkBox>);

const renderTextBox = async (text?: string): Promise<Gtk.Entry> => {
    const { findByRole } = await renderScoped(<GtkEntry text={text} />);

    return findByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.Entry });
};

const renderTextView = async (): Promise<Gtk.TextView> => {
    const { findByRole } = await renderScoped(<GtkTextView />);

    return findByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.TextView });
};

const typeOverTextViewSelection = async (text: string, length: number): Promise<Gtk.TextView> => {
    const view = await renderTextView();
    await userEvent.type(view, text);
    const buffer = view.getBuffer();
    buffer.selectRange(buffer.getIterAtOffset(0), buffer.getIterAtOffset(length));
    await userEvent.type(view, "Z");

    return view;
};

const renderUnfocusedEntry = async (name: string, text: string): Promise<Gtk.Entry> => {
    const { findByName } = await renderColumn(
        <>
            <GtkButton label="Focused first" />
            <GtkEntry text={text} name={name} />
        </>,
    );

    return findByName(name, { as: Gtk.Entry });
};

const renderDropDown = async (options: string[]): Promise<Gtk.Widget> => {
    const { findByRole } = await renderScoped(<GtkDropDown model={Gtk.StringList.new(options)} />);

    return findByRole(Gtk.AccessibleRole.COMBO_BOX);
};

const actOnPlainButton = async (action: (button: Gtk.Widget) => Promise<unknown>): Promise<unknown> => {
    const { findByRole } = await renderScoped(<GtkButton label="Test" />);

    return action(await findByRole(Gtk.AccessibleRole.BUTTON, { name: "Test" }));
};

const renderTwoItemListBox = async (selectionMode?: Gtk.SelectionMode): Promise<Gtk.Widget> => {
    const { findByRole } = await renderScoped(
        <GtkListBox selectionMode={selectionMode}>
            <GtkListBoxRow>
                <GtkLabel>Item 1</GtkLabel>
            </GtkListBoxRow>
            <GtkListBoxRow>
                <GtkLabel>Item 2</GtkLabel>
            </GtkListBoxRow>
        </GtkListBox>,
    );

    return findByRole(Gtk.AccessibleRole.LIST);
};

const renderKeyControllerTree = async (
    ancestorController: ReactNode,
    fieldController?: ReactNode,
): Promise<Gtk.Widget> => {
    const { findByName } = await renderScoped(
        <GtkBox name="ancestor" controllers={ancestorController}>
            <GtkEntry name="field" controllers={fieldController} />
        </GtkBox>,
    );

    return findByName("field");
};

const recordPress = (order: string[], label: string) => (): boolean => {
    order.push(label);

    return Gdk.EVENT_PROPAGATE;
};

const recordingKeyController = (order: string[], label: string, phase?: Gtk.PropagationPhase): ReactNode => (
    <GtkEventControllerKey propagationPhase={phase} onKeyPressed={recordPress(order, label)} />
);

const attachRecordingKeyController = (
    widget: Gtk.Widget,
    order: string[],
    label: string,
    phase?: Gtk.PropagationPhase,
): void => {
    const controller = new Gtk.EventControllerKey();

    if (phase !== undefined) {
        controller.setPropagationPhase(phase);
    }

    controller.on("key-pressed", recordPress(order, label));
    widget.addController(controller);
};

const getDelegate = (widget: Gtk.Widget): Gtk.Widget => {
    const delegate = widget instanceof Gtk.Editable ? widget.getDelegate() : null;

    if (delegate === null) {
        throw new TypeError("Widget has no editable delegate");
    }

    return delegate;
};

const keyPressOrder = async (ancestorPhase?: Gtk.PropagationPhase): Promise<string[]> => {
    const order: string[] = [];

    const field = await renderKeyControllerTree(
        recordingKeyController(order, "ancestor", ancestorPhase),
        recordingKeyController(order, "target"),
    );

    await userEvent.keyboard(field, "{Escape}");

    return order;
};

const delegateKeyPressOrder = async (phase?: Gtk.PropagationPhase): Promise<string[]> => {
    const order: string[] = [];

    const field = await renderKeyControllerTree(
        recordingKeyController(order, "ancestor", phase),
        recordingKeyController(order, "field", phase),
    );

    attachRecordingKeyController(getDelegate(field), order, "delegate", phase);
    await userEvent.keyboard(field, "{Escape}");

    return order;
};

const pressShortcutFromField = async (options: Omit<ShortcutHostOptions, "trigger">): Promise<CallCounter> => {
    const { findByName, activations } = await renderShortcutHost({
        trigger: <GtkShortcutTrigger accelerator="F5" />,
        ...options,
    });

    await userEvent.keyboard(await findByName("field"), "{F5}");

    return activations;
};

const pressShortcutOverStoppingField = (phase: Gtk.PropagationPhase): Promise<CallCounter> =>
    pressShortcutFromField({ phase, children: <GtkEntry name="field" controllers={stoppingKeyController} /> });

const pressKeyOnProbe = async (input: string, options: KeyProbeOptions = {}): Promise<KeyProbe> => {
    const ancestorPresses: KeyPress[] = [];
    const fieldPresses: KeyPress[] = [];

    const handleAncestorPressed: KeyPressHandler = (...args) => {
        ancestorPresses.push(args);

        return options.ancestorResult ?? Gdk.EVENT_PROPAGATE;
    };

    const handleFieldPressed: KeyPressHandler = (...args) => {
        fieldPresses.push(args);

        return Gdk.EVENT_PROPAGATE;
    };

    const field = await renderKeyControllerTree(
        <GtkEventControllerKey propagationPhase={options.ancestorPhase} onKeyPressed={handleAncestorPressed} />,
        <GtkEventControllerKey propagationPhase={options.fieldPhase} onKeyPressed={handleFieldPressed} />,
    );

    await userEvent.keyboard(field, input);

    return { ancestorPresses, fieldPresses };
};

const renderSelectedEntryPair = async (text: string): Promise<{ source: Gtk.Editable; dest: Gtk.Widget }> => {
    const { findByName } = await renderColumn(
        <>
            <GtkEntry text={text} name="source" />
            <GtkEntry name="dest" />
        </>,
    );

    const source = await findByName("source", { as: Gtk.Entry });
    const dest = await findByName("dest");
    source.selectRegion(0, -1);

    return { source, dest };
};

const record = (events: string[]) => ({
    onDragBegin: () => {
        events.push("begin");
    },
    onDragUpdate: () => {
        events.push("update");
    },
    onDragEnd: () => {
        events.push("end");
    },
});

const renderDropZone = async (
    name: string,
    gtype: GObject.Type,
    onDrop: ComponentProps<typeof GtkDropTarget>["onDrop"],
): Promise<Gtk.Widget> => {
    const { findByName } = await renderScoped(
        <GtkLabel
            name={name}
            controllers={<GtkDropTarget types={[gtype]} actions={Gdk.DragAction.COPY} onDrop={onDrop} />}
        >
            Drop here
        </GtkLabel>,
    );

    return findByName(name);
};

const scrolledRows = (onDrop: ComponentProps<typeof GtkDropTarget>["onDrop"]): ReactNode => (
    <GtkScrolledWindow heightRequest={60}>
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkLabel heightRequest={50}>Visible row</GtkLabel>
            <GtkLabel
                name="hidden-row"
                heightRequest={50}
                controllers={
                    <GtkDropTarget types={[GObject.TYPE_STRING]} actions={Gdk.DragAction.COPY} onDrop={onDrop} />
                }
            >
                Hidden row
            </GtkLabel>
        </GtkBox>
    </GtkScrolledWindow>
);

const dropHandler = <T,>(read: (value: GObject.Value) => T): DropCapture<T> => {
    const calls: [T, number, number][] = [];

    return {
        calls,
        onDrop: (value, x, y) => {
            calls.push([read(value), x, y]);

            return true;
        },
    };
};

const fileListValue = (path: string): GObject.Value => {
    const value = new GObject.Value();
    value.init(Gdk.FileList);
    value.setBoxed(Gdk.FileList.newFromArray([Gio.File.newForPath(path)]));

    return value;
};

const textureValue = (): GObject.Value => {
    const value = new GObject.Value();
    value.init(Gdk.Texture);
    value.setObject(Gdk.MemoryTexture.new(4, 4, Gdk.MemoryFormat.R8G8B8A8, GLib.Bytes.new(new Uint8Array(64)), 16));

    return value;
};

const describeDropped = (value: GObject.Value): string => {
    if (GObject.typeCheckValueHolds(value, Gdk.FileList)) {
        return "files";
    }

    if (GObject.typeCheckValueHolds(value, Gdk.Texture)) {
        return "texture";
    }

    return GObject.typeCheckValueHolds(value, GObject.TYPE_STRING) ? `string ${value.getString() ?? ""}` : "other";
};

const renderComposer = async (received: string[], boxPhase?: Gtk.PropagationPhase): Promise<BoundQueries> => {
    const record =
        (name: string) =>
        (value: GObject.Value): boolean => {
            received.push(`${name}: ${describeDropped(value)}`);

            return true;
        };

    return renderScoped(
        <GtkBox
            orientation={Gtk.Orientation.VERTICAL}
            controllers={
                <GtkDropTarget
                    types={[Gdk.FileList, Gdk.Texture]}
                    actions={Gdk.DragAction.COPY}
                    propagationPhase={boxPhase}
                    onDrop={record("box")}
                />
            }
        >
            <GtkLabel
                controllers={
                    <GtkDropTarget
                        types={[GObject.TYPE_STRING]}
                        actions={Gdk.DragAction.COPY}
                        onDrop={record("name")}
                    />
                }
            >
                Name
            </GtkLabel>
            <GtkTextView accessibleLabel="Message" />
        </GtkBox>,
    );
};

const renderDragUpdateCapture = async () => {
    const updates: [number, number][] = [];

    const label = await renderGesturedLabel(
        "dragged",
        "Drag me",
        <GtkGestureDrag
            onDragUpdate={(offsetX, offsetY) => {
                updates.push([offsetX, offsetY]);
            }}
        />,
    );

    return { label, updates };
};

const renderDragSelfCapture = async <T,>(read: (self: Gtk.GestureDrag) => T) => {
    const values: T[] = [];

    const label = await renderGesturedLabel(
        "dragged",
        "Drag me",
        <GtkGestureDrag
            onDragUpdate={(_offsetX, _offsetY, self) => {
                values.push(read(self));
            }}
        />,
    );

    return { label, values };
};

describe("userEvent.click", () => {
    it("emits clicked and toggles the state of checkboxes, switches and toggle buttons", async () => {
        const { clicks, button } = await renderClickButton();
        await userEvent.click(button);

        await waitFor(() => {
            expect(clicks.count).toBe(1);
        });

        const { findByRole } = await renderScoped(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkCheckButton label="Option" />
                <GtkSwitch />
                <GtkToggleButton label="Toggle" />
            </GtkBox>,
        );

        await userEvent.click(await findByRole(Gtk.AccessibleRole.CHECKBOX));
        await userEvent.click(await findByRole(Gtk.AccessibleRole.SWITCH));
        await userEvent.click(await findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON));
        expect(await findByRole(Gtk.AccessibleRole.CHECKBOX)).toBeChecked();
        expect(await findByRole(Gtk.AccessibleRole.SWITCH)).toBeChecked();
        expect(await findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON)).toBePressed();
    });

    it.each(POINTER_CLICKS)("activates no spin button or expander it lands inside, with %s", async (_name, press) => {
        const log: string[] = [];

        await renderColumn(
            <>
                <GtkSpinButton
                    adjustment={<GtkAdjustment upper={50} stepIncrement={1} />}
                    onActivate={() => log.push("spin button")}
                />
                <GtkExpander label="More" expanded onActivate={() => log.push("expander")}>
                    <GtkLabel label="Details" heightRequest={80} />
                </GtkExpander>
            </>,
        );

        const expander = screen.getByRole(Gtk.AccessibleRole.BUTTON, { as: Gtk.Expander });
        await press(screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON));
        await press(expander);
        await press(screen.getByText("Details"));
        expect(log).toEqual([]);
        expect(expander.getExpanded()).toBe(true);
        await press(screen.getByText("More"));
        expect(log).toEqual(["expander"]);
        expect(expander.getExpanded()).toBe(false);
    });

    it.each(POINTER_CLICKS)(
        "steps a spin button without reaching the gestures around it, with %s",
        async (_name, press) => {
            const log: string[] = [];

            await render(
                <GtkBox
                    controllers={
                        <GtkGestureClick
                            onPressed={() => log.push("pressed")}
                            onReleased={() => log.push("released")}
                            onCancel={() => log.push("cancel")}
                        />
                    }
                >
                    <GtkSpinButton adjustment={<GtkAdjustment value={5} upper={50} stepIncrement={2} />} />
                </GtkBox>,
            );

            const spinButton = screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { as: Gtk.SpinButton });
            await press(spinButtonPart("up"));
            expect(spinButton.getValue()).toBe(7);
            await press(spinButtonPart("down"));
            expect(spinButton.getValue()).toBe(5);
            expect(log).toEqual([]);
        },
    );

    it.each(POINTER_CLICKS)("toggles a switch through onStateSet and not activate, with %s", async (_name, press) => {
        const log: string[] = [];

        await render(
            <GtkSwitch
                halign={Gtk.Align.START}
                onActivate={() => log.push("activate")}
                onStateSet={(state) => {
                    log.push(`set ${String(state)}`);

                    return false;
                }}
            />,
        );

        const toggle = screen.getByRole(Gtk.AccessibleRole.SWITCH);
        await press(toggle);
        expect(toggle).toBeChecked();
        await press(toggle);
        expect(toggle).not.toBeChecked();
        expect(log).toEqual(["set true", "set false"]);
    });

    it.each(POINTER_CLICKS)("chooses an item from a menu bar's menu, with %s", async (_name, press) => {
        const log: string[] = [];

        await renderMenuApp(log, () => (
            <GtkPopoverMenuBar
                menuModel={<GMenu items={[{ label: "File", submenu: [{ label: "Rename", action: "win.rename" }] }]} />}
            />
        ));

        await press(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "File" }));
        await press(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Rename" }));
        expect(log).toEqual(["rename"]);
        expect(screen.queryByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Rename" })).toBeNull();
    });

    it.each(["click", "hover and click"])("leaves the focus out of a menu closed with %s", async (how) => {
        const log: string[] = [];
        await renderMenuApp(log, (menu) => <GtkMenuButton label="Menu" menuModel={menu} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        const item = await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Archive" });

        if (how === "hover and click") {
            await userEvent.hover(item);
        }

        await userEvent.click(item);
        expect(log).toEqual(["archive"]);
        await delay(MENU_ITEM_HOVER_DELAY * 2);
        expect(item).not.toHaveFocus();
    });

    it.each(POINTER_CLICKS)("only closes the open popovers it lands outside, with %s", async (_name, press) => {
        const log: string[] = [];

        await render(
            <GtkBox>
                <GtkMenuButton label="Sort">
                    <GtkPopover onClosed={() => log.push("sort closed")}>
                        <GtkBox>
                            <GtkMenuButton label="Order">
                                <GtkPopover onClosed={() => log.push("order closed")}>
                                    <GtkLabel label="Ascending" />
                                </GtkPopover>
                            </GtkMenuButton>
                            <GtkButton label="Reset" onClicked={() => log.push("reset")} />
                        </GtkBox>
                    </GtkPopover>
                </GtkMenuButton>
                <GtkButton label="Delete" onClicked={() => log.push("delete")} />
            </GtkBox>,
        );

        const button = (name: string) => screen.findByRole(Gtk.AccessibleRole.BUTTON, { name });
        await press(await button("Sort"));
        await press(await button("Order"));
        await screen.findByText("Ascending");
        await press(await button("Reset"));
        expect(log).toEqual(["order closed"]);
        await press(await button("Reset"));
        expect(log).toEqual(["order closed", "reset"]);
        await press(await button("Delete"));
        expect(log).toEqual(["order closed", "reset", "sort closed"]);
        await press(await button("Delete"));
        expect(log).toEqual(["order closed", "reset", "sort closed", "delete"]);
    });

    it("closes a popover with the first press of a double click and clicks with the second", async () => {
        const log: string[] = [];

        await render(
            <GtkBox>
                <GtkMenuButton label="Sort">
                    <GtkPopover onClosed={() => log.push("closed")}>
                        <GtkLabel label="Ascending" />
                    </GtkPopover>
                </GtkMenuButton>
                <GtkButton label="Delete" onClicked={() => log.push("delete")} />
            </GtkBox>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Sort" }));
        await screen.findByText("Ascending");
        await userEvent.dblClick(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Delete" }));
        expect(log).toEqual(["closed", "delete"]);
    });

    it("repeats the emission for a double and a triple click", async () => {
        const clicks = callCounter();
        await render(<GtkButton label="Repeat" onClicked={clicks.callback} />);
        const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Repeat" });
        await userEvent.dblClick(button);
        expect(clicks.count).toBe(2);
        await userEvent.tripleClick(button);
        expect(clicks.count).toBe(5);
    });

    it("selects a list row whose class defines activate", async () => {
        const selections: (Gtk.ListBoxRow | null)[] = [];

        const { findByRole } = await renderScoped(
            <GtkListBox
                onRowSelected={(row) => {
                    selections.push(row);
                }}
            >
                <AdwActionRow title="Work" />
            </GtkListBox>,
        );

        const list = await findByRole(Gtk.AccessibleRole.LIST, { as: Gtk.ListBox });
        const row = await findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Work", as: Adw.ActionRow });
        expect(within(row).getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Work", as: Adw.ActionRow })).toBe(row);
        await userEvent.click(row);
        expect(list.getSelectedRow()).toBe(row);
        expect(selections).toEqual([row]);
    });

    it("delivers a pointer click on a row to a gesture authored on its list", async () => {
        const presses: [number, number, number][] = [];
        const releases = callCounter();
        const activations: (string | null)[] = [];

        await render(
            <GtkListBox
                onRowActivated={(row) => {
                    activations.push(row.getName());
                }}
                controllers={
                    <GtkGestureClick
                        onPressed={(nPress, x, y) => {
                            presses.push([nPress, x, y]);
                        }}
                        onReleased={releases.callback}
                    />
                }
            >
                <GtkListBoxRow name="first">
                    <GtkLabel>First</GtkLabel>
                </GtkListBoxRow>
                <GtkListBoxRow name="second" accessibleLabel="Second">
                    <GtkLabel>Second</GtkLabel>
                </GtkListBoxRow>
            </GtkListBox>,
        );

        const row = await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Second", as: Gtk.ListBoxRow });
        await userEvent.pointer(row, "click");
        expect(activations).toEqual(["second"]);
        expect(presses).toHaveLength(1);
        expect(releases.count).toBe(1);
        const [, x, y] = presses[0] ?? [];
        const list = row.getParent();

        if (list === null) {
            throw new Error("expected the row to be inside its list");
        }

        const [, bounds] = row.computeBounds(list);
        expect(x).toBeCloseTo(bounds.getX() + bounds.getWidth() / 2);
        expect(y).toBeCloseTo(bounds.getY() + bounds.getHeight() / 2);
        expect(y).toBeGreaterThan(bounds.getY());
    });

    it("reports the primary button and held modifiers to an authored click gesture's handlers", async () => {
        const events: [string, number, boolean][] = [];

        const record = (phase: string, gesture: Gtk.GestureClick) => {
            const isControlHeld = (gesture.getCurrentEventState() & Gdk.ModifierType.CONTROL_MASK) !== 0;
            events.push([phase, gesture.getCurrentButton(), isControlHeld]);
        };

        await render(
            <GtkBox
                accessibleLabel="Tile"
                controllers={
                    <GtkGestureClick
                        button={0}
                        onPressed={(_nPress, _x, _y, self) => record("pressed", self)}
                        onReleased={(_nPress, _x, _y, self) => record("released", self)}
                    />
                }
            />,
        );

        const tile = await screen.findByLabelText("Tile");
        await userEvent.click(tile);
        const user = userEvent.setup();
        await user.keyboard(tile, "{Control>}");
        await user.pointer(tile, "click");

        expect(events).toEqual([
            ["pressed", Gdk.BUTTON_PRIMARY, false],
            ["released", Gdk.BUTTON_PRIMARY, false],
            ["pressed", Gdk.BUTTON_PRIMARY, true],
            ["released", Gdk.BUTTON_PRIMARY, true],
        ]);

        const [gesture] = queryAllControllers(tile, Gtk.GestureClick);
        expect(gesture?.getCurrentButton()).toBe(0);
    });

    it("delivers right and middle pointer buttons to the gestures listening for them, not to the button's click", async () => {
        const events: [string, number][] = [];
        const clicked = callCounter();
        const record = (phase: string, gesture: Gtk.GestureClick) => events.push([phase, gesture.getCurrentButton()]);

        await render(
            <GtkButton
                label="Cell"
                onClicked={clicked.callback}
                controllers={
                    <>
                        <GtkGestureClick
                            button={Gdk.BUTTON_SECONDARY}
                            onPressed={(_nPress, _x, _y, self) => record("secondary pressed", self)}
                            onReleased={(_nPress, _x, _y, self) => record("secondary released", self)}
                        />
                        <GtkGestureClick
                            button={Gdk.BUTTON_MIDDLE}
                            onPressed={(_nPress, _x, _y, self) => record("middle pressed", self)}
                        />
                    </>
                }
            />,
        );

        const cell = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Cell" });
        const user = userEvent.setup();
        await user.pointer(cell, "[MouseRight]");
        await user.pointer(cell, "[MouseMiddle]");
        await user.pointer(cell, "[MouseRight>]");
        await user.pointer(cell, "[/MouseRight]");

        expect(events).toEqual([
            ["secondary pressed", Gdk.BUTTON_SECONDARY],
            ["secondary released", Gdk.BUTTON_SECONDARY],
            ["middle pressed", Gdk.BUTTON_MIDDLE],
            ["secondary pressed", Gdk.BUTTON_SECONDARY],
            ["secondary released", Gdk.BUTTON_SECONDARY],
        ]);

        expect(clicked.count).toBe(0);
    });

    it("stops a pointer button at the gesture that claims its press, as GTK propagation does", async () => {
        const events: string[] = [];

        const listen = (name: string, claims: boolean) => (
            <GtkGestureClick
                button={Gdk.BUTTON_SECONDARY}
                onPressed={(_nPress, _x, _y, self) => {
                    events.push(`${name} pressed`);

                    if (claims) {
                        self.setState(Gtk.EventSequenceState.CLAIMED);
                    }
                }}
                onReleased={() => events.push(`${name} released`)}
            />
        );

        await render(
            <GtkBox controllers={listen("canvas", false)}>
                <GtkLabel label="Item" controllers={listen("item", true)} />
            </GtkBox>,
        );

        const item = await screen.findByText("Item");
        const user = userEvent.setup();
        await user.pointer(item, "[MouseRight]");
        await user.pointer(item, "[MouseRight>]");
        await user.pointer(item, "[/MouseRight]");
        expect(events).toEqual(["item pressed", "item released", "item pressed", "item released"]);
    });

    it("skips click gestures GTK does not run: phase none, or a press from inside a popover", async () => {
        const presses: string[] = [];

        const listen = (name: string, button: number, phase = Gtk.PropagationPhase.BUBBLE) => (
            <GtkGestureClick key={name} button={button} propagationPhase={phase} onPressed={() => presses.push(name)} />
        );

        await render(
            <GtkBox
                controllers={[
                    listen("outer primary", Gdk.BUTTON_PRIMARY),
                    listen("outer secondary", Gdk.BUTTON_SECONDARY),
                ]}
            >
                <GtkLabel
                    label="Idle"
                    controllers={[
                        listen("idle primary", Gdk.BUTTON_PRIMARY, Gtk.PropagationPhase.NONE),
                        listen("idle secondary", Gdk.BUTTON_SECONDARY, Gtk.PropagationPhase.NONE),
                    ]}
                />
                <GtkMenuButton
                    label="Menu"
                    popover={
                        <GtkPopover>
                            <GtkLabel label="Inside" />
                        </GtkPopover>
                    }
                />
            </GtkBox>,
        );

        const idle = await screen.findByText("Idle");
        await userEvent.click(idle);
        await userEvent.pointer(idle, "[MouseRight]");
        expect(presses).toEqual(["outer primary", "outer secondary"]);
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        expect(presses).toEqual(["outer primary", "outer secondary", "outer primary"]);
        const inside = await screen.findByText("Inside");
        await userEvent.click(inside);
        await userEvent.pointer(inside, "[MouseRight]");
        expect(presses).toEqual(["outer primary", "outer secondary", "outer primary"]);
    });

    it("runs an outside gesture whose propagation limit is none for a press inside a popover, at GTK's point", async () => {
        const presses: [string, number, number][] = [];

        const listen = (name: string, button: number, phase: Gtk.PropagationPhase) => (
            <GtkGestureClick
                key={name}
                button={button}
                propagationPhase={phase}
                propagationLimit={Gtk.PropagationLimit.NONE}
                onPressed={(_nPress, x, y) => presses.push([name, x, y])}
            />
        );

        const { findByName } = await renderScoped(
            <GtkBox
                name="canvas"
                controllers={[
                    listen("bubbling primary", Gdk.BUTTON_PRIMARY, Gtk.PropagationPhase.BUBBLE),
                    listen("capturing secondary", Gdk.BUTTON_SECONDARY, Gtk.PropagationPhase.CAPTURE),
                ]}
            >
                <GtkMenuButton
                    label="Menu"
                    popover={
                        <GtkPopover>
                            <GtkLabel label="Inside" />
                        </GtkPopover>
                    }
                />
            </GtkBox>,
        );

        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        const inside = await screen.findByText("Inside");
        presses.length = 0;
        await userEvent.click(inside);
        await userEvent.pointer(inside, "[MouseRight]");
        const [isComputed, bounds] = inside.computeBounds(await findByName("canvas", { as: Gtk.Box }));
        const x = bounds.getX() + bounds.getWidth() / 2;
        const y = bounds.getY() + bounds.getHeight() / 2;
        expect(isComputed).toBe(true);
        expect(presses).toEqual([approximately("bubbling primary", x, y), approximately("capturing secondary", x, y)]);
    });

    it("waits for a popover that has just opened to be laid out before pressing inside it", async () => {
        const presses: [number, number][] = [];
        const popoverRef = createRef<Gtk.Popover>();

        const { findByName } = await renderScoped(
            <GtkBox
                name="canvas"
                controllers={[
                    <GtkGestureClick
                        key="outside"
                        propagationLimit={Gtk.PropagationLimit.NONE}
                        onPressed={(_nPress, x, y) => presses.push([x, y])}
                    />,
                ]}
            >
                <GtkMenuButton
                    label="Menu"
                    popover={
                        <GtkPopover ref={popoverRef}>
                            <GtkLabel label="Inside" />
                        </GtkPopover>
                    }
                />
            </GtkBox>,
        );

        popoverRef.current?.popup();
        const inside = screen.getByText("Inside");
        await userEvent.click(inside);
        const [, bounds] = inside.computeBounds(await findByName("canvas", { as: Gtk.Box }));
        expect(bounds.getWidth()).toBeGreaterThan(0);

        expect(presses).toEqual([
            approximately(bounds.getX() + bounds.getWidth() / 2, bounds.getY() + bounds.getHeight() / 2),
        ]);
    });

    it("waits for a menu button that was just added to be laid out before clicking it", async () => {
        const boxRef = createRef<Gtk.Box>();
        await render(<GtkBox ref={boxRef} />);
        const menuButton = new Gtk.MenuButton({ label: "Menu", popover: new Gtk.Popover() });
        boxRef.current?.append(menuButton);
        boxRef.current?.append(new Gtk.Label({ label: "After" }));
        await userEvent.click(menuButton);
        expect(menuButton.getActive()).toBe(true);
    });

    it("waits for a list box row that was just added to be laid out before clicking it", async () => {
        const listBoxRef = createRef<Gtk.ListBox>();

        await render(
            <GtkListBox ref={listBoxRef}>
                <GtkListBoxRow>
                    <GtkLabel label="First" />
                </GtkListBoxRow>
            </GtkListBox>,
        );

        const row = new Gtk.ListBoxRow({ child: new Gtk.Label({ label: "Second" }) });
        const gesture = new Gtk.GestureClick();
        const points: number[][] = [];
        gesture.on("pressed", (_nPress, x, y) => points.push([x, y]));
        row.addController(gesture);
        listBoxRef.current?.append(row);
        await userEvent.click(row);
        expect(points).toEqual([approximately(row.getWidth() / 2, row.getHeight() / 2)]);
        expect(listBoxRef.current?.getSelectedRow()).toBe(row);
    });

    it("clicks a widget that is nothing but its padding", async () => {
        const activations = callCounter();

        await render(
            <GtkListBox halign={Gtk.Align.CENTER} onRowActivated={activations.callback}>
                <GtkListBoxRow name="empty" marginStart={6} />
            </GtkListBox>,
        );

        expect(screen.getByName("empty").getWidth()).toBe(0);
        await userEvent.click(screen.getByName("empty"));
        expect(activations.count).toBe(1);
    });

    it("rejects a pointer input it does not know", async () => {
        const { button } = await renderClickButton();
        const input: string = "[MouseBack]";
        await expect(userEvent.pointer(button, input as PointerInput)).rejects.toThrow(TypeError);
    });

    it("activates sidebar rows through click and pointer without driving internal gestures", async () => {
        let activations = 0;

        const onActivated = () => {
            activations += 1;
        };

        await render(
            <AdwSidebar onActivated={onActivated}>
                <AdwSidebarSection>
                    <AdwSidebarItem title="Files" />
                </AdwSidebarSection>
            </AdwSidebar>,
        );

        const row = await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, { as: Gtk.ListBoxRow });
        await userEvent.click(row);
        await userEvent.pointer(row, "click");
        expect(activations).toBe(2);
    });

    it("clicks a header bar title without driving the window handle's internal gesture", async () => {
        await render(<AdwHeaderBar titleWidget={<AdwWindowTitle title="Shopping" />} />);
        const title = await screen.findByText("Shopping");
        await userEvent.click(title);
        await userEvent.pointer(title, "click");
        await userEvent.dblClick(title);
        expect(title.getRoot()).toBeInstanceOf(Gtk.Window);
    });

    it("opens a drop-down when the selected item it displays is clicked", async () => {
        const dropdown = await renderDropDown(["Option A", "Option B"]);
        await userEvent.click(await screen.findByText("Option A"));
        await userEvent.click(await screen.findByText("Option B"));
        expect((dropdown as Gtk.DropDown).getSelected()).toBe(1);
    });

    it("starts editing an editable label when its text is clicked or pointer-clicked", async () => {
        const label = createRef<Gtk.EditableLabel>();
        await render(<GtkEditableLabel ref={label} text="Draft" />);
        await userEvent.click(await screen.findByText("Draft"));
        expect(label.current?.getEditing()).toBe(true);
        label.current?.stopEditing(false);
        await userEvent.pointer(await screen.findByText("Draft"), "click");
        expect(label.current?.getEditing()).toBe(true);
    });

    it("selects a tab view page from its tab bar tab and its overview thumbnail", async () => {
        const overview = createRef<Adw.TabOverview>();

        const TabbedPages = () => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <AdwTabOverview ref={overview} view={view}>
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <AdwTabBar view={view} autohide={false} />
                        <AdwTabView ref={setView}>
                            <AdwTabPage title="First">
                                <GtkLabel>First page</GtkLabel>
                            </AdwTabPage>
                            <AdwTabPage title="Second">
                                <GtkLabel>Second page</GtkLabel>
                            </AdwTabPage>
                        </AdwTabView>
                    </GtkBox>
                </AdwTabOverview>
            );
        };

        await render(<TabbedPages />);
        const view = await screen.findByRole(Gtk.AccessibleRole.GROUP, { as: Adw.TabView });
        const first = await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "First" });
        const second = await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Second" });
        await userEvent.click(second);
        expect(view.getSelectedPage()?.getTitle()).toBe("Second");
        await userEvent.pointer(first, "click");
        expect(view.getSelectedPage()?.getTitle()).toBe("First");
        overview.current?.setOpen(true);
        const thumbnails = await screen.findAllByText("Second");
        const thumbnail = thumbnails.find((widget) => !widget.isAncestor(second));

        if (thumbnail === undefined) {
            throw new Error("expected an overview thumbnail title");
        }

        await expect(userEvent.click(thumbnail)).rejects.toThrow();
        await userEvent.click(pointerTargetAt(thumbnail));
        expect(view.getSelectedPage()?.getTitle()).toBe("Second");
        expect(overview.current?.getOpen()).toBe(false);
    });

    it("keeps a list row unselected when a gesture inside it claims the press", async () => {
        const model = createRef<Gtk.SingleSelection>();

        await render(
            <GtkListView
                model={<GtkSingleSelection ref={model} model={<GtkStringList strings={["Alpha", "Beta"]} />} />}
                factory={<GtkSignalListItemFactory onSetup={setupClaimingRow} onBind={bindStringRow} />}
            />,
        );

        await userEvent.click(await screen.findByText("Beta"));
        expect(model.current?.getSelected()).toBe(0);
    });

    it("begins and ends a drag gesture with a click and a pointer click, as a real click does", async () => {
        const begins: [number, number][] = [];
        const ends: [number, number][] = [];

        await render(
            <GtkDrawingArea
                contentWidth={200}
                contentHeight={200}
                accessibleRole={Gtk.AccessibleRole.IMG}
                accessibleLabel="Canvas"
                controllers={
                    <GtkGestureDrag
                        onDragBegin={(x, y) => begins.push([x, y])}
                        onDragEnd={(x, y) => ends.push([x, y])}
                    />
                }
            />,
        );

        const canvas = await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Canvas" });
        const center: [number, number] = [canvas.getWidth() / 2, canvas.getHeight() / 2];
        await userEvent.click(canvas);
        await userEvent.pointer(canvas, "[MouseLeft]");
        expect(begins).toEqual([approximately(...center), approximately(...center)]);

        expect(ends).toEqual([
            [0, 0],
            [0, 0],
        ]);
    });

    it("renders between the press and the release, so the release handler reads the state the press set", async () => {
        const Pad = () => {
            const [isDown, setIsDown] = useState(false);
            const [count, setCount] = useState(0);

            return (
                <GtkBox
                    accessibleRole={Gtk.AccessibleRole.BUTTON}
                    accessibleLabel="Pad"
                    controllers={
                        <GtkGestureClick
                            onPressed={() => setIsDown(true)}
                            onReleased={() => {
                                if (isDown) {
                                    setCount((value) => value + 1);
                                }

                                setIsDown(false);
                            }}
                        />
                    }
                >
                    <GtkLabel label={`Pressed ${String(count)}`} />
                </GtkBox>
            );
        };

        await render(<Pad />);
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Pad" }));
        expect(screen.queryByText("Pressed 1")).not.toBeNull();
    });

    it("extends a list view selection with held Control and Shift like a pointer click", async () => {
        const model = createRef<Gtk.MultiSelection>();
        const selected = (): number[] => [0, 1, 2, 3].filter((position) => model.current?.isSelected(position));

        await render(
            <GtkListView
                model={
                    <GtkMultiSelection
                        ref={model}
                        model={<GtkStringList strings={["Alpha", "Beta", "Gamma", "Delta"]} />}
                    />
                }
                factory={<GtkSignalListItemFactory onSetup={setupStringRow} onBind={bindStringRow} />}
            />,
        );

        const user = userEvent.setup();
        await user.click(await screen.findByText("Alpha"));
        await user.keyboard(screen.getByText("Gamma"), "{Control>}");
        await user.click(screen.getByText("Gamma"));
        expect(selected()).toEqual([0, 2]);
        const [alphaRow] = screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM);

        if (alphaRow === undefined) {
            throw new Error("expected a row for Alpha");
        }

        await user.pointer(alphaRow, "click");
        expect(selected()).toEqual([2]);
        await user.keyboard(screen.getByText("Delta"), "{/Control}{Shift>}");
        await user.click(screen.getByText("Delta"));
        expect(selected()).toEqual([0, 1, 2, 3]);
        await user.keyboard(screen.getByText("Delta"), "{/Shift}");
        await user.click(screen.getByText("Beta"));
        expect(selected()).toEqual([1]);
    });

    it("cancels the click gestures of a button and its ancestors when the button claims the release", async () => {
        const events: string[] = [];

        const recorder = (name: string) => (
            <GtkGestureClick
                onPressed={(nPress) => events.push(`${name} pressed ${nPress}`)}
                onReleased={(nPress) => events.push(`${name} released ${nPress}`)}
                onCancel={() => events.push(`${name} cancel`)}
            />
        );

        await render(
            <GtkBox controllers={recorder("box")}>
                <GtkButton label="Send" controllers={recorder("button")} onClicked={() => events.push("clicked")} />
            </GtkBox>,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Send" }));
        expect(events).toEqual(["button pressed 1", "box pressed 1", "button cancel", "box cancel", "clicked"]);
    });

    it("presses the widget a pointer lands on inside the clicked one, so a menu button opens its popover", async () => {
        await render(
            <GtkMenuButton
                label="Menu"
                popover={
                    <GtkPopover>
                        <GtkLabel label="Menu content" />
                    </GtkPopover>
                }
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        expect(screen.queryByText("Menu content")).not.toBeNull();
    });

    it("focuses an entry and a text view it clicks and places the cursor where it pressed", async () => {
        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton label="Send" />
                <GtkEntry accessibleLabel="Message" text="Hello" />
                <GtkTextView accessibleLabel="Notes" heightRequest={60} buffer={<GtkTextBuffer>Hello</GtkTextBuffer>} />
            </GtkBox>,
        );

        const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Message", as: Gtk.Entry });
        const notes = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Notes", as: Gtk.TextView });
        const buffer = notes.getBuffer();
        buffer.placeCursor(buffer.getStartIter());
        screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Send" }).grabFocus();
        await userEvent.click(entry);
        expect(entry).toHaveFocus();
        expect(entry.getPosition()).toBe(5);
        await userEvent.click(notes);
        expect(notes).toHaveFocus();
        expect(buffer.getIterAtMark(buffer.getInsert()).getOffset()).toBe(5);
    });

    it("activates the link a click lands on, in a label that can and one that cannot be selected", async () => {
        const opened: string[] = [];

        const linkLabel = (selectable: boolean) => (
            <GtkLabel
                useMarkup
                selectable={selectable}
                label={`<a href="https://example.org/${selectable ? "selectable" : "plain"}">Read the docs</a>`}
                onActivateLink={(uri) => {
                    opened.push(uri);

                    return true;
                }}
            />
        );

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                {linkLabel(false)}
                {linkLabel(true)}
            </GtkBox>,
        );

        for (const label of screen.getAllByText("Read the docs")) {
            await userEvent.click(label);
        }

        expect(opened).toEqual(["https://example.org/plain", "https://example.org/selectable"]);
    });

    it("drops the selection of a label a click lands in, so the next click activates the link there", async () => {
        const opened: string[] = [];

        await render(
            <GtkLabel
                useMarkup
                selectable
                label='<a href="https://example.org/docs">Read the docs</a>'
                onActivateLink={(uri) => {
                    opened.push(uri);

                    return true;
                }}
            />,
        );

        const label = screen.getByText("Read the docs", { as: Gtk.Label });
        label.selectRegion(0, -1);
        await userEvent.click(label);
        expect(label.getSelectionBounds()[0]).toBe(false);
        expect(opened).toEqual([]);
        await userEvent.click(label);
        expect(opened).toEqual(["https://example.org/docs"]);
    });

    it("keeps a label's selection when it is dragged, and drops it when the pointer barely moves", async () => {
        await render(
            <GtkBox controllers={<GtkGestureDrag />}>
                <GtkLabel selectable label="Some selected text" />
            </GtkBox>,
        );

        const label = screen.getByText("Some selected text", { as: Gtk.Label });
        const center = { startX: label.getWidth() / 2, startY: label.getHeight() / 2 };
        label.selectRegion(0, -1);
        await userEvent.drag(label, 30, 0, center);
        expect(label.getSelectionBounds()).toEqual([true, 0, 18]);
        await userEvent.drag(label, 2, 0, center);
        expect(label.getSelectionBounds()[0]).toBe(false);
    });

    it("emits a click gesture's stopped after the last release, as GTK does once the double-click time runs out", async () => {
        const events: string[] = [];

        await render(
            <GtkTextView
                accessibleLabel="Notes"
                controllers={
                    <GtkGestureClick
                        onPressed={(nPress) => events.push(`pressed ${nPress}`)}
                        onReleased={(nPress) => events.push(`released ${nPress}`)}
                        onStopped={() => events.push("stopped")}
                    />
                }
            />,
        );

        const notes = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Notes" });
        await userEvent.click(notes);
        expect(events).toEqual(["pressed 1", "released 1", "stopped"]);
        events.length = 0;
        await userEvent.dblClick(notes);
        expect(events).toEqual(["pressed 1", "released 1", "pressed 2", "released 2", "stopped"]);
    });

    it("delivers a click on a list box row to the gestures above the list box, which GTK's list box never claims", async () => {
        const events: string[] = [];

        const ListOfOne = ({ claims }: { claims: boolean }) => (
            <GtkBox
                controllers={
                    <GtkGestureClick
                        onPressed={(nPress, _x, _y, self) => {
                            events.push(`box pressed ${nPress}`);

                            if (claims) {
                                self.setState(Gtk.EventSequenceState.CLAIMED);
                            }
                        }}
                        onReleased={(nPress) => events.push(`box released ${nPress}`)}
                    />
                }
            >
                <GtkListBox
                    onRowSelected={(row) => events.push(`selected ${row?.getName() ?? "none"}`)}
                    onRowActivated={(row) => events.push(`activated ${row.getName()}`)}
                >
                    <GtkListBoxRow name="row">
                        <GtkLabel label="Row" />
                    </GtkListBoxRow>
                </GtkListBox>
            </GtkBox>
        );

        const renderUnselected = async (claims: boolean): Promise<BoundQueries> => {
            const queries = await renderScoped(<ListOfOne claims={claims} />);
            queries.getByRole(Gtk.AccessibleRole.LIST, { as: Gtk.ListBox }).unselectAll();
            events.length = 0;

            return queries;
        };

        await userEvent.click((await renderUnselected(false)).getByText("Row"));
        expect(events).toEqual(["box pressed 1", "selected row", "activated row", "box released 1"]);
        await userEvent.click((await renderUnselected(true)).getByRole(Gtk.AccessibleRole.LIST_ITEM));
        expect(events).toEqual(["box pressed 1", "box released 1"]);
    });

    it("delivers a click on a flow box child to the gestures above the flow box, which GTK's flow box claims at the release", async () => {
        const events: string[] = [];

        const FlowOfOne = ({ claims }: { claims: boolean }) => (
            <GtkBox
                controllers={
                    <GtkGestureClick
                        onPressed={(nPress, _x, _y, self) => {
                            events.push(`box pressed ${nPress}`);

                            if (claims) {
                                self.setState(Gtk.EventSequenceState.CLAIMED);
                            }
                        }}
                        onReleased={(nPress) => events.push(`box released ${nPress}`)}
                        onCancel={() => events.push("box cancel")}
                    />
                }
            >
                <GtkFlowBox
                    onSelectedChildrenChanged={() => events.push("selection changed")}
                    onChildActivated={(child) => events.push(`activated ${child.getName()}`)}
                >
                    <GtkFlowBoxChild name="child">
                        <GtkLabel label="Child" />
                    </GtkFlowBoxChild>
                </GtkFlowBox>
            </GtkBox>
        );

        const renderUnselected = async (claims: boolean): Promise<BoundQueries> => {
            const queries = await renderScoped(<FlowOfOne claims={claims} />);
            queries.getByRole(Gtk.AccessibleRole.GRID, { as: Gtk.FlowBox }).unselectAll();
            events.length = 0;

            return queries;
        };

        await userEvent.click((await renderUnselected(false)).getByText("Child"));
        expect(events).toEqual(["box pressed 1", "box cancel", "selection changed", "activated child"]);
        await userEvent.click((await renderUnselected(true)).getByText("Child"));
        expect(events).toEqual(["box pressed 1", "box released 1"]);
    });

    it("reports the selection again on a click of the selected list box row or flow box child, as GTK does", async () => {
        const events: string[] = [];

        await render(
            <GtkBox>
                <GtkListBox
                    activateOnSingleClick={false}
                    onRowSelected={(row) => events.push(`row selected ${row?.getName() ?? "none"}`)}
                    onSelectedRowsChanged={() => events.push("rows changed")}
                >
                    <GtkListBoxRow name="row">
                        <GtkLabel label="Row" />
                    </GtkListBoxRow>
                </GtkListBox>
                <GtkFlowBox
                    activateOnSingleClick={false}
                    onSelectedChildrenChanged={() => events.push("children changed")}
                >
                    <GtkFlowBoxChild name="child">
                        <GtkLabel label="Child" />
                    </GtkFlowBoxChild>
                </GtkFlowBox>
            </GtkBox>,
        );

        screen
            .getByRole(Gtk.AccessibleRole.LIST, { as: Gtk.ListBox })
            .selectRow(screen.getByName("row", { as: Gtk.ListBoxRow }));

        screen
            .getByRole(Gtk.AccessibleRole.GRID, { as: Gtk.FlowBox })
            .selectChild(screen.getByName("child", { as: Gtk.FlowBoxChild }));

        events.length = 0;
        await userEvent.click(screen.getByText("Row"));
        await userEvent.click(screen.getByText("Child"));
        expect(events).toEqual(["row selected row", "rows changed", "children changed"]);
    });

    it.each([
        [
            false,
            [
                ["row focused", "pressed 1", "selected 1", "released 1"],
                ["activated 1"],
                ["pressed 2", "released 2", "stopped"],
            ],
        ],
        [
            true,
            [
                ["row focused", "pressed 1", "selected 1", "cancel", "stopped", "activated 1"],
                ["pressed 1", "released 1"],
                ["pressed 2", "released 2", "stopped"],
            ],
        ],
    ])(
        "focuses, selects and activates a list row as each press of a triple click arrives, activating on a single click: %s",
        async (singleClickActivate, clicks) => {
            const events: string[] = [];

            await render(
                <GtkBox
                    controllers={
                        <GtkGestureClick
                            onPressed={(nPress) => events.push(`pressed ${nPress}`)}
                            onReleased={(nPress) => events.push(`released ${nPress}`)}
                            onCancel={() => events.push("cancel")}
                            onStopped={() => events.push("stopped")}
                        />
                    }
                >
                    <GtkListView
                        singleClickActivate={singleClickActivate}
                        onActivate={(position) => events.push(`activated ${position}`)}
                        model={
                            <GtkSingleSelection
                                onNotifySelected={(position) => events.push(`selected ${position}`)}
                                model={<GtkStringList strings={["Alpha", "Beta"]} />}
                            />
                        }
                        factory={<GtkSignalListItemFactory onSetup={setupStringRow} onBind={bindStringRow} />}
                    />
                </GtkBox>,
            );

            const [, row] = await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);

            if (row === undefined) {
                throw new Error("expected a row for Beta");
            }

            row.connect("notify::has-focus", () => events.push("row focused"));
            events.length = 0;
            await userEvent.tripleClick(row);
            expect(events).toEqual(clicks.flat());
        },
    );

    it("leaves the focus where the app moves it on the second press of a double click on a list row", async () => {
        const RenamableList = () => {
            const [isRenaming, setIsRenaming] = useState(false);

            return (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <GtkListView
                        model={<GtkSingleSelection model={<GtkStringList strings={["Alpha"]} />} />}
                        factory={<GtkSignalListItemFactory onSetup={setupStringRow} onBind={bindStringRow} />}
                        controllers={
                            <GtkGestureClick
                                propagationPhase={Gtk.PropagationPhase.CAPTURE}
                                onPressed={(nPress) => setIsRenaming(nPress === 2)}
                            />
                        }
                    />
                    {isRenaming && <GtkEntry accessibleLabel="Name" ref={(entry) => void entry?.grabFocus()} />}
                </GtkBox>
            );
        };

        await render(<RenamableList />);
        await userEvent.dblClick(await screen.findByText("Alpha"));
        expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" })).toHaveFocus();
    });

    it.each([true, false])(
        "focuses the list box row or flow box child it clicks, activating on a single click: %s",
        async (activateOnSingleClick) => {
            await render(
                <GtkBox>
                    <GtkButton label="First" />
                    <GtkListBox activateOnSingleClick={activateOnSingleClick}>
                        <GtkListBoxRow name="row">
                            <GtkLabel label="Row" />
                        </GtkListBoxRow>
                        <GtkListBoxRow focusOnClick={false}>
                            <GtkLabel label="Unfocused" />
                        </GtkListBoxRow>
                        <GtkListBoxRow>
                            <GtkBox>
                                <GtkLabel label="Field" />
                                <GtkEntry accessibleLabel="Name" />
                            </GtkBox>
                        </GtkListBoxRow>
                    </GtkListBox>
                    <GtkFlowBox activateOnSingleClick={activateOnSingleClick}>
                        <GtkFlowBoxChild name="child">
                            <GtkLabel label="Child" />
                        </GtkFlowBoxChild>
                    </GtkFlowBox>
                </GtkBox>,
            );

            const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Name" });
            await userEvent.click(screen.getByText("Row"));
            expect(screen.getByName("row")).toHaveFocus();
            await userEvent.click(screen.getByText("Child"));
            expect(screen.getByName("child")).toHaveFocus();
            await userEvent.click(screen.getByText("Unfocused"));
            expect(screen.getByName("child")).toHaveFocus();
            await userEvent.click(entry);
            await userEvent.click(screen.getByText("Field"));
            expect(entry).toHaveFocus();
        },
    );

    it("activates a list box row from inside a popover bin that opens its menu on a secondary press", async () => {
        const activations = callCounter();

        await render(
            <GtkListBox onRowActivated={activations.callback}>
                <GtkListBoxRow>
                    <GtkPopoverBin
                        handleInput
                        menuModel={<GMenu items={[{ label: "Rename", action: "app.rename" }]} />}
                    >
                        <GtkLabel label="Alpha" />
                    </GtkPopoverBin>
                </GtkListBoxRow>
            </GtkListBox>,
        );

        await userEvent.click(screen.getByText("Alpha"));
        expect(activations.count).toBe(1);
    });

    it("presses and releases a click gesture of a popover bin", async () => {
        const events: string[] = [];

        await render(
            <GtkPopoverBin
                controllers={
                    <GtkGestureClick
                        onPressed={() => events.push("pressed")}
                        onReleased={() => events.push("released")}
                    />
                }
            >
                <GtkLabel label="Photo" />
            </GtkPopoverBin>,
        );

        await userEvent.click(screen.getByText("Photo"));
        expect(events).toEqual(["pressed", "released"]);
    });

    it("focuses the page of the tab it clicks, or the tab when it was selected or its bar shows the focus", async () => {
        const Editor = () => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <AdwTabBar view={view} autohide={false} />
                    <AdwTabView ref={setView}>
                        {["One", "Two"].map((title) => (
                            <AdwTabPage key={title} title={title}>
                                <GtkTextView accessibleLabel={`Text ${title}`} />
                            </AdwTabPage>
                        ))}
                    </AdwTabView>
                    <GtkButton label="Outside" />
                </GtkBox>
            );
        };

        await render(<Editor />);
        const getTab = (name: string): Gtk.Widget => screen.getByRole(Gtk.AccessibleRole.TAB, { name });
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Outside" }));
        await userEvent.click(getTab("Two"));
        expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Text Two" })).toHaveFocus();
        await userEvent.click(getTab("Two"));
        expect(getTab("Two")).toHaveFocus();
        screen.getByRole(Gtk.AccessibleRole.WINDOW, { as: Gtk.Window }).setFocusVisible(true);
        await userEvent.click(getTab("One"));
        expect(getTab("One")).toHaveFocus();
    });

    it.each([
        ["entry", <GtkEntry key="field" name="field" />],
        ["search entry", <GtkSearchEntry key="field" name="field" />],
        ["password entry", <GtkPasswordEntry key="field" name="field" />],
        ["spin button", <GtkSpinButton key="field" name="field" />],
        ["entry row", <AdwEntryRow key="field" name="field" title="Name" />],
    ])("focuses the %s it clicks while it is scrolled out of view", async (_name, field) => {
        await render(
            <GtkScrolledWindow heightRequest={100}>
                <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={1000}>
                    <GtkButton label="Top" />
                    {field}
                </GtkBox>
            </GtkScrolledWindow>,
        );

        const target = screen.getByName("field");
        await userEvent.click(target);
        expect(target).toContainElement(target.getRoot()?.getFocus() ?? null);
    });

    it("counts presses again from one on a click gesture that a claim below it cancelled, as GTK does", async () => {
        const events: string[] = [];

        await render(
            <GtkBox controllers={<GtkGestureClick onPressed={(nPress) => events.push(`box pressed ${nPress}`)} />}>
                <GtkButton label="Twice" onClicked={() => events.push("clicked")} />
            </GtkBox>,
        );

        await userEvent.dblClick(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Twice" }));
        expect(events).toEqual(["box pressed 1", "clicked", "box pressed 1", "clicked"]);
    });

    it("selects the word under the pointer with a double click and the line with a triple click", async () => {
        const words = "alpha bravo charlie";

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkEntry accessibleLabel="Entry" text={words} xalign={0.5} />
                <GtkTextView
                    accessibleLabel="Notes"
                    heightRequest={60}
                    justification={Gtk.Justification.CENTER}
                    buffer={<GtkTextBuffer>{`first line\n${words}\nthird line`}</GtkTextBuffer>}
                />
                <GtkLabel label={words} selectable />
            </GtkBox>,
        );

        const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Entry", as: Gtk.Entry });
        const notes = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Notes", as: Gtk.TextView });
        const label = screen.getByText(words, { as: Gtk.Label });
        const buffer = notes.getBuffer();

        const notesSelection = (): [boolean, number, number] => {
            const [hasSelection, start, end] = buffer.getSelectionBounds();

            return [hasSelection, start.getOffset(), end.getOffset()];
        };

        await userEvent.dblClick(entry);
        expect(entry.getSelectionBounds()).toEqual([true, 6, 11]);
        await userEvent.tripleClick(entry);
        expect(entry.getSelectionBounds()).toEqual([true, 0, 19]);
        await userEvent.dblClick(notes);
        expect(notesSelection()).toEqual([true, 17, 22]);
        await userEvent.tripleClick(notes);
        expect(notesSelection()).toEqual([true, 11, 30]);
        await userEvent.dblClick(label);
        expect(label.getSelectionBounds()).toEqual([true, 6, 11]);
        await userEvent.tripleClick(label);
        expect(label.getSelectionBounds()).toEqual([true, 0, 19]);
    });

    it("selects the line an extend-selection handler sets on a double click", async () => {
        await render(
            <GtkTextView
                accessibleLabel="Notes"
                buffer={<GtkTextBuffer>alpha bravo charlie</GtkTextBuffer>}
                onExtendSelection={(_granularity, location, start, end) => {
                    start.assign(location);
                    start.setLineOffset(0);
                    end.assign(location);
                    end.forwardToLineEnd();

                    return true;
                }}
            />,
        );

        const notes = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Notes", as: Gtk.TextView });
        await userEvent.dblClick(notes);
        const [hasSelection, start, end] = notes.getBuffer().getSelectionBounds();
        expect([hasSelection, start.getOffset(), end.getOffset()]).toEqual([true, 0, 19]);
    });

    it("hovers, clicks and presses at a point given in the widget's coordinates, as given at a fractional offset", async () => {
        const events: string[] = [];

        const { findByName } = await renderScoped(
            <GtkFixed
                controllers={
                    <GtkEventControllerMotion
                        onEnter={() => events.push("fixed enter")}
                        onMotion={() => events.push("fixed motion")}
                    />
                }
            >
                <GtkFixedLayoutChild transform={Gsk.Transform.new().translate(new Graphene.Point({ x: 12.3, y: 7.1 }))}>
                    <GtkDrawingArea
                        name="chart"
                        contentWidth={200}
                        contentHeight={100}
                        controllers={
                            <>
                                <GtkEventControllerMotion
                                    onEnter={(x, y) => events.push(`enter ${x},${y}`)}
                                    onMotion={(x, y) => events.push(`motion ${x},${y}`)}
                                />
                                <GtkGestureClick
                                    button={0}
                                    onPressed={(_nPress, x, y, self) =>
                                        events.push(`pressed ${self.getCurrentButton()} ${x},${y}`)
                                    }
                                />
                            </>
                        }
                    />
                </GtkFixedLayoutChild>
            </GtkFixed>,
        );

        const chart = await findByName("chart");
        await userEvent.hover(chart, { x: 40.7, y: 50 });
        await userEvent.click(chart, { x: 160.5, y: 20.3 });
        await userEvent.pointer(chart, "[MouseRight]", { y: 10 });

        expect(events).toEqual([
            "fixed enter",
            "enter 40.7,50",
            "motion 40.7,50",
            "fixed motion",
            "pressed 1 160.5,20.3",
            "pressed 3 100,10",
        ]);
    });
});

describe("userEvent.type", () => {
    it("appends to an entry's text, and honors an initial collapsed or ranged selection", async () => {
        const appended = await renderTextBox("Initial ");
        await userEvent.type(appended, "appended");
        expect(editableText(appended)).toBe("Initial appended");
        const inserted = await renderTextBox("ac");
        await userEvent.type(inserted, "b", { initialSelectionStart: 1 });
        expect(editableText(inserted)).toBe("abc");
        const replaced = await renderTextBox("Hello World");
        await userEvent.type(replaced, "Goodbye", { initialSelectionStart: 0, initialSelectionEnd: 5 });
        expect(editableText(replaced)).toBe("Goodbye World");
    });

    it("inserts each typed character separately, each in its own text view user action", async () => {
        const entry = await renderTextBox();
        const entryTexts: string[] = [];

        entry.connect("changed", () => {
            entryTexts.push(entry.getText());
        });

        await userEvent.type(entry, "a😀b");
        expect(entryTexts).toEqual(["a", "a😀", "a😀b"]);
        const view = await renderTextView();
        const buffer = view.getBuffer();
        const edits: string[] = [];

        buffer.connect("begin-user-action", () => {
            edits.push("begin");
        });

        buffer.connect("insert-text", (_location: Gtk.TextIter, text: string) => {
            edits.push(text);
        });

        buffer.connect("end-user-action", () => {
            edits.push("end");
        });

        await userEvent.type(view, "ab");
        expect(edits).toEqual(["begin", "a", "end", "begin", "b", "end"]);
    });

    it("focuses the entry it types into unless shouldFocus is off", async () => {
        const focused = await renderUnfocusedEntry("unfocused", "Initial ");
        await userEvent.type(focused, "appended");
        expect(editableText(focused)).toBe("Initial appended");
        expect(focused.getDelegate()?.isFocus()).toBe(true);
        const unfocused = await renderUnfocusedEntry("left-alone", "");
        await userEvent.type(unfocused, "typed", { shouldFocus: false });
        expect(editableText(unfocused)).toBe("typed");
        expect(unfocused.getDelegate()?.isFocus()).toBe(false);
    });

    it("replaces the text a keyboard, a tab or a program selected", async () => {
        const entry = await renderTextBox();
        await userEvent.type(entry, "abcdef");
        await userEvent.keyboard(entry, "{Control>}a{/Control}");
        expect(entry.getSelectionBounds()).toEqual([true, 0, 6]);
        await userEvent.type(entry, "Z");
        expect(editableText(entry)).toBe("Z");
        const programmatic = await renderTextBox("abcdef");
        programmatic.selectRegion(0, 3);
        await userEvent.type(programmatic, "Z");
        expect(editableText(programmatic)).toBe("Zdef");
        const tabbed = await renderUnfocusedEntry("tabbed", "Initial");
        await userEvent.tab(tabbed);
        expect(tabbed.getSelectionBounds()).toEqual([true, 0, "Initial".length]);
        await userEvent.type(tabbed, "typed");
        expect(editableText(tabbed)).toBe("typed");
        expect(bufferText(await typeOverTextViewSelection("abcdef", "abcdef".length))).toBe("Z");
    });

    it("replaces a selection with a typed key in one change, so a controlled search entry keeps the key", async () => {
        const Palette = () => {
            const [query, setQuery] = useState(">");

            return (
                <GtkSearchEntry text={query} searchDelay={0} onSearchChanged={(entry) => setQuery(entry.getText())} />
            );
        };

        const { findByRole } = await renderScoped(<Palette />);
        const entry = await findByRole(Gtk.AccessibleRole.SEARCH_BOX, { as: Gtk.SearchEntry });
        const changes: string[] = [];

        entry.connect("changed", () => {
            changes.push(entry.getText());
        });

        await userEvent.type(entry, "toggle", { initialSelectionStart: 0, initialSelectionEnd: 1 });
        expect(changes[0]).toBe("t");
        expect(entry).toHaveDisplayValue("toggle");
    });

    it("leaves a non-editable entry's and text view's selected text alone", async () => {
        const entry = await renderTextBox("Locked");
        entry.setEditable(false);
        entry.selectRegion(0, "Locked".length);
        await userEvent.type(entry, "Z");
        expect(editableText(entry)).toBe("Locked");
        const view = await renderTextView();
        await userEvent.type(view, "Locked");
        view.setEditable(false);
        const buffer = view.getBuffer();
        buffer.selectRange(buffer.getIterAtOffset(0), buffer.getIterAtOffset(6));
        await userEvent.type(view, "Z");
        expect(bufferText(view)).toBe("Locked");
    });

    it("undoes a replacement in one step in an entry, and in two in a text view over more than a character", async () => {
        const entry = await renderTextBox();
        await userEvent.type(entry, "hello");
        entry.selectRegion(0, 5);
        await userEvent.type(entry, "Z");
        await userEvent.keyboard(entry, "{Control>}z{/Control}");
        expect(editableText(entry)).toBe("hello");
        await userEvent.keyboard(entry, "{Control>}z{/Control}");
        expect(editableText(entry)).toBe("");
        const multiple = await typeOverTextViewSelection("hello", "hello".length);
        await userEvent.keyboard(multiple, "{Control>}z{/Control}");
        expect(bufferText(multiple)).toBe("");
        await userEvent.keyboard(multiple, "{Control>}z{/Control}");
        expect(bufferText(multiple)).toBe("hello");
        const single = await typeOverTextViewSelection("hello", 1);
        expect(bufferText(single)).toBe("Zello");
        await userEvent.keyboard(single, "{Control>}z{/Control}");
        expect(bufferText(single)).toBe("hello");
    });

    it("presses key descriptors, so Enter submits an entry, an entry row and a spin button", async () => {
        const activations: string[] = [];

        const { findByRole, findByName } = await renderColumn(
            <>
                <GtkEntry name="entry" onActivate={(entry) => activations.push(entry.getText())} />
                <AdwEntryRow name="row" title="Title" onEntryActivated={(row) => activations.push(row.getText())} />
                <GtkSpinButton name="spin" adjustment={new Gtk.Adjustment({ upper: 10, stepIncrement: 1 })} />
            </>,
        );

        await userEvent.type(await findByName("entry"), "Celebrate{Enter}");
        await userEvent.type(await findByName("row"), "Party{Enter}");
        const spin = await findByRole(Gtk.AccessibleRole.SPIN_BUTTON, { as: Gtk.SpinButton });
        await userEvent.type(spin, "{Backspace}4{Enter}");
        expect(activations).toEqual(["Celebrate", "Party"]);
        expect(spin.getValue()).toBe(4);
    });

    it("edits with Backspace and arrow keys, holds modifiers, and types a doubled brace literally", async () => {
        const entry = await renderTextBox();
        await userEvent.type(entry, "{{tex{Backspace}{Backspace}{ArrowLeft}a{End}}");
        expect(editableText(entry)).toBe("{at}");
        await userEvent.type(entry, "{Control>}a{/Control}Z");
        expect(editableText(entry)).toBe("Z");
        const view = await renderTextView();
        await userEvent.type(view, "one{Enter}two");
        expect(bufferText(view)).toBe("one\ntwo");
    });

    it("moves focus on Tab between the fields it types into, and types on into the newly focused one", async () => {
        const { findByName } = await renderColumn(
            <>
                <GtkEntry name="first" />
                <GtkEntry name="second" />
            </>,
        );

        const first = await findByName("first", { as: Gtk.Entry });
        const second = await findByName("second", { as: Gtk.Entry });
        await userEvent.type(first, "Ada{Tab}Lovelacee{Backspace}");
        expect(second).toHaveFocus();
        expect(first.getText()).toBe("Ada");
        expect(second.getText()).toBe("Lovelace");
    });

    it("repeats a key held for a count", async () => {
        const entry = await renderTextBox();
        await userEvent.type(entry, "abcde{Backspace>3/}f");
        expect(editableText(entry)).toBe("abf");
    });

    it("throws on an unknown or unclosed key descriptor without typing", async () => {
        const entry = await renderTextBox();
        await expect(userEvent.type(entry, "a{Unknown}")).rejects.toThrow();
        await expect(userEvent.type(entry, "a{Enter")).rejects.toThrow();
        expect(editableText(entry)).toBe("");
    });

    it("throws when the widget is not editable", async () => {
        await expect(actOnPlainButton((button) => userEvent.type(button, "text"))).rejects.toThrow();
    });
});

describe("userEvent.clear", () => {
    it("empties an entry, and does so while a modifier is held without dispatching keys", async () => {
        const plain = await renderTextBox("Some text");
        await userEvent.clear(plain);
        expect(editableText(plain)).toBe("");
        const presses: number[] = [];
        const edits: string[] = [];

        const { findByRole } = await renderScoped(
            <GtkEntry
                text="abc"
                controllers={
                    <GtkEventControllerKey
                        onKeyPressed={(keyval) => {
                            presses.push(keyval);

                            return Gdk.EVENT_PROPAGATE;
                        }}
                    />
                }
            />,
        );

        const entry = await findByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.Entry });

        entry.connect("delete-text", () => {
            edits.push("delete-text");
        });

        entry.connect("changed", () => {
            edits.push("changed");
        });

        const user = userEvent.setup();
        await user.keyboard(entry, "{Shift>}");
        await user.clear(entry);
        await user.keyboard(entry, "{/Shift}");
        expect(editableText(entry)).toBe("");
        expect(edits).toEqual(["delete-text", "changed"]);
        expect(presses).toEqual([Gdk.KEY_Shift_L]);
    });

    it("throws for a widget that is not editable, refuses edits or blocks the deletion", async () => {
        await expect(actOnPlainButton((button) => userEvent.clear(button))).rejects.toThrow();
        const locked = await renderScoped(<GtkEntry text="Locked" editable={false} />);
        await expect(userEvent.clear(await locked.findByRole(Gtk.AccessibleRole.TEXT_BOX))).rejects.toThrow();
        const refusing = await renderScoped(<GtkEntry text="abc" />);
        const blocked = await refusing.findByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.Entry });

        blocked.connect("delete-text", () => {
            GObject.signalStopEmissionByName(blocked, "delete-text");
        });

        await expect(userEvent.clear(blocked)).rejects.toThrow();
        expect(editableText(blocked)).toBe("abc");
    });

    it("throws, leaving the text intact, when a tag protects part of a text view", async () => {
        await render(
            <GtkTextView
                buffer={
                    <GtkTextBuffer>
                        {"erasable "}
                        <GtkTextTag name="keep" editable={false}>
                            prompt
                        </GtkTextTag>
                    </GtkTextBuffer>
                }
            />,
        );

        const view = await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.TextView });
        await expect(userEvent.clear(view)).rejects.toThrow();
        expect(bufferText(view)).toBe("erasable prompt");
    });
});

describe("userEvent.tab", () => {
    it("moves focus forward, and backward when shift is held", async () => {
        const { findByRole } = await renderColumn(
            <>
                <GtkButton label="First" />
                <GtkButton label="Second" />
            </>,
        );

        const first = await findByRole(Gtk.AccessibleRole.BUTTON, { name: "First" });
        const second = await findByRole(Gtk.AccessibleRole.BUTTON, { name: "Second" });
        first.grabFocus();
        await userEvent.tab(first);
        expect(second.isFocus()).toBe(true);
        await userEvent.tab(second, { isShiftHeld: true });
        expect(first.isFocus()).toBe(true);
    });
});

describe("userEvent clipboard", () => {
    it("copies, cuts and pastes a selection between editables, and pastes explicit text", async () => {
        const copied = await renderSelectedEntryPair("copy me");
        await userEvent.copy(copied.source);
        await userEvent.paste(copied.dest);
        expect(editableText(copied.dest)).toBe("copy me");
        const cut = await renderSelectedEntryPair("cut me");
        await userEvent.cut(cut.source);
        expect(editableText(cut.source)).toBe("");
        await userEvent.paste(cut.dest);
        expect(editableText(cut.dest)).toBe("cut me");
        await userEvent.paste(cut.source, "pasted literal");
        expect(editableText(cut.source)).toBe("pasted literal");
    });

    it("replaces a selection and undoes the paste, in an entry and in a text view", async () => {
        const { source } = await renderSelectedEntryPair("replace me");
        await userEvent.paste(source, "pasted");
        expect(editableText(source)).toBe("pasted");
        await userEvent.keyboard(source, "{Control>}z{/Control}");
        expect(editableText(source)).toBe("");
        await userEvent.keyboard(source, "{Control>}z{/Control}");
        expect(editableText(source)).toBe("replace me");
        const view = await renderTextView();
        await userEvent.type(view, "replace me");
        const buffer = view.getBuffer();
        buffer.selectRange(buffer.getIterAtOffset(0), buffer.getIterAtOffset("replace me".length));
        await userEvent.paste(view, "pasted");
        expect(bufferText(view)).toBe("pasted");
        await userEvent.keyboard(view, "{Control>}z{/Control}");
        expect(bufferText(view)).toBe("replace me");
    });

    it("throws when the widget is not editable", async () => {
        await expect(actOnPlainButton((button) => userEvent.copy(button))).rejects.toThrow();
        await expect(actOnPlainButton((button) => userEvent.paste(button, "text"))).rejects.toThrow();
    });
});

describe("userEvent.selectOptions", () => {
    it("selects by index in a drop-down and in a list box, and deselects from a list box", async () => {
        const dropdown = await renderDropDown(["Option A", "Option B", "Option C"]);
        await userEvent.selectOptions(dropdown, 1);
        expect((dropdown as Gtk.DropDown).getSelected()).toBe(1);
        const single = await renderTwoItemListBox();
        await userEvent.selectOptions(single, 0);
        expect((single as Gtk.ListBox).getSelectedRow()).not.toBeNull();
        const multiple = await renderTwoItemListBox(Gtk.SelectionMode.MULTIPLE);
        await userEvent.selectOptions(multiple, [0, 1]);
        await userEvent.deselectOptions(multiple, 0);
        expect((multiple as Gtk.ListBox).getSelectedRows()).toHaveLength(1);
    });

    it("throws for a widget that is not selectable, has no indexed children or takes one option", async () => {
        await expect(actOnPlainButton((button) => userEvent.selectOptions(button, 0))).rejects.toThrow();
        await expect(actOnPlainButton((button) => userEvent.deselectOptions(button, 0))).rejects.toThrow();
        const dropdown = await renderDropDown(["A", "B"]);
        await expect(userEvent.selectOptions(dropdown, [0, 1])).rejects.toThrow();
        await expect(userEvent.deselectOptions(dropdown, 0)).rejects.toThrow();
    });

    it("rejects option labels and positions past the last item without changing the selection", async () => {
        const dropdown = await renderDropDown(["Option A", "Option B", "Option C"]);
        await expect(userEvent.selectOptions(dropdown, 3)).rejects.toThrow(RangeError);

        await expect(Reflect.apply(userEvent.selectOptions, userEvent, [dropdown, "Option B"])).rejects.toThrow(
            TypeError,
        );

        expect((dropdown as Gtk.DropDown).getSelected()).toBe(0);
        const list = await renderTwoItemListBox(Gtk.SelectionMode.MULTIPLE);
        const selectedRows = (list as Gtk.ListBox).getSelectedRows();
        await expect(userEvent.selectOptions(list, [0, 2])).rejects.toThrow(RangeError);
        await expect(userEvent.deselectOptions(list, -1)).rejects.toThrow(RangeError);
        expect((list as Gtk.ListBox).getSelectedRows()).toEqual(selectedRows);
    });
});

describe("userEvent.hover", () => {
    const renderRow = async () => {
        const events: string[] = [];

        const tracked = (name: string): ReactNode => (
            <GtkEventControllerMotion
                onEnter={(_x, _y, self) => events.push(`${name} enter ${self.containsPointer()} ${self.isPointer()}`)}
                onLeave={(self) => events.push(`${name} leave ${self.containsPointer()} ${self.isPointer()}`)}
                onMotion={() => events.push(`${name} motion`)}
            />
        );

        const { findByName } = await renderScoped(
            <GtkBox name="row" controllers={tracked("row")}>
                <GtkLabel name="left" label="Left" hexpand controllers={tracked("left")} />
                <GtkLabel name="middle" label="Middle" hexpand controllers={tracked("middle")} />
                <GtkLabel name="right" label="Right" hexpand controllers={tracked("right")} />
            </GtkBox>,
        );

        return {
            events,
            row: await findByName("row"),
            left: await findByName("left"),
            right: await findByName("right"),
        };
    };

    it("leaves from the point it hovered, not the widget's center", async () => {
        const { events, row } = await renderRow();
        await userEvent.hover(row, { x: 2, y: 2 });
        await userEvent.unhover(row);

        expect(events).toEqual([
            "row enter true false",
            "left enter true true",
            "left motion",
            "row motion",
            "left leave true true",
            "row leave true false",
        ]);
    });

    it("leaves the widget it hovered before when it hovers another", async () => {
        const { events, left, right } = await renderRow();
        await userEvent.hover(left);
        await userEvent.hover(right);

        expect(events).toEqual([
            "row enter true false",
            "left enter true true",
            "left motion",
            "row motion",
            "left leave true true",
            "right enter true true",
            "right motion",
            "row motion",
        ]);
    });

    it("moves within the widget it hovers without entering it again", async () => {
        const { events, left } = await renderRow();
        await userEvent.hover(left);
        await userEvent.hover(left, { x: 1, y: 1 });

        expect(events).toEqual([
            "row enter true false",
            "left enter true true",
            "left motion",
            "row motion",
            "left motion",
            "row motion",
        ]);
    });

    it("lets motion and proximity handlers read the held modifiers, which crossings do not have", async () => {
        const log: string[] = [];

        await render(
            <GtkDrawingArea
                accessibleRole={Gtk.AccessibleRole.IMG}
                accessibleLabel="Canvas"
                contentWidth={150}
                contentHeight={100}
                controllers={[
                    <GtkGestureStylus
                        key="stylus"
                        stylusOnly={false}
                        onProximity={(_x, _y, self) => log.push(`proximity ${String(self.getCurrentEventState())}`)}
                    />,
                    <GtkEventControllerMotion
                        key="motion"
                        onEnter={(_x, _y, self) => log.push(`enter ${String(self.getCurrentEventState())}`)}
                        onMotion={(_x, _y, self) => log.push(`motion ${String(self.getCurrentEventState())}`)}
                        onLeave={(self) => log.push(`leave ${String(self.getCurrentEventState())}`)}
                    />,
                ]}
            />,
        );

        const canvas = await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Canvas" });
        await userEvent.keyboard(canvas, "{Control>}");
        await userEvent.hover(canvas, { x: 12, y: 8 });
        await userEvent.unhover(canvas);
        const control = String(Gdk.ModifierType.CONTROL_MASK);
        expect(log).toEqual(["enter 0", `motion ${control}`, `proximity ${control}`, "leave 0"]);
    });
});

describe("userEvent gestures", () => {
    it("pinch at the given point, or the widget's center, in the coordinates of the gesture's widget", async () => {
        const centers: (string | number)[][] = [];

        await render(
            <GtkBox
                marginStart={30}
                halign={Gtk.Align.START}
                controllers={
                    <>
                        <GtkGestureZoom
                            onScaleChanged={(_scale, gesture) => {
                                centers.push(["zoom", ...gesture.getBoundingBoxCenter().slice(1).map(Number)]);
                            }}
                        />
                        <GtkGestureRotate
                            onAngleChanged={(_angle, _delta, gesture) => {
                                centers.push(["rotate", ...gesture.getBoundingBoxCenter().slice(1).map(Number)]);
                            }}
                        />
                    </>
                }
            >
                <GtkDrawingArea name="timeline" marginStart={10} contentWidth={200} contentHeight={100} />
            </GtkBox>,
        );

        const timeline = screen.getByName("timeline");
        await userEvent.zoom(timeline, 1.5);
        await userEvent.zoom(timeline, 1.5, { x: 160, y: 40 });
        await userEvent.rotate(timeline, 1, undefined, { x: 20 });

        expect(centers).toEqual([
            ["rotate", 110, 50],
            ["zoom", 110, 50],
            ["rotate", 170, 40],
            ["zoom", 170, 40],
            ["rotate", 30, 50],
            ["zoom", 30, 50],
        ]);
    });

    it("emit rotate, zoom, swipe and long press on the widget's own gesture controllers", async () => {
        const angleChanges: [number, number][] = [];

        const rotateGesture = (
            <GtkGestureRotate
                onAngleChanged={(angle, delta) => {
                    angleChanges.push([angle, delta]);
                }}
            />
        );

        const rotated = await renderGesturedLabel("rotated", "Rotate me", rotateGesture);
        await userEvent.rotate(rotated, 1.25);
        expect(angleChanges.at(-1)).toEqual([1.25, 1.25]);
        await userEvent.rotate(rotated, 2, 0.5);
        expect(angleChanges.at(-1)).toEqual([2, 0.5]);
        const scaleChanges: number[] = [];

        const zoomGesture = (
            <GtkGestureZoom
                onScaleChanged={(scale) => {
                    scaleChanges.push(scale);
                }}
            />
        );

        const zoomed = await renderGesturedLabel("zoomed", "Zoom me", zoomGesture);
        await userEvent.zoom(zoomed, 1.5);
        expect(scaleChanges).toEqual([1.5]);
        const swipes: [number, number][] = [];

        const swiped = await renderGesturedLabel(
            "swiped",
            "Swipe me",
            <GtkGestureSwipe
                onSwipe={(velocityX, velocityY) => {
                    swipes.push([velocityX, velocityY]);
                }}
            />,
        );

        await userEvent.swipe(swiped, 200, -100);
        expect(swipes).toEqual([[200, -100]]);
    });

    it("emit each gesture's begin and end with its own signals", async () => {
        const log: string[] = [];

        const lifecycle = (name: string) => ({
            onBegin: () => log.push(`${name} begin`),
            onEnd: () => log.push(`${name} end`),
        });

        const record = async (interact: () => Promise<void>): Promise<string[]> => {
            log.length = 0;
            await interact();

            return [...log];
        };

        const dragged = await renderGesturedLabel(
            "dragged",
            "Drag me",
            <GtkGestureDrag
                {...lifecycle("drag")}
                onDragBegin={() => log.push("drag-begin")}
                onDragUpdate={() => log.push("drag-update")}
                onDragEnd={() => log.push("drag-end")}
            />,
        );

        const pressed = await renderGesturedLabel(
            "pressed",
            "Press me",
            <GtkGestureLongPress {...lifecycle("long press")} onPressed={() => log.push("pressed")} />,
        );

        const swiped = await renderGesturedLabel(
            "swiped",
            "Swipe me",
            <GtkGestureSwipe {...lifecycle("swipe")} onSwipe={(x, y) => log.push(`swipe ${String(x)},${String(y)}`)} />,
        );

        const zoomed = await renderGesturedLabel(
            "zoomed",
            "Zoom me",
            <GtkGestureZoom {...lifecycle("zoom")} onScaleChanged={(scale) => log.push(`scale ${String(scale)}`)} />,
        );

        const rotated = await renderGesturedLabel(
            "rotated",
            "Rotate me",
            <GtkGestureRotate
                {...lifecycle("rotate")}
                onAngleChanged={(angle) => log.push(`angle ${String(angle)}`)}
            />,
        );

        expect(await record(() => userEvent.drag(dragged, 30, 0, { steps: 1 }))).toEqual([
            "drag begin",
            "drag-begin",
            "drag-update",
            "drag end",
            "drag-end",
        ]);

        expect(await record(() => userEvent.longPress(pressed))).toEqual([
            "long press begin",
            "pressed",
            "long press end",
        ]);

        expect(await record(() => userEvent.swipe(swiped, 200, -100))).toEqual([
            "swipe begin",
            "swipe end",
            "swipe 200,-100",
        ]);

        expect(await record(() => userEvent.zoom(zoomed, 2))).toEqual(["zoom begin", "scale 2", "zoom end"]);
        expect(await record(() => userEvent.rotate(rotated, 1))).toEqual(["rotate begin", "angle 1", "rotate end"]);
    });

    it("report the held modifiers to the handlers of each event, and none to a long press's timer", async () => {
        const log: string[] = [];

        const logState = (name: string, self: Gtk.EventController) =>
            log.push(`${name} ${String(self.getCurrentEventState())}`);

        const pressed = await renderGesturedLabel(
            "pressed",
            "Press me",
            <GtkGestureLongPress
                onBegin={(_sequence, self) => logState("long press begin", self)}
                onPressed={(_x, _y, self) => logState("pressed", self)}
            />,
        );

        const swiped = await renderGesturedLabel(
            "swiped",
            "Swipe me",
            <GtkGestureSwipe
                onUpdate={(_sequence, self) => logState("swipe update", self)}
                onSwipe={(_x, _y, self) => logState("swipe", self)}
            />,
        );

        await userEvent.keyboard(pressed, "{Control>}");
        await userEvent.longPress(pressed);
        await userEvent.swipe(swiped, 200, 0);
        const held = String(Gdk.ModifierType.CONTROL_MASK);
        const moving = String(Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.BUTTON1_MASK);
        expect(log).toEqual([`long press begin ${held}`, "pressed 0", `swipe update ${moving}`, `swipe ${moving}`]);
    });

    it("emit a long press at the given coordinates, or at the widget's center", async () => {
        const presses: [number, number][] = [];

        const label = await renderGesturedLabel(
            "long-pressed",
            "Long press me",
            <GtkGestureLongPress
                onPressed={(x, y) => {
                    presses.push([x, y]);
                }}
            />,
        );

        await userEvent.longPress(label, 50, 75);
        expect(presses[0]).toEqual(approximately(50, 75));
        await userEvent.longPress(label);
        expect(presses[1]).toEqual(approximately(label.getWidth() / 2, label.getHeight() / 2));
    });

    it("dispatch to the nearest ancestor with the gesture, in that ancestor's coordinates", async () => {
        const presses: [number, number][] = [];
        const swipes: [number, number][] = [];

        const { findByName } = await renderScoped(
            <GtkBox
                orientation={Gtk.Orientation.VERTICAL}
                controllers={[
                    <GtkGestureSwipe
                        key="swipe"
                        onSwipe={(velocityX, velocityY) => {
                            swipes.push([velocityX, velocityY]);
                        }}
                    />,
                    <GtkGestureLongPress
                        key="long-press"
                        onPressed={(x, y) => {
                            presses.push([x, y]);
                        }}
                    />,
                ]}
            >
                <GtkBox
                    controllers={
                        <GtkGestureLongPress
                            propagationPhase={Gtk.PropagationPhase.NONE}
                            onPressed={() => {
                                presses.push([-1, -1]);
                            }}
                        />
                    }
                >
                    <GtkLabel name="nested-gesture" marginStart={10} marginTop={20}>
                        Nested
                    </GtkLabel>
                </GtkBox>
            </GtkBox>,
        );

        const label = await findByName("nested-gesture");
        await userEvent.longPress(label, 1, 2);
        expect(presses).toEqual([approximately(11, 22)]);
        await userEvent.swipe(label, 5, 6);

        expect(swipes).toEqual([
            [0, 0],
            [5, 6],
        ]);
    });

    it.each(PRESS_CASES)(
        "long-presses $name for the gestures around it as far as GTK's own let it",
        async ({ child, find, held }) => {
            const log: string[] = [];

            await render(
                <GtkBox
                    halign={Gtk.Align.START}
                    controllers={
                        <GtkGestureLongPress onPressed={() => log.push("held")} onCancel={() => log.push("cancel")} />
                    }
                >
                    {child}
                </GtkBox>,
            );

            await userEvent.longPress(find());
            expect(log).toEqual(held);
        },
    );

    it("swipes over an entry without reaching the swipe gesture around it", async () => {
        const swipes = callCounter();

        await renderColumn(
            <GtkBox controllers={<GtkGestureSwipe onSwipe={swipes.callback} />}>
                <GtkEntry text="Name" />
                <GtkLabel label="Plain" />
            </GtkBox>,
        );

        await userEvent.swipe(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX), 200, 0);
        expect(swipes.count).toBe(0);
        await userEvent.swipe(screen.getByText("Plain"), 200, 0);
        expect(swipes.count).toBe(1);
    });

    it("throws when the widget has no matching gesture controller", async () => {
        await render(<GtkLabel name="no-gesture">No gesture</GtkLabel>);
        const label = await screen.findByName("no-gesture");
        await expect(userEvent.rotate(label, 1)).rejects.toThrow();
        await expect(userEvent.drop(label, "x")).rejects.toThrow();
    });
});

const PRESS_CASES: PressCase[] = [
    {
        name: "an entry",
        child: <GtkEntry text="Name" />,
        find: () => screen.getByRole(Gtk.AccessibleRole.TEXT_BOX),
        dragged: [],
        held: [],
    },
    {
        name: "a selectable label",
        child: <GtkLabel label="Selectable" selectable />,
        find: () => screen.getByText("Selectable"),
        dragged: [],
        held: [],
    },
    {
        name: "an editable label",
        child: <GtkEditableLabel text="Draft" />,
        find: () => screen.getByText("Draft"),
        dragged: [],
        held: [],
    },
    {
        name: "a spin button's button",
        child: <GtkSpinButton adjustment={<GtkAdjustment upper={50} stepIncrement={1} />} />,
        find: () => spinButtonPart("up"),
        dragged: [],
        held: [],
    },
    {
        name: "a button",
        child: <GtkButton label="Open" />,
        find: () => screen.getByRole(Gtk.AccessibleRole.BUTTON),
        dragged: ["begin", "cancel", "end"],
        held: ["held", "cancel"],
    },
    {
        name: "a list box row",
        child: (
            <GtkListBox>
                <GtkListBoxRow>
                    <GtkLabel label="Row" />
                </GtkListBoxRow>
            </GtkListBox>
        ),
        find: () => screen.getByText("Row"),
        dragged: ["begin", "end"],
        held: ["held"],
    },
    {
        name: "a label",
        child: <GtkLabel label="Plain" />,
        find: () => screen.getByText("Plain"),
        dragged: ["begin", "end"],
        held: ["held"],
    },
];

describe("userEvent.drag", () => {
    it.each(PRESS_CASES)(
        "gives the gestures around $name what GTK's own leaves them",
        async ({ child, find, dragged }) => {
            const log: string[] = [];

            await render(
                <GtkBox
                    halign={Gtk.Align.START}
                    controllers={
                        <GtkGestureDrag
                            onDragBegin={() => log.push("begin")}
                            onCancel={() => log.push("cancel")}
                            onDragEnd={() => log.push("end")}
                        />
                    }
                >
                    {child}
                </GtkBox>,
            );

            await userEvent.drag(find(), 40, 0);
            expect(log).toEqual(dragged);
        },
    );

    it("neither clicks a button it leaves nor activates a list box row it crosses", async () => {
        const log: string[] = [];

        await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL} controllers={<GtkGestureDrag />}>
                <GtkButton label="Open" onClicked={() => log.push("clicked")} />
                <GtkListBox onRowActivated={() => log.push("activated")}>
                    <GtkListBoxRow>
                        <GtkLabel label="First" />
                    </GtkListBoxRow>
                    <GtkListBoxRow>
                        <GtkLabel label="Second" />
                    </GtkListBoxRow>
                </GtkListBox>
            </GtkBox>,
        );

        const row = screen.getByText("First");
        await userEvent.drag(screen.getByRole(Gtk.AccessibleRole.BUTTON), 0, 200);
        await userEvent.drag(row, 0, row.getHeight());
        await userEvent.drag(row, 12, 0);
        expect(log).toEqual([]);
    });

    it("emits drag-begin, one drag-update per step and drag-end, interpolating the offsets", async () => {
        const events: string[] = [];
        const recorded = await renderGesturedLabel("dragged", "Drag me", <GtkGestureDrag {...record(events)} />);
        await userEvent.drag(recorded, 30, -15);
        expect(events).toEqual(["begin", "update", "update", "end"]);
        const single = await renderDragUpdateCapture();
        await userEvent.drag(single.label, 30, -15, { steps: 1 });
        expect(single.updates).toEqual([approximately(30, -15)]);
        const stepped = await renderDragUpdateCapture();
        await userEvent.drag(stepped.label, 40, -20, { steps: 4 });

        expect(stepped.updates).toEqual([
            approximately(10, -5),
            approximately(20, -10),
            approximately(30, -15),
            approximately(40, -20),
        ]);
    });

    it("reports each offset from where the widget is after it followed the previous one", async () => {
        const offsets: number[] = [];

        const Handle = () => {
            const [start, setStart] = useState(0);

            return (
                <GtkLabel
                    label="Resize"
                    halign={Gtk.Align.START}
                    marginStart={start}
                    controllers={
                        <GtkGestureDrag
                            onDragUpdate={(dx) => {
                                offsets.push(dx);
                                setStart(dx);
                            }}
                            onDragEnd={(dx) => {
                                offsets.push(dx);
                            }}
                        />
                    }
                />
            );
        };

        await render(<Handle />);
        await userEvent.drag(screen.getByText("Resize"), 40, 0, { steps: 4 });
        expect(offsets).toEqual([10, 10, 20, 20, 20]);
    });

    it("emits explicit intermediate offsets before the final one", async () => {
        const { label, updates } = await renderDragUpdateCapture();

        await userEvent.drag(label, 40, -20, {
            offsets: [
                { x: 5, y: 0 },
                { x: 25, y: -10 },
            ],
        });

        expect(updates).toEqual([approximately(5, 0), approximately(25, -10), approximately(40, -20)]);
    });

    it("delivers each step to the gestures of the widget and its ancestors, and cancels the others on a claim", async () => {
        const log: string[] = [];

        await render(
            <GtkBox
                accessibleLabel="Week"
                accessibleRole={Gtk.AccessibleRole.GROUP}
                controllers={[
                    <GtkGestureDrag
                        key="drag"
                        onDragBegin={() => log.push("grid drag-begin")}
                        onCancel={() => log.push("grid cancel")}
                        onDragEnd={(_dx, _dy, gesture) =>
                            log.push(`grid drag-end (start point known: ${String(gesture.getStartPoint()[0])})`)
                        }
                    />,
                    <GtkGestureClick
                        key="click"
                        onPressed={() => log.push("grid pressed")}
                        onStopped={() => log.push("grid stopped")}
                    />,
                ]}
            >
                <GtkBox
                    accessibleLabel="Design review"
                    accessibleRole={Gtk.AccessibleRole.GROUP}
                    halign={Gtk.Align.START}
                    valign={Gtk.Align.START}
                    marginStart={100}
                    marginTop={100}
                    widthRequest={120}
                    heightRequest={60}
                    controllers={[
                        <GtkGestureDrag
                            key="drag"
                            onDragBegin={() => log.push("card drag-begin")}
                            onDragUpdate={(dx, dy, gesture) => {
                                if (Math.hypot(dx, dy) >= 8) {
                                    gesture.setState(Gtk.EventSequenceState.CLAIMED);
                                }
                            }}
                            onDragEnd={() => log.push("card drag-end")}
                        />,
                        <GtkGestureClick
                            key="click"
                            onPressed={() => log.push("card pressed")}
                            onStopped={() => log.push("card stopped")}
                        />,
                    ]}
                >
                    <GtkLabel label="Design review" />
                </GtkBox>
            </GtkBox>,
        );

        const card = await screen.findByRole(Gtk.AccessibleRole.GROUP, { name: "Design review" });
        await userEvent.drag(card, 120, 60, { startX: 20, startY: 20 });

        expect(log).toEqual([
            "card pressed",
            "card drag-begin",
            "grid pressed",
            "grid drag-begin",
            "card stopped",
            "grid stopped",
            "grid cancel",
            "grid drag-end (start point known: false)",
            "card drag-end",
        ]);
    });

    it("runs only the drag gestures listening for the pressed button", async () => {
        const paints: number[] = [];
        const pans: number[] = [];

        await render(
            <GtkDrawingArea
                contentWidth={200}
                contentHeight={200}
                accessibleRole={Gtk.AccessibleRole.IMG}
                accessibleLabel="Canvas"
                controllers={[
                    <GtkGestureDrag key="paint" button={Gdk.BUTTON_PRIMARY} onDragUpdate={(dx) => paints.push(dx)} />,
                    <GtkGestureDrag key="pan" button={Gdk.BUTTON_MIDDLE} onDragUpdate={(dx) => pans.push(dx)} />,
                ]}
            />,
        );

        const canvas = await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Canvas" });
        await userEvent.drag(canvas, 50, 0);
        await userEvent.drag(canvas, 30, 0, { button: Gdk.BUTTON_MIDDLE, steps: 1 });
        expect(paints).toEqual(approximately(25, 50));
        expect(pans).toEqual(approximately(30));
    });

    it("renders between steps, so each handler reads the state an earlier one set", async () => {
        const Handle = () => {
            const [position, setPosition] = useState(0);
            const [origin, setOrigin] = useState<number | null>(null);

            return (
                <GtkBox
                    widthRequest={200}
                    heightRequest={40}
                    accessibleRole={Gtk.AccessibleRole.SLIDER}
                    accessibleLabel="Handle"
                    controllers={
                        <GtkGestureDrag
                            onDragBegin={() => setOrigin(position)}
                            onDragUpdate={(dx) => {
                                if (origin !== null) {
                                    setPosition(origin + dx);
                                }
                            }}
                            onDragEnd={() => setOrigin(null)}
                        />
                    }
                >
                    <GtkLabel label={`At ${String(Math.round(position))}`} />
                </GtkBox>
            );
        };

        await render(<Handle />);
        await userEvent.drag(await screen.findByRole(Gtk.AccessibleRole.SLIDER, { name: "Handle" }), 30, 0);
        expect(screen.queryByText("At 30")).not.toBeNull();
    });

    it("reports a realistic start point and offset to the handlers", async () => {
        const started = await renderDragSelfCapture((self) => self.getStartPoint());
        await userEvent.drag(started.label, 30, -15, { startX: 50, startY: 25 });
        expect(started.values[0]).toEqual(approximately(true, 50, 25));
        const offset = await renderDragSelfCapture((self) => self.getOffset());
        await userEvent.drag(offset.label, 40, -20);
        expect(offset.values).toEqual([approximately(true, 20, -10), approximately(true, 40, -20)]);
    });

    it("moves the pointer for the motion controllers of the pressed widget and its ancestors, wherever it goes", async () => {
        const log: string[] = [];

        const logMotion = (name: string) => (x: number, y: number) =>
            log.push(`${name} motion ${String(x)},${String(y)}`);

        await render(
            <GtkBox
                controllers={[
                    <GtkEventControllerMotion key="bubble" onMotion={logMotion("board")} />,
                    <GtkEventControllerMotion
                        key="capture"
                        propagationPhase={Gtk.PropagationPhase.CAPTURE}
                        onMotion={logMotion("board capture")}
                    />,
                ]}
            >
                <GtkDrawingArea
                    accessibleRole={Gtk.AccessibleRole.IMG}
                    accessibleLabel="Pad"
                    contentWidth={150}
                    contentHeight={100}
                    controllers={[
                        <GtkGestureDrag
                            key="drag"
                            onDragUpdate={(dx, dy) => log.push(`pad drag-update ${String(dx)},${String(dy)}`)}
                        />,
                        <GtkEventControllerMotion key="motion" onMotion={logMotion("pad")} />,
                    ]}
                />
                <GtkDrawingArea
                    contentWidth={150}
                    contentHeight={100}
                    controllers={<GtkEventControllerMotion onMotion={logMotion("other")} />}
                />
            </GtkBox>,
        );

        const pad = await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Pad" });
        await userEvent.drag(pad, 150, 10, { startX: 20, startY: 20, offsets: [{ x: 20, y: 0 }] });

        expect(log).toEqual([
            "board capture motion 40,20",
            "pad motion 40,20",
            "pad drag-update 20,0",
            "board motion 40,20",
            "board capture motion 170,30",
            "pad motion 170,30",
            "pad drag-update 150,10",
            "board motion 170,30",
        ]);
    });

    it("reports the held modifiers to its handlers, and the pressed button after the press", async () => {
        const log: string[] = [];

        const logState = (name: string, self: Gtk.EventController) =>
            log.push(`${name} ${String(self.getCurrentEventState())}`);

        await render(
            <GtkDrawingArea
                accessibleRole={Gtk.AccessibleRole.IMG}
                accessibleLabel="Pad"
                contentWidth={150}
                contentHeight={100}
                controllers={[
                    <GtkGestureClick
                        key="click"
                        onPressed={(_nPress, _x, _y, self) => logState("pressed", self)}
                        onReleased={(_nPress, _x, _y, self) => logState("released", self)}
                    />,
                    <GtkGestureDrag
                        key="drag"
                        onDragBegin={(_x, _y, self) => logState("drag-begin", self)}
                        onDragUpdate={(_x, _y, self) => logState("drag-update", self)}
                        onDragEnd={(_x, _y, self) => logState("drag-end", self)}
                    />,
                    <GtkEventControllerMotion key="motion" onMotion={(_x, _y, self) => logState("motion", self)} />,
                ]}
            />,
        );

        const pad = await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Pad" });
        await userEvent.keyboard(pad, "{Control>}");
        await userEvent.drag(pad, 20, 0, { startX: 20, startY: 20, steps: 1 });
        const held = String(Gdk.ModifierType.CONTROL_MASK);
        const pressed = String(Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.BUTTON1_MASK);

        expect(log).toEqual([
            `drag-begin ${held}`,
            `pressed ${held}`,
            `motion ${pressed}`,
            `drag-update ${pressed}`,
            `drag-end ${pressed}`,
            `released ${pressed}`,
        ]);
    });
});

describe("userEvent.stylus", () => {
    const axisText = (self: Gtk.GestureStylus, axis: Gdk.AxisUse): string => {
        const [hasValue, value] = self.getAxis(axis);

        return hasValue ? String(value) : "none";
    };

    const renderCanvas = async (name: string, gestures: ReactNode): Promise<Gtk.Widget> => {
        await render(
            <GtkDrawingArea
                accessibleRole={Gtk.AccessibleRole.IMG}
                accessibleLabel={name}
                contentWidth={200}
                contentHeight={200}
                controllers={gestures}
            />,
        );

        return screen.findByRole(Gtk.AccessibleRole.IMG, { name });
    };

    it("draws through each sample's point with the axes the tool reports there, and taps with one sample", async () => {
        const samples: string[] = [];

        const record =
            (kind: string) =>
            (x: number, y: number, self: Gtk.GestureStylus): void => {
                const axes = [Gdk.AxisUse.PRESSURE, Gdk.AxisUse.XTILT, Gdk.AxisUse.YTILT].map((axis) =>
                    axisText(self, axis),
                );

                samples.push(`${kind} ${String(x)},${String(y)} ${axes.join(" ")}`);
            };

        const canvas = await renderCanvas(
            "Canvas",
            <GtkGestureStylus onDown={record("down")} onMotion={record("motion")} onUp={record("up")} />,
        );

        await userEvent.stylus(canvas, [
            { x: 10, y: 10, pressure: 0.2, xtilt: 0.1 },
            { x: 35, y: 12, pressure: 0.5 },
            { x: 60, y: 10, pressure: 0.9, xtilt: -0.3 },
        ]);

        await userEvent.stylus(canvas, [{ x: 20, y: 30, pressure: 0.4 }]);

        expect(samples).toEqual([
            "down 10,10 0.2 0.1 0",
            "motion 35,12 0.5 0.1 0",
            "motion 60,10 0.9 -0.3 0",
            "up 60,10 0.9 -0.3 0",
            "down 20,30 0.4 0 0",
            "up 20,30 0.4 0 0",
        ]);
    });

    it("draws with a pen, or the given tool, which has the axes the samples give and no backlog", async () => {
        const tools: [Gdk.DeviceToolType | undefined, Gdk.AxisFlags | undefined][] = [];
        const backlogs: boolean[] = [];

        const canvas = await renderCanvas(
            "Canvas",
            <GtkGestureStylus
                onDown={(_x, _y, self) => {
                    const tool = self.getDeviceTool();
                    tools.push([tool?.getToolType(), tool?.getAxes()]);
                }}
                onMotion={(_x, _y, self) => {
                    backlogs.push(self.getBacklog()[0]);
                }}
            />,
        );

        await userEvent.stylus(canvas, [
            { x: 10, y: 10, pressure: 0.5 },
            { x: 20, y: 10, xtilt: 0.2 },
        ]);

        await userEvent.stylus(canvas, [{ x: 10, y: 10 }], { toolType: Gdk.DeviceToolType.ERASER });

        expect(tools).toEqual([
            [Gdk.DeviceToolType.PEN, Gdk.AxisFlags.PRESSURE | Gdk.AxisFlags.XTILT],
            [Gdk.DeviceToolType.ERASER, 0],
        ]);

        expect(backlogs).toEqual([false]);
    });

    it("presses the widget's other gestures, and the stylus gesture keeps the stroke from its ancestors", async () => {
        const log: string[] = [];

        await render(
            <GtkBox controllers={<GtkGestureClick onPressed={() => log.push("board pressed")} />}>
                <GtkDrawingArea
                    accessibleRole={Gtk.AccessibleRole.IMG}
                    accessibleLabel="Canvas"
                    contentWidth={200}
                    contentHeight={200}
                    controllers={[
                        <GtkGestureStylus
                            key="stylus"
                            onDown={() => log.push("down")}
                            onMotion={() => log.push("motion")}
                            onUp={() => log.push("up")}
                        />,
                        <GtkGestureDrag
                            key="drag"
                            onDragBegin={() => log.push("drag-begin")}
                            onDragUpdate={(dx) => log.push(`drag-update ${String(dx)}`)}
                            onDragEnd={() => log.push("drag-end")}
                        />,
                    ]}
                />
            </GtkBox>,
        );

        await userEvent.stylus(await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Canvas" }), [
            { x: 10, y: 10, pressure: 0.5 },
            { x: 40, y: 10, pressure: 0.5 },
        ]);

        expect(log).toEqual(["drag-begin", "down", "drag-update 30", "motion", "drag-end", "up"]);
    });

    it("reports the held modifiers to the handlers, and the tip once it touches", async () => {
        const log: string[] = [];

        const logState =
            (name: string) =>
            (_x: number, _y: number, self: Gtk.GestureStylus): void => {
                log.push(`${name} ${String(self.getCurrentEventState())}`);
            };

        const canvas = await renderCanvas(
            "Canvas",
            <GtkGestureStylus onDown={logState("down")} onMotion={logState("motion")} onUp={logState("up")} />,
        );

        await userEvent.keyboard(canvas, "{Control>}");

        await userEvent.stylus(canvas, [
            { x: 10, y: 10 },
            { x: 20, y: 10 },
        ]);

        const touching = String(Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.BUTTON1_MASK);
        expect(log).toEqual([`down ${String(Gdk.ModifierType.CONTROL_MASK)}`, `motion ${touching}`, `up ${touching}`]);
    });

    it("lets a mouse press the stylus gestures that are not for styluses only, with no tool and no axes", async () => {
        const log: string[] = [];

        const record =
            (kind: string) =>
            (x: number, y: number, self: Gtk.GestureStylus): void => {
                const pressure = axisText(self, Gdk.AxisUse.PRESSURE);
                const tool = self.getDeviceTool() === null ? "no tool" : "a tool";
                const surface = [Gdk.AxisUse.X, Gdk.AxisUse.Y].map((axis) => axisText(self, axis)).join(",");
                log.push(`${kind} ${String(x)},${String(y)} ${pressure} ${tool} at ${surface}`);
            };

        await render(
            <GtkBox controllers={<GtkGestureClick onPressed={() => log.push("board pressed")} />}>
                <GtkDrawingArea
                    accessibleRole={Gtk.AccessibleRole.IMG}
                    accessibleLabel="Any pointer"
                    contentWidth={100}
                    contentHeight={100}
                    controllers={<GtkGestureStylus stylusOnly={false} onDown={record("down")} onUp={record("up")} />}
                />
                <GtkDrawingArea
                    accessibleRole={Gtk.AccessibleRole.IMG}
                    accessibleLabel="Pen only"
                    contentWidth={100}
                    contentHeight={100}
                    controllers={<GtkGestureStylus onDown={record("pen down")} onUp={record("pen up")} />}
                />
            </GtkBox>,
        );

        const anyPointer = await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Any pointer" });
        const native = anyPointer.getNative();

        if (!(native instanceof Gtk.Widget)) {
            throw new Error("The canvas is not in a window");
        }

        const [, origin] = anyPointer.computePoint(native, new Graphene.Point({ x: 50, y: 50 }));
        const [offsetX, offsetY] = native.getSurfaceTransform();
        const surface = `${String(origin.x + offsetX)},${String(origin.y + offsetY)}`;
        await userEvent.pointer(anyPointer, "[MouseLeft>]");
        await userEvent.pointer(anyPointer, "[/MouseLeft]");
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Pen only" }));

        expect(log).toEqual([
            `down 50,50 none no tool at ${surface}`,
            `up 50,50 none no tool at ${surface}`,
            "board pressed",
        ]);
    });

    it("lets a hovering mouse reach the stylus gestures that are not for styluses only, which keep the motion", async () => {
        const log: string[] = [];

        await render(
            <GtkBox controllers={<GtkEventControllerMotion onMotion={() => log.push("board motion")} />}>
                <GtkDrawingArea
                    accessibleRole={Gtk.AccessibleRole.IMG}
                    accessibleLabel="Any pointer"
                    contentWidth={100}
                    contentHeight={100}
                    controllers={[
                        <GtkGestureStylus
                            key="stylus"
                            stylusOnly={false}
                            onProximity={(x, y, self) => {
                                const axes = [Gdk.AxisUse.X, Gdk.AxisUse.PRESSURE].map((axis) => axisText(self, axis));
                                const tool = self.getDeviceTool() === null ? "no tool" : "a tool";
                                log.push(`proximity ${String(x)},${String(y)} ${axes.join(" ")} ${tool}`);
                            }}
                        />,
                        <GtkEventControllerMotion
                            key="motion"
                            onMotion={(x, y) => log.push(`canvas motion ${String(x)},${String(y)}`)}
                        />,
                    ]}
                />
                <GtkDrawingArea
                    accessibleRole={Gtk.AccessibleRole.IMG}
                    accessibleLabel="Pen only"
                    contentWidth={100}
                    contentHeight={100}
                    controllers={<GtkGestureStylus onProximity={() => log.push("pen proximity")} />}
                />
            </GtkBox>,
        );

        const anyPointer = await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Any pointer" });
        const native = anyPointer.getNative();

        if (!(native instanceof Gtk.Widget)) {
            throw new Error("The canvas is not in a window");
        }

        const [, origin] = anyPointer.computePoint(native, new Graphene.Point({ x: 10, y: 20 }));
        const [offsetX] = native.getSurfaceTransform();
        await userEvent.hover(anyPointer, { x: 10, y: 20 });
        await userEvent.hover(await screen.findByRole(Gtk.AccessibleRole.IMG, { name: "Pen only" }));

        expect(log).toEqual([
            "canvas motion 10,20",
            `proximity 10,20 ${String(origin.x + offsetX)} none no tool`,
            "board motion",
        ]);
    });

    it("reports the earlier samples of a frame as the backlog of its motion", async () => {
        const log: string[] = [];
        const drawn: number[] = [];
        const { PRESSURE, X, Y, XTILT } = Gdk.AxisUse;

        const record = (kind: string, self: Gtk.GestureStylus): void => {
            const [hasBacklog, backlog] = self.getBacklog();

            const earlier = backlog.map(({ axes, flags }) =>
                [axes[X], axes[Y], axes[PRESSURE], axes[XTILT], flags].join(" "),
            );

            log.push(`${kind} ${String(hasBacklog)} ${earlier.join(", ")}`.trim());
            drawn.push(...backlog.map(({ axes }) => axes[X] ?? 0));
        };

        const canvas = await renderCanvas(
            "Canvas",
            <GtkGestureStylus
                onDown={(x, _y, self) => {
                    record("down", self);
                    drawn.push(x);
                }}
                onMotion={(x, _y, self) => {
                    record(`motion ${axisText(self, PRESSURE)}`, self);
                    drawn.push(x);
                }}
                onUp={(_x, _y, self) => {
                    record("up", self);
                }}
            />,
        );

        await userEvent.stylus(canvas, [
            { x: 10, y: 50, pressure: 0.25 },
            {
                x: 110,
                y: 50,
                pressure: 1,
                backlog: [
                    { x: 60, y: 52, xtilt: 0.5 },
                    { x: 80, y: 51, pressure: 0.75 },
                ],
            },
            { x: 120, y: 50 },
        ]);

        const flags = String(Gdk.AxisFlags.X | Gdk.AxisFlags.Y | Gdk.AxisFlags.PRESSURE | Gdk.AxisFlags.XTILT);

        expect(log).toEqual([
            "down false",
            `motion 1 true 60 52 0.25 0.5 ${flags}, 80 51 0.75 0.5 ${flags}`,
            "motion 1 false",
            "up false",
        ]);

        expect(drawn).toEqual([10, 60, 80, 110, 120]);
    });

    it.each([false, true])("lets a mouse drag draw on a canvas (in a scrolled window: %s)", async (isScrolled) => {
        const events: string[] = [];

        const canvas = (
            <GtkDrawingArea
                accessibleLabel="Canvas"
                contentWidth={150}
                contentHeight={150}
                controllers={
                    <GtkGestureStylus
                        stylusOnly={false}
                        onDown={(x) => events.push(`down ${String(x)}`)}
                        onMotion={(x) => events.push(`motion ${String(x)}`)}
                        onUp={(x) => events.push(`up ${String(x)}`)}
                    />
                }
            />
        );

        await render(isScrolled ? <GtkScrolledWindow>{canvas}</GtkScrolledWindow> : canvas);
        await userEvent.drag(screen.getByLabelText("Canvas"), 50, 0, { startX: 10, startY: 10 });
        expect(events).toEqual(["down 10", "motion 35", "motion 60", "up 60"]);
    });

    it("rejects a mouse drag on a canvas for styluses only", async () => {
        const canvas = await renderCanvas("Canvas", <GtkGestureStylus onDown={() => undefined} />);
        await expect(userEvent.drag(canvas, 50, 0)).rejects.toThrow();
    });

    it("rejects a stroke with no sample, one that presses with a backlog, or a widget with no stylus gesture", async () => {
        const canvas = await renderCanvas("Canvas", <GtkGestureStylus onDown={() => undefined} />);
        await expect(userEvent.stylus(canvas, [])).rejects.toThrow();
        await expect(userEvent.stylus(canvas, [{ x: 5, y: 5, backlog: [{ x: 1, y: 1 }] }])).rejects.toThrow();
        const plain = await renderCanvas("Plain", null);
        await expect(userEvent.stylus(plain, [{ x: 10, y: 10 }])).rejects.toThrow();
    });
});

describe("controller fan-out", () => {
    it("delivers a click's press to every gesture controller alongside the widget's own, at its center", async () => {
        const clicks = callCounter();
        const presses: [number, number, number][] = [];
        const releases = callCounter();

        await render(
            <GtkButton
                label="Fan out"
                onClicked={clicks.callback}
                controllers={
                    <GtkGestureClick
                        onPressed={(nPress, x, y) => {
                            presses.push([nPress, x, y]);
                        }}
                        onReleased={releases.callback}
                    />
                }
            />,
        );

        const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Fan out" });
        await userEvent.click(button);
        expect(clicks.count).toBe(1);
        expect(presses).toHaveLength(1);
        expect(releases.count).toBe(0);
        const [, x, y] = presses[0] ?? [];
        expect(x).toBeCloseTo(button.getWidth() / 2);
        expect(y).toBeCloseTo(button.getHeight() / 2);
        expect(x).toBeGreaterThan(0);
    });

    it("delivers hover and drag sequences to every controller of their kind", async () => {
        const firstEnter = callCounter();
        const secondEnter = callCounter();
        const firstLeave = callCounter();
        const secondLeave = callCounter();

        const hovered = await renderGesturedLabel(
            "hovered",
            "Hover me",
            <>
                <GtkEventControllerMotion onEnter={firstEnter.callback} onLeave={firstLeave.callback} />
                <GtkEventControllerMotion onEnter={secondEnter.callback} onLeave={secondLeave.callback} />
            </>,
        );

        await userEvent.hover(hovered);
        await userEvent.unhover(hovered);
        expect(firstEnter.count).toBe(1);
        expect(secondEnter.count).toBe(1);
        expect(firstLeave.count).toBe(1);
        expect(secondLeave.count).toBe(1);
        const firstEvents: string[] = [];
        const secondEvents: string[] = [];

        const dragged = await renderGesturedLabel(
            "multi-dragged",
            "Drag me",
            <>
                <GtkGestureDrag {...record(firstEvents)} />
                <GtkGestureDrag {...record(secondEvents)} />
            </>,
        );

        await userEvent.drag(dragged, 30, -15);
        expect(firstEvents).toEqual(["begin", "update", "update", "end"]);
        expect(secondEvents).toEqual(firstEvents);
    });

    it("delivers key events to every key controller", async () => {
        const firstPressed = returningCallCounter(Gdk.EVENT_PROPAGATE);
        const secondPressed = returningCallCounter(Gdk.EVENT_PROPAGATE);

        const { findByName } = await renderScoped(
            <GtkEntry
                name="multi-key"
                controllers={
                    <>
                        <GtkEventControllerKey onKeyPressed={firstPressed.callback} />
                        <GtkEventControllerKey onKeyPressed={secondPressed.callback} />
                    </>
                }
            />,
        );

        await userEvent.keyboard(await findByName("multi-key"), "{F5}");
        expect(firstPressed.count).toBe(1);
        expect(secondPressed.count).toBe(1);
    });
});

describe("userEvent.drop", () => {
    it("emits drop with a marshalled payload at the given coordinates", async () => {
        const handleString = dropHandler((value) => value.getString());
        const target = await renderDropZone("drop-zone", GObject.TYPE_STRING, handleString.onDrop);
        await userEvent.drop(target, "payload", { x: 10, y: 5 });
        expect(handleString.calls).toEqual([withinSubpixel("payload", 10, 5)]);
        const handleNumber = dropHandler((value) => value.getDouble());
        await userEvent.drop(await renderDropZone("number-zone", GObject.TYPE_DOUBLE, handleNumber.onDrop), 42);
        expect(handleNumber.calls[0]?.[0]).toBe(42);
        const handleBoolean = dropHandler((value) => value.getBoolean());
        await userEvent.drop(await renderDropZone("bool-zone", GObject.TYPE_BOOLEAN, handleBoolean.onDrop), true);
        expect(handleBoolean.calls[0]?.[0]).toBe(true);
    });

    it("gives a drop target the point as given when its widget sits at a fractional offset", async () => {
        const handleDrop = dropHandler((value) => value.getString());

        const { findByName } = await renderScoped(
            <GtkFixed>
                <GtkFixedLayoutChild transform={Gsk.Transform.new().translate(new Graphene.Point({ x: 12.3, y: 7.1 }))}>
                    <GtkLabel
                        name="offset-zone"
                        controllers={
                            <GtkDropTarget
                                types={[GObject.TYPE_STRING]}
                                actions={Gdk.DragAction.COPY}
                                onDrop={handleDrop.onDrop}
                            />
                        }
                    >
                        Target
                    </GtkLabel>
                </GtkFixedLayoutChild>
            </GtkFixed>,
        );

        await userEvent.drop(await findByName("offset-zone"), "payload", { x: 2, y: 3 });
        expect(handleDrop.calls).toEqual([withinSubpixel("payload", 2, 3)]);
    });

    it("forwards a pre-built GObject.Value unchanged", async () => {
        const handleDrop = dropHandler((value) => value.getString());
        const target = await renderDropZone("value-zone", GObject.TYPE_STRING, handleDrop.onDrop);
        const value = new GObject.Value();
        value.init(GObject.TYPE_STRING);
        value.setString("preserved");
        await userEvent.drop(target, value);
        expect(handleDrop.calls[0]?.[0]).toBe("preserved");
    });

    it("drops at the center of the widget when no point is given", async () => {
        const handleDrop = dropHandler((value) => value.getString());

        const { findByName } = await renderScoped(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkLabel
                    name="centered-source"
                    controllers={
                        <GtkDragSource
                            actions={Gdk.DragAction.COPY}
                            onPrepare={() => Gdk.ContentProvider.newForValue("dragged")}
                        />
                    }
                >
                    Source
                </GtkLabel>
                <GtkBox
                    name="centered-row"
                    heightRequest={48}
                    controllers={
                        <GtkDropTarget
                            types={[GObject.TYPE_STRING]}
                            actions={Gdk.DragAction.COPY}
                            onDrop={handleDrop.onDrop}
                        />
                    }
                >
                    <GtkLabel name="centered-label" hexpand valign={Gtk.Align.CENTER}>
                        Home
                    </GtkLabel>
                </GtkBox>
            </GtkBox>,
        );

        const row = await findByName("centered-row");
        const label = await findByName("centered-label");
        await userEvent.drop(row, "row");
        await userEvent.drop(label, "label");
        await userEvent.dragAndDrop(await findByName("centered-source"), label);

        const [, labelCenter] = label.computePoint(
            row,
            new Graphene.Point({ x: label.getWidth() / 2, y: label.getHeight() / 2 }),
        );

        expect(handleDrop.calls).toEqual([
            withinSubpixel("row", row.getWidth() / 2, row.getHeight() / 2),
            withinSubpixel("label", labelCenter.x, labelCenter.y),
            withinSubpixel("dragged", labelCenter.x, labelCenter.y),
        ]);
    });

    it("delivers a drop to the innermost target that accepts it, as the type that target asks for", async () => {
        const received: string[] = [];
        const { findByRole, findByText } = await renderComposer(received);
        const message = await findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Message" });
        await userEvent.drop(message, fileListValue("/tmp/agenda.txt"));
        await userEvent.drop(message, textureValue());
        await userEvent.drop(await findByText("Name"), fileListValue("/tmp/agenda.txt"));
        await userEvent.drop(message, true);

        expect({ text: bufferText(message as Gtk.TextView), received }).toEqual({
            text: "/tmp/agenda.txt",
            received: ["box: texture", "name: string /tmp/agenda.txt"],
        });
    });

    it("drops boxed instances as their type and GObjects as their classes and interfaces", async () => {
        const received: unknown[] = [];

        const zone = (
            label: string,
            type: NonNullable<ComponentProps<typeof GtkDropTarget>["types"]>[number],
        ): ReactNode => (
            <GtkLabel
                controllers={
                    <GtkDropTarget
                        types={[type]}
                        actions={Gdk.DragAction.COPY}
                        onDrop={(value) => {
                            received.push(
                                GObject.typeCheckValueHolds(value, Gdk.FileList)
                                    ? value
                                          .getBoxed<Gdk.FileList>()
                                          .getFiles()
                                          .map((file) => file.getPath())
                                    : GObject.typeCheckValueHolds(value, GObject.TYPE_STRING)
                                      ? value.getString()
                                      : value.getObject(),
                            );

                            return true;
                        }}
                    />
                }
            >
                {label}
            </GtkLabel>
        );

        const { findByText } = await renderScoped(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                {zone("Files", Gdk.FileList)}
                {zone("Image", Gdk.Paintable)}
                {zone("File", Gio.File)}
                {zone("Name", GObject.TYPE_STRING)}
            </GtkBox>,
        );

        const texture = Gdk.MemoryTexture.new(1, 1, Gdk.MemoryFormat.R8G8B8A8, GLib.Bytes.new([255, 0, 0, 255]), 4);
        const file = Gio.File.newForPath("/tmp/notes.txt");

        await userEvent.drop(
            await findByText("Files"),
            Gdk.FileList.newFromArray([Gio.File.newForPath("/tmp/agenda.txt")]),
        );

        await userEvent.drop(await findByText("Image"), texture);
        await userEvent.drop(await findByText("File"), file);
        await userEvent.drop(await findByText("Name"), file);
        expect(received).toHaveLength(4);
        expect(received[0]).toEqual(["/tmp/agenda.txt"]);
        expect(received[1]).toBe(texture);
        expect(received[2]).toBe(file);
        expect(received[3]).toBe("/tmp/notes.txt");
    });

    it("delivers a drop to a capture-phase target of an ancestor before the widget's own", async () => {
        const received: string[] = [];
        const { findByRole } = await renderComposer(received, Gtk.PropagationPhase.CAPTURE);
        const message = await findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Message" });
        await userEvent.drop(message, fileListValue("/tmp/agenda.txt"));

        expect({ text: bufferText(message as Gtk.TextView), received }).toEqual({
            text: "",
            received: ["box: files"],
        });
    });

    it("runs the drop target's accept handler, which can refuse the drop", async () => {
        const received: string[] = [];

        await render(
            <GtkLabel
                label="Full"
                controllers={
                    <GtkDropTarget
                        types={[GObject.TYPE_STRING]}
                        actions={Gdk.DragAction.COPY}
                        onAccept={() => false}
                        onDrop={() => received.push("full") > 0}
                    />
                }
            />,
        );

        await userEvent.drop(screen.getByText("Full"), "agenda");
        expect(received).toEqual([]);
    });

    it("gives drop targets the drop and its value", async () => {
        const seen: unknown[] = [];

        await render(
            <GtkLabel
                label="Inbox"
                controllers={
                    <GtkDropTarget
                        types={[GObject.TYPE_STRING]}
                        actions={Gdk.DragAction.COPY}
                        onDrop={(_value, _x, _y, self) => {
                            seen.push(self.getCurrentDrop() instanceof Gdk.Drop, self.getValue());

                            return true;
                        }}
                    />
                }
            />,
        );

        await userEvent.drop(screen.getByText("Inbox"), "agenda");
        expect(seen).toEqual([true, "agenda"]);
    });

    it("delivers a drop to a GtkDropTargetAsync", async () => {
        const received: unknown[] = [];

        await render(
            <GtkLabel
                label="Async"
                controllers={
                    <GtkDropTargetAsync
                        formats={new Gdk.ContentFormats(["text/plain;charset=utf-8"])}
                        actions={Gdk.DragAction.COPY}
                        onDrop={(drop) => {
                            void drop.readValueAsync(GObject.TYPE_STRING, GLib.PRIORITY_DEFAULT).then((value) => {
                                received.push(value);
                                drop.finish(Gdk.DragAction.COPY);
                            });

                            return true;
                        }}
                    />
                }
            />,
        );

        await userEvent.drop(screen.getByText("Async"), "agenda");
        expect(received).toEqual(["agenda"]);
    });

    it("drops on an AdwSidebar item without GTK criticals", async () => {
        const drops: [number, string | null][] = [];
        const sidebar = createRef<Adw.Sidebar>();

        const criticals = await collectCriticals(async () => {
            await render(
                <AdwSidebar ref={sidebar} onDrop={(index, value) => drops.push([index, value.getString()]) > 0}>
                    <AdwSidebarSection title="Places">
                        <AdwSidebarItem title="Downloads" />
                    </AdwSidebarSection>
                </AdwSidebar>,
            );

            sidebar.current?.setupDropTarget(Gdk.DragAction.COPY, [GObject.TYPE_STRING]);
            await userEvent.drop(screen.getByText("Downloads"), "report.pdf");
        });

        expect({ drops, criticals }).toEqual({ drops: [[0, "report.pdf"]], criticals: [] });
    });

    it("drops a GObject.Value of any type as that type", async () => {
        const handleColor = dropHandler((value) => value.getBoxed());
        const target = await renderDropZone("color-zone", GObject.typeFromName("GdkRGBA"), handleColor.onDrop);
        const color = new Gdk.RGBA();
        color.red = 1;
        color.alpha = 1;
        const value = new GObject.Value();
        value.init(Gdk.RGBA);
        value.setBoxed(color);
        await userEvent.drop(target, value);
        expect(handleColor.calls[0]?.[0]).toMatchObject({ red: 1, green: 0, blue: 0, alpha: 1 });
    });

    it("rejects a drop on a widget scrolled out of view or in a popover", async () => {
        const drops = callCounter();

        const onDrop = () => {
            drops.callback();

            return true;
        };

        const { findByName } = await renderScoped(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                {scrolledRows(onDrop)}
                <GtkMenuButton
                    label="Menu"
                    popover={
                        <GtkPopover>
                            <GtkLabel
                                label="Inside"
                                controllers={
                                    <GtkDropTarget
                                        types={[GObject.TYPE_STRING]}
                                        actions={Gdk.DragAction.COPY}
                                        onDrop={onDrop}
                                    />
                                }
                            />
                        </GtkPopover>
                    }
                />
            </GtkBox>,
        );

        await expect(userEvent.drop(await findByName("hidden-row"), "row")).rejects.toThrow();
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" }));
        await expect(userEvent.drop(await screen.findByText("Inside"), "popover")).rejects.toThrow();
        expect(drops.count).toBe(0);
    });

    it("drops in and drags out of another window, and raises a window that another one covers", async () => {
        const handleDrop = dropHandler((value) => value.getString());

        const dropTarget = (
            <GtkDropTarget types={[GObject.TYPE_STRING]} actions={Gdk.DragAction.COPY} onDrop={handleDrop.onDrop} />
        );

        const { findByName } = await renderScoped(
            <GtkLabel name="covered-zone" vexpand controllers={dropTarget}>
                Covered
            </GtkLabel>,
        );

        const covered = await findByName("covered-zone");

        await withHostWindow(async (host, content) => {
            host.present();

            const hosted = await render(
                <GtkLabel
                    name="host-zone"
                    vexpand
                    controllers={
                        <>
                            {dropTarget}
                            <GtkDragSource
                                actions={Gdk.DragAction.COPY}
                                onPrepare={() => Gdk.ContentProvider.newForValue("dragged")}
                            />
                        </>
                    }
                >
                    Host
                </GtkLabel>,
                { container: content },
            );

            const hostZone = await hosted.findByName("host-zone");
            await userEvent.drop(hostZone, "dropped");
            await userEvent.drop(covered, "covered");
            await userEvent.dragAndDrop(hostZone, covered, undefined, { x: 5, y: 5 });
        });

        expect(handleDrop.calls.map(([value]) => value)).toEqual(["dropped", "covered", "dragged"]);
    });
});

describe("userEvent.dragAndDrop", () => {
    it("drags onto a window that the source's window covers", async () => {
        const handleDrop = dropHandler((value) => value.getString());

        await render(
            <>
                <GtkWindow title="Notes" defaultWidth={200} defaultHeight={150}>
                    <GtkLabel
                        controllers={
                            <GtkDropTarget
                                types={[GObject.TYPE_STRING]}
                                actions={Gdk.DragAction.COPY}
                                onDrop={handleDrop.onDrop}
                            />
                        }
                    >
                        Drop here
                    </GtkLabel>
                </GtkWindow>
                <GtkWindow title="Notes" defaultWidth={600} defaultHeight={400}>
                    <GtkLabel
                        controllers={
                            <GtkDragSource
                                actions={Gdk.DragAction.COPY}
                                onPrepare={() => Gdk.ContentProvider.newForValue("note")}
                            />
                        }
                    >
                        Drag me
                    </GtkLabel>
                </GtkWindow>
            </>,
            { container: rootElement },
        );

        await userEvent.dragAndDrop(screen.getByText("Drag me"), screen.getByText("Drop here"));
        expect(handleDrop.calls.map(([value]) => value)).toEqual(["note"]);
    });

    it("runs the drop targets' enter and motion before drop and leave after it, in GTK's order", async () => {
        const events: string[] = [];

        const dropTarget = (name: string, motionAction: Gdk.DragAction): ReactNode => (
            <GtkDropTarget
                types={[GObject.TYPE_STRING]}
                actions={Gdk.DragAction.COPY | Gdk.DragAction.MOVE}
                onEnter={() => {
                    events.push(`${name}: enter`);

                    return Gdk.DragAction.MOVE;
                }}
                onMotion={() => {
                    events.push(`${name}: motion`);

                    return motionAction;
                }}
                onDrop={(value) => {
                    events.push(`${name}: drop ${value.getString() ?? ""}`);

                    return true;
                }}
                onLeave={() => {
                    events.push(`${name}: leave`);
                }}
            />
        );

        const { findByText } = await renderScoped(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkLabel>Files</GtkLabel>
                <GtkLabel
                    heightRequest={60}
                    controllers={
                        <>
                            <GtkDragSource
                                actions={Gdk.DragAction.COPY | Gdk.DragAction.MOVE}
                                onPrepare={() => Gdk.ContentProvider.newForValue("row")}
                                onDragBegin={() => {
                                    events.push("row: drag-begin");
                                }}
                                onDragEnd={() => {
                                    events.push("row: drag-end");
                                }}
                            />
                            {dropTarget("row", Gdk.DragAction.MOVE)}
                        </>
                    }
                >
                    Row
                </GtkLabel>
                <GtkLabel controllers={dropTarget("folder", Gdk.DragAction.MOVE)}>Folder</GtkLabel>
                <GtkLabel controllers={dropTarget("locked", Gdk.DragAction.NONE)}>Locked</GtkLabel>
            </GtkBox>,
        );

        await userEvent.dragAndDrop(await findByText("Row"), await findByText("Folder"));
        await userEvent.drop(await findByText("Locked"), "file");
        const sequence = events.filter((event, index) => event !== events[index - 1]);

        expect(sequence.toSpliced(sequence.indexOf("row: drag-end"), 1)).toEqual([
            "row: drag-begin",
            "row: enter",
            "row: motion",
            "row: leave",
            "folder: enter",
            "folder: motion",
            "folder: drop row",
            "folder: leave",
            "locked: enter",
            "locked: motion",
            "locked: leave",
        ]);

        expect(sequence.slice(sequence.indexOf("folder: drop row"), sequence.indexOf("locked: enter"))).toContain(
            "row: drag-end",
        );
    });

    it("delivers boxed colors and texture objects from prepared content", async () => {
        const color = new Gdk.RGBA();
        color.red = 0.25;
        color.green = 0.5;
        color.blue = 0.75;
        color.alpha = 1;
        const handleColor = dropHandler((value) => value.getBoxed());

        const colorPair = await renderDragAndDropPair({
            onDrop: handleColor.onDrop,
            onPrepare: () => Gdk.ContentProvider.newForValue(color),
            types: [GObject.typeFromName("GdkRGBA")],
        });

        await userEvent.dragAndDrop(colorPair.source, colorPair.target);
        expect(handleColor.calls[0]?.[0]).toBeInstanceOf(Gdk.RGBA);
        expect(handleColor.calls[0]?.[0]).toMatchObject({ red: 0.25, green: 0.5, blue: 0.75, alpha: 1 });
        const texture = Gdk.MemoryTexture.new(1, 1, Gdk.MemoryFormat.R8G8B8A8, GLib.Bytes.new([255, 0, 0, 255]), 4);
        const textureValue = new GObject.Value();
        textureValue.init(Gdk.Texture);
        textureValue.setObject(texture);
        const handleTexture = dropHandler((value) => value.getObject());

        const texturePair = await renderDragAndDropPair({
            onDrop: handleTexture.onDrop,
            onPrepare: () => Gdk.ContentProvider.newForValue(textureValue),
            types: [GObject.typeFromName("GdkTexture")],
        });

        await userEvent.dragAndDrop(texturePair.source, texturePair.target);
        expect(handleTexture.calls[0]?.[0]).toBe(texture);
    });

    it.each(["prepared", ""])("drops the source's prepared content %j", async (text) => {
        const handleDrop = dropHandler((value) => value.getString());
        const ends = callCounter();

        const { source, target } = await renderDragAndDropPair({
            onDrop: handleDrop.onDrop,
            onPrepare: () => Gdk.ContentProvider.newForValue(text),
            onDragEnd: ends.callback,
        });

        await userEvent.dragAndDrop(source, target, undefined, { x: 2, y: 3 });
        expect(handleDrop.calls).toEqual([withinSubpixel(text, 2, 3)]);
        expect(ends.count).toBe(1);
    });

    it("drops a configured source value in a format accepted by the target", async () => {
        const handleDrop = dropHandler((value) => value.getInt());

        const { source, target } = await renderDragAndDropPair({
            onDrop: handleDrop.onDrop,
            content: Gdk.ContentProvider.newUnion([
                Gdk.ContentProvider.newForValue("text"),
                Gdk.ContentProvider.newForValue(42),
            ]),
            types: [GObject.TYPE_INT],
        });

        await userEvent.dragAndDrop(source, target);
        expect(handleDrop.calls[0]?.[0]).toBe(42);
    });

    it("ends a drag without delivering a format or an action the target does not accept", async () => {
        const drops = callCounter();
        const ends = callCounter();

        const onDrop = () => {
            drops.callback();

            return true;
        };

        const unaccepted = await renderDragAndDropPair({
            onDrop,
            onPrepare: () => Gdk.ContentProvider.newForValue(true),
            onDragEnd: ends.callback,
        });

        await userEvent.dragAndDrop(unaccepted.source, unaccepted.target);

        const moved = await renderDragAndDropPair({
            onDrop,
            sourceActions: Gdk.DragAction.MOVE,
            onPrepare: () => Gdk.ContentProvider.newForValue("moved"),
            onDragEnd: ends.callback,
        });

        await userEvent.dragAndDrop(moved.source, moved.target);
        expect(drops.count).toBe(0);
        expect(ends.count).toBe(2);
    });

    it("throws when the source has no content", async () => {
        const { source, target } = await renderDragAndDropPair({ onDrop: () => true });
        await expect(userEvent.dragAndDrop(source, target)).rejects.toThrow();
    });

    it("rejects content given to drag sources that provide their own", async () => {
        const drops = callCounter();

        const { source, target } = await renderDragAndDropPair({
            onDrop: () => {
                drops.callback();

                return true;
            },
            onPrepare: () => Gdk.ContentProvider.newForValue("prepared"),
        });

        await expect(userEvent.dragAndDrop(source, target, "explicit")).rejects.toThrow();
        expect(drops.count).toBe(0);
    });

    it("gives prepare the point the drag began at", async () => {
        const prepared: unknown[] = [];

        const { source, target } = await renderDragAndDropPair({
            onDrop: () => true,
            onPrepare: (x, y) => {
                prepared.push([x, y]);

                return Gdk.ContentProvider.newForValue("row");
            },
        });

        await userEvent.dragAndDrop(source, target);
        expect(prepared).toEqual([withinSubpixel(source.getWidth() / 2, source.getHeight() / 2)]);
    });

    it("tells the drag source to delete the data after a move", async () => {
        const ends: boolean[] = [];

        const { source, target } = await renderDragAndDropPair({
            onDrop: () => true,
            sourceActions: Gdk.DragAction.MOVE,
            targetActions: Gdk.DragAction.MOVE,
            onPrepare: () => Gdk.ContentProvider.newForValue("row"),
            onDragEnd: (_drag, deleteData) => {
                ends.push(deleteData);
            },
        });

        await userEvent.dragAndDrop(source, target);
        expect(ends).toEqual([true]);
    });

    it("cancels the drag when the target refuses it in accept or drop", async () => {
        const outcomes: string[] = [];

        const source = {
            onPrepare: () => Gdk.ContentProvider.newForValue("row"),
            onDragCancel: () => {
                outcomes.push("cancel");

                return false;
            },
            onDragEnd: (_drag: Gdk.Drag, deleteData: boolean) => {
                outcomes.push(`end ${String(deleteData)}`);
            },
        };

        const refusing = await renderDragAndDropPair({ ...source, onAccept: () => false, onDrop: () => true });
        await userEvent.dragAndDrop(refusing.source, refusing.target);
        const failing = await renderDragAndDropPair({ ...source, onDrop: () => false });
        await userEvent.dragAndDrop(failing.source, failing.target);
        expect(outcomes).toEqual(["cancel", "end false", "cancel", "end false"]);
    });

    it("cancels the drag and rejects when the pointer cannot reach the target", async () => {
        const outcomes: string[] = [];

        const { findByName } = await renderScoped(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkLabel
                    name="list-source"
                    controllers={
                        <GtkDragSource
                            actions={Gdk.DragAction.COPY}
                            onPrepare={() => Gdk.ContentProvider.newForValue("row")}
                            onDragCancel={() => {
                                outcomes.push("cancel");

                                return false;
                            }}
                            onDragEnd={(_drag, deleteData) => {
                                outcomes.push(`end ${String(deleteData)}`);
                            }}
                        />
                    }
                >
                    Source
                </GtkLabel>
                {scrolledRows(() => {
                    outcomes.push("drop");

                    return true;
                })}
            </GtkBox>,
        );

        await expect(
            userEvent.dragAndDrop(await findByName("list-source"), await findByName("hidden-row")),
        ).rejects.toThrow();

        expect(outcomes).toEqual(["cancel", "end false"]);
    });

    it("runs the source drag lifecycle around the target drop", async () => {
        const handleDrop = dropHandler((value) => value.getString());
        const begins = callCounter();
        const ends = callCounter();

        const { source, target } = await renderDragAndDropPair({
            onDrop: handleDrop.onDrop,
            onDragBegin: begins.callback,
            onDragEnd: ends.callback,
        });

        await userEvent.dragAndDrop(source, target, "payload");
        expect(handleDrop.calls[0]?.[0]).toBe("payload");
        expect(begins.count).toBe(1);
        expect(ends.count).toBe(1);
    });

    it("begins a drag toward a target diagonal to the source", async () => {
        const handleDrop = dropHandler((value) => value.getString());
        const at = (x: number, y: number) => Gsk.Transform.new().translate(new Graphene.Point({ x, y }));

        const { findByName } = await renderScoped(
            <GtkFixed>
                <GtkFixedLayoutChild transform={at(0, 0)}>
                    <GtkLabel
                        name="diagonal-source"
                        controllers={
                            <GtkDragSource
                                actions={Gdk.DragAction.COPY}
                                onPrepare={() => Gdk.ContentProvider.newForValue("diagonal")}
                            />
                        }
                    >
                        Source
                    </GtkLabel>
                </GtkFixedLayoutChild>
                <GtkFixedLayoutChild transform={at(120, 120)}>
                    <GtkLabel
                        name="diagonal-target"
                        controllers={
                            <GtkDropTarget
                                types={[GObject.TYPE_STRING]}
                                actions={Gdk.DragAction.COPY}
                                onDrop={handleDrop.onDrop}
                            />
                        }
                    >
                        Target
                    </GtkLabel>
                </GtkFixedLayoutChild>
            </GtkFixed>,
        );

        await userEvent.dragAndDrop(await findByName("diagonal-source"), await findByName("diagonal-target"));
        expect(handleDrop.calls.map(([value]) => value)).toEqual(["diagonal"]);
    });

    it("drags an item out of a grid view with rubber-band selection", async () => {
        const handleDrop = dropHandler((value) => value.getString());

        const { findByText } = await renderScoped(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkGridView
                    enableRubberband
                    model={<GtkMultiSelection model={<GtkStringList strings={["a.txt", "b.txt"]} />} />}
                    factory={<GtkSignalListItemFactory onSetup={setupDraggableRow} onBind={bindStringRow} />}
                />
                <GtkLabel
                    controllers={
                        <GtkDropTarget
                            types={[GObject.TYPE_STRING]}
                            actions={Gdk.DragAction.COPY}
                            onDrop={handleDrop.onDrop}
                        />
                    }
                >
                    Folder
                </GtkLabel>
            </GtkBox>,
        );

        await userEvent.dragAndDrop(await findByText("a.txt"), await findByText("Folder"));
        expect(handleDrop.calls.map(([value]) => value)).toEqual(["a.txt"]);
    });

    it.each([
        { case: "opened wider than the display", openedWidth: 1200 },
        { case: "grew wider than the display", openedWidth: 500 },
    ])("drops near the left edge of a window that $case", async ({ openedWidth }) => {
        const handleDrop = dropHandler((value) => value.getString());

        const view = (width: number): ReactElement => (
            <AdwApplication>
                <AdwApplicationWindow title="Board">
                    <GtkBox orientation={Gtk.Orientation.VERTICAL} widthRequest={width}>
                        <GtkLabel
                            label="Source"
                            controllers={<GtkDragSource onPrepare={() => Gdk.ContentProvider.newForValue("clip")} />}
                        />
                        <GtkLabel
                            label="Target"
                            controllers={
                                <GtkDropTarget
                                    types={[GObject.TYPE_STRING]}
                                    actions={Gdk.DragAction.COPY}
                                    onDrop={handleDrop.onDrop}
                                />
                            }
                        />
                    </GtkBox>
                </AdwApplicationWindow>
            </AdwApplication>
        );

        const { rerender } = await render(view(openedWidth), { container: rootElement });
        await rerender(view(1200));
        await userEvent.dragAndDrop(screen.getByText("Source"), screen.getByText("Target"), undefined, { x: 20, y: 5 });
        expect(handleDrop.calls).toEqual([withinSubpixel("clip", 20, 5)]);
    });

    it.each([
        { case: "a popover", halign: Gtk.Align.CENTER, sourceWidth: -1 },
        { case: "a popover that reaches past the left edge", halign: Gtk.Align.END, sourceWidth: 300 },
    ])("drags out of $case of a window that grew after it opened", async ({ halign, sourceWidth }) => {
        const handleDrop = dropHandler((value) => value.getString());

        const view = (width: number): ReactElement => (
            <AdwApplication>
                <AdwApplicationWindow title="Board">
                    <GtkBox orientation={Gtk.Orientation.VERTICAL} widthRequest={width}>
                        <GtkMenuButton
                            label="Clips"
                            halign={Gtk.Align.START}
                            popover={
                                <GtkPopover halign={halign} autohide={false}>
                                    <GtkLabel
                                        label="Source"
                                        widthRequest={sourceWidth}
                                        controllers={
                                            <GtkDragSource onPrepare={() => Gdk.ContentProvider.newForValue("clip")} />
                                        }
                                    />
                                </GtkPopover>
                            }
                        />
                        <GtkLabel
                            label="Target"
                            controllers={
                                <GtkDropTarget
                                    types={[GObject.TYPE_STRING]}
                                    actions={Gdk.DragAction.COPY}
                                    onDrop={handleDrop.onDrop}
                                />
                            }
                        />
                    </GtkBox>
                </AdwApplicationWindow>
            </AdwApplication>
        );

        const { rerender } = await render(view(360), { container: rootElement });
        await rerender(view(900));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Clips" }));
        await userEvent.dragAndDrop(await screen.findByText("Source"), screen.getByText("Target"));
        expect(handleDrop.calls).toHaveLength(1);
    });

    it("drags from and drops onto the nearest ancestors with the controllers", async () => {
        const handleDrop = dropHandler((value) => value.getString());

        const { findByName } = await renderScoped(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkBox
                    controllers={
                        <GtkDragSource
                            actions={Gdk.DragAction.COPY}
                            onPrepare={() => Gdk.ContentProvider.newForValue("cell")}
                        />
                    }
                >
                    <GtkLabel name="nested-source">Source</GtkLabel>
                </GtkBox>
                <GtkBox
                    controllers={
                        <GtkDropTarget
                            types={[GObject.TYPE_STRING]}
                            actions={Gdk.DragAction.COPY}
                            onDrop={handleDrop.onDrop}
                        />
                    }
                >
                    <GtkLabel name="nested-target" marginStart={4}>
                        Target
                    </GtkLabel>
                </GtkBox>
            </GtkBox>,
        );

        const source = await findByName("nested-source");
        const target = await findByName("nested-target");
        await userEvent.dragAndDrop(source, target, undefined, { x: 1, y: 2 });
        expect(handleDrop.calls).toEqual([withinSubpixel("cell", 5, 2)]);
        await userEvent.drop(target, "direct");

        expect(handleDrop.calls[1]).toEqual(
            withinSubpixel("direct", 4 + target.getWidth() / 2, target.getHeight() / 2),
        );
    });

    it("drops on tab bar tabs and overview thumbnails through their extra drop target", async () => {
        const drops: [string, string | null, Gdk.DragAction][] = [];
        const overview = createRef<Adw.TabOverview>();

        const extraDropTarget = {
            actions: Gdk.DragAction.COPY | Gdk.DragAction.MOVE,
            types: [GObject.TYPE_STRING],
        };

        const onExtraDragDrop = (
            page: Adw.TabPage,
            value: GObject.Value,
            self: Adw.TabBar | Adw.TabOverview,
        ): boolean => {
            drops.push([page.getTitle(), value.getString(), self.getExtraDragPreferredAction()]);

            return true;
        };

        const TabbedDrops = () => {
            const [view, setView] = useState<Adw.TabView | null>(null);

            return (
                <AdwTabOverview
                    ref={overview}
                    view={view}
                    extraDropTarget={extraDropTarget}
                    onExtraDragDrop={onExtraDragDrop}
                >
                    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                        <AdwTabBar
                            view={view}
                            autohide={false}
                            extraDropTarget={extraDropTarget}
                            onExtraDragDrop={onExtraDragDrop}
                        />
                        <AdwTabView ref={setView}>
                            <AdwTabPage title="First">
                                <GtkBox>
                                    <GtkLabel
                                        controllers={
                                            <GtkDragSource
                                                actions={Gdk.DragAction.MOVE}
                                                onPrepare={() => Gdk.ContentProvider.newForValue("dragged")}
                                            />
                                        }
                                    >
                                        First page
                                    </GtkLabel>
                                    <GtkLabel
                                        controllers={
                                            <GtkDragSource
                                                actions={Gdk.DragAction.LINK}
                                                onPrepare={() => Gdk.ContentProvider.newForValue("linked")}
                                            />
                                        }
                                    >
                                        Link
                                    </GtkLabel>
                                </GtkBox>
                            </AdwTabPage>
                            <AdwTabPage title="Second">
                                <GtkLabel>Second page</GtkLabel>
                            </AdwTabPage>
                        </AdwTabView>
                    </GtkBox>
                </AdwTabOverview>
            );
        };

        await render(<TabbedDrops />);
        const second = await screen.findByRole(Gtk.AccessibleRole.TAB, { name: "Second" });
        await userEvent.dragAndDrop(await screen.findByText("First page"), second);
        await userEvent.dragAndDrop(await screen.findByText("Link"), second);
        await userEvent.drop(second, "dropped");
        overview.current?.setOpen(true);
        const thumbnail = (await screen.findAllByText("Second")).find((widget) => !widget.isAncestor(second));

        if (thumbnail === undefined) {
            throw new Error("expected an overview thumbnail title");
        }

        await userEvent.drop(pointerTargetAt(thumbnail), "thumbnail");

        expect(drops).toEqual([
            ["Second", "dragged", Gdk.DragAction.MOVE],
            ["Second", "linked", Gdk.DragAction.COPY],
            ["Second", "dropped", Gdk.DragAction.COPY],
            ["Second", "thumbnail", Gdk.DragAction.COPY],
        ]);
    });

    it("throws when the source has no DragSource controller", async () => {
        const { source, target } = await renderDragAndDropPair({ onDrop: () => true, hasDragSource: false });
        await expect(userEvent.dragAndDrop(source, target, "payload")).rejects.toThrow();
    });
});

describe("userEvent.keyboard: shortcuts", () => {
    it("activates keyval and alternative triggers, and ignores keys that do not match", async () => {
        const keyval = await renderShortcutHost({ trigger: <GtkShortcutTrigger accelerator="F5" /> });
        await userEvent.keyboard(keyval.host, "{F5}");
        expect(keyval.activations.count).toBe(1);
        await userEvent.keyboard(keyval.host, "{F9}");
        expect(keyval.activations.count).toBe(1);

        const alternative = await renderShortcutHost({
            trigger: <GtkShortcutTrigger accelerator="F6|F7" />,
        });

        await userEvent.keyboard(alternative.host, "{F6}");
        await userEvent.keyboard(alternative.host, "{F7}");
        expect(alternative.activations.count).toBe(2);
    });

    it("retains a held modifier across calls until it is released", async () => {
        const { host, activations } = await renderShortcutHost({
            trigger: <GtkShortcutTrigger accelerator="<Shift>F5" />,
        });

        await userEvent.keyboard(host, "{Shift>}");
        await userEvent.keyboard(host, "{F5}");
        expect(activations.count).toBe(1);
        await userEvent.keyboard(host, "{/Shift}");
        await userEvent.keyboard(host, "{F5}");
        expect(activations.count).toBe(1);
    });

    it("releases the default instance's held modifier and button at cleanup", async () => {
        const previous = await renderShortcutHost({ trigger: <GtkShortcutTrigger accelerator="F5" /> });
        await userEvent.keyboard(previous.host, "{Shift>}");
        const pressed = await renderClickButton("Pressed");
        await userEvent.pointer(pressed.button, "[MouseLeft>]");
        await cleanup();
        const { host, activations } = await renderShortcutHost({ trigger: <GtkShortcutTrigger accelerator="F5" /> });
        await userEvent.keyboard(host, "{F5}");
        const { button, clicks } = await renderClickButton("Next");
        await userEvent.pointer(button, "[MouseLeft>]");
        await userEvent.pointer(button, "[/MouseLeft]");
        expect(activations.count).toBe(1);
        expect(clicks.count).toBe(1);
    });

    it("honors the shortcut's scope and the sensitivity of its host", async () => {
        const sibling = <GtkEntry name="field" />;
        const global = await pressShortcutFromField({ scope: Gtk.ShortcutScope.GLOBAL, sibling });
        const local = await pressShortcutFromField({ scope: Gtk.ShortcutScope.LOCAL, sibling });

        const insensitive = await pressShortcutFromField({
            scope: Gtk.ShortcutScope.GLOBAL,
            isSensitive: false,
            sibling,
        });

        expect(global.count).toBe(1);
        expect(local.count).toBe(0);
        expect(insensitive.count).toBe(0);
    });

    it("keeps keys inside an open dialog from its window's shortcuts and application accelerators", async () => {
        const searches = returningCallCounter(true);
        const statistics = callCounter();

        const view = (isDialogOpen: boolean): ReactNode => (
            <AdwApplication
                applicationId="org.gtkx.dialogshortcuts"
                flags={Gio.ApplicationFlags.NON_UNIQUE}
                actionAccels={[{ detailedActionName: "win.statistics", accels: ["<Control>i"] }]}
            >
                <AdwApplicationWindow
                    title="Main"
                    actions={<GSimpleAction name="statistics" onActivate={statistics.callback} />}
                    controllers={
                        <GtkShortcutController scope={Gtk.ShortcutScope.GLOBAL}>
                            <GtkShortcut
                                trigger={<GtkShortcutTrigger accelerator="<Control>f" />}
                                action={<GtkCallbackAction callback={searches.callback} />}
                            />
                        </GtkShortcutController>
                    }
                >
                    {isDialogOpen && (
                        <AdwDialog title="Edit">
                            <GtkEntry name="field" />
                        </AdwDialog>
                    )}
                </AdwApplicationWindow>
            </AdwApplication>
        );

        const { rerender } = await render(view(true), { container: rootElement });
        await userEvent.keyboard(await screen.findByName("field"), "{Control>}f{/Control}{Control>}i{/Control}");
        expect(searches.count).toBe(0);
        expect(statistics.count).toBe(0);
        await rerender(view(false));
        const window = screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Main" });
        await userEvent.keyboard(window, "{Control>}f{/Control}{Control>}i{/Control}");
        expect(searches.count).toBe(1);
        expect(statistics.count).toBe(1);
    });

    it("runs a global-scope shortcut at the root, behind the key controllers above its host", async () => {
        const order: string[] = [];

        const activations = await pressShortcutFromField({
            scope: Gtk.ShortcutScope.GLOBAL,
            isHandled: false,
            treeControllers: recordingKeyController(order, "above host"),
            children: <GtkEntry name="field" />,
        });

        expect(order).toEqual(["above host"]);
        expect(activations.count).toBe(1);
    });

    it("runs a capture-phase shortcut ahead of the target's key controllers, and a bubble one behind", async () => {
        const capture = await pressShortcutOverStoppingField(Gtk.PropagationPhase.CAPTURE);
        const bubble = await pressShortcutOverStoppingField(Gtk.PropagationPhase.BUBBLE);
        expect(capture.count).toBe(1);
        expect(bubble.count).toBe(0);
    });

    describe.skipIf(future.v3RealKeyEvents)("without future.v3RealKeyEvents", () => {
        it("does not continue an Enter press into a newly focused default button", async () => {
            const sidebarRef = createRef<Adw.Sidebar>();
            const buttonRef = createRef<Gtk.Button>();
            let activations = 0;
            let defaultActivations = 0;
            let clicks = 0;

            const onClicked = () => {
                clicks += 1;
            };

            const enter = Gtk.ShortcutTrigger.parseString("Return");

            const handleDefault = () => {
                defaultActivations += 1;
                const button = buttonRef.current;

                if (button === null) {
                    return false;
                }

                button.emit("clicked");

                return true;
            };

            const activateDefault = Gtk.CallbackAction.new(handleDefault);

            const onActivated = () => {
                activations += 1;
                const button = buttonRef.current;
                const root = button?.getRoot();
                sidebarRef.current?.setVisible(false);

                if (button !== null && root instanceof Gtk.Window) {
                    root.setDefaultWidget(button);
                    button.grabFocus();
                }
            };

            await render(
                <GtkBox
                    orientation={Gtk.Orientation.VERTICAL}
                    controllers={
                        <GtkShortcutController>
                            <GtkShortcut trigger={enter} action={activateDefault} />
                        </GtkShortcutController>
                    }
                >
                    <AdwSidebar ref={sidebarRef} mode={Adw.SidebarMode.PAGE} selected={0} onActivated={onActivated}>
                        <AdwSidebarSection>
                            <AdwSidebarItem title="Navigate" />
                        </AdwSidebarSection>
                    </AdwSidebar>
                    <GtkButton ref={buttonRef} label="Run" onClicked={onClicked} />
                </GtkBox>,
            );

            const row = await screen.findByRole(Gtk.AccessibleRole.LIST_ITEM, {
                name: "Navigate",
                as: Gtk.ListBoxRow,
            });

            const shortcutController = new Gtk.ShortcutController();

            shortcutController.addShortcut(
                Gtk.Shortcut.new(
                    Gtk.ShortcutTrigger.parseString("Return"),
                    Gtk.CallbackAction.new(() => {
                        onActivated();

                        return false;
                    }),
                ),
            );

            row.addController(shortcutController);
            row.grabFocus();
            await userEvent.keyboard(row, "{Enter}");
            expect(activations).toBe(1);
            expect(defaultActivations).toBe(0);
            expect(clicks).toBe(0);
        });
    });
});

describe("userEvent.keyboard: key controller propagation", () => {
    it("delivers presses and releases, with the held modifiers, to an ancestor's key controller", async () => {
        const pressed = await pressKeyOnProbe("{Escape}");
        expect(pressed.ancestorPresses).toContainEqual([Gdk.KEY_Escape, 9, 0, expect.any(Gtk.EventControllerKey)]);
        const releases: [number, number, Gdk.ModifierType][] = [];

        const field = await renderKeyControllerTree(
            <GtkEventControllerKey
                onKeyReleased={(keyval, keycode, state) => {
                    releases.push([keyval, keycode, state]);
                }}
            />,
        );

        await userEvent.keyboard(field, "{Escape}");
        expect(releases).toEqual([[Gdk.KEY_Escape, 9, 0]]);
        const modified = await pressKeyOnProbe("{Control>}s{/Control}");

        expect(modified.ancestorPresses).toContainEqual([
            Gdk.KEY_s,
            39,
            Gdk.ModifierType.CONTROL_MASK,
            expect.any(Gtk.EventControllerKey),
        ]);
    });

    it("skips a controller whose phase is none, and adds none to a widget that has none", async () => {
        const probe = await pressKeyOnProbe("{Escape}", { fieldPhase: Gtk.PropagationPhase.NONE });
        expect(probe.fieldPresses).toHaveLength(0);
        expect(probe.ancestorPresses).toHaveLength(1);
        const field = await renderKeyControllerTree(null);
        await userEvent.keyboard(field, "{Escape}");
        expect(queryAllControllers(field, Gtk.EventControllerKey)).toHaveLength(0);
    });

    it("runs capture before the target, bubble after it, and stops at the first handler", async () => {
        expect(await keyPressOrder(Gtk.PropagationPhase.CAPTURE)).toEqual(["ancestor", "target"]);
        expect(await keyPressOrder()).toEqual(["target", "ancestor"]);

        const probe = await pressKeyOnProbe("{Escape}", {
            ancestorPhase: Gtk.PropagationPhase.CAPTURE,
            ancestorResult: Gdk.EVENT_STOP,
        });

        expect(probe.ancestorPresses).toHaveLength(1);
        expect(probe.fieldPresses).toHaveLength(0);
    });

    it("starts at the window's focus widget when the target contains it", async () => {
        const order: string[] = [];

        const field = await renderKeyControllerTree(
            recordingKeyController(order, "ancestor"),
            recordingKeyController(order, "focus"),
        );

        const ancestor = field.getParent();

        if (ancestor === null) {
            throw new TypeError("Field has no parent");
        }

        field.grabFocus();
        await userEvent.keyboard(ancestor, "{Escape}");
        expect(order).toEqual(["focus", "ancestor"]);
    });
});

describe("userEvent.keyboard: editable delegate", () => {
    it("orders the delegate's key controller against the widget's own by phase", async () => {
        expect(await delegateKeyPressOrder()).toEqual(["delegate", "field", "ancestor"]);
        expect(await delegateKeyPressOrder(Gtk.PropagationPhase.CAPTURE)).toEqual(["ancestor", "field", "delegate"]);
        const order: string[] = [];
        const phase = Gtk.PropagationPhase.TARGET;
        const field = await renderKeyControllerTree(null, recordingKeyController(order, "field", phase));
        attachRecordingKeyController(getDelegate(field), order, "delegate", phase);
        await userEvent.keyboard(field, "{Escape}");
        expect(order).toEqual(["delegate"]);
    });

    it("lets the delegate's built-in key binding consume the press before an ancestor's controller", async () => {
        const keyPresses = returningCallCounter(Gdk.EVENT_PROPAGATE);

        await render(
            <GtkBox name="ancestor" controllers={<GtkEventControllerKey onKeyPressed={keyPresses.callback} />}>
                <GtkEntry name="field" text="hello" />
            </GtkBox>,
        );

        const field = await screen.findByName("field", { as: Gtk.Entry });
        field.setPosition(5);
        await userEvent.keyboard(field, "{ArrowLeft}");
        expect(field.getPosition()).toBe(4);
        expect(keyPresses.count).toBe(0);
    });

    it("activates an editable widget on Return alone", async () => {
        const activations = callCounter();
        await render(<GtkEntry name="field" onActivate={activations.callback} />);
        const field = await screen.findByName("field");
        await userEvent.keyboard(field, "{Escape}");
        expect(activations.count).toBe(0);
        await userEvent.keyboard(field, "{Enter}");
        expect(activations.count).toBe(1);
    });
});
