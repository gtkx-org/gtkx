/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import type * as Adw from "@gtkx/gi/adw";
import * as GLib from "@gtkx/gi/glib";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwComboRow,
    AdwExpanderRow,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesWindow,
    AdwSidebar,
    AdwSidebarItem,
    AdwSidebarSection,
    AdwSpinRow,
    AdwSwitchRow,
} from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkLabel,
    GtkNotebook,
    GtkNotebookPage,
    GtkPaned,
    GtkStringList,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished } from "vitest";

type Answer<V> = (proposed: V, current: V | undefined) => V | undefined;
type FieldProps<V> = { value: V | undefined; onUserChange: (proposed: V) => void };
type ControlledCase<V> = {
    name: string;
    initial: V;
    changed: V;
    field: (props: FieldProps<V>) => ReactNode;
    change: () => Promise<void>;
    read: () => V;
};
type TransformedCase<V> = ControlledCase<V> & { transform: Answer<V>; transformed: V };

const accept = <V,>(proposed: V): V => proposed;
const keep = <V,>(_proposed: V, current: V | undefined): V | undefined => current;
const ignoreChange = (): void => undefined;

const STRINGS = ["Red", "Green", "Blue"];
const switchRowRef = createRef<Adw.SwitchRow>();
const comboRowRef = createRef<Adw.ComboRow>();
const spinRowRef = createRef<Adw.SpinRow>();
const expanderRowRef = createRef<Adw.ExpanderRow>();
const sidebarRef = createRef<Adw.Sidebar>();
const dialogRef = createRef<Adw.PreferencesDialog>();
const preferencesWindowRef = createRef<Adw.PreferencesWindow>();
const panedRef = createRef<Gtk.Paned>();
const notebookRef = createRef<Gtk.Notebook>();

const mounted = <T,>(ref: { current: T | null }): T => {
    if (ref.current === null) {
        throw new Error("The element was not mounted");
    }

    return ref.current;
};

