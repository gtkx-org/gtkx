import type { ReactNode } from "react";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwDialog, AdwEntryRow, AdwPreferencesGroup, AdwSpinRow, AdwWindow } from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction } from "@gtkx/jsx/gio";
import {
    GtkAdjustment,
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkEntry,
    GtkExpander,
    GtkFrame,
    GtkLabel,
    GtkLevelBar,
    GtkMenuButton,
    GtkProgressBar,
    GtkScale,
    GtkSearchEntry,
    GtkSwitch,
    GtkToggleButton,
} from "@gtkx/jsx/gtk";
import {
    cleanup,
    findAllByDisplayValue,
    findAllByLabelText,
    findAllByName,
    findAllByPlaceholderText,
    findAllByRole,
    findAllByText,
    findByDisplayValue,
    findByLabelText,
    findByName,
    findByPlaceholderText,
    findByRole,
    findByText,
    getAllByDisplayValue,
    getAllByPlaceholderText,
    getByDisplayValue,
    getByLabelText,
    getByPlaceholderText,
    getByText,
    getDefaultNormalizer,
    queryAllByDisplayValue,
    queryAllByName,
    queryAllByPlaceholderText,
    queryAllByRole,
    queryAllByText,
    queryByDisplayValue,
    queryByLabelText,
    queryByName,
    queryByPlaceholderText,
    queryByRole,
    queryByText,
    render,
    screen,
    userEvent,
    within,
} from "@gtkx/testing";
import { rootElement } from "@gtkx/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTargetIn, TARGET_PLACES, VBox } from "./widget-fixtures.js";

type LabelledRefs = {
    first: Gtk.Entry | null;
    second: Gtk.Entry | null;
    labelled: Gtk.Entry | null;
    label: Gtk.Label | null;
};

const SignIn = (): ReactNode => {
    const [isOpen, setIsOpen] = useState(false);

    return (
        <AdwWindow defaultWidth={400} defaultHeight={300}>
            <VBox>
                <GtkButton
                    label="Sign In"
                    onClicked={() => {
                        setIsOpen(true);
                    }}
                />
                {isOpen ? (
                    <AdwDialog title="Sync Account">
                        <AdwPreferencesGroup>
                            <AdwEntryRow title="Email" />
                        </AdwPreferencesGroup>
                    </AdwDialog>
                ) : null}
            </VBox>
        </AdwWindow>
    );
};

const queryButtonsBesideHidden = async (hiddenButton: ReactNode) => {
    const { container } = await render(
        <VBox>
            <GtkButton label="Shown" />
            {hiddenButton}
        </VBox>,
    );

    return {
        defaultMatches: queryAllByRole(container, Gtk.AccessibleRole.BUTTON),
        hiddenIncludedMatches: queryAllByRole(container, Gtk.AccessibleRole.BUTTON, { hidden: true }),
    };
};

const toLowercase = (text: string): string => getDefaultNormalizer()(text).toLowerCase();

const renderTwoButtons = () =>
    render(
        <VBox>
            <GtkButton label="Same" />
            <GtkButton label="Same" />
        </VBox>,
    );

