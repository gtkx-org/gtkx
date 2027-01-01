import type { GtkListBoxProps } from "@gtkx/jsx/gtk";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwActionRow,
    AdwEntryRow,
    AdwExpanderRow,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwSidebar,
    AdwSidebarItem,
    AdwSidebarSection,
    AdwSpinRow,
    AdwTabBar,
    AdwTabPage,
    AdwTabView,
} from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkEntry,
    GtkEventControllerFocus,
    GtkFlowBox,
    GtkFlowBoxChild,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkPaned,
    GtkScrolledWindow,
    GtkSpinButton,
} from "@gtkx/jsx/gtk";
import { act, render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";

type RowsProps = GtkListBoxProps & { names: string[]; hidden?: string[]; insensitive?: string[] };
type TabsProps = { names: string[]; hasBar?: boolean; children: (name: string) => ReactNode };

const FIVE = ["One", "Two", "Three", "Four", "Five"];

const focus = async (widget: Gtk.Widget): Promise<void> => {
    await act(() => {
        widget.grabFocus();
    });
};

const tab = async (): Promise<void> => {
    await userEvent.tab(screen.getByName("Next"));
};

const distanceFromTop = (widget: Gtk.Widget, ancestor: Gtk.Widget | null): number | null =>
    ancestor === null ? null : widget.computeBounds(ancestor)[1].getY();

const beforeNext = (children: ReactNode): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        {children}
        <GtkButton name="Next" label="Next" />
    </GtkBox>
);

const actionRows = (names: string[]): ReactNode =>
    names.map((name) => <AdwActionRow key={name} name={name} title={name} activatable />);

const Rows = ({ names, hidden = [], insensitive = [], ...props }: RowsProps) => (
    <GtkListBox {...props}>
        {names.map((name) => (
            <GtkListBoxRow
                key={name}
                name={name}
                visible={!hidden.includes(name)}
                sensitive={!insensitive.includes(name)}
            >
                <GtkButton name={`Edit ${name}`} label={name} />
            </GtkListBoxRow>
        ))}
    </GtkListBox>
);

const Dismissible = ({ hasTip = false, children }: { hasTip?: boolean; children: ReactNode }) => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        {hasTip && <GtkButton name="Dismiss" label="Dismiss" />}
        {children}
    </GtkBox>
);

const Tabs = ({ names, hasBar = false, children }: TabsProps) => {
    const [view, setView] = useState<Adw.TabView | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkButton name="Outside" label="Outside" />
            {hasBar && view !== null && <AdwTabBar view={view} autohide={false} />}
            <AdwTabView ref={setView}>
                {names.map((name) => (
                    <AdwTabPage key={name} title={name}>
                        {children(name)}
                    </AdwTabPage>
                ))}
            </AdwTabView>
        </GtkBox>
    );
};