const observeAdwaitaWarnings = (): string[] => {
    const warnings: string[] = [];
    const handlerId = GLib.logSetHandler("Adwaita", GLib.LogLevelFlags.LEVEL_WARNING, (_domain, _level, message) => {
        warnings.push(message);
    });
    onTestFinished(() => {
        GLib.logRemoveHandler("Adwaita", handlerId);
    });

    return warnings;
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

const COMBO_ROW: TransformedCase<number> = {
    name: "AdwComboRow selected",
    initial: 0,
    changed: 2,
    transform: (proposed) => proposed - 1,
    transformed: 1,
    field: ({ value, onUserChange }) => (
        <AdwPreferencesGroup>
            <AdwComboRow
                ref={comboRowRef}
                title="Color"
                model={<GtkStringList strings={STRINGS} />}
                selected={value}
                onNotifySelected={(selected) => onUserChange(selected)}
            />
        </AdwPreferencesGroup>
    ),
    change: () => userEvent.selectOptions(mounted(comboRowRef), 2),
    read: () => mounted(comboRowRef).getSelected(),
};

const SPIN_ROW: TransformedCase<number> = {
    name: "AdwSpinRow value",
    initial: 5,
    changed: 6,
    transform: (proposed) => proposed + 2,
    transformed: 8,
    field: ({ value, onUserChange }) => (
        <AdwPreferencesGroup>
            <AdwSpinRow
                ref={spinRowRef}
                title="Copies"
                adjustment={<GtkAdjustment lower={0} upper={10} stepIncrement={1} />}
                value={value}
                onNotifyValue={(spinValue) => onUserChange(spinValue)}
            />
        </AdwPreferencesGroup>
    ),
    change: () => userEvent.keyboard(mounted(spinRowRef), "{ArrowUp}"),
    read: () => mounted(spinRowRef).getValue(),
};

const SIDEBAR: TransformedCase<number> = {
    name: "AdwSidebar selected",
    initial: 0,
    changed: 2,
    transform: (proposed) => proposed - 1,
    transformed: 1,
    field: ({ value, onUserChange }) => (
        <AdwSidebar ref={sidebarRef} selected={value} onNotifySelected={(selected) => onUserChange(selected)}>
            <AdwSidebarSection title="Places">
                <AdwSidebarItem title="Files" />
                <AdwSidebarItem title="Music" />
                <AdwSidebarItem title="Videos" />
            </AdwSidebarSection>
        </AdwSidebar>
    ),
    change: () => userEvent.click(screen.getByText("Videos")),
    read: () => mounted(sidebarRef).getSelected(),
};

const PANED: TransformedCase<number> = {
    name: "GtkPaned position",
    initial: 200,
    changed: 201,
    transform: (proposed) => Math.ceil(proposed / 50) * 50,
    transformed: 250,
    field: ({ value, onUserChange }) => (
        <GtkPaned
            ref={panedRef}
            position={value}
            startChild={<GtkLabel label="Start" />}
            endChild={<GtkLabel label="End" />}
            onNotifyPosition={(position) => onUserChange(position)}
        />
    ),
    change: () => userEvent.keyboard(mounted(panedRef), "{ArrowRight}"),
    read: () => mounted(panedRef).getPosition(),
};

const TRANSFORMED_CASES: TransformedCase<number>[] = [COMBO_ROW, SPIN_ROW, SIDEBAR, PANED];

const CASES: ControlledCase<boolean | number | string>[] = [
    {
        name: "AdwSwitchRow active",
        initial: false,
        changed: true,
        field: ({ value, onUserChange }) => (
            <AdwPreferencesGroup>
                <AdwSwitchRow
                    ref={switchRowRef}
                    title="Wi-Fi"
                    active={value as boolean}
                    onNotifyActive={(active) => onUserChange(active)}
                />
            </AdwPreferencesGroup>
        ),
        change: () => userEvent.click(mounted(switchRowRef)),
        read: () => mounted(switchRowRef).getActive(),
    },
    {
        name: "AdwExpanderRow expanded",
        initial: false,
        changed: true,
        field: ({ value, onUserChange }) => (
            <AdwPreferencesGroup>
                <AdwExpanderRow
                    ref={expanderRowRef}
                    title="Advanced"
                    expanded={value as boolean}
                    onNotifyExpanded={(expanded) => onUserChange(expanded)}
                />
            </AdwPreferencesGroup>
        ),
        change: () => userEvent.click(mounted(expanderRowRef)),
        read: () => mounted(expanderRowRef).getExpanded(),
    },
    {
        name: "AdwExpanderRow enableExpansion",
        initial: true,
        changed: false,
        field: ({ value, onUserChange }) => (
            <AdwPreferencesGroup>
                <AdwExpanderRow
                    ref={expanderRowRef}
                    title="Advanced"
                    showEnableSwitch
                    enableExpansion={value as boolean}
                    onNotifyEnableExpansion={(enabled) => onUserChange(enabled)}
                />
            </AdwPreferencesGroup>
        ),
        change: () => userEvent.click(screen.getByRole(Gtk.AccessibleRole.SWITCH)),
        read: () => mounted(expanderRowRef).getEnableExpansion(),
    },
    {
        name: "AdwPreferencesDialog visiblePageName",
        initial: "general",
        changed: "privacy",
        field: ({ value, onUserChange }) => (
            <AdwPreferencesDialog
                ref={dialogRef}
                visiblePageName={value as string}
                onNotifyVisiblePageName={(name) => onUserChange(name ?? "")}
            >
                <AdwPreferencesPage name="general" title="General">
                    <AdwPreferencesGroup>
                        <GtkLabel label="General settings" />
                    </AdwPreferencesGroup>
                </AdwPreferencesPage>
                <AdwPreferencesPage name="privacy" title="Privacy">
                    <AdwPreferencesGroup>
                        <GtkLabel label="Privacy settings" />
                    </AdwPreferencesGroup>
                </AdwPreferencesPage>
            </AdwPreferencesDialog>
        ),
        change: () => userEvent.click(screen.getByText("Privacy")),
        read: () => mounted(dialogRef).getVisiblePageName() ?? "",
    },
    ...(TRANSFORMED_CASES as ControlledCase<boolean | number | string>[]),
];

const renderField = async <V,>(testCase: ControlledCase<V>, initial: V | undefined, answer: Answer<V> | null) => {
    const Field = testCase.field;
    const Harness = (): ReactNode => {
        const [state, setState] = useState({ value: initial });
        const onUserChange = (proposed: V): void => {
            if (answer !== null) {
                setState({ value: answer(proposed, state.value) });
            }
        };

        return <Field value={state.value} onUserChange={onUserChange} />;
    };

    await render(<Harness />);
};

const changeField = async <V,>(testCase: ControlledCase<V>, initial: V | undefined, answer: Answer<V> | null) => {
    await renderField(testCase, initial, answer);
    await testCase.change();

    return testCase.read();
};

const ExpanderRow = ({ expanded }: { expanded?: boolean }): ReactNode => (
    <AdwPreferencesGroup>
        <AdwExpanderRow ref={expanderRowRef} title="Advanced" showEnableSwitch enableExpansion expanded={expanded} />
    </AdwPreferencesGroup>
);

const SwitchRow = ({ active }: { active?: boolean }): ReactNode => (
    <AdwPreferencesGroup>
        <AdwSwitchRow ref={switchRowRef} title="Wi-Fi" active={active} />
    </AdwPreferencesGroup>
);

type PanedWindowProps = { width: number; position: number; resizeStartChild?: boolean };

// GDK gives a resizable window the size of every configure the compositor sends, including one that answers an earlier
// resize, so the window is not resizable and keeps the size its defaultWidth asks for.
const PanedWindow = ({ width, position, resizeStartChild = true }: PanedWindowProps): ReactNode => (
    <GtkWindow defaultWidth={width} defaultHeight={200} resizable={false}>
        <GtkPaned
            ref={panedRef}
            position={position}
            resizeStartChild={resizeStartChild}
            startChild={<GtkLabel label="Start" />}
            endChild={<GtkLabel label="End" />}
        />
    </GtkWindow>
);

const allocation = (paned: Gtk.Paned, width: number): Promise<void> => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const handlerId = paned.connect("notify::max-position", () => {
        if (paned.getWidth() === width) {
            paned.disconnect(handlerId);
            resolve();
        }
    });

    return promise;
};

