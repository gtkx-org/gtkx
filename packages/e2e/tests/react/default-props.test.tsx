import type * as Adw from "@gtkx/gi/adw";
/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwComboRow,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwSwitchRow,
} from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkDropDown,
    GtkEntry,
    GtkExpander,
    GtkLabel,
    GtkNotebook,
    GtkNotebookPage,
    GtkPaned,
    GtkScrolledWindow,
    GtkSpinButton,
    GtkStringList,
    GtkSwitch,
    GtkTextBuffer,
    GtkTextView,
} from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { Activity, Component, createRef, Fragment, Suspense, use } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished, vi } from "vitest";

type DefaultCase<V> = {
    name: string;
    initial: V;
    other: V;
    changed: V;
    field: (value: V) => ReactNode;
    change: () => Promise<void>;
    read: () => V;
};

const STRINGS = ["Red", "Green", "Blue"];
const TABS = ["First", "Second", "Third"];
const entryRef = createRef<Gtk.Entry>();
const textViewRef = createRef<Gtk.TextView>();
const checkRef = createRef<Gtk.CheckButton>();
const spinRef = createRef<Gtk.SpinButton>();
const dropDownRef = createRef<Gtk.DropDown>();
const notebookRef = createRef<Gtk.Notebook>();
const switchRowRef = createRef<Adw.SwitchRow>();
const comboRowRef = createRef<Adw.ComboRow>();
const panedRef = createRef<Gtk.Paned>();
const dialogRef = createRef<Adw.PreferencesDialog>();
const scrollerRef = createRef<Gtk.ScrolledWindow>();
const pending = new Promise<never>(() => undefined);

const CASES: DefaultCase<boolean | number | string>[] = [
    {
        name: "GtkEntry defaultText",
        initial: "ab",
        other: "cd",
        changed: "abx",
        field: (value) => <GtkEntry ref={entryRef} defaultText={value as string} />,
        change: () => userEvent.type(mounted(entryRef), "x"),
        read: () => mounted(entryRef).getText(),
    },
    {
        name: "GtkTextBuffer defaultText",
        initial: "ab",
        other: "cd",
        changed: "abx",
        field: (value) => <GtkTextView ref={textViewRef} buffer={<GtkTextBuffer defaultText={value as string} />} />,
        change: () => userEvent.type(mounted(textViewRef), "x"),
        read: () => mounted(textViewRef).getBuffer().text,
    },
    {
        name: "GtkCheckButton defaultActive",
        initial: true,
        other: false,
        changed: false,
        field: (value) => <GtkCheckButton ref={checkRef} label="Check" defaultActive={value as boolean} />,
        change: () => userEvent.click(mounted(checkRef)),
        read: () => mounted(checkRef).getActive(),
    },
    {
        name: "GtkSpinButton defaultValue",
        initial: 5,
        other: 3,
        changed: 6,
        field: (value) => (
            <GtkSpinButton
                ref={spinRef}
                adjustment={<GtkAdjustment lower={0} upper={10} stepIncrement={1} />}
                defaultValue={value as number}
            />
        ),
        change: () => userEvent.keyboard(mounted(spinRef), "{ArrowUp}"),
        read: () => mounted(spinRef).getValue(),
    },
    {
        name: "GtkDropDown defaultSelected",
        initial: 2,
        other: 1,
        changed: 0,
        field: (value) => (
            <GtkDropDown
                ref={dropDownRef}
                model={<GtkStringList strings={STRINGS} />}
                defaultSelected={value as number}
            />
        ),
        change: () => userEvent.selectOptions(mounted(dropDownRef), 0),
        read: () => mounted(dropDownRef).getSelected(),
    },
    {
        name: "GtkNotebook defaultPage",
        initial: 2,
        other: 1,
        changed: 0,
        field: (value) => (
            <GtkNotebook ref={notebookRef} defaultPage={value as number}>
                {TABS.map((tab) => (
                    <GtkNotebookPage key={tab} tabLabel={tab}>
                        <GtkLabel>{`${tab} page`}</GtkLabel>
                    </GtkNotebookPage>
                ))}
            </GtkNotebook>
        ),
        change: () => userEvent.click(screen.getByText("First")),
        read: () => mounted(notebookRef).getCurrentPage(),
    },
    {
        name: "AdwSwitchRow defaultActive",
        initial: true,
        other: false,
        changed: false,
        field: (value) => (
            <AdwPreferencesGroup>
                <AdwSwitchRow ref={switchRowRef} title="Wi-Fi" defaultActive={value as boolean} />
            </AdwPreferencesGroup>
        ),
        change: () => userEvent.click(mounted(switchRowRef)),
        read: () => mounted(switchRowRef).getActive(),
    },
    {
        name: "AdwComboRow defaultSelected",
        initial: 2,
        other: 1,
        changed: 0,
        field: (value) => (
            <AdwPreferencesGroup>
                <AdwComboRow
                    ref={comboRowRef}
                    title="Color"
                    model={<GtkStringList strings={STRINGS} />}
                    defaultSelected={value as number}
                />
            </AdwPreferencesGroup>
        ),
        change: () => userEvent.selectOptions(mounted(comboRowRef), 0),
        read: () => mounted(comboRowRef).getSelected(),
    },
];

