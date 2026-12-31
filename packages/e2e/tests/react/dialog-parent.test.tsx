import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwDialog, AdwPreferencesDialog, AdwTabView, AdwWindow } from "@gtkx/jsx/adw";
import { GtkBox } from "@gtkx/jsx/gtk";
import { createRoot, rootElement, useParentWindow } from "@gtkx/react";
import { act, render } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useEffect, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

const windowTitle = (widget: Gtk.Widget | null): string | null => {
    const root = widget?.getRoot();

    return root instanceof Gtk.Window ? root.getTitle() : null;
};

const renderTabViews = async (titles: string[]): Promise<Adw.TabView[]> => {
    const views = titles.map(createRef<Adw.TabView>);

    await render(
        titles.map((title, index) => (
            <AdwWindow key={title} title={title} defaultWidth={600} defaultHeight={500}>
                <AdwTabView ref={views[index]} />
            </AdwWindow>
        )),
        { container: rootElement },
    );

    return views.map(({ current }) => {
        if (current === null) {
            throw new Error("The tab view is not mounted");
        }

        return current;
    });
};

const renderInOwnRoot = async (host: Adw.Bin, element: ReactNode): Promise<void> => {
    const root = createRoot(host);
    onTestFinished(() => act(() => root.unmount()));
    await act(() => root.render(element));
};

const Asking = ({ host, dialog }: { host: Gtk.Widget | null; dialog: RefObject<Adw.Dialog | null> }): ReactNode => (
    <AdwDialog ref={dialog} title="Question" parent={host} onClosed={() => {}} />
);