const resizePanedWindow = async (
    rerender: (element: ReactNode) => Promise<void>,
    props: PanedWindowProps,
): Promise<number> => {
    const paned = mounted(panedRef);
    const allocated = allocation(paned, props.width);
    await rerender(<PanedWindow {...props} />);
    await allocated;
    await frames(paned, 5);

    return paned.getPosition();
};

describe("controlled rows and panes", () => {
    describe.each(CASES)("$name", (testCase) => {
        it("writes a new rendered value", async () => {
            const Field = testCase.field;
            const { rerender } = await render(<Field value={testCase.initial} onUserChange={ignoreChange} />);
            await rerender(<Field value={testCase.changed} onUserChange={ignoreChange} />);
            expect(testCase.read()).toBe(testCase.changed);
        });

        it("keeps the change when the handler renders it", async () => {
            expect(await changeField(testCase, testCase.initial, accept)).toBe(testCase.changed);
        });

        it("leaves the value to the widget when the prop is undefined", async () => {
            await renderField(testCase, undefined, keep);
            const before = testCase.read();
            await testCase.change();
            expect(testCase.read()).not.toBe(before);
        });
    });

    describe.each(TRANSFORMED_CASES)("$name", (testCase) => {
        it("shows the value a handler transforms the change into", async () => {
            expect(await changeField(testCase, testCase.initial, testCase.transform)).toBe(testCase.transformed);
        });
    });

    it("writes a preferences dialog's visiblePageName once the dialog holds its pages", async () => {
        const warnings = observeAdwaitaWarnings();
        await render(
            <AdwPreferencesDialog ref={dialogRef} visiblePageName="second" onNotifyVisiblePageName={ignoreChange}>
                <AdwPreferencesPage name="first" title="First" />
                <AdwPreferencesPage name="second" title="Second" />
            </AdwPreferencesDialog>,
        );
        expect(mounted(dialogRef).getVisiblePageName()).toBe("second");
        expect(warnings).toEqual([]);
    });

    it("writes a preferences window's visiblePageName once the window holds its pages", async () => {
        const warnings = observeAdwaitaWarnings();
        await render(
            <AdwPreferencesWindow
                ref={preferencesWindowRef}
                visiblePageName="second"
                onNotifyVisiblePageName={ignoreChange}
            >
                <AdwPreferencesPage name="first" title="First" />
                <AdwPreferencesPage name="second" title="Second" />
            </AdwPreferencesWindow>,
        );
        expect(mounted(preferencesWindowRef).getVisiblePageName()).toBe("second");
        expect(warnings).toEqual([]);
    });

    it("writes a preferences dialog's visiblePageName once pages rendered after mount arrive", async () => {
        const warnings = observeAdwaitaWarnings();
        const dialog = (isLoaded: boolean) => (
            <AdwPreferencesDialog ref={dialogRef} visiblePageName="second" onNotifyVisiblePageName={ignoreChange}>
                {isLoaded && (
                    <>
                        <AdwPreferencesPage name="first" title="First" />
                        <AdwPreferencesPage name="second" title="Second" />
                    </>
                )}
            </AdwPreferencesDialog>
        );
        const { rerender } = await render(dialog(false));
        await rerender(dialog(true));
        expect(mounted(dialogRef).getVisiblePageName()).toBe("second");
        expect(warnings).toEqual([]);
    });

    it("shows a preferences dialog's visiblePageName again once its removed page is added back", async () => {
        const warnings = observeAdwaitaWarnings();
        const dialog = (pages: string[]) => (
            <AdwPreferencesDialog ref={dialogRef} visiblePageName="second" onNotifyVisiblePageName={ignoreChange}>
                {pages.map((name) => (
                    <AdwPreferencesPage key={name} name={name} title={name} />
                ))}
            </AdwPreferencesDialog>
        );
        const { rerender } = await render(dialog(["first", "second"]));
        await rerender(dialog(["first", "third"]));
        await rerender(dialog(["first", "second", "third"]));
        expect(mounted(dialogRef).getVisiblePageName()).toBe("second");
        expect(warnings).toEqual([]);
    });

    describe.each([
        {
            name: "GtkNotebook page",
            view: (titles: string[]) => (
                <GtkNotebook ref={notebookRef} page={1} onSwitchPage={ignoreChange}>
                    {titles.map((title) => (
                        <GtkNotebookPage key={title} tabLabel={title}>
                            <GtkLabel label={title} />
                        </GtkNotebookPage>
                    ))}
                </GtkNotebook>
            ),
            read: () => mounted(notebookRef).getCurrentPage(),
        },
        {
            name: "AdwSidebar selected",
            view: (titles: string[]) => (
                <AdwSidebar ref={sidebarRef} selected={1} onNotifySelected={ignoreChange}>
                    <AdwSidebarSection title="Places">
                        {titles.map((title) => (
                            <AdwSidebarItem key={title} title={title} />
                        ))}
                    </AdwSidebarSection>
                </AdwSidebar>
            ),
            read: () => mounted(sidebarRef).getSelected(),
        },
    ])("$name", ({ view, read }) => {
        it("selects the child at its position once children rendered after mount arrive", async () => {
            const { rerender } = await render(view([]));
            await rerender(view(["First", "Second"]));
            expect(read()).toBe(1);
        });

        it("selects the child at its position again once it is removed and added back", async () => {
            const { rerender } = await render(view(["First", "Second"]));
            await rerender(view(["First"]));
            await rerender(view(["First", "Second"]));
            expect(read()).toBe(1);
        });
    });

    it("settles a paned position above max-position on max-position", async () => {
        const changes: number[] = [];
        await render(
            <GtkPaned
                ref={panedRef}
                position={1000}
                startChild={<GtkLabel label="Start" />}
                endChild={<GtkLabel label="End" />}
                onNotifyPosition={(position) => changes.push(position)}
            />,
        );
        const paned = mounted(panedRef);
        await frames(paned, 10);
        expect(paned.getPosition()).toBe(paned.maxPosition);
        expect(changes).toEqual([paned.maxPosition]);
    });

    it("writes the rendered position to a paned that is not allocated yet", async () => {
        const app = (isVisible: boolean) => (
            <GtkPaned
                ref={panedRef}
                visible={isVisible}
                position={1000}
                startChild={<GtkLabel label="Start" />}
                endChild={<GtkLabel label="End" />}
            />
        );
        const { rerender } = await render(app(false));
        expect(mounted(panedRef).getPosition()).toBe(1000);
        await rerender(app(true));
        await frames(mounted(panedRef), 5);
        expect(mounted(panedRef).getPosition()).toBe(mounted(panedRef).maxPosition);
    });
});

