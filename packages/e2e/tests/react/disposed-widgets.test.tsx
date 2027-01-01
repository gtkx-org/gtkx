import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { gcUntil } from "../helpers/native-utils.js";

type Read = { name: string; create: () => Gtk.Widget; read: () => unknown; answer: unknown };

const createRead = <T extends Gtk.Widget>(
    name: string,
    create: () => T,
    read: (widget: T) => unknown,
    answer: unknown,
): Read => {
    const widgets: T[] = [];

    return {
        name,
        create: () => {
            const widget = create();
            widgets.splice(0, 1, widget);

            return widget;
        },
        read: () => widgets.map(read)[0],
        answer,
    };
};

const collect = (): Promise<void> => gcUntil(() => false, 5);
const createPopover = (): Gtk.Popover => new Gtk.Popover({ child: new Gtk.Label({ label: "Details" }) });
const createChildButton = (): Gtk.MenuButton => new Gtk.MenuButton({ child: new Gtk.Label({ label: "More" }) });
const createInfoBar = (): Gtk.InfoBar => new Gtk.InfoBar({ showCloseButton: true });

const createAppChooser = (): Gtk.AppChooserDialog =>
    Gtk.AppChooserDialog.newForContentType(null, Gtk.DialogFlags.MODAL, "text/plain");

const createFlowBox = (): Gtk.FlowBox => {
    const box = new Gtk.FlowBox();
    box.append(new Gtk.Label({ label: "Card" }));
    box.selectAll();

    return box;
};

const countSelected = (box: Gtk.FlowBox): number => {
    const onChild = vi.fn();
    box.selectedForeach(onChild);

    return onChild.mock.calls.length;
};

const widgetReads: Read[] = [
    createRead(
        "ActionBar.getCenterWidget()",
        () => new Gtk.ActionBar(),
        (bar) => bar.getCenterWidget(),
        null,
    ),
    createRead("FlowBox.getSelectedChildren()", createFlowBox, (box) => box.getSelectedChildren(), []),
    createRead("FlowBox.selectedForeach()", createFlowBox, countSelected, 0),
    createRead("FlowBox.getChildAtIndex()", createFlowBox, (box) => box.getChildAtIndex(0), null),
    createRead("InfoBar.getShowCloseButton()", createInfoBar, (bar) => bar.getShowCloseButton(), false),
    createRead("InfoBar.showCloseButton", createInfoBar, (bar) => GObject.getProperty(bar, "showCloseButton"), false),
    createRead("MenuButton.getChild()", createChildButton, (button) => button.getChild(), null),
    createRead("MenuButton.child", createChildButton, (button) => GObject.getProperty(button, "child"), null),
    createRead(
        "MenuButton.getLabel()",
        () => new Gtk.MenuButton({ label: "More" }),
        (button) => button.label,
        null,
    ),
    createRead(
        "MenuButton.getIconName()",
        () => new Gtk.MenuButton({ iconName: "open-menu-symbolic" }),
        (button) => button.iconName,
        null,
    ),
    createRead("Popover.getChild()", createPopover, (popover) => popover.getChild(), null),
    createRead("Popover.child", createPopover, (popover) => GObject.getProperty(popover, "child"), null),
];

const dialogReads: Read[] = [
    createRead("AppChooserDialog.getWidget()", createAppChooser, (dialog) => dialog.getWidget(), null),
    createRead("AppChooserDialog.getAppInfo()", createAppChooser, (dialog) => dialog.getAppInfo(), null),
    createRead(
        "PrintUnixDialog.getSettings()",
        () => new Gtk.PrintUnixDialog(),
        (dialog) => dialog.getSettings().getPrinter(),
        null,
    ),
    createRead(
        "PrintUnixDialog.printSettings",
        () => new Gtk.PrintUnixDialog(),
        (dialog) => dialog.printSettings?.getPrinter(),
        null,
    ),
];

describe("reading a disposed widget", () => {
    it.each(widgetReads)("answers $name in a destroy handler and later", async ({ create, read, answer }) => {
        const answers: unknown[] = [];

        const criticals = await collectCriticals(async () => {
            const widget = create();

            widget.on("destroy", () => {
                answers.push(read());
            });

            widget.runDispose();
            await collect();
            answers.push(read());
        });

        expect(answers).toEqual([answer, answer]);
        expect(criticals).toEqual([]);
    });

    it.each(dialogReads)("answers $name", async ({ create, read, answer }) => {
        create().runDispose();
        await collect();
        expect(read()).toEqual(answer);
    });
});

describe("disposing an object with functions", () => {
    it.each<{ name: string; create: () => GObject.Object }>([
        {
            name: "FlowBox",
            create: () => {
                const box = createFlowBox();
                box.setFilterFunc(() => true);
                box.setSortFunc(() => 0);

                return box;
            },
        },
        {
            name: "MenuButton",
            create: () => {
                const button = new Gtk.MenuButton();
                button.setCreatePopupFunc(() => undefined);

                return button;
            },
        },
        {
            name: "CustomFilter",
            create: () => {
                const filter = new Gtk.CustomFilter();
                filter.setFilterFunc(() => false);

                return filter;
            },
        },
    ])("releases the functions of a $name once", async ({ create }) => {
        const criticals = await collectCriticals(async () => {
            const held = { object: create() as GObject.Object | null };
            held.object?.runDispose();
            await collect();
            held.object?.runDispose();
            held.object = null;
            await collect();
        });

        expect(criticals).toEqual([]);
    });

    it("lets a disposed custom filter match everything", () => {
        const filter = new Gtk.CustomFilter();
        filter.setFilterFunc(() => false);
        filter.runDispose();
        expect(filter.match(new Gtk.Label())).toBe(true);
    });

    it("leaves a disposed flow box as it is", async () => {
        const box = createFlowBox();
        box.runDispose();

        const criticals = await collectCriticals(() => {
            box.setFilterFunc(() => true);
            box.setSortFunc(() => 0);
            box.setSelectionMode(Gtk.SelectionMode.MULTIPLE);
            box.selectAll();
            box.unselectAll();
        });

        expect(box.getSelectedChildren()).toEqual([]);
        expect(criticals).toEqual([]);
    });
});
