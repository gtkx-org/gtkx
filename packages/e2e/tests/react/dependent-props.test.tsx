/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwComboRow, AdwPreferencesGroup, AdwSpinRow } from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkLabel,
    type GtkLabelProps,
    GtkPaned,
    GtkSpinButton,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, render } from "@gtkx/testing";
import { createRef, Suspense, use } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";

const options = ["one", "two", "three"];
const pending = new Promise<never>(() => undefined);
const constructedLabels: Gtk.Label[] = [];

const Suspended = (): ReactNode => use(pending);

class RecordedLabelBase extends Gtk.Label {
    override vfuncConstructed(): void {
        super.vfuncConstructed();
        constructedLabels.push(this);
    }
}

const RecordedLabel = registerClass(RecordedLabelBase, { typeName: "GtkxRecordedLabel" });
const RecordedLabelElement = createElementComponent<GtkLabelProps>("GtkxRecordedLabel", RecordedLabel);

const discarded = (element: ReactNode): ReactNode => (
    <Suspense fallback={<GtkLabel label="Loading" />}>
        {element}
        <Suspended />
    </Suspense>
);

describe("dependent native properties", () => {
    it("assigns a native layout manager once while constructing a widget", async () => {
        const box = createRef<Gtk.Box>();
        const manager = Gtk.BoxLayout.new(Gtk.Orientation.VERTICAL);
        const app = <GtkBox ref={box} layoutManager={manager} />;
        const { rerender } = await render(app);
        expect(box.current?.getLayoutManager()).toBe(manager);
        expect(manager.getWidget()).toBe(box.current);
        await rerender(<GtkBox ref={box} layoutManager={manager} />);
        expect(box.current?.getLayoutManager()).toBe(manager);
    });

    it("applies nonzero selection after mounting a JSX model", async () => {
        const row = createRef<Adw.ComboRow>();
        const notifications: (number | null)[] = [];
        await render(
            <AdwPreferencesGroup>
                <AdwComboRow
                    ref={row}
                    selected={2}
                    onNotifySelected={(value) => notifications.push(value)}
                    model={<GtkStringList strings={options} />}
                />
            </AdwPreferencesGroup>,
        );
        expect(row.current?.getSelected()).toBe(2);
        expect(notifications).toEqual([]);
        await act(() => row.current?.setSelected(1));
        expect(notifications).toEqual([1]);
    });

    it("does not report the first item a JSX model selects when the app asked for it", async () => {
        const row = createRef<Adw.ComboRow>();
        const notifications: (number | null)[] = [];
        await render(
            <AdwPreferencesGroup>
                <AdwComboRow
                    ref={row}
                    selected={0}
                    onNotifySelected={(value) => notifications.push(value)}
                    model={<GtkStringList strings={options} />}
                />
            </AdwPreferencesGroup>,
        );
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(row.current?.getSelected()).toBe(0);
        expect(notifications).toEqual([]);
    });

    it.skipIf(future.v3ControlledRestore)("keeps a value the user changed when a slot child is replaced", async () => {
        const paned = createRef<Gtk.Paned>();
        const app = (detail: string | null) => (
            <GtkPaned
                ref={paned}
                position={200}
                startChild={<GtkLabel label="Recipes" />}
                endChild={
                    detail === null ? (
                        <GtkLabel label="No recipe" />
                    ) : (
                        <GtkBox>
                            <GtkLabel label={detail} />
                        </GtkBox>
                    )
                }
            />
        );
        const { rerender } = await render(app(null));
        await act(() => paned.current?.setPosition(320));
        await rerender(app("Gyoza"));
        expect(paned.current?.getPosition()).toBe(320);
    });

    it("restores unchanged selection after replacing a JSX model without reporting user input", async () => {
        const row = createRef<Adw.ComboRow>();
        const notifications: (number | null)[] = [];
        const app = (version: number) => (
            <AdwPreferencesGroup>
                <AdwComboRow
                    ref={row}
                    selected={2}
                    onNotifySelected={(value) => notifications.push(value)}
                    model={<GtkStringList key={version} strings={options} />}
                />
            </AdwPreferencesGroup>
        );
        const { rerender } = await render(app(0));
        const original = row.current?.getModel();
        await rerender(app(1));
        expect(row.current?.getModel()).not.toBe(original);
        expect(row.current?.getSelected()).toBe(2);
        await rerender(app(1));
        expect(row.current?.getSelected()).toBe(2);
        expect(notifications).toEqual([]);
    });

    it("applies the controlled value after mounting and replacing a JSX adjustment", async () => {
        const row = createRef<Adw.SpinRow>();
        const notifications: (number | null)[] = [];
        const app = (version: number) => (
            <AdwPreferencesGroup>
                <AdwSpinRow
                    ref={row}
                    value={750}
                    onNotifyValue={(value) => notifications.push(value)}
                    adjustment={<GtkAdjustment key={version} lower={100} upper={1000} value={200} stepIncrement={50} />}
                />
            </AdwPreferencesGroup>
        );
        const { rerender } = await render(app(0));
        expect(row.current?.getValue()).toBe(750);
        const original = row.current?.getAdjustment();
        await rerender(app(1));
        expect(row.current?.getAdjustment()).not.toBe(original);
        expect(row.current?.getValue()).toBe(750);
        await rerender(app(1));
        expect(notifications).toEqual([]);
        await act(() => row.current?.setValue(800));
        expect(notifications).toEqual([800]);
    });

    it("restores the controlled value after replacing a native adjustment without reporting user input", async () => {
        const row = createRef<Adw.SpinRow>();
        const notifications: (number | null)[] = [];
        const app = () => (
            <AdwPreferencesGroup>
                <AdwSpinRow
                    ref={row}
                    value={750}
                    onNotifyValue={(value) => notifications.push(value)}
                    adjustment={new Gtk.Adjustment({ lower: 100, upper: 1000, value: 200, stepIncrement: 50 })}
                />
            </AdwPreferencesGroup>
        );
        const { rerender } = await render(app());
        expect(row.current?.getValue()).toBe(750);
        const original = row.current?.getAdjustment();
        await rerender(app());
        expect(row.current?.getAdjustment()).not.toBe(original);
        expect(row.current?.getValue()).toBe(750);
        expect(notifications).toEqual([]);
    });
});

describe("an element React discards", () => {
    it("leaves an adjustment it shares alone", async () => {
        const adjustment = new Gtk.Adjustment({ lower: 0, upper: 10, stepIncrement: 1 });
        await render(discarded(<GtkSpinButton value={5} adjustment={adjustment} />));
        expect(adjustment.getValue()).toBe(0);
    });

    it("leaves later changes of an adjustment it shares alone", async () => {
        const adjustment = new Gtk.Adjustment({ lower: 0, upper: 10, stepIncrement: 1 });
        await render(discarded(<GtkSpinButton value={5} adjustment={adjustment} />));
        await act(() => adjustment.setValue(3));
        expect(adjustment.getValue()).toBe(3);
    });

    it("applies no accessibility props to its widget", async () => {
        constructedLabels.length = 0;
        await render(discarded(<RecordedLabelElement label="Name" accessibleDescription="Discarded" />));
        expect(constructedLabels).not.toHaveLength(0);
        expect(
            constructedLabels.some((label) => Gtk.testAccessibleHasProperty(label, Gtk.AccessibleProperty.DESCRIPTION)),
        ).toBe(false);
    });
});