describe.runIf(future.v3ControlledRestore)("controlled rows and panes with future.v3ControlledRestore", () => {
    describe.each(CASES)("$name", (testCase) => {
        it("restores the rendered value when the handler ignores the change", async () => {
            expect(await changeField(testCase, testCase.initial, null)).toBe(testCase.initial);
        });

        it("restores the rendered value when the handler renders it again", async () => {
            expect(await changeField(testCase, testCase.initial, keep)).toBe(testCase.initial);
        });

        it("keeps the widget's value and lets the user change it once the prop is removed", async () => {
            const Field = testCase.field;
            const { rerender } = await render(<Field value={testCase.initial} onUserChange={ignoreChange} />);
            await rerender(<Field value={undefined} onUserChange={ignoreChange} />);
            expect(testCase.read()).toBe(testCase.initial);
            await testCase.change();
            expect(testCase.read()).toBe(testCase.changed);
        });
    });

    it("restores an expander row's enableExpansion before its expanded", async () => {
        await render(<ExpanderRow expanded={false} />);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.SWITCH));
        expect(mounted(expanderRowRef).getEnableExpansion()).toBe(true);
        expect(mounted(expanderRowRef).getExpanded()).toBe(false);
    });

    it("restores the rendered paned position after a window resize", async () => {
        const { rerender } = await render(<PanedWindow width={800} position={200} />);
        expect(await resizePanedWindow(rerender, { width: 300, position: 200 })).toBe(200);
    });

    it("settles on max-position while the rendered position is out of reach and returns to it later", async () => {
        const { rerender } = await render(<PanedWindow width={800} position={500} resizeStartChild={false} />);
        const narrow = await resizePanedWindow(rerender, { width: 300, position: 500, resizeStartChild: false });
        expect(narrow).toBe(mounted(panedRef).maxPosition);
        expect(await resizePanedWindow(rerender, { width: 800, position: 500, resizeStartChild: false })).toBe(500);
    });
});