describe("the focus in a child that a commit moves", () => {
    it.each([
        {
            name: "an AdwPreferencesGroup that gets a row before it",
            wrap: (names: string[]) => <AdwPreferencesGroup>{actionRows(names)}</AdwPreferencesGroup>,
            next: ["A", "New", "B"],
        },
        {
            name: "an AdwExpanderRow that gets a row before it",
            wrap: (names: string[]) => (
                <AdwPreferencesGroup>
                    <AdwExpanderRow title="More" expanded>
                        {actionRows(names)}
                    </AdwExpanderRow>
                </AdwPreferencesGroup>
            ),
            next: ["A", "New", "B"],
        },
        {
            name: "the suffix of an AdwActionRow that gets a button before it",
            wrap: (names: string[]) => (
                <AdwPreferencesGroup>
                    <AdwActionRow
                        title="Row"
                        suffix={names.map((name) => (
                            <GtkButton key={name} name={name} label={name} />
                        ))}
                    />
                </AdwPreferencesGroup>
            ),
            next: ["A", "New", "B"],
        },
        {
            name: "a GtkListBox that puts it last",
            wrap: (names: string[]) => (
                <GtkListBox>
                    {names.map((name) => (
                        <GtkListBoxRow key={name} name={name} />
                    ))}
                </GtkListBox>
            ),
            next: ["A", "C", "B"],
        },
        {
            name: "a GtkFlowBox that puts it last",
            wrap: (names: string[]) => (
                <GtkFlowBox>
                    {names.map((name) => (
                        <GtkFlowBoxChild key={name} name={name} />
                    ))}
                </GtkFlowBox>
            ),
            next: ["A", "C", "B"],
        },
        {
            name: "an AdwPreferencesPage that puts its group last",
            wrap: (names: string[]) => (
                <AdwPreferencesPage>
                    {names.map((name) => (
                        <AdwPreferencesGroup key={name}>{actionRows([name])}</AdwPreferencesGroup>
                    ))}
                </AdwPreferencesPage>
            ),
            next: ["A", "C", "B"],
        },
    ])("goes to the next widget with Tab in $name", async ({ wrap, next }) => {
        const { rerender } = await render(beforeNext(wrap(next.filter((name) => name !== "New").toSorted())));
        await focus(screen.getByName("B"));
        await rerender(beforeNext(wrap(next)));
        expect(screen.getByName("B")).toHaveFocus();
        await tab();
        expect(screen.getByName("Next")).toHaveFocus();
    });

    it("keeps a half-typed number and runs no focus handler when a row is added before it", async () => {
        const onEnter = vi.fn();
        const onLeave = vi.fn();
        const spinRef = createRef<Adw.SpinRow>();

        const wrap = (names: string[]) =>
            beforeNext(
                <AdwPreferencesGroup>
                    {actionRows(names)}
                    <AdwSpinRow
                        ref={spinRef}
                        title="Size"
                        adjustment={<GtkAdjustment lower={10} upper={99} value={20} stepIncrement={1} />}
                        controllers={<GtkEventControllerFocus onEnter={onEnter} onLeave={onLeave} />}
                    />
                </AdwPreferencesGroup>,
            );

        const { rerender } = await render(wrap(["A"]));
        const field = screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON);
        await userEvent.clear(field);
        await userEvent.type(field, "7");
        onEnter.mockClear();
        await rerender(wrap(["A", "B"]));
        expect(spinRef.current?.getText()).toBe("7");
        expect(onEnter).not.toHaveBeenCalled();
        expect(onLeave).not.toHaveBeenCalled();
    });

    it("moves on from the row of a focused button with the arrow keys", async () => {
        const onMoveCursor = vi.fn(() => undefined);
        const props = { hidden: ["Three"], insensitive: ["One"], onMoveCursor };
        const { rerender } = await render(<Rows names={FIVE} {...props} />);
        await focus(screen.getByName("Two"));
        await userEvent.tab(screen.getByName("Two"));
        expect(screen.getByName("Edit Two")).toHaveFocus();
        await rerender(<Rows names={["One", "Three", "Four", "Two", "Five"]} {...props} />);
        expect(screen.getByName("Edit Two")).toHaveFocus();
        await userEvent.keyboard("{ArrowDown}");
        expect(screen.getByName("Five")).toHaveFocus();
        expect(onMoveCursor).toHaveBeenCalledOnce();
    });
});