describe("the parent of a dialog", () => {
    it("reports the window that a dialog of another root presents over", async () => {
        const [view] = await renderTabViews(["Main"]);
        const host = new Adw.Bin();
        const dialog = createRef<Adw.Dialog>();
        view?.append(host);
        await renderInOwnRoot(host, <Asking host={host} dialog={dialog} />);
        expect(windowTitle(dialog.current)).toBe("Main");
    });

    it("comes before the nearest window, which its content then finds", async () => {
        const [view] = await renderTabViews(["Other"]);
        const dialog = createRef<Adw.PreferencesDialog>();
        const found: (string | null)[] = [];

        const Content = (): ReactNode => {
            found.push(useParentWindow()?.getTitle() ?? null);

            return null;
        };

        await render(
            <AdwWindow title="Main">
                <AdwPreferencesDialog ref={dialog} parent={view} onClosed={() => {}}>
                    <Content />
                </AdwPreferencesDialog>
            </AdwWindow>,
            { container: rootElement },
        );

        expect(windowTitle(dialog.current)).toBe("Other");
        expect(found.at(-1)).toBe("Other");
    });

    it("is the nearest window while it is null", async () => {
        const dialog = createRef<Adw.Dialog>();

        await render(
            <AdwWindow title="Main">
                <Asking host={null} dialog={dialog} />
            </AdwWindow>,
            { container: rootElement },
        );

        expect(windowTitle(dialog.current)).toBe("Main");
    });

    it("can be a widget rendered beside the dialog", async () => {
        const [view] = await renderTabViews(["Main"]);
        const host = new Adw.Bin();
        const dialog = createRef<Adw.Dialog>();
        view?.append(host);

        const Beside = (): ReactNode => {
            const [box, setBox] = useState<Gtk.Box | null>(null);

            return (
                <>
                    <GtkBox ref={setBox} />
                    <Asking host={box} dialog={dialog} />
                </>
            );
        };

        await renderInOwnRoot(host, <Beside />);
        expect(windowTitle(dialog.current)).toBe("Main");
    });

    it("can mount with the dialog, whose content then mounts once", async () => {
        const [view] = await renderTabViews(["Main"]);
        const host = new Adw.Bin();
        const mounts: string[] = [];
        view?.append(host);

        const Content = (): ReactNode => {
            useEffect(() => {
                mounts.push("content");
            }, []);

            return null;
        };

        const Beside = (): ReactNode => {
            const [box, setBox] = useState<Gtk.Box | null>(null);

            return (
                <>
                    <GtkBox ref={setBox} />
                    <AdwDialog parent={box} onClosed={() => {}}>
                        <Content />
                    </AdwDialog>
                </>
            );
        };

        await renderInOwnRoot(host, <Beside />);
        expect(mounts).toEqual(["content"]);
    });

    it("can go away while the dialog is open, which stays open", async () => {
        const [view] = await renderTabViews(["Main"]);
        const host = new Adw.Bin();
        const page = view?.append(host);
        const dialog = createRef<Adw.Dialog>();
        const mounts: string[] = [];

        const Content = (): ReactNode => {
            useEffect(() => {
                mounts.push("content");
            }, []);

            return null;
        };

        const ui = (parent: Gtk.Widget | null): ReactNode => (
            <AdwDialog ref={dialog} parent={parent} onClosed={() => {}}>
                <Content />
            </AdwDialog>
        );

        const root = createRoot(host);
        onTestFinished(() => act(() => root.unmount()));
        await act(() => root.render(ui(host)));
        expect(windowTitle(dialog.current)).toBe("Main");
        await act(() => root.render(ui(null)));
        expect(windowTitle(dialog.current)).toBe("Main");
        await act(() => root.render(ui(host)));

        await act(() => {
            if (page !== undefined) {
                view?.closePage(page);
            }
        });

        expect(windowTitle(dialog.current)).toBe("Main");
        expect(dialog.current).toBeVisible();
        expect(mounts).toEqual(["content"]);
    });

    it("can change to the default in the same window, which leaves the dialog open", async () => {
        const window = createRef<Adw.Window>();
        const dialog = createRef<Adw.Dialog>();
        const box = createRef<Gtk.Box>();

        const ui = (parent: Gtk.Widget | null): ReactNode => (
            <AdwWindow ref={window} title="Main" defaultWidth={600} defaultHeight={500}>
                <GtkBox ref={box} />
                <AdwDialog ref={dialog} parent={parent} onClosed={() => {}} />
            </AdwWindow>
        );

        const { rerender } = await render(ui(null), { container: rootElement });
        await rerender(ui(box.current));
        const changes = vi.fn();
        window.current?.on("notify::visible-dialog", changes);
        await rerender(ui(null));
        await rerender(ui(box.current));
        expect(window.current?.getVisibleDialog()).toBe(dialog.current);
        expect(changes).not.toHaveBeenCalled();
    });

    it("takes the open dialog along to another window", async () => {
        const [first, second] = await renderTabViews(["First", "Second"]);
        const host = new Adw.Bin();
        const dialog = createRef<Adw.Dialog>();
        const page = first?.append(host);
        await renderInOwnRoot(host, <Asking host={host} dialog={dialog} />);

        const criticals = await collectCriticals(async () => {
            await act(() => {
                if (page !== undefined && second !== undefined) {
                    first?.transferPage(page, second, 0);
                }
            });
        });

        expect(windowTitle(dialog.current)).toBe("Second");
        expect(criticals).toEqual([]);
    });

    it("opens the dialog once it is in a window", async () => {
        const [view] = await renderTabViews(["Main"]);
        const host = new Adw.Bin();
        const dialog = createRef<Adw.Dialog>();
        await renderInOwnRoot(host, <Asking host={host} dialog={dialog} />);
        expect(dialog.current?.getMapped() ?? false).toBe(false);

        const criticals = await collectCriticals(async () => {
            await act(() => {
                view?.append(host);
            });
        });

        expect(windowTitle(dialog.current)).toBe("Main");
        expect(criticals).toEqual([]);
    });

    it("moves a dialog that opened without a window", async () => {
        const [view] = await renderTabViews(["Main"]);
        const host = new Adw.Bin();
        const dialog = createRef<Adw.Dialog>();
        const { rerender } = await render(<Asking host={null} dialog={dialog} />, { container: new Gtk.Box() });
        expect(windowTitle(dialog.current)).toBe("Question");
        view?.append(host);

        const criticals = await collectCriticals(async () => {
            await rerender(<Asking host={host} dialog={dialog} />);
        });

        expect(windowTitle(dialog.current)).toBe("Main");
        expect(criticals).toEqual([]);
    });
});