describe.skipIf(future.v3ControlledRestore)("controlled rows and panes without future.v3ControlledRestore", () => {
    describe.each(CASES)("$name", (testCase) => {
        it("keeps a change the handler ignores", async () => {
            expect(await changeField(testCase, testCase.initial, null)).toBe(testCase.changed);
        });

        it("keeps a change while the handler renders the old value again", async () => {
            expect(await changeField(testCase, testCase.initial, keep)).toBe(testCase.changed);
        });
    });

    it("resets a removed active prop to its default", async () => {
        const { rerender } = await render(<SwitchRow active />);
        await rerender(<SwitchRow />);
        expect(mounted(switchRowRef).getActive()).toBe(false);
    });

    it("lets GTK scale the paned position after a window resize", async () => {
        const { rerender } = await render(<PanedWindow width={800} position={200} />);
        expect(await resizePanedWindow(rerender, { width: 300, position: 200 })).toBeLessThan(200);
    });

    it("keeps the position GTK clamped once the rendered position comes into reach", async () => {
        const { rerender } = await render(<PanedWindow width={800} position={500} resizeStartChild={false} />);
        const narrow = await resizePanedWindow(rerender, { width: 300, position: 500, resizeStartChild: false });
        expect(await resizePanedWindow(rerender, { width: 800, position: 500, resizeStartChild: false })).toBe(narrow);
    });
});