describe("the focus in a list row that a commit removes", () => {
    it.each([
        { key: "{ArrowDown}", expected: "Five" },
        { key: "{ArrowUp}", expected: "Two" },
        { key: "{PageDown}", expected: "Five" },
    ])("moves to the row that takes its place, and on to $expected with $key", async ({ key, expected }) => {
        const { rerender } = await render(<Rows names={FIVE} />);
        await focus(screen.getByName("Three"));
        await rerender(<Rows names={["One", "Two", "Four", "Five"]} />);
        expect(screen.getByName("Four")).toHaveFocus();
        await userEvent.keyboard(key);
        expect(screen.getByName(expected)).toHaveFocus();
    });

    it("moves to the last row that can take it, and selects nothing", async () => {
        const onRowSelected = vi.fn();
        const props = { hidden: ["Four"], insensitive: ["Three"], onRowSelected };
        const { rerender } = await render(<Rows names={FIVE} {...props} />);
        await focus(screen.getByName("Five"));
        onRowSelected.mockClear();
        await rerender(<Rows names={["One", "Two", "Three", "Four"]} {...props} />);
        expect(screen.getByName("Two")).toHaveFocus();
        expect(onRowSelected).not.toHaveBeenCalled();
    });

    it("keeps the row that Shift and the arrow keys extend the selection from", async () => {
        const listRef = createRef<Gtk.ListBox>();
        const props = { ref: listRef, selectionMode: Gtk.SelectionMode.MULTIPLE };
        const { rerender } = await render(<Rows names={FIVE} {...props} />);

        await act(() => {
            for (const name of ["Four", "Two"]) {
                listRef.current?.selectRow(screen.getByName(name, { as: Gtk.ListBoxRow }));
            }
        });

        await focus(screen.getByName("Three"));
        await rerender(<Rows names={["One", "Two", "Four", "Five"]} {...props} />);
        expect(screen.getByName("Four")).toHaveFocus();
        await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
        expect(listRef.current?.getSelectedRows().map((row) => row.getName())).toEqual(["Two", "Four", "Five"]);
    });

    it("moves to the next row when GTK made the row around the child", async () => {
        const list = (names: string[]) => (
            <GtkListBox>
                {names.map((name) => (
                    <GtkButton key={name} name={name} label={name} />
                ))}
            </GtkListBox>
        );

        const { rerender } = await render(list(["One", "Two", "Three"]));
        await focus(screen.getByName("Two"));
        await rerender(list(["One", "Three"]));
        expect(screen.getByName("Three").getParent()).toHaveFocus();
    });

    it.each([
        { removed: "One", neighbor: "Two", next: "Three" },
        { removed: "Two", neighbor: "Three", next: "Four" },
    ])("moves on with the arrow keys from the field of the row after $removed", async ({ removed, neighbor, next }) => {
        const names = ["One", "Two", "Three", "Four"];
        const fieldFor = (name: string) => within(screen.getByName(name)).getByRole(Gtk.AccessibleRole.TEXT_BOX);

        const list = (names: string[]) => (
            <GtkListBox>
                {names.map((name) => (
                    <AdwEntryRow key={name} name={name} title={name} />
                ))}
            </GtkListBox>
        );

        const { rerender } = await render(list(names));
        await focus(screen.getByName(removed));
        await rerender(list(names.filter((name) => name !== removed)));
        expect(fieldFor(neighbor)).toHaveFocus();
        await userEvent.keyboard("{ArrowDown}");
        expect(fieldFor(next)).toHaveFocus();
    });

    it.each([
        { when: "at once", steps: [["Four", "Five"]] },
        { when: "later", steps: [[], ["Four", "Five"]] },
    ])("moves to the first of the rows that replace all others $when", async ({ steps }) => {
        const { rerender } = await render(<Rows names={["One", "Two"]} />);
        await focus(screen.getByName("Two"));

        for (const names of steps) {
            await rerender(<Rows names={names} />);
        }

        expect(screen.getByName("Four")).toHaveFocus();
        await userEvent.keyboard("{ArrowDown}");
        expect(screen.getByName("Five")).toHaveFocus();
    });

    it("leaves the list where it was scrolled to", async () => {
        const names = Array.from({ length: 60 }, (_, index) => `Row ${String(index)}`);
        const scrolledRef = createRef<Gtk.ScrolledWindow>();

        const scrolled = (shown: string[]) => (
            <GtkScrolledWindow ref={scrolledRef} heightRequest={200}>
                <Rows names={shown} />
            </GtkScrolledWindow>
        );

        const { rerender } = await render(scrolled(names));
        await focus(screen.getByName("Row 42"));
        const position = scrolledRef.current?.getVadjustment().getValue();
        expect(position).toBeGreaterThan(0);

        await waitFor(() => {
            expect(distanceFromTop(screen.getByName("Row 42"), scrolledRef.current)).toBeLessThan(200);
        });

        await focus(screen.getByName("Row 40"));
        await rerender(scrolled(names.filter((name) => name !== "Row 40")));
        expect(screen.getByName("Row 41")).toHaveFocus();
        expect(scrolledRef.current?.getVadjustment().getValue()).toBe(position);
    });
});

