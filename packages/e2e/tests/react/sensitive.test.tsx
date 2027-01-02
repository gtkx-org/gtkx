import type * as Adw from "@gtkx/gi/adw";
import type { ReactNode } from "react";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwActionRow, AdwSplitButton } from "@gtkx/jsx/adw";
import { GSimpleAction, GSimpleActionGroup } from "@gtkx/jsx/gio";
import { GtkButton, GtkCheckButton, GtkListBox, GtkSwitch, GtkWindow } from "@gtkx/jsx/gtk";
import { SettingsProvider, useBindSetting } from "@gtkx/react";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import schema from "../fixtures/com.gtkx.test.useSetting.gschema.xml";
import { TextBackend } from "../helpers/settings-backend.js";

type ActionableProps = { accessibleLabel: string; actionName?: string | undefined; sensitive?: boolean };
type Backend = InstanceType<typeof TextBackend>;
type BindingProps = { object: Gtk.Switch | null; flags?: Gio.SettingsBindFlags };

const SCHEMA_PATH = "/com/gtkx/test/useSetting/";

const actionables: [string, (props: ActionableProps) => ReactNode][] = [
    ["GtkButton", (props) => <GtkButton {...props} />],
    ["GtkCheckButton", (props) => <GtkCheckButton {...props} />],
    ["GtkSwitch", (props) => <GtkSwitch {...props} />],
    [
        "AdwActionRow",
        (props) => (
            <GtkListBox>
                <AdwActionRow {...props} />
            </GtkListBox>
        ),
    ],
];

const currentWidget = <T extends Gtk.Widget>(ref: { current: T | null }): T => {
    if (ref.current === null) {
        throw new Error("The widget did not mount");
    }

    return ref.current;
};

