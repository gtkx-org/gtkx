import type { ReactElement, ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwBottomSheet, AdwOverlaySplitView } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkEntry, GtkEventControllerMotion, GtkLabel, GtkPopover } from "@gtkx/jsx/gtk";
import { configure, getConfig, render, screen, userEvent } from "@gtkx/testing";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type LayerProps = {
    isOpen: boolean;
    onOpenChange: (isOpen: boolean) => void;
    layer: ReactElement;
    children: ReactElement;
};

type Layer = (props: LayerProps) => ReactNode;

const initialConfig = { ...getConfig() };

const ModalSheet: Layer = ({ isOpen, onOpenChange, layer, children }) => (
    <AdwBottomSheet open={isOpen} onNotifyOpen={onOpenChange} sheet={layer}>
        {children}
    </AdwBottomSheet>
);

const OverlaySidebar: Layer = ({ isOpen, onOpenChange, layer, children }) => (
    <AdwOverlaySplitView collapsed showSidebar={isOpen} onNotifyShowSidebar={onOpenChange} sidebar={layer}>
        {children}
    </AdwOverlaySplitView>
);

const PassableSheet: Layer = ({ isOpen, onOpenChange, layer, children }) => (
    <AdwBottomSheet open={isOpen} modal={false} onNotifyOpen={onOpenChange} sheet={layer}>
        {children}
    </AdwBottomSheet>
);

const SidebarBeside: Layer = ({ isOpen, onOpenChange, layer, children }) => (
    <AdwOverlaySplitView showSidebar={isOpen} onNotifyShowSidebar={onOpenChange} sidebar={layer}>
        {children}
    </AdwOverlaySplitView>
);

const modalLayers: [name: string, Layer: Layer][] = [
    ["a modal bottom sheet", ModalSheet],
    ["the overlay sidebar of a collapsed split view", OverlaySidebar],
];

const passableLayers: [name: string, Layer: Layer][] = [
    ["a bottom sheet that is not modal", PassableSheet],
    ["the sidebar beside the content of a split view", SidebarBeside],
];

const renderLayer = async (Layer: Layer) => {
    const onDelete = vi.fn();
    const onEnter = vi.fn();

    const App = (): ReactNode => {
        const [isOpen, setIsOpen] = useState(false);

        return (
            <Layer
                isOpen={isOpen}
                onOpenChange={setIsOpen}
                layer={<GtkButton label="Close" onClicked={() => setIsOpen(false)} />}
            >
                <GtkBox
                    orientation={Gtk.Orientation.VERTICAL}
                    widthRequest={400}
                    heightRequest={400}
                    controllers={<GtkEventControllerMotion onEnter={onEnter} />}
                >
                    <GtkButton label="Delete" onClicked={onDelete} />
                    <GtkEntry text="before" onActivate={() => setIsOpen(true)} />
                </GtkBox>
            </Layer>
        );
    };

    await render(<App />);
    const entry = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { as: Gtk.Entry });
    await userEvent.type(entry, "{Enter}");
    const close = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Close" });
    onEnter.mockClear();

    return { onDelete, onEnter, entry, close, remove: screen.getByText("Delete") };
};

describe("userEvent - modal layers", () => {
    beforeEach(() => {
        configure({ actionabilityTimeout: 60 });
    });

    afterEach(() => {
        configure(initialConfig);
    });

    it.each(modalLayers)("refuses a widget behind %s until it closes", async (_name, Layer) => {
        const { onDelete, onEnter, entry, close, remove } = await renderLayer(Layer);
        await expect(userEvent.click(remove)).rejects.toThrow();
        await expect(userEvent.pointer(remove, "[MouseLeft]")).rejects.toThrow();
        await expect(userEvent.hover(remove)).rejects.toThrow();
        await expect(userEvent.keyboard(remove, "{Enter}")).rejects.toThrow();
        expect(onDelete).not.toHaveBeenCalled();
        expect(onEnter).not.toHaveBeenCalled();
        await userEvent.click(close);
        configure(initialConfig);
        await userEvent.click(remove);
        await userEvent.clear(entry);
        await userEvent.type(entry, "after");
        expect(onDelete).toHaveBeenCalledOnce();
        expect(entry.text).toBe("after");
    });

    it.each(modalLayers)("refuses to edit an entry without the focus behind %s", async (_name, Layer) => {
        const { entry, close } = await renderLayer(Layer);
        close.grabFocus();
        await expect(userEvent.type(entry, "typed")).rejects.toThrow();
        await expect(userEvent.clear(entry)).rejects.toThrow();
        expect(entry.text).toBe("before");
    });

    it.each(modalLayers)("sends keys to the focus widget while %s is open", async (_name, Layer) => {
        const { entry } = await renderLayer(Layer);
        const hasFocus = entry.getRoot()?.getFocus()?.isAncestor(entry) ?? false;
        await userEvent.keyboard("a");
        expect(entry.text).toBe(hasFocus ? "beforea" : "before");
    });

    it.each(passableLayers)("reaches a widget behind %s", async (_name, Layer) => {
        const { onDelete, entry, remove } = await renderLayer(Layer);
        await userEvent.click(remove);
        await userEvent.type(entry, "!");
        expect(onDelete).toHaveBeenCalledOnce();
        expect(entry.text).toBe("before!");
    });

    it("reaches a popover that the content behind a modal bottom sheet shows", async () => {
        const onPick = vi.fn();

        await render(
            <AdwBottomSheet open onNotifyOpen={() => {}} sheet={<GtkLabel label="Place" />}>
                <GtkBox widthRequest={400} heightRequest={400}>
                    <GtkPopover visible autohide={false}>
                        <GtkButton label="Pick" onClicked={onPick} />
                    </GtkPopover>
                </GtkBox>
            </AdwBottomSheet>,
        );

        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Pick" }));
        expect(onPick).toHaveBeenCalledOnce();
    });
});