describe("the selection of the list that gets the focus from a widget that a commit removes", () => {
    const modes = [
        { mode: Gtk.SelectionMode.SINGLE, selected: [] },
        { mode: Gtk.SelectionMode.SINGLE, selected: ["Two"] },
        { mode: Gtk.SelectionMode.BROWSE, selected: [] },
        { mode: Gtk.SelectionMode.MULTIPLE, selected: [] },
        { mode: Gtk.SelectionMode.MULTIPLE, selected: ["Four", "Two"] },
    ].map((options) => ({ ...options, name: `${Gtk.SelectionMode[options.mode]} with [${options.selected.join()}]` }));

    const removeTip = async (children: ReactNode, select: () => void = () => undefined): Promise<void> => {
        const { rerender } = await render(<Dismissible hasTip>{children}</Dismissible>);
        await act(select);
        await focus(screen.getByName("Dismiss"));
        vi.clearAllMocks();
        await rerender(<Dismissible>{children}</Dismissible>);
    };

    it.each(modes)("stays in a GtkListBox in mode $name", async ({ mode, selected }) => {
        const onRowSelected = vi.fn();
        const onSelectedRowsChanged = vi.fn();
        const listRef = createRef<Gtk.ListBox>();
        const props = { ref: listRef, selectionMode: mode, onRowSelected, onSelectedRowsChanged };

        await removeTip(<Rows names={FIVE} {...props} />, () => {
            for (const name of selected) {
                listRef.current?.selectRow(screen.getByName(name, { as: Gtk.ListBoxRow }));
            }
        });

        expect(screen.getByName(selected.at(-1) ?? "One")).toHaveFocus();
        expect(listRef.current?.getSelectedRow()?.getName()).toBe(selected.at(-1));
        expect(listRef.current?.getSelectedRows().map((row) => row.getName())).toEqual(selected.toReversed());
        expect(onRowSelected).not.toHaveBeenCalled();
        expect(onSelectedRowsChanged).not.toHaveBeenCalled();
    });

    it.each(modes)("stays in a GtkFlowBox in mode $name", async ({ mode, selected }) => {
        const onSelectedChildrenChanged = vi.fn();
        const flowRef = createRef<Gtk.FlowBox>();

        await removeTip(
            <GtkFlowBox ref={flowRef} selectionMode={mode} onSelectedChildrenChanged={onSelectedChildrenChanged}>
                {FIVE.map((name) => (
                    <GtkFlowBoxChild key={name} name={name} />
                ))}
            </GtkFlowBox>,
            () => {
                for (const name of selected) {
                    flowRef.current?.selectChild(screen.getByName(name, { as: Gtk.FlowBoxChild }));
                }
            },
        );

        expect(screen.getByName(selected.at(-1) ?? "One")).toHaveFocus();
        expect(flowRef.current?.getSelectedChildren().map((child) => child.getName())).toEqual(selected.toReversed());
        expect(onSelectedChildrenChanged).not.toHaveBeenCalled();
    });

    it("stays empty in an AdwSidebar", async () => {
        const onNotifySelected = vi.fn();
        const sidebarRef = createRef<Adw.Sidebar>();

        await removeTip(
            <AdwSidebar ref={sidebarRef} onNotifySelected={onNotifySelected}>
                <AdwSidebarSection>
                    <AdwSidebarItem title="Inbox" />
                    <AdwSidebarItem title="Sent" />
                </AdwSidebarSection>
            </AdwSidebar>,
            () => sidebarRef.current?.setSelected(Gtk.INVALID_LIST_POSITION),
        );

        expect(sidebarRef.current?.getSelected()).toBe(Gtk.INVALID_LIST_POSITION);
        expect(onNotifySelected).not.toHaveBeenCalled();
    });

    it("extends from the focused row with Shift and the arrow keys", async () => {
        const listRef = createRef<Gtk.ListBox>();

        await removeTip(<Rows names={FIVE} ref={listRef} selectionMode={Gtk.SelectionMode.MULTIPLE} />, () => {
            for (const name of ["Five", "Two"]) {
                listRef.current?.selectRow(screen.getByName(name, { as: Gtk.ListBoxRow }));
            }
        });

        await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
        expect(listRef.current?.getSelectedRows().map((row) => row.getName())).toEqual(["Two", "Three"]);
    });

    it.each([
        { when: "after the removed row", steps: [["Two"]] },
        { when: "that later fills an emptied list", steps: [[], ["Two"]] },
    ])("stays empty in a GtkFlowBox inside the row $when", async ({ steps }) => {
        const list = (names: string[]) => (
            <GtkListBox>
                {names.map((name) => (
                    <GtkListBoxRow key={name} focusable={false}>
                        <GtkFlowBox name={name}>
                            <GtkFlowBoxChild name={`Tag ${name}`} />
                        </GtkFlowBox>
                    </GtkListBoxRow>
                ))}
            </GtkListBox>
        );

        const { rerender } = await render(list(["One"]));
        await focus(screen.getByName("Tag One"));

        for (const names of steps) {
            await rerender(list(names));
        }

        expect(screen.getByName("Tag Two")).toHaveFocus();
        expect(screen.getByName("Two", { as: Gtk.FlowBox }).getSelectedChildren()).toEqual([]);
    });
});