describe.each(actionables)("sensitive and actionName on a %s", (_name, renderActionable) => {
    const Files = ({ canDelete, ...props }: { canDelete?: boolean } & Omit<ActionableProps, "accessibleLabel">) => (
        <GtkWindow
            actionGroups={
                canDelete === undefined ? null : (
                    <GSimpleActionGroup prefix="files" actions={<GSimpleAction name="delete" enabled={canDelete} />} />
                )
            }
        >
            {renderActionable({ accessibleLabel: "Delete", actionName: "files.delete", ...props })}
        </GtkWindow>
    );

    it("is insensitive while its action is disabled", async () => {
        const { rerender } = await render(<Files canDelete={false} sensitive />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
        await rerender(<Files canDelete sensitive />);
        expect(screen.getByLabelText("Delete")).toBeEnabled();
        await rerender(<Files canDelete={false} sensitive />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
    });

    it("is insensitive while its prop is false", async () => {
        const { rerender } = await render(<Files canDelete sensitive={false} />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
        await rerender(<Files canDelete={false} sensitive={false} />);
        await rerender(<Files canDelete sensitive={false} />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
        await rerender(<Files canDelete sensitive />);
        expect(screen.getByLabelText("Delete")).toBeEnabled();
    });

    it("is insensitive when its prop becomes true while its action is disabled", async () => {
        const { rerender } = await render(<Files canDelete sensitive={false} />);
        await rerender(<Files canDelete={false} sensitive={false} />);
        await rerender(<Files canDelete={false} sensitive />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
        await rerender(<Files canDelete={false} sensitive={false} />);
        await rerender(<Files canDelete={false} />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
        await rerender(<Files canDelete />);
        expect(screen.getByLabelText("Delete")).toBeEnabled();
    });

    it("follows an action and a prop that change in one commit", async () => {
        const { rerender } = await render(<Files canDelete={false} sensitive={false} />);
        await rerender(<Files canDelete sensitive />);
        expect(screen.getByLabelText("Delete")).toBeEnabled();
        await rerender(<Files canDelete={false} sensitive={false} />);
        await rerender(<Files canDelete sensitive />);
        expect(screen.getByLabelText("Delete")).toBeEnabled();
        await rerender(<Files canDelete sensitive={false} />);
        await rerender(<Files canDelete={false} sensitive />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
    });

    it("stays insensitive when its action mounts later", async () => {
        const { rerender } = await render(<Files sensitive={false} />);
        await rerender(<Files canDelete sensitive={false} />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
    });

    it("follows its prop after it gets another action or none", async () => {
        const { rerender } = await render(<Files canDelete={false} sensitive={false} />);
        await rerender(<Files canDelete={false} sensitive={false} actionName="window.close" />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
        await rerender(<Files canDelete={false} sensitive={false} actionName={undefined} />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
        await rerender(<Files canDelete={false} sensitive actionName={undefined} />);
        expect(screen.getByLabelText("Delete")).toBeEnabled();
        await rerender(<Files canDelete sensitive={false} />);
        expect(screen.getByLabelText("Delete")).toBeDisabled();
    });
});

describe("sensitive and actionName", () => {
    it("runs no action while the prop is false and the app enables the action itself", async () => {
        const run = vi.fn<() => void>();
        const group = new Gio.SimpleActionGroup();
        const action = new Gio.SimpleAction({ name: "delete", enabled: false });

        action.on("activate", () => {
            run();
        });

        group.addAction(action);

        const Files = ({ isLocked }: { isLocked: boolean }) => (
            <GtkWindow actionGroups={{ files: group }}>
                <GtkButton label="Delete" actionName="files.delete" sensitive={!isLocked} />
            </GtkWindow>
        );

        const { rerender } = await render(<Files isLocked />);
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Delete" });
        await act(() => action.setEnabled(true));
        expect(button).toBeDisabled();
        await rerender(<Files isLocked={false} />);
        await userEvent.click(button);
        expect(run).toHaveBeenCalledOnce();
    });

    it("keeps what the app sets through a ref", async () => {
        const ref = createRef<Gtk.Button>();

        const Files = ({ label, sensitive }: { label: string; sensitive?: boolean }) => (
            <GtkWindow
                actionGroups={<GSimpleActionGroup prefix="files" actions={<GSimpleAction name="delete" enabled />} />}
            >
                <GtkButton ref={ref} label={label} actionName="files.delete" sensitive={sensitive} />
            </GtkWindow>
        );

        const { rerender } = await render(<Files label="Delete" />);
        currentWidget(ref).setSensitive(false);
        await rerender(<Files label="Delete 2 Files" />);
        expect(currentWidget(ref)).toBeDisabled();
        await rerender(<Files label="Delete" sensitive />);
        currentWidget(ref).setSensitive(false);
        await rerender(<Files label="Delete 2 Files" sensitive />);
        expect(currentWidget(ref)).toBeDisabled();
    });

    it("keeps the menu of a split button usable while its action is disabled", async () => {
        const ref = createRef<Adw.SplitButton>();

        const Files = ({ isLocked }: { isLocked: boolean }) => (
            <GtkWindow
                actionGroups={
                    <GSimpleActionGroup prefix="files" actions={<GSimpleAction name="delete" enabled={false} />} />
                }
            >
                <AdwSplitButton ref={ref} label="Delete" actionName="files.delete" sensitive={!isLocked} />
            </GtkWindow>
        );

        const { rerender } = await render(<Files isLocked />);
        expect(currentWidget(ref)).toBeDisabled();
        await rerender(<Files isLocked={false} />);
        expect(currentWidget(ref)).toBeEnabled();
    });
});

describe("sensitive and useBindSetting", () => {
    const ref = createRef<Gtk.Switch>();

    const setLocked = (backend: Backend, key: string, isLocked: boolean): void => {
        if (isLocked) {
            backend.locked.add(SCHEMA_PATH + key);
        } else {
            backend.locked.delete(SCHEMA_PATH + key);
        }

        backend.writableChanged(SCHEMA_PATH + key);
    };

    const createBackend = (...locked: string[]): Backend => {
        const backend = new TextBackend();

        for (const key of locked) {
            backend.locked.add(SCHEMA_PATH + key);
        }

        return backend;
    };

    const Binding = ({ object, flags = Gio.SettingsBindFlags.DEFAULT }: BindingProps) => {
        useBindSetting({ schema, key: "enabled", object, property: "active", flags });

        return null;
    };

    const LabelBinding = ({ object }: { object: Gtk.Switch | null }) => {
        useBindSetting({ schema, key: "label", object, property: "tooltipText", flags: Gio.SettingsBindFlags.GET });

        return null;
    };

    const SensitiveBinding = ({ object }: { object: Gtk.Switch | null }) => {
        useBindSetting({ schema, key: "enabled", object, property: "sensitive", flags: Gio.SettingsBindFlags.GET });

        return null;
    };

    type GrayscaleProps = {
        backend: Backend;
        sensitive?: boolean;
        actionName?: string;
        children?: (object: Gtk.Switch | null) => ReactNode;
    };

    const Grayscale = ({ backend, children = (object) => <Binding object={object} />, ...props }: GrayscaleProps) => {
        const [object, setObject] = useState<Gtk.Switch | null>(null);

        const setRefs = (widget: Gtk.Switch | null): void => {
            ref.current = widget;
            setObject(widget);
        };

        return (
            <SettingsProvider schema={schema} backend={backend}>
                <GtkSwitch ref={setRefs} {...props} />
                {children(object)}
            </SettingsProvider>
        );
    };

    it("is insensitive while its prop is false", async () => {
        const backend = createBackend();
        const { rerender } = await render(<Grayscale backend={backend} sensitive={false} />);
        expect(currentWidget(ref)).toBeDisabled();
        await act(() => setLocked(backend, "enabled", true));
        await act(() => setLocked(backend, "enabled", false));
        expect(currentWidget(ref)).toBeDisabled();
        await rerender(<Grayscale backend={backend} sensitive />);
        expect(currentWidget(ref)).toBeEnabled();
    });

    it("is insensitive while its key is locked", async () => {
        const backend = createBackend("enabled");
        const { rerender } = await render(<Grayscale backend={backend} sensitive />);
        expect(currentWidget(ref)).toBeDisabled();
        await rerender(<Grayscale backend={backend} sensitive={false} />);
        await rerender(<Grayscale backend={backend} sensitive />);
        expect(currentWidget(ref)).toBeDisabled();
        await rerender(<Grayscale backend={backend} sensitive={false} />);
        await rerender(<Grayscale backend={backend} />);
        expect(currentWidget(ref)).toBeDisabled();
        await act(() => setLocked(backend, "enabled", false));
        expect(currentWidget(ref)).toBeEnabled();
    });

    it("is insensitive while either of its keys is locked", async () => {
        const backend = createBackend("enabled", "label");

        await render(
            <Grayscale backend={backend}>
                {(object) => (
                    <>
                        <Binding object={object} />
                        <LabelBinding object={object} />
                    </>
                )}
            </Grayscale>,
        );

        await act(() => setLocked(backend, "label", false));
        expect(currentWidget(ref)).toBeDisabled();
        await act(() => setLocked(backend, "label", true));
        await act(() => setLocked(backend, "enabled", false));
        expect(currentWidget(ref)).toBeDisabled();
        await act(() => setLocked(backend, "label", false));
        expect(currentWidget(ref)).toBeEnabled();
    });

    it("no longer depends on a key that it is not bound to", async () => {
        const backend = createBackend("enabled");
        const { rerender } = await render(<Grayscale backend={backend} />);
        expect(currentWidget(ref)).toBeDisabled();
        await rerender(<Grayscale backend={backend}>{() => null}</Grayscale>);
        expect(currentWidget(ref)).toBeEnabled();
    });

    it("is insensitive while its key is locked and its action is enabled", async () => {
        const backend = createBackend("enabled");
        const group = new Gio.SimpleActionGroup();
        const action = new Gio.SimpleAction({ name: "toggle", enabled: false });
        group.addAction(action);

        await render(
            <GtkWindow actionGroups={{ colors: group }}>
                <Grayscale backend={backend} actionName="colors.toggle" />
            </GtkWindow>,
        );

        await act(() => action.setEnabled(true));
        expect(currentWidget(ref)).toBeDisabled();
        await act(() => action.setEnabled(false));
        await act(() => setLocked(backend, "enabled", false));
        expect(currentWidget(ref)).toBeDisabled();
        await act(() => action.setEnabled(true));
        expect(currentWidget(ref)).toBeEnabled();
    });

    it("ignores a locked key with NO_SENSITIVITY, and for a bind to sensitive itself", async () => {
        const backend = createBackend("enabled");
        backend.stored.set(`${SCHEMA_PATH}enabled`, "true");

        const { rerender } = await render(
            <Grayscale backend={backend}>
                {(object) => <Binding object={object} flags={Gio.SettingsBindFlags.NO_SENSITIVITY} />}
            </Grayscale>,
        );

        expect(currentWidget(ref)).toBeEnabled();
        await rerender(<Grayscale backend={backend}>{(object) => <SensitiveBinding object={object} />}</Grayscale>);
        expect(currentWidget(ref)).toBeEnabled();
    });

    it("keeps what the app sets through a ref", async () => {
        const backend = createBackend();
        const { rerender } = await render(<Grayscale backend={backend} />);
        currentWidget(ref).setSensitive(false);
        await rerender(<Grayscale backend={backend} />);
        expect(currentWidget(ref)).toBeDisabled();
    });
});