describe("ByRole", () => {
    it("matches a role, and narrows it by name, level, description and busy state", async () => {
        const { container } = await render(
            <VBox>
                <GtkButton label="Save" accessibleDescription="Persist changes" />
                <GtkButton label="Working" accessibleBusy />
                <GtkLabel accessibleLevel={2}>Section</GtkLabel>
                <GtkLabel accessibleLevel={3}>Subsection</GtkLabel>
            </VBox>,
        );

        const save = await findByRole(container, Gtk.AccessibleRole.BUTTON, { name: "Save" });
        expect(save).toHaveTextContent("Save");
        expect(await findByRole(container, Gtk.AccessibleRole.BUTTON, { name: /^sav/i })).toBe(save);

        expect(await findByRole(container, Gtk.AccessibleRole.BUTTON, { name: (text) => text.includes("Sav") })).toBe(
            save,
        );

        expect(queryByRole(container, Gtk.AccessibleRole.BUTTON, { description: /persist/i })).toBe(save);
        expect(queryByRole(container, Gtk.AccessibleRole.BUTTON, { busy: true })).toHaveTextContent("Working");
        expect(queryAllByRole(container, Gtk.AccessibleRole.BUTTON, { busy: false })).toEqual([save]);
        const section = await findByRole(container, Gtk.AccessibleRole.LABEL, { level: 2, name: "Section" });
        expect(section).toHaveTextContent("Section");
        expect(queryByRole(container, Gtk.AccessibleRole.LABEL, { level: 9 })).toBeNull();
    });

    it("narrows by checked and pressed state across checkboxes, switches and toggles", async () => {
        const { container } = await render(
            <VBox>
                <GtkCheckButton label="Unchecked" />
                <GtkCheckButton label="Checked" active />
                <GtkSwitch />
                <GtkSwitch active />
                <GtkToggleButton label="Inactive" />
                <GtkToggleButton label="Active" active />
                <GtkExpander label="Expanded" expanded>
                    <GtkLabel>Content</GtkLabel>
                </GtkExpander>
            </VBox>,
        );

        expect(await findByRole(container, Gtk.AccessibleRole.CHECKBOX, { checked: true })).toBeChecked();
        expect(await findByRole(container, Gtk.AccessibleRole.SWITCH, { checked: true })).toBeChecked();
        expect(await findByRole(container, Gtk.AccessibleRole.TOGGLE_BUTTON, { pressed: true })).toBePressed();

        expect(await findByRole(container, Gtk.AccessibleRole.BUTTON, { name: "Expanded" })).toHaveAccessibleState(
            Gtk.AccessibleState.EXPANDED,
            true,
        );
    });

    it("narrows sliders, progress bars and level bars by their live value", async () => {
        const { container } = await render(
            <VBox>
                <GtkScale adjustment={<GtkAdjustment value={25} lower={0} upper={100} />} accessibleValueText="Load" />
                <GtkScale adjustment={<GtkAdjustment value={75} lower={0} upper={100} />} />
                <GtkProgressBar fraction={0.25} />
                <GtkLevelBar value={0.3} />
            </VBox>,
        );

        expect(queryByRole(container, Gtk.AccessibleRole.SLIDER, { value: { now: 25 } })).not.toBeNull();
        expect(queryAllByRole(container, Gtk.AccessibleRole.SLIDER, { value: { min: 0, max: 100 } })).toHaveLength(2);
        expect(queryByRole(container, Gtk.AccessibleRole.SLIDER, { value: { now: 999 } })).toBeNull();
        expect(queryByRole(container, Gtk.AccessibleRole.SLIDER, { value: { text: "Load" } })).not.toBeNull();
        expect(queryByRole(container, Gtk.AccessibleRole.SLIDER, { value: { text: "Done" } })).toBeNull();
        expect(queryByRole(container, Gtk.AccessibleRole.PROGRESS_BAR, { value: { now: 0.25 } })).not.toBeNull();
        expect(queryByRole(container, Gtk.AccessibleRole.METER, { value: { now: 0.3, min: 0 } })).not.toBeNull();
        expect(queryByRole(container, Gtk.AccessibleRole.METER, { value: { now: 0.9 } })).toBeNull();
    });

    it("names a widget from the label GTK relates it to, ahead of an authored accessibleLabel", async () => {
        const { container } = await render(
            <VBox>
                <GtkButton accessibleLabel="Submit form" label="OK" />
                <GtkButton accessibleLabel="Close dialog" iconName="window-close-symbolic" />
                <GtkBox accessibleLabel="A group" accessibleRole={Gtk.AccessibleRole.GROUP} />
                <GtkLabel>visible</GtkLabel>
            </VBox>,
        );

        expect(await findByRole(container, Gtk.AccessibleRole.BUTTON, { name: "OK" })).toHaveTextContent("OK");

        expect(await findByRole(container, Gtk.AccessibleRole.BUTTON, { name: "Close dialog" })).toHaveObjectProperty(
            "icon-name",
            "window-close-symbolic",
        );

        expect(await findByRole(container, Gtk.AccessibleRole.GROUP, { name: "A group" })).toBeEmptyWidget();
        expect(await findByRole(container, Gtk.AccessibleRole.LABEL, { name: "visible" })).toHaveTextContent("visible");
    });

    it("names a widget from the content of an unnamed widget labelling it, as an Adwaita spin row does", async () => {
        const { container } = await render(
            <VBox>
                <AdwSpinRow title="Amount" adjustment={<GtkAdjustment upper={100} stepIncrement={1} />} />
            </VBox>,
        );

        expect(await findByRole(container, Gtk.AccessibleRole.SPIN_BUTTON, { name: "Amount" })).toHaveAccessibleName(
            "Amount",
        );
    });

    it("names widgets labelled from outside their subtree with one walk of the window", async () => {
        const SpinRows = ({ count }: { count: number }): ReactNode => (
            <VBox>
                {Array.from({ length: count }, (_, index) => (
                    <AdwSpinRow
                        key={index}
                        title={`Row ${String(index)}`}
                        adjustment={<GtkAdjustment upper={100} stepIncrement={1} />}
                    />
                ))}
            </VBox>
        );
        const countVisitsToFindLast = (count: number): number => {
            const visits = vi.spyOn(Gtk.Widget.prototype, "getFirstChild");
            expect(
                screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { name: `Row ${String(count - 1)}` }),
            ).toBeDefined();
            const total = visits.mock.calls.length;
            visits.mockRestore();

            return total;
        };

        const { rerender } = await render(<SpinRows count={10} />);
        const fewRowsVisits = countVisitsToFindLast(10);
        await rerender(<SpinRows count={40} />);

        expect(countVisitsToFindLast(40) / fewRowsVisits).toBeLessThan(8);
    });

    it.each(TARGET_PLACES)("names a widget from a label it is labelled by in %s", async (place) => {
        await renderWithTargetIn(place, "Search terms", (targets) => <GtkEntry accessibleLabelledBy={targets} />);

        expect(await screen.findByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Search terms" })).toBeDefined();
    });

    it("names check and radio menu items from their presentation labels, as GTK names model buttons", async () => {
        const { container } = await render(
            <VBox>
                <GtkBox accessibleRole={Gtk.AccessibleRole.MENU_ITEM_CHECKBOX}>
                    <GtkLabel accessibleRole={Gtk.AccessibleRole.PRESENTATION}>Words</GtkLabel>
                </GtkBox>
                <GtkBox accessibleRole={Gtk.AccessibleRole.MENU_ITEM_RADIO}>
                    <GtkLabel accessibleRole={Gtk.AccessibleRole.PRESENTATION}>By Name</GtkLabel>
                </GtkBox>
            </VBox>,
        );

        expect(await findByRole(container, Gtk.AccessibleRole.MENU_ITEM_CHECKBOX, { name: "Words" })).toBeDefined();
        expect(await findByRole(container, Gtk.AccessibleRole.MENU_ITEM_RADIO, { name: "By Name" })).toBeDefined();
    });

    it("names a menu item from the label GTK relates it to, leaving out its accelerator", async () => {
        await render(
            <GtkApplication
                applicationId="org.gtkx.menuaccelerators"
                flags={Gio.ApplicationFlags.NON_UNIQUE}
                actionAccels={[{ detailedActionName: "win.save", accels: ["<Control>s"] }]}
            >
                <GtkApplicationWindow actions={<GSimpleAction name="save" />}>
                    <GtkMenuButton
                        tooltipText="Main Menu"
                        menuModel={<GMenu items={[{ label: "Save", action: "win.save" }]} />}
                    />
                </GtkApplicationWindow>
            </GtkApplication>,
            { container: rootElement },
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main Menu" }));
        expect(await screen.findByText("Ctrl+S")).toBeVisible();
        expect(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM, { name: "Save" })).toHaveAccessibleName("Save");
    });

    it("skips accessibility-hidden widgets by default and never-mapped ones either way", async () => {
        const hidden = await queryButtonsBesideHidden(<GtkButton label="Hidden" accessibleHidden />);
        expect(hidden.defaultMatches).toHaveLength(1);
        expect(hidden.hiddenIncludedMatches).toHaveLength(2);
        const invisible = await queryButtonsBesideHidden(<GtkButton label="Gone" visible={false} />);
        expect(invisible.defaultMatches).toHaveLength(1);
        expect(invisible.hiddenIncludedMatches).toHaveLength(1);
    });

    it("throws when nothing matches, and when more than one does", async () => {
        const { container } = await renderTwoButtons();
        await expect(findByRole(container, Gtk.AccessibleRole.SLIDER, { timeout: 100 })).rejects.toThrow();
        await expect(findAllByRole(container, Gtk.AccessibleRole.SLIDER, { timeout: 100 })).rejects.toThrow();
        expect(() => queryByRole(container, Gtk.AccessibleRole.BUTTON)).toThrow();
    });
});