describe("the focus in the page of a tab that a commit closes", () => {
    it.each([
        { name: "without a tab bar", hasBar: false, presses: 1 },
        { name: "with a tab bar", hasBar: true, presses: 2 },
    ])("goes into the next page, $name", async ({ hasBar, presses }) => {
        const tabs = (names: string[]) => (
            <Tabs names={names} hasBar={hasBar}>
                {(name) => <GtkEntry name={name} />}
            </Tabs>
        );

        const { rerender } = await render(tabs(["One", "Two"]));
        const outside = screen.getByName("Outside");
        await focus(outside);

        for (let press = 0; press < presses; press++) {
            await userEvent.tab(outside);
        }

        expect(screen.getByName("One")).toHaveFocus();
        await rerender(tabs(["Two"]));
        await userEvent.keyboard("abc");
        expect(screen.getByName("Two", { as: Gtk.Entry }).getText()).toBe("abc");
    });

    it("runs only the removal handlers of the closed page", async () => {
        const onChange = vi.fn();
        const onUnmap = vi.fn();

        const tabs = (names: string[]) => (
            <Tabs names={names}>
                {(name) => (
                    <GtkSpinButton
                        name={name}
                        adjustment={<GtkAdjustment lower={10} upper={99} value={20} stepIncrement={1} />}
                        onValueChanged={() => {
                            onChange(name);
                        }}
                        onUnmap={() => {
                            onUnmap(name);
                        }}
                    />
                )}
            </Tabs>
        );

        const { rerender } = await render(tabs(["One", "Two"]));
        await userEvent.clear(screen.getByName("One"));
        await userEvent.type(screen.getByName("One"), "7");
        onChange.mockClear();
        await rerender(tabs(["Two"]));
        expect(screen.getByName("Two")).toHaveFocus();
        expect(onChange).not.toHaveBeenCalled();
        expect(onUnmap.mock.calls).toEqual([["One"]]);
    });

    it("goes to the nearest ancestor when the next page has nothing to focus", async () => {
        const panedRef = createRef<Gtk.Paned>();

        const tabs = (names: string[]) => (
            <GtkPaned
                ref={panedRef}
                endChild={
                    <Tabs names={names}>
                        {(name) => (name === "One" ? <GtkEntry name={name} /> : <GtkLabel label={name} />)}
                    </Tabs>
                }
            />
        );

        const { rerender } = await render(tabs(["One", "Two"]));
        await focus(screen.getByName("One"));
        await rerender(tabs(["Two"]));
        expect(panedRef.current).toHaveFocus();
    });
});
