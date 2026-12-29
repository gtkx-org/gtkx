import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwSidebar, AdwSidebarItem, AdwSidebarSection } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkFlowBox, GtkLabel, GtkListBox } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { renderChildren } from "@gtkx/testing/internal";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

const labels = (names: string[]) => names.map((name) => <GtkLabel key={name} label={name} />);

const getLabel = (row: Gtk.ListBoxRow | Gtk.FlowBoxChild | null): string | null => {
    const child = row?.getChild() ?? null;

    return child instanceof Gtk.Label ? child.getLabel() : null;
};

describe("selection of a moved list box row", () => {
    const list = createRef<Gtk.ListBox>();
    const selectedLabel = () => getLabel(list.current?.getSelectedRow() ?? null);

    it.each([
        ["down", ["A", "C", "B"]],
        ["up", ["B", "A", "C"]],
    ])("keeps the row the user selected when it moves %s", async (_direction, next) => {
        const { rerender } = await renderChildren(["A", "B", "C"], (names) => (
            <GtkListBox ref={list}>{labels(names)}</GtkListBox>
        ));

        list.current?.selectRow(list.current.getRowAtIndex(1));
        await rerender(next);
        expect(selectedLabel()).toBe("B");
    });

    it("keeps the row that selectedIndex names", async () => {
        const Names = ({ names }: { names: string[] }) => (
            <GtkListBox ref={list} selectedIndex={names.indexOf("B")}>
                {labels(names)}
            </GtkListBox>
        );

        const { rerender } = await render(<Names names={["A", "B", "C"]} />);
        await rerender(<Names names={["A", "C", "B"]} />);
        expect(selectedLabel()).toBe("B");
    });

    it("keeps every selected row and the one the selection extends from", async () => {
        const { rerender } = await renderChildren(["A", "B", "C"], (names) => (
            <GtkListBox ref={list} selectionMode={Gtk.SelectionMode.MULTIPLE}>
                {labels(names)}
            </GtkListBox>
        ));

        list.current?.selectRow(list.current.getRowAtIndex(0));
        list.current?.selectRow(list.current.getRowAtIndex(1));
        await rerender(["C", "B", "A"]);
        expect(list.current?.getSelectedRows().map(getLabel)).toEqual(["B", "A"]);
        expect(selectedLabel()).toBe("B");
    });

    it("leaves a moved row that is not selected alone", async () => {
        const { rerender } = await renderChildren(["A", "B", "C"], (names) => (
            <GtkListBox ref={list}>{labels(names)}</GtkListBox>
        ));

        list.current?.selectRow(list.current.getRowAtIndex(0));
        await rerender(["A", "C", "B"]);
        expect(list.current?.getSelectedRows().map(getLabel)).toEqual(["A"]);
    });
});

describe("selection of a moved flow box child", () => {
    const flow = createRef<Gtk.FlowBox>();
    const button = createRef<Gtk.Button>();

    it.each([
        ["single", Gtk.SelectionMode.SINGLE],
        ["multiple", Gtk.SelectionMode.MULTIPLE],
    ])("lets the focus enter at the selected child in %s mode", async (_name, selectionMode) => {
        const { rerender } = await renderChildren(["A", "B", "C"], (names) => (
            <GtkBox>
                <GtkButton ref={button} label="Before" />
                <GtkFlowBox ref={flow} selectionMode={selectionMode}>
                    {labels(names)}
                </GtkFlowBox>
            </GtkBox>
        ));

        const box = flow.current as Gtk.FlowBox;
        box.selectChild(box.getChildAtIndex(1) as Gtk.FlowBoxChild);
        await rerender(["A", "C", "B"]);
        button.current?.grabFocus();
        box.childFocus(Gtk.DirectionType.TAB_FORWARD);
        expect(box.getRoot()?.getFocus()).toBe(box.getChildAtIndex(2));
        expect(box.getSelectedChildren().map(getLabel)).toEqual(["B"]);
    });

    it("keeps every selected child", async () => {
        const { rerender } = await renderChildren(["A", "B", "C"], (names) => (
            <GtkFlowBox ref={flow} selectionMode={Gtk.SelectionMode.MULTIPLE}>
                {labels(names)}
            </GtkFlowBox>
        ));

        const box = flow.current as Gtk.FlowBox;
        box.selectChild(box.getChildAtIndex(0) as Gtk.FlowBoxChild);
        box.selectChild(box.getChildAtIndex(1) as Gtk.FlowBoxChild);
        await rerender(["C", "B", "A"]);
        expect(box.getSelectedChildren().map(getLabel).toSorted()).toEqual(["A", "B"]);
    });
});

describe("selection of a moved sidebar item", () => {
    const sidebar = createRef<Adw.Sidebar>();

    it("keeps the item the user selected when it moves", async () => {
        const { rerender } = await renderChildren(["A", "B", "C"], (titles) => (
            <AdwSidebar ref={sidebar}>
                <AdwSidebarSection>
                    {titles.map((title) => (
                        <AdwSidebarItem key={title} title={title} />
                    ))}
                </AdwSidebarSection>
            </AdwSidebar>
        ));

        sidebar.current?.setSelected(1);
        await rerender(["A", "C", "B"]);
        expect(sidebar.current?.getSelectedItem()?.getTitle()).toBe("B");
    });

    it("keeps the item the user selected when its section moves", async () => {
        const { rerender } = await renderChildren(["A", "B", "C"], (titles) => (
            <AdwSidebar ref={sidebar}>
                {titles.map((title) => (
                    <AdwSidebarSection key={title}>
                        <AdwSidebarItem title={title} />
                    </AdwSidebarSection>
                ))}
            </AdwSidebar>
        ));

        sidebar.current?.setSelected(1);
        await rerender(["A", "C", "B"]);
        expect(sidebar.current?.getSelectedItem()?.getTitle()).toBe("B");
    });

    it("reports the index the selected item moves to once", async () => {
        const reported: number[] = [];

        const { rerender } = await renderChildren(["A", "B", "C"], (titles) => (
            <AdwSidebar
                ref={sidebar}
                onNotifySelected={(index) => {
                    reported.push(index);
                }}
            >
                <AdwSidebarSection>
                    {titles.map((title) => (
                        <AdwSidebarItem key={title} title={title} />
                    ))}
                </AdwSidebarSection>
            </AdwSidebar>
        ));

        sidebar.current?.setSelected(1);
        reported.length = 0;
        await rerender(["A", "C", "B"]);
        expect(reported).toEqual([2]);
    });
});