const Suspended = (): ReactNode => use(pending);

const mounted = <T,>(ref: { current: T | null }): T => {
    if (ref.current === null) {
        throw new Error("The element was not mounted");
    }

    return ref.current;
};

const frames = async (widget: Gtk.Widget, count: number): Promise<void> => {
    await act(
        () =>
            new Promise<void>((resolve) => {
                let remaining = count;

                widget.addTickCallback(() => {
                    remaining -= 1;

                    if (remaining > 0) {
                        return true;
                    }

                    resolve();

                    return false;
                });
            }),
    );
};

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

class Boundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
    static getDerivedStateFromError(): { hasFailed: boolean } {
        return { hasFailed: true };
    }

    override state = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? <GtkLabel label="Recovered" /> : this.props.children;
    }
}

describe.each(CASES)("$name", (testCase) => {
    it("starts with the default value", async () => {
        await render(testCase.field(testCase.initial));
        expect(testCase.read()).toBe(testCase.initial);
    });

    it("keeps the user's change when the element renders again", async () => {
        const { rerender } = await render(testCase.field(testCase.initial));
        await testCase.change();
        await rerender(testCase.field(testCase.initial));
        expect(testCase.read()).toBe(testCase.changed);
    });

    it("ignores a changed default", async () => {
        const { rerender } = await render(testCase.field(testCase.initial));
        await rerender(testCase.field(testCase.other));
        expect(testCase.read()).toBe(testCase.initial);
    });

    it("applies the new default when the element is created again", async () => {
        const { rerender } = await render(<Fragment key="first">{testCase.field(testCase.initial)}</Fragment>);
        await rerender(<Fragment key="second">{testCase.field(testCase.other)}</Fragment>);
        expect(testCase.read()).toBe(testCase.other);
    });
});