describe("ByRole on dialogs", () => {
    it("finds an Adwaita dialog once its content is shown", async () => {
        await render(<SignIn />, { container: rootElement });
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Sign In" }));
        const dialog = await screen.findByRole(Gtk.AccessibleRole.DIALOG, { name: "Sync Account" });
        expect(within(dialog).getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Email" })).toBeRooted();
    });
});

describe("ByText", () => {
    it("matches exact, partial, whitespace-normalized and custom-normalized text", async () => {
        const { container } = await render(<GtkLabel>{" Hello World "}</GtkLabel>);
        const label = await findByText(container, "Hello World");
        expect(label).toHaveTextContent("Hello World");
        expect(await findByText(container, "Hello", { exact: false })).toBe(label);
        expect(getByText(container, "hello world", { normalizer: toLowercase })).toBe(label);
        expect(queryByText(container, "Goodbye")).toBeNull();
    });

    it("matches each sibling label individually, never the joined text", async () => {
        const { container } = await render(
            <VBox>
                <GtkLabel>Searching for:</GtkLabel>
                <GtkLabel>rocket</GtkLabel>
            </VBox>,
        );

        const match = await findByText(container, "rocket");
        expect(match).toHaveTextContent(/^rocket$/);
        expect(queryByText(container, "Searching for: rocket")).toBeNull();
    });

    it("matches labels whose role is presentation, as in GTK's popover menu items", async () => {
        const { container } = await render(
            <GtkBox accessibleRole={Gtk.AccessibleRole.MENU_ITEM}>
                <GtkLabel accessibleRole={Gtk.AccessibleRole.PRESENTATION}>Dark</GtkLabel>
            </GtkBox>,
        );

        expect(await findByText(container, "Dark")).toHaveTextContent("Dark");
    });

    it("returns every match, an empty list when there is none, and throws on ambiguity", async () => {
        const { container } = await renderTwoButtons();
        expect(await findAllByText(container, "Same")).toHaveLength(2);
        expect(queryAllByText(container, "Same")).toHaveLength(2);
        expect(queryAllByText(container, "Nonexistent")).toEqual([]);
        await expect(findByText(container, "Same", { timeout: 100 })).rejects.toThrow();
        await expect(findByText(container, "Nonexistent", { timeout: 100 })).rejects.toThrow();
    });
});

describe("ByName", () => {
    it("matches a widget of any kind by its widget name, exactly or by pattern", async () => {
        const { container } = await render(
            <VBox>
                <GtkEntry name="form-field-email" />
                <GtkLabel name="title-label">Hi</GtkLabel>
            </VBox>,
        );

        const entry = await findByName(container, "form-field-email");
        expect(entry).toHaveRole(Gtk.AccessibleRole.TEXT_BOX);
        expect(await findByName(container, /form-field/)).toBe(entry);
        expect(await findByName(container, "title-label")).toHaveTextContent("Hi");
        expect(queryByName(container, "password-input")).toBeNull();
    });

    it("returns every match, an empty list when there is none, and throws when nothing matches", async () => {
        const { container } = await render(
            <VBox>
                <GtkEntry name="field" />
                <GtkEntry name="field" />
            </VBox>,
        );

        expect(await findAllByName(container, "field")).toHaveLength(2);
        expect(queryAllByName(container, "field")).toHaveLength(2);
        expect(queryAllByName(container, "nonexistent")).toEqual([]);
        await expect(findByName(container, "missing", { timeout: 100 })).rejects.toThrow();
        await expect(findByName(container, /^missing/, { timeout: 100 })).rejects.toThrow();
    });
});

describe("ByLabelText", () => {
    it("matches through a label's mnemonic widget, an accessibleLabel and accessibleLabelledBy", async () => {
        const refs: LabelledRefs = { first: null, second: null, labelled: null, label: null };

        const Form = (): ReactNode => (
            <VBox>
                <GtkLabel mnemonicWidget={refs.first}>Field</GtkLabel>
                <GtkEntry
                    ref={(entry) => {
                        refs.first = entry;
                    }}
                />
                <GtkLabel mnemonicWidget={refs.second}>Field</GtkLabel>
                <GtkEntry
                    ref={(entry) => {
                        refs.second = entry;
                    }}
                />
                <GtkLabel
                    ref={(label) => {
                        refs.label = label;
                    }}
                >
                    Full name
                </GtkLabel>
                <GtkEntry
                    ref={(entry) => {
                        refs.labelled = entry;
                    }}
                    accessibleLabelledBy={refs.label ? [refs.label] : []}
                />
                <GtkEntry accessibleLabel="Email address" />
                <GtkLabel accessibleLabel="Time remaining">25:00</GtkLabel>
            </VBox>
        );

        const { container, rerender } = await render(<Form />);
        await rerender(<Form />);
        expect(await findByLabelText(container, "Full name")).toBe(refs.labelled);
        expect(await findAllByLabelText(container, "Field")).toEqual([refs.first, refs.second]);
        expect(getByLabelText(container, "Email address")).toHaveAccessibleName("Email address");
        expect(getByLabelText(container, "Time remaining")).toHaveTextContent("25:00");
        expect(queryByLabelText(container, "25:00")).toBeNull();
    });

    it.each(TARGET_PLACES)("matches through accessibleLabelledBy a label in %s", async (place) => {
        await renderWithTargetIn(place, "Search terms", (targets) => (
            <GtkEntry name="search" accessibleLabelledBy={targets} />
        ));

        expect(await screen.findByLabelText("Search terms")).toBe(screen.getByName("search"));
    });

    it("throws when no association exists", async () => {
        const { container } = await render(<GtkButton label="Submit" />);
        await expect(findByLabelText(container, "Submit", { timeout: 100 })).rejects.toThrow();
    });
});

describe("ByPlaceholderText", () => {
    it("matches an entry exactly, by substring and by pattern, and every one of them", async () => {
        const { container } = await render(
            <VBox>
                <GtkEntry placeholderText="Enter your email" />
                <GtkSearchEntry placeholderText="Search notes" />
                <GtkEntry placeholderText="Search notes" />
            </VBox>,
        );

        const email = queryByPlaceholderText(container, "Enter your email");
        expect(email).toHaveObjectProperty("placeholder-text", "Enter your email");
        expect(getByPlaceholderText(container, "your email", { exact: false })).toBe(email);
        expect(getByPlaceholderText(container, /email$/)).toBe(email);
        expect(getAllByPlaceholderText(container, "Search notes")).toHaveLength(2);
        expect(await findByPlaceholderText(container, "Enter your email")).toBe(email);
        expect(await findAllByPlaceholderText(container, "Search notes")).toHaveLength(2);
    });

    it("reports nothing, and the get variant throws, when no placeholder matches", async () => {
        const { container } = await render(<GtkEntry placeholderText="Present" />);
        expect(queryByPlaceholderText(container, "Absent")).toBeNull();
        expect(queryAllByPlaceholderText(container, "Absent")).toEqual([]);
        expect(() => getByPlaceholderText(container, "Absent")).toThrow();
    });
});

describe("ByDisplayValue", () => {
    it("matches an entry's current text, never its placeholder, exactly or by pattern", async () => {
        const { container } = await render(
            <VBox>
                <GtkEntry placeholderText="Type here" text="order-1234" />
                <GtkSearchEntry text="same" />
                <GtkEntry text="same" />
            </VBox>,
        );

        const order = queryByDisplayValue(container, "order-1234");
        expect(order).toHaveDisplayValue("order-1234");
        expect(queryByDisplayValue(container, "Type here")).toBeNull();
        expect(getByDisplayValue(container, /^order-\d+$/)).toBe(order);
        expect(getAllByDisplayValue(container, "same")).toHaveLength(2);
        expect(await findByDisplayValue(container, "order-1234")).toBe(order);
        expect(await findAllByDisplayValue(container, "same")).toHaveLength(2);
    });

    it("reports nothing, and the get variant throws, when no value matches", async () => {
        const { container } = await render(<GtkEntry text="present" />);
        expect(queryByDisplayValue(container, "absent")).toBeNull();
        expect(queryAllByDisplayValue(container, "absent")).toEqual([]);
        expect(() => getByDisplayValue(container, "absent")).toThrow();
    });
});

describe("getDefaultNormalizer", () => {
    it("trims and collapses query text, and each can be turned off", async () => {
        const { container } = await render(<GtkLabel>{"  hello   world  "}</GtkLabel>);
        expect(getByText(container, "hello world")).toHaveTextContent("hello world");
        expect(getByText(container, " hello world ", { trim: false })).toHaveTextContent("hello world");
        expect(getByText(container, "hello   world", { collapseWhitespace: false })).toHaveTextContent("hello world");
    });

    it("accepts a custom normalizer on its own, and throws when it is combined with the flags", async () => {
        const { container } = await render(<GtkLabel>hello</GtkLabel>);
        expect(queryByText(container, "HELLO", { normalizer: (text) => text.toUpperCase() })).not.toBeNull();
        expect(() => queryByText(container, "hello", { normalizer: (text) => text, trim: true })).toThrow();

        expect(() =>
            queryByText(container, "hello", { normalizer: (text) => text, collapseWhitespace: false }),
        ).toThrow();
    });
});

describe("screen", () => {
    it("routes queries through the global toplevel scope", async () => {
        await render(
            <VBox>
                <GtkButton label="First" />
                <GtkButton label="Second" />
            </VBox>,
        );

        expect(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "First" })).toHaveTextContent("First");
        expect(await screen.findAllByRole(Gtk.AccessibleRole.BUTTON, { name: /First|Second/ })).toHaveLength(2);
    });

    it("throws when no render has been performed", async () => {
        await cleanup();
        expect(() => screen.findByRole(Gtk.AccessibleRole.BUTTON, { timeout: 100 })).toThrow();
    });
});

describe("within", () => {
    it("scopes role, name and text queries to nested containers", async () => {
        await render(
            <VBox>
                <GtkFrame name="outer-frame" label="Section A">
                    <GtkFrame name="inner-frame">
                        <VBox>
                            <GtkButton name="submit-first" label="Submit" />
                            <GtkButton name="submit-second" label="Submit" />
                        </VBox>
                    </GtkFrame>
                </GtkFrame>
                <GtkButton name="outside" label="Outside" />
            </VBox>,
        );

        const outer = await screen.findByName("outer-frame");
        const inner = await within(outer).findByName("inner-frame");
        const bound = within(inner);
        expect(await bound.findAllByText("Submit")).toHaveLength(2);
        expect(bound.getAllByRole(Gtk.AccessibleRole.BUTTON).map((button) => button.getName())).toEqual([
            "submit-first",
            "submit-second",
        ]);
        expect(bound.queryAllByName(/^submit-/)).toHaveLength(2);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Outside" })).toBe(screen.getByName("outside"));
        expect(bound.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Outside" })).toBeNull();
        expect(bound.queryAllByName("outside")).toEqual([]);
        await expect(bound.findByText("Outside", { timeout: 100 })).rejects.toThrow();
    });
});