describe("a default prop", () => {
    it("yields to its controlled prop", async () => {
        await render(<GtkEntry ref={entryRef} text="given" defaultText="default" onChanged={() => undefined} />);
        expect(mounted(entryRef).getText()).toBe("given");
    });

    it("warns when its controlled prop is given too", async () => {
        const stderr = observeStderr();
        await render(<GtkSwitch active defaultActive={false} onNotifyActive={() => undefined} />);
        expect(stderr).toHaveBeenCalled();
    });

    it("pins a value the widget already reports before choosing its own", async () => {
        await render(
            <GtkPaned
                ref={panedRef}
                defaultPosition={0}
                startChild={<GtkLabel label="Start" />}
                endChild={<GtkLabel label="End" />}
            />,
        );

        await frames(mounted(panedRef), 5);
        expect(mounted(panedRef).getPosition()).toBe(0);
    });

    it("does not report the value it gives to the notify handler", async () => {
        const notified: number[] = [];

        await render(
            <GtkDropDown
                model={<GtkStringList strings={STRINGS} />}
                defaultSelected={0}
                onNotifySelected={(selected) => {
                    notified.push(selected);
                }}
            />,
        );

        await act(() => Promise.resolve());
        expect(notified).toEqual([]);
    });

    it("writes nothing for an element React discards", async () => {
        const buffer = new Gtk.EntryBuffer();

        await render(
            <Suspense fallback={<GtkLabel label="Loading" />}>
                <GtkEntry buffer={buffer} defaultText="Discarded" />
                <Suspended />
            </Suspense>,
        );

        expect(buffer.getText()).toBe("");
    });

    it("passes a value that is not a finite number to the nearest error boundary", async () => {
        await render(
            <Boundary>
                <GtkDropDown model={<GtkStringList strings={STRINGS} />} defaultSelected={Number.NaN} />
            </Boundary>,
        );

        expect(screen.getByText("Recovered")).toBeDefined();
    });

    it("writes the value once an Activity reveals an element React committed while hidden", async () => {
        const app = (mode: "hidden" | "visible") => (
            <Activity mode={mode}>
                <GtkEntry ref={entryRef} defaultText="Revealed" />
            </Activity>
        );

        const { rerender } = await render(app("hidden"));
        await rerender(app("visible"));
        expect(mounted(entryRef).getText()).toBe("Revealed");
    });

    it("rejects a text buffer that also has content children", async () => {
        await expect(
            render(<GtkTextView buffer={<GtkTextBuffer defaultText="default">children</GtkTextBuffer>} />),
        ).rejects.toThrow();
    });

    it("sets where a scrolled window opens and leaves it to the user", async () => {
        const lines = (count: number) => (
            <GtkScrolledWindow
                ref={scrollerRef}
                minContentHeight={300}
                maxContentHeight={300}
                vadjustment={<GtkAdjustment defaultValue={900} />}
            >
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    {Array.from({ length: count }, (_, index) => (
                        <GtkLabel key={index} label={`Line ${index}`} heightRequest={30} />
                    ))}
                </GtkBox>
            </GtkScrolledWindow>
        );

        const { rerender } = await render(lines(100));

        await waitFor(() => {
            expect(mounted(scrollerRef).getVadjustment().getValue()).toBe(900);
        });

        await act(() => {
            mounted(scrollerRef).getVadjustment().setValue(60);
        });

        await rerender(lines(200));
        await frames(mounted(scrollerRef), 5);
        expect(mounted(scrollerRef).getVadjustment().getValue()).toBe(60);
    });

    it("does not warn when given alone", async () => {
        const stderr = observeStderr();
        await render(<GtkExpander label="More" defaultExpanded />);
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe("a default that refers to a child", () => {
    const dialog = (names: string[]) => (
        <AdwPreferencesDialog ref={dialogRef} defaultVisiblePageName="second">
            {names.map((name) => (
                <AdwPreferencesPage key={name} name={name} title={name} />
            ))}
        </AdwPreferencesDialog>
    );

    it("shows the page defaultVisiblePageName names once it arrives, without a warning", async () => {
        const warnings: string[] = [];

        const handlerId = GLib.logSetHandler(
            "Adwaita",
            GLib.LogLevelFlags.LEVEL_WARNING,
            (_domain, _level, message) => {
                warnings.push(message);
            },
        );

        onTestFinished(() => {
            GLib.logRemoveHandler("Adwaita", handlerId);
        });

        const { rerender } = await render(dialog([]));
        await rerender(dialog(["first", "second"]));
        expect(mounted(dialogRef).getVisiblePageName()).toBe("second");
        expect(warnings).toEqual([]);
    });

    it("shows the page defaultVisiblePageName selects only once", async () => {
        const { rerender } = await render(dialog([]));
        await rerender(dialog(["first", "second"]));

        await act(() => {
            mounted(dialogRef).setVisiblePageName("first");
        });

        await rerender(dialog(["first"]));
        await rerender(dialog(["first", "second"]));
        expect(mounted(dialogRef).getVisiblePageName()).toBe("first");
    });

    const notebook = (tabs: string[], defaultPage: number) => (
        <GtkNotebook ref={notebookRef} defaultPage={defaultPage}>
            {tabs.map((tab) => (
                <GtkNotebookPage key={tab} tabLabel={tab}>
                    <GtkLabel label={tab} />
                </GtkNotebookPage>
            ))}
        </GtkNotebook>
    );

    it("selects the page defaultPage holds once it arrives", async () => {
        const { rerender } = await render(notebook([], 1));
        await rerender(notebook(TABS, 1));
        expect(mounted(notebookRef).getCurrentPage()).toBe(1);
    });

    it("leaves the page the user selects while defaultPage waits for its page", async () => {
        const { rerender } = await render(notebook(TABS.slice(0, 2), 2));

        await act(() => {
            mounted(notebookRef).setCurrentPage(1);
        });

        await rerender(notebook(TABS, 2));
        expect(mounted(notebookRef).getCurrentPage()).toBe(1);
    });
});

describe("an uncontrolled text buffer given as its view's child", () => {
    const view = (anchor: Gtk.TextChildAnchor | null) => (
        <GtkTextView ref={textViewRef}>
            {anchor && <GtkButton label="Anchored" textChildAnchor={anchor} />}
            <GtkTextBuffer />
        </GtkTextView>
    );

    it("keeps the text the user typed when a widget is anchored before it", async () => {
        const { rerender } = await render(view(null));
        await userEvent.type(mounted(textViewRef), "typed");
        const buffer = mounted(textViewRef).getBuffer();
        const anchor = buffer.createChildAnchor(buffer.getEndIter());
        await rerender(view(anchor));
        expect(buffer.text).toBe("typed");
    });
});

describe.runIf(future.v3ControlledRestore)("a default prop with future.v3ControlledRestore", () => {
    it("leaves a controlled prop it changes elsewhere at its rendered value", async () => {
        const notified = vi.fn();

        await render(
            <GtkSpinButton
                ref={spinRef}
                adjustment={<GtkAdjustment upper={10} stepIncrement={1} defaultValue={3} />}
                value={5}
                onNotifyValue={notified}
            />,
        );

        expect(mounted(spinRef).getValue()).toBe(5);
        expect(notified).not.toHaveBeenCalled();
    });

    it("keeps a controlled check button active when a grouped one defaults to active", async () => {
        const leaderRef = createRef<Gtk.CheckButton>();
        const toggled = vi.fn();

        const view = (hasMember: boolean) => (
            <GtkBox>
                <GtkCheckButton ref={leaderRef} label="Leader" active onToggled={toggled} />
                {hasMember && <GtkCheckButton ref={checkRef} label="Member" group={leaderRef.current} defaultActive />}
            </GtkBox>
        );

        const { rerender } = await render(view(false));
        await rerender(view(true));
        expect(mounted(leaderRef).getActive()).toBe(true);
        expect(mounted(checkRef).getActive()).toBe(false);
        expect(toggled).not.toHaveBeenCalled();
    });
});
