import type { ReactNode } from "react";
import { css } from "@gtkx/css";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwActionRow,
    AdwComboRow,
    AdwPreferencesGroup,
    AdwSpinRow,
    AdwSwitchRow,
    AdwToggle,
    AdwToggleGroup,
} from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkColorDialogButton,
    GtkDropDown,
    GtkEditableLabel,
    GtkEntry,
    GtkExpander,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkMenuButton,
    GtkPasswordEntry,
    GtkRevealer,
    GtkScale,
    GtkSearchEntry,
    GtkSpinButton,
    GtkStringList,
    GtkTextBuffer,
    GtkTextView,
    GtkToggleButton,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { act, render, screen, type TextExpectation, userEvent, waitFor, within } from "@gtkx/testing";
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import {
    renderButton,
    renderEntry,
    renderLabel,
    renderNamedBox,
    renderSlider,
    renderStyledButton,
    renderWithTargetIn,
    TARGET_PLACES,
    VBox,
    withStolenActivation,
} from "./widget-fixtures.js";

type DescribedEntryProps = {
    name: string;
    accessibleLabel?: string;
    accessibleDescription?: string;
    describer: (ref: (target: Gtk.Widget | null) => void) => ReactNode;
};

const containing = (text: string): TextExpectation => expect.stringContaining(text) as TextExpectation;
const lacking = (text: string): TextExpectation => expect.not.stringContaining(text) as TextExpectation;
const matching = (pattern: RegExp): TextExpectation => expect.stringMatching(pattern) as TextExpectation;
const near = (value: number): number => expect.closeTo(value, 1) as number;
const oneAmong = <T,>(...values: T[]): T => expect.toBeOneOf(values) as T;

const InvalidField = (): ReactNode => {
    const [reason, setReason] = useState<Gtk.Label | null>(null);

    return (
        <GtkBox>
            <GtkLabel ref={setReason}>Name is required</GtkLabel>
            <GtkEntry
                name="field"
                accessibleInvalid={Gtk.AccessibleInvalidState.TRUE}
                accessibleErrorMessage={reason ? [reason] : undefined}
            />
        </GtkBox>
    );
};

const DescribedEntry = ({
    name,
    accessibleLabel,
    accessibleDescription,
    describer,
}: DescribedEntryProps): ReactNode => {
    const [target, setTarget] = useState<Gtk.Widget | null>(null);

    return (
        <VBox>
            <GtkEntry
                name={name}
                accessibleLabel={accessibleLabel}
                accessibleDescription={accessibleDescription}
                accessibleDescribedBy={target ? [target] : undefined}
            />
            {describer(setTarget)}
        </VBox>
    );
};

const DescribedLabel = ({ labelRef }: { labelRef: (target: Gtk.Widget | null) => void }): ReactNode => {
    const [target, setTarget] = useState<Gtk.Widget | null>(null);

    return (
        <VBox>
            <GtkLabel ref={labelRef} label="First hint" accessibleDescribedBy={target ? [target] : undefined} />
            <GtkLabel ref={setTarget} label="Nested hint" />
        </VBox>
    );
};

const DoublyDescribedEntry = (): ReactNode => {
    const [first, setFirst] = useState<Gtk.Widget | null>(null);
    const [second, setSecond] = useState<Gtk.Widget | null>(null);

    return (
        <VBox>
            <GtkEntry name="several" accessibleDescribedBy={first && second ? [second, first] : undefined} />
            <GtkLabel ref={setFirst} label="First" />
            <GtkLabel ref={setSecond} label="Second" />
        </VBox>
    );
};

const SplitLabelledEntry = (): ReactNode => {
    const [first, setFirst] = useState<Gtk.Widget | null>(null);
    const [second, setSecond] = useState<Gtk.Widget | null>(null);
    const targets = first && second ? [second, first] : undefined;

    return (
        <>
            <GtkEntry
                name="field"
                accessibleLabelledBy={targets}
                accessibleInvalid={Gtk.AccessibleInvalidState.TRUE}
                accessibleErrorMessage={targets}
            />
            <GtkWindow title="First">
                <GtkLabel ref={setFirst} label="terms" />
            </GtkWindow>
            <GtkWindow title="Second">
                <GtkLabel ref={setSecond} label="Search" />
            </GtkWindow>
        </>
    );
};

const SelfLabelledEntry = ({ accessibleLabel }: { accessibleLabel?: string }): ReactNode => {
    const [entry, setEntry] = useState<Gtk.Widget | null>(null);
    const [label, setLabel] = useState<Gtk.Widget | null>(null);

    return (
        <VBox>
            <GtkLabel ref={setLabel} label="First" />
            <GtkEntry
                ref={setEntry}
                name="field"
                accessibleLabel={accessibleLabel}
                accessibleLabelledBy={entry && label ? [entry, label] : undefined}
            />
        </VBox>
    );
};

const MutuallyLabelledEntries = (): ReactNode => {
    const [street, setStreet] = useState<Gtk.Widget | null>(null);
    const [city, setCity] = useState<Gtk.Widget | null>(null);

    return (
        <VBox>
            <GtkEntry
                ref={setStreet}
                name="street"
                accessibleLabel="Street"
                accessibleLabelledBy={city ? [city] : undefined}
            />
            <GtkEntry
                ref={setCity}
                name="city"
                accessibleLabel="City"
                accessibleLabelledBy={street ? [street] : undefined}
            />
        </VBox>
    );
};

const renderToggle = async (pressed?: Gtk.AccessibleTristate): Promise<Gtk.ToggleButton> => {
    const { container } = await render(<GtkToggleButton name="toggle" label="Bold" accessiblePressed={pressed} />);

    return within(container).findByName("toggle", { as: Gtk.ToggleButton });
};

const renderOrderedTree = async (): Promise<Gtk.Widget> => {
    await render(
        <VBox>
            <GtkBox name="first">
                <GtkLabel>Alpha</GtkLabel>
            </GtkBox>
            <GtkLabel>Beta</GtkLabel>
            <GtkLabel visible={false}>Hidden</GtkLabel>
            <GtkLabel>Gamma</GtkLabel>
        </VBox>,
    );

    return screen.findByName("first");
};

const renderForm = async (): Promise<Gtk.Widget> => {
    await render(
        <GtkBox name="form">
            <GtkLabel>Sign in</GtkLabel>
            <GtkEntry accessibleLabel="Email address" placeholderText="Email" text="ada@example.com" />
            <GtkButton label="Submit" />
            <GtkButton label="Cancel" />
        </GtkBox>,
    );

    return screen.findByName("form");
};

describe("text and value matchers", () => {
    it("read a label's text, normalizing whitespace unless told otherwise", async () => {
        const plain = await renderLabel("Hello world");
        expect(plain).toHaveTextContent(/world/);
        expect(plain).not.toHaveTextContent("goodbye");
        const spaced = await renderLabel("  Spaced \n\t out  ", "Spaced out");
        expect(spaced).toHaveTextContent("Spaced out");
        expect(spaced).not.toHaveTextContent("Spaced out", { normalizeWhitespace: false });
        expect(spaced).toHaveTextContent("Spaced \n\t out", { normalizeWhitespace: false });
        const nonBreaking = await renderLabel("Sticky\u{A0}pair", "Sticky pair");
        expect(nonBreaking).toHaveTextContent("Sticky pair", { normalizeWhitespace: false });
    });

    it("read an accessible name, a display value and a selection", async () => {
        expect(await renderButton("Save")).toHaveAccessibleName("Save");
        const entry = await renderEntry("typed", "hello world");
        expect(entry).toHaveDisplayValue(/hello/);
        expect(entry).toHaveValue("hello world");
        expect(entry).not.toHaveDisplayValue("other");
        entry.selectRegion(0, 5);
        expect(entry).toHaveSelection("hello");
        const slider = await renderSlider(42, 100);
        expect(slider).toHaveValue(42);
        expect(slider).toHaveValue();
        expect(slider).not.toHaveValue(43);
    });

    it("match text through asymmetric matchers", async () => {
        await render(<GtkEntry name="typed" text="hello world" accessibleDescription="December: 2 h listened" />);
        const entry = screen.getByName("typed", { as: Gtk.Entry });
        entry.selectRegion(0, 5);
        expect(entry).toHaveDisplayValue(containing("world"));
        expect(entry).not.toHaveDisplayValue(containing("absent"));
        expect(entry).toHaveSelection(matching(/^hel/));
        expect(entry).not.toHaveSelection(containing("world"));
        expect(entry).toHaveAccessibleDescription(containing("December"));
        expect(entry).toHaveAccessibleDescription(lacking("January"));
        expect(entry).not.toHaveAccessibleDescription(containing("January"));
        const button = await renderButton("Save draft");
        expect(button).toHaveAccessibleName(containing("draft"));
        expect(button).toHaveTextContent(matching(/^Save/));
        await render(<InvalidField />);
        expect(screen.getByName("field")).toHaveAccessibleErrorMessage(containing("required"));

        expect(() => {
            expect(entry).not.toHaveAccessibleDescription(containing("December"));
        }).toThrow();
    });

    it("match a value through asymmetric matchers, as text or as a number", async () => {
        const entry = await renderEntry("typed", "abc");
        expect(entry).toHaveValue(expect.stringContaining("b") as string);
        expect(entry).not.toHaveValue(expect.stringContaining("x") as string);
        const slider = await renderSlider(42, 100);
        expect(slider).toHaveValue(near(42));
        expect(slider).not.toHaveValue(near(43));
        await render(<GtkSpinButton adjustment={<GtkAdjustment value={5} upper={10} />} digits={2} />);
        const spinButton = screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON);
        expect(spinButton).toHaveValue(near(5));
        expect(spinButton).toHaveValue(expect.stringContaining("5") as string);
        expect(spinButton).not.toHaveValue(near(6));
        const label = await renderLabel("Plain");

        expect(() => {
            expect(label).toHaveValue(expect.stringContaining("Plain") as string);
        }).toThrow();
    });

    it("take a missing selection or text as an empty one", async () => {
        const entry = await renderEntry("unselected", "hello world");
        expect(entry).toHaveSelection("");
        expect(entry).toHaveSelection(lacking("hello"));
        expect(entry).not.toHaveSelection();
        expect(entry).not.toHaveSelection("hello");
        entry.selectRegion(0, 5);
        expect(entry).not.toHaveSelection("");
        await render(<GtkTextView name="notes" buffer={<GtkTextBuffer text="Buffered notes" />} />);
        expect(screen.getByName("notes")).toHaveSelection("");
        await render(<GtkLabel name="blank" label="" />);
        const blank = screen.getByName("blank");
        expect(blank).toHaveTextContent("");
        expect(blank).toHaveTextContent(/^$/);
        expect(blank).toHaveTextContent("", { normalizeWhitespace: false });
        expect(blank).not.toHaveTextContent();
        expect(blank).not.toHaveTextContent("Saved");
        expect(await renderNamedBox("childless")).toHaveTextContent("");
        expect(await renderLabel("Saved")).not.toHaveTextContent("");
    });

    it("take the display value of a combo box that shows no text as an empty one", async () => {
        await render(<GtkButton name="choice" accessibleRole={Gtk.AccessibleRole.COMBO_BOX} />);
        const choice = screen.getByName("choice");
        expect(choice).toHaveDisplayValue("");
        expect(choice).not.toHaveDisplayValue();
        expect(choice).not.toHaveDisplayValue("One");
    });

    it.each([
        <GtkEntry name="field" placeholderText="Title" />,
        <GtkPasswordEntry name="field" placeholderText="Title" />,
        <GtkSearchEntry name="field" placeholderText="Title" />,
    ])("leave an entry's placeholder out of its text content: %s", async (element) => {
        await render(<GtkBox name="form">{element}</GtkBox>);
        const field = screen.getByName("field", { as: Gtk.Editable });
        expect(field).not.toHaveTextContent("Title");
        expect(field).toHaveTextContent("");
        expect(screen.getByName("form")).toHaveTextContent("");

        await act(() => {
            field.setText("Draft");
        });

        expect(field).toHaveTextContent("Draft");
        expect(screen.getByName("form")).not.toHaveTextContent("Title");
    });

    it("take a missing accessible name or description as an empty one", async () => {
        const unnamed = await renderEntry("unnamed");
        expect(unnamed).toHaveAccessibleName("");
        expect(unnamed).toHaveAccessibleName(/^$/);
        expect(unnamed).not.toHaveAccessibleName();
        expect(unnamed).not.toHaveAccessibleName("Search");
        expect(unnamed).toHaveAccessibleDescription("");
        expect(unnamed).toHaveAccessibleDescription(lacking("December"));
        expect(unnamed).not.toHaveAccessibleDescription();
        expect(await renderButton("Save")).not.toHaveAccessibleName("");
    });

    it("read the text of an editable label, edited or not", async () => {
        await render(<GtkEditableLabel name="budget" defaultText="200" />);
        const label = screen.getByName("budget", { as: Gtk.EditableLabel });
        expect(label).toHaveDisplayValue("200");
        await userEvent.type(label, "5");
        expect(label).toHaveDisplayValue("2005");
        label.startEditing();
        expect(label).toHaveValue("2005");
        await userEvent.clear(label);
        expect(label).toHaveDisplayValue("");
        expect(label).not.toHaveDisplayValue();
    });

    it("throw for a widget or a value that exposes neither", async () => {
        const label = await renderLabel("Plain");

        expect(() => {
            expect(label).toHaveValue(1);
        }).toThrow();

        expect(() => {
            expect(label).toHaveDisplayValue("x");
        }).toThrow();

        expect(() => {
            expect("not a widget").toHaveTextContent("x");
        }).toThrow();
    });
});

describe("state matchers", () => {
    it("read sensitivity, visibility and rooting", async () => {
        await render(
            <GtkBox opacity={0}>
                <GtkLabel>Faded</GtkLabel>
            </GtkBox>,
        );

        const faded = await screen.findByText("Faded");
        expect(faded).not.toBeVisible();
        await render(<GtkButton label="Save" sensitive={false} />);
        const disabled = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" });
        expect(disabled).toBeDisabled();
        expect(disabled).not.toBeEnabled();
        const enabled = await renderButton("Press");
        expect(enabled).toBeEnabled();
        expect(enabled).toBeVisible();
        expect(enabled).toBeRooted();
        expect(enabled).toHaveRole(Gtk.AccessibleRole.BUTTON);
        expect(enabled).not.toHaveRole(Gtk.AccessibleRole.CHECKBOX);
        expect(new Gtk.Label({ label: "Detached" })).not.toBeRooted();
        expect(null).not.toBeRooted();
    });

    it("treats a widget its container stops showing as hidden", async () => {
        const Collapsible = ({ isRevealed }: { isRevealed: boolean }) => (
            <GtkRevealer revealChild={isRevealed}>
                <GtkBox>
                    <GtkLabel>Details</GtkLabel>
                </GtkBox>
            </GtkRevealer>
        );

        const { rerender } = await render(<Collapsible isRevealed />);
        const details = await screen.findByText("Details");
        expect(details).toBeVisible();
        await rerender(<Collapsible isRevealed={false} />);
        expect(details).not.toBeVisible();
    });

    it("treats a widget outside every window as hidden", async () => {
        const Dismissible = ({ isShown }: { isShown: boolean }) => (
            <GtkBox>{isShown ? <GtkLabel>Connection not secure</GtkLabel> : null}</GtkBox>
        );

        const { rerender } = await render(<Dismissible isShown />);
        const warning = screen.getByText("Connection not secure");
        expect(warning).toBeVisible();
        await rerender(<Dismissible isShown={false} />);
        expect(warning).not.toBeVisible();
        await render(<GtkWindow title="Preferences" />);
        const preferences = screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Preferences", as: Gtk.Window });
        expect(preferences).toBeVisible();
        preferences.destroy();
        expect(preferences).not.toBeVisible();
    });

    it("read emptiness, validity and containment", async () => {
        const box = await renderNamedBox("empty-box");
        expect(box).toBeEmptyWidget();
        await render(<GtkLabel name="empty-label" />);
        expect(screen.getByName("empty-label")).toBeEmptyWidget();
        expect(box).not.toContainElement(null);
        expect(await renderLabel("Filled")).not.toBeEmptyWidget();
        await render(<GtkEntry name="bad" accessibleInvalid={Gtk.AccessibleInvalidState.TRUE} />);
        expect(await screen.findByName("bad")).toBeInvalid();
        const good = await renderEntry("good");
        expect(good).toBeValid();
        expect(good).not.toBeInvalid();

        await render(
            <GtkBox name="outer">
                <GtkLabel>Inside</GtkLabel>
            </GtkBox>,
        );

        const outer = await screen.findByName("outer");
        const inside = await screen.findByText("Inside");
        expect(outer).toContainElement(inside);
        expect(inside).toContainElement(inside);
    });

    it("read focus, and fail once the window holding it loses activation", async () => {
        const entry = await renderEntry("focused");
        entry.grabFocus();
        expect(entry).toHaveFocus();

        await withStolenActivation(async () => {
            await waitFor(() => {
                expect(entry).not.toHaveFocus();
            });

            expect(() => {
                expect(entry).toHaveFocus();
            }).toThrow();
        });
    });

    it("read checked, pressed and mixed states across widget families", async () => {
        const { container: checksContainer } = await render(
            <VBox>
                <GtkCheckButton label="Accept" active={true} />
                <GtkCheckButton label="Some" inconsistent={true} />
                <GtkToggleButton label="Bold" active={true} />
            </VBox>,
        );

        const checks = within(checksContainer);
        const inconsistent = await checks.findByRole(Gtk.AccessibleRole.CHECKBOX, { name: "Some" });
        expect(await checks.findByRole(Gtk.AccessibleRole.CHECKBOX, { name: "Accept" })).toBeChecked();
        expect(inconsistent).toBePartiallyChecked();
        expect(inconsistent).not.toBeChecked();
        expect(await checks.findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Bold" })).toBePressed();
        expect(await renderToggle(Gtk.AccessibleTristate.MIXED)).toBePartiallyPressed();
        expect(await renderToggle(Gtk.AccessibleTristate.TRUE)).not.toBePartiallyPressed();

        const { container: togglesContainer } = await render(
            <AdwToggleGroup>
                <AdwToggle name="list" label="List" />
                <AdwToggle name="grid" label="Grid" />
            </AdwToggleGroup>,
        );

        const toggles = within(togglesContainer);
        expect(await toggles.findByRole(Gtk.AccessibleRole.RADIO, { name: "List" })).toBeChecked();
        expect(await toggles.findByRole(Gtk.AccessibleRole.RADIO, { name: "Grid" })).not.toBeChecked();
    });

    it("throw for a widget that exposes no such state", async () => {
        const label = await renderLabel("plain");

        expect(() => {
            expect(label).toBeChecked();
        }).toThrow();

        expect(() => {
            expect(label).toBePartiallyPressed();
        }).toThrow();
    });

    it("refuse toBeChecked on a toggle button and toBePressed on a check button", async () => {
        const { container } = await render(
            <VBox>
                <GtkCheckButton label="Accept" active={true} />
                <GtkToggleButton label="Bold" active={true} />
            </VBox>,
        );

        const view = within(container);
        const toggle = await view.findByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Bold" });
        const check = await view.findByRole(Gtk.AccessibleRole.CHECKBOX, { name: "Accept" });

        expect(() => {
            expect(toggle).toBeChecked();
        }).toThrow();

        expect(() => {
            expect(check).toBePressed();
        }).toThrow();
    });
});

describe("toHaveClass", () => {
    it.each([/pill/g, /pill/y])("reuses a class pattern without keeping its cursor: %s", async (pattern) => {
        await render(
            <GtkLabel name="styled" cssClasses={["pill"]}>
                Styled
            </GtkLabel>,
        );

        const widget = screen.getByName("styled");
        expect(widget).toHaveClass(pattern);
        expect(widget).toHaveClass(pattern);
        expect(widget).not.toHaveClass(/absent/g);
    });

    it("matches a single class, a whitespace separated list, a pattern and the whole set", async () => {
        const button = await renderStyledButton(["suggested-action", "pill"]);
        expect(button).toHaveClass();
        expect(button).toHaveClass("pill");
        expect(button).toHaveClass("pill suggested-action");
        expect(button).toHaveClass(/^suggested/);
        expect(button).toHaveClass("text-button", "pill", "suggested-action", { exact: true });
        expect(button).not.toHaveClass("pill", { exact: true });
    });

    it("matches a class through an asymmetric matcher", async () => {
        const button = await renderStyledButton(["suggested-action", "pill"]);
        expect(button).toHaveClass(containing("suggested"));
        expect(button).toHaveClass("pill", matching(/action$/));
        expect(button).not.toHaveClass(containing("destructive"));
        expect(button).not.toHaveClass("pill", containing("destructive"));
    });

    it("throws when a pattern is combined with the exact option", async () => {
        const button = await renderStyledButton(["pill"]);

        expect(() => {
            expect(button).toHaveClass(containing("pill"), { exact: true });
        }).toThrow();

        expect(() => {
            expect(button).toHaveClass(/pill/, { exact: true });
        }).toThrow();
    });
});

describe("toHaveStyle", () => {
    it("matches the declarations the style prop applied, and follows its updates", async () => {
        const { rerender } = await render(
            <GtkLabel style={{ backgroundColor: "rgba(53, 132, 228, 0.8)", opacity: 0.5 }}>80 %</GtkLabel>,
        );

        const label = screen.getByText("80 %");
        expect(label).toHaveStyle({ backgroundColor: "rgba(53, 132, 228, 0.8)" });
        expect(label).toHaveStyle({ backgroundColor: "rgba(53, 132, 228, 0.8)", opacity: 0.5 });
        expect(label).not.toHaveStyle({ backgroundColor: "rgba(53, 132, 228, 0.4)" });
        expect(label).not.toHaveStyle({ backgroundColor: "rgba(53, 132, 228, 0.8)", color: "red" });
        await rerender(<GtkLabel style={{ backgroundColor: "rgba(53, 132, 228, 0.4)" }}>80 %</GtkLabel>);
        expect(label).toHaveStyle({ backgroundColor: "rgba(53, 132, 228, 0.4)" });
        expect(label).not.toHaveStyle({ opacity: 0.5 });
        await rerender(<GtkLabel>80 %</GtkLabel>);
        expect(label).not.toHaveStyle({ backgroundColor: "rgba(53, 132, 228, 0.4)" });
    });

    it("compares values and shorthands as GTK reads them", async () => {
        await render(
            <GtkLabel style={{ color: "#ff0000", padding: 4, paddingTop: 8, "--gap": "2px" }}>Styled</GtkLabel>,
        );

        const label = screen.getByText("Styled");
        expect(label).toHaveStyle({ color: "rgb(255, 0, 0)" });
        expect(label).toHaveStyle({ paddingLeft: "4px", paddingTop: 8 });
        expect(label).toHaveStyle({ "--gap": "2px" });
        expect(label).not.toHaveStyle({ padding: 4 });
    });

    it("tells the declarations of a nested block from the widget's own", async () => {
        await render(<GtkButton label="Nested" style={{ color: "blue", "&:hover": { color: "red" } }} />);
        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Nested" });
        expect(button).toHaveStyle({ "&:hover": { color: "red" } });
        expect(button).not.toHaveStyle({ "&:hover": { color: "blue" } });
        expect(button).not.toHaveStyle({ color: "red" });
    });

    it("matches no style on a widget that only its classes style", async () => {
        const button = await renderStyledButton([css({ color: "red" })]);
        expect(button).not.toHaveStyle({ color: "red" });
    });

    it("does not match a declaration that GTK rejected", async () => {
        await render(<GtkLabel style={{ color: "unknown-color", opacity: 0.5 }}>Rejected</GtkLabel>);
        const label = screen.getByText("Rejected");
        expect(label).toHaveStyle({ opacity: 0.5 });
        expect(label).not.toHaveStyle({ color: "red" });
    });

    it("throws for an expected style that GTK rejects or that declares nothing, and for a non-widget", async () => {
        await render(<GtkLabel style={{ opacity: 0.5 }}>Styled</GtkLabel>);
        const label = screen.getByText("Styled");

        expect(() => {
            expect(label).not.toHaveStyle({ color: "unknown-color" });
        }).toThrow();

        expect(() => {
            expect(label).toHaveStyle({ opacity: undefined });
        }).toThrow();

        expect(() => {
            expect(42).not.toHaveStyle({ opacity: 0.5 });
        }).toThrow();
    });
});

describe("toHaveObjectProperty", () => {
    it("reads properties by camel or kebab case, by identity and through asymmetric matchers", async () => {
        await render(<GtkScale adjustment={<GtkAdjustment value={1} lower={0} upper={100} stepIncrement={2} />} />);
        const slider = await screen.findByRole(Gtk.AccessibleRole.SLIDER, { as: Gtk.Scale });
        expect(slider.getAdjustment()).toHaveObjectProperty("upper", 100);
        expect(slider.getAdjustment()).toHaveObjectProperty("step-increment", 2);
        expect(slider).toHaveObjectProperty("adjustment", slider.getAdjustment());
        expect(slider).not.toHaveObjectProperty("adjustment", new Gtk.Adjustment({ lower: 0, upper: 5 }));
        expect(slider).not.toHaveObjectProperty("adjustment", {});
        const button = await renderButton("Named");
        expect(button).toHaveObjectProperty("label");
        expect(button).toHaveObjectProperty("label", expect.any(String));
        const model = Gtk.MapListModel.new(null, null);
        expect(model.hasMap()).toBe(false);
        expect(model).toHaveObjectProperty("hasMap", false);
    });

    it("compares a color by its value", async () => {
        await render(<GtkColorDialogButton name="accent" rgba={new Gdk.RGBA({ red: 1, alpha: 1 })} />);
        const button = await screen.findByName("accent");
        expect(button).toHaveObjectProperty("rgba", new Gdk.RGBA({ red: 1, alpha: 1 }));
        expect(button).not.toHaveObjectProperty("rgba", new Gdk.RGBA({ blue: 1, alpha: 1 }));
    });

    it("fails an assertion on a 64-bit property", () => {
        const failing = (): void => {
            expect(Gtk.MediaFile.new()).toHaveObjectProperty("duration", 5n);
        };

        expect(failing).toThrow();
        expect(failing).not.toThrow(TypeError);
    });

    it("throws for a method without a property, an unknown name and a non-GObject", async () => {
        const button = await renderButton("Named");

        expect(() => {
            expect(button).toHaveObjectProperty("activate", 1);
        }).toThrow();

        expect(() => {
            expect(button).toHaveObjectProperty("not-a-property", 1);
        }).toThrow();

        expect(() => {
            expect(42).toHaveObjectProperty("label", 1);
        }).toThrow();
    });
});

describe("Vitest's equality assertions", () => {
    it("tell widgets apart", async () => {
        const save = await renderButton("Save");
        const other = new Gtk.Button({ label: "Save" });
        const label = new Gtk.Label({ label: "Save" });
        expect([save]).toEqual([save]);
        expect(save).toEqual(expect.any(Gtk.Button));
        expect(save).not.toEqual(other);
        expect(save).not.toStrictEqual(other);
        expect([save]).not.toEqual([label]);
        expect([save]).not.toContainEqual(other);
        expect({ target: save }).not.toMatchObject({ target: other });
    });

    it("compare files and colors by value", () => {
        expect(Gio.File.newForPath("/right")).toEqual(Gio.File.newForPath("/right"));
        expect(Gio.File.newForPath("/right")).not.toEqual(Gio.File.newForPath("/wrong"));
        expect(new Gdk.RGBA({ red: 1, alpha: 1 })).toEqual(new Gdk.RGBA({ red: 1, alpha: 1 }));
        expect(new Gdk.RGBA({ red: 1, alpha: 1 })).not.toEqual(new Gdk.RGBA({ blue: 1, alpha: 1 }));
    });

    it("tell the arguments of a mock's calls apart", () => {
        const onOpen = vi.fn();
        onOpen(Gio.File.newForPath("/right"));
        expect(onOpen).toHaveBeenCalledWith(Gio.File.newForPath("/right"));
        expect(onOpen).not.toHaveBeenCalledWith(Gio.File.newForPath("/wrong"));
    });

    it("name the widget when they fail", async () => {
        const save = await renderButton("Save");
        const archive = await renderButton("Archive every message in this folder");

        expect(() => {
            expect(save).toBeNull();
        }).toThrow("Save");

        expect(() => {
            expect([archive]).toEqual([]);
        }).toThrow("Archive");
    });
});

describe("accessible state and property matchers", () => {
    it("match states and properties through asymmetric matchers", async () => {
        await render(
            <GtkBox
                name="day"
                accessibleDescription="December: 2 h listened"
                accessibleValueNow={7.5}
                accessibleHasPopup
                accessiblePressed={Gtk.AccessibleTristate.MIXED}
            />,
        );

        const day = screen.getByName("day");
        const december = expect.stringContaining("December") as string;
        const january = expect.stringContaining("January") as string;
        expect(day).toHaveAccessibleProperty(Gtk.AccessibleProperty.DESCRIPTION, december);
        expect(day).not.toHaveAccessibleProperty(Gtk.AccessibleProperty.DESCRIPTION, january);
        expect(day).not.toHaveAccessibleProperty(Gtk.AccessibleProperty.ROLE_DESCRIPTION, december);
        expect(day).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_NOW, near(7.5));
        expect(day).not.toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_NOW, near(8));
        expect(day).toHaveAccessibleProperty(Gtk.AccessibleProperty.HAS_POPUP, expect.any(Boolean) as boolean);

        expect(day).toHaveAccessibleState(
            Gtk.AccessibleState.PRESSED,
            oneAmong(Gtk.AccessibleTristate.TRUE, Gtk.AccessibleTristate.MIXED),
        );

        expect(day).not.toHaveAccessibleState(
            Gtk.AccessibleState.PRESSED,
            oneAmong(Gtk.AccessibleTristate.TRUE, Gtk.AccessibleTristate.FALSE),
        );

        expect(() => {
            expect(day).not.toHaveAccessibleProperty(Gtk.AccessibleProperty.DESCRIPTION, december);
        }).toThrow();
    });

    it("read plain, optional and tristate states", async () => {
        await render(<GtkBox name="loading" accessibleBusy={true} />);
        const box = await screen.findByName("loading");
        expect(box).toHaveAccessibleState(Gtk.AccessibleState.BUSY, true);
        expect(box).not.toHaveAccessibleState(Gtk.AccessibleState.BUSY, false);

        await render(
            <GtkExpander name="expander" label="Details">
                <GtkLabel>Body</GtkLabel>
            </GtkExpander>,
        );

        const expander = await screen.findByName("expander", { as: Gtk.Expander });
        expect(expander).toHaveAccessibleState(Gtk.AccessibleState.EXPANDED, false);
        expander.setExpanded(true);
        expect(expander).toHaveAccessibleState(Gtk.AccessibleState.EXPANDED, true);
        const mixed = await renderToggle(Gtk.AccessibleTristate.MIXED);
        expect(mixed).toHaveAccessibleState(Gtk.AccessibleState.PRESSED, Gtk.AccessibleTristate.MIXED);
        expect(mixed).not.toHaveAccessibleState(Gtk.AccessibleState.PRESSED, Gtk.AccessibleTristate.TRUE);
        expect(mixed).toHaveAccessibleState(Gtk.AccessibleState.PRESSED);
        expect(mixed).not.toHaveAccessibleState(Gtk.AccessibleState.BUSY);
    });

    it("read the selected state of a row and the invalid token of an entry", async () => {
        await render(
            <GtkListBox selectionMode={Gtk.SelectionMode.SINGLE}>
                <GtkListBoxRow name="row">
                    <GtkLabel>Row</GtkLabel>
                </GtkListBoxRow>
            </GtkListBox>,
        );

        const row = await screen.findByName("row", { as: Gtk.ListBoxRow });
        expect(row).toHaveAccessibleState(Gtk.AccessibleState.SELECTED, true);
        await render(<GtkEntry name="field" accessibleInvalid={Gtk.AccessibleInvalidState.SPELLING} />);
        const entry = await screen.findByName("field");
        expect(entry).toHaveAccessibleState(Gtk.AccessibleState.INVALID, Gtk.AccessibleInvalidState.SPELLING);
        expect(entry).not.toHaveAccessibleState(Gtk.AccessibleState.INVALID, Gtk.AccessibleInvalidState.TRUE);
    });

    it("fail rather than throw for a widget that declares nothing", async () => {
        const label = await renderLabel("Plain");
        expect(label).not.toHaveAccessibleState(Gtk.AccessibleState.EXPANDED);
        expect(label).not.toHaveAccessibleState(Gtk.AccessibleState.EXPANDED, false);
    });

    it("read string, boolean, numeric and token properties", async () => {
        await render(
            <GtkBox
                name="tokens"
                accessibleRoleDescription="palette"
                accessibleHasPopup={true}
                accessibleModal={false}
                accessibleLevel={3}
                accessibleValueNow={7.5}
                accessibleKeyShortcuts="Control+N"
                accessibleSort={Gtk.AccessibleSort.DESCENDING}
                accessibleOrientation={Gtk.Orientation.VERTICAL}
                accessibleAutocomplete={Gtk.AccessibleAutocomplete.INLINE}
            />,
        );

        const box = await screen.findByName("tokens");
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.ROLE_DESCRIPTION, "palette");
        expect(box).not.toHaveAccessibleProperty(Gtk.AccessibleProperty.ROLE_DESCRIPTION, "toolbar");
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.HAS_POPUP, true);
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.MODAL, false);
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.LEVEL, 3);
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_NOW, 7.5);
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.SORT, Gtk.AccessibleSort.DESCENDING);
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.ORIENTATION, Gtk.Orientation.VERTICAL);
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.AUTOCOMPLETE, Gtk.AccessibleAutocomplete.INLINE);
        expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.KEY_SHORTCUTS);
        expect(box).not.toHaveAccessibleProperty(Gtk.AccessibleProperty.SORT, Gtk.AccessibleSort.ASCENDING);
    });

    it("read the accessible description and the error message a relation points at", async () => {
        await render(<GtkButton label="Save" accessibleDescription="Persist changes" />);
        const button = await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" });
        expect(button).toHaveAccessibleDescription("Persist changes");
        await render(<InvalidField />);
        expect(await screen.findByName("field")).toHaveAccessibleErrorMessage("Name is required");
        expect(await renderEntry("fine")).not.toHaveAccessibleErrorMessage();
    });

    it.each(TARGET_PLACES)("read the accessible name from a labelled-by target in %s", async (place) => {
        await renderWithTargetIn(place, "Search terms", (targets) => (
            <GtkEntry name="field" accessibleLabelledBy={targets} />
        ));

        expect(screen.getByName("field")).toHaveAccessibleName("Search terms");
    });

    it("read the texts of targets in several windows in the order of the relation", async () => {
        await render(<SplitLabelledEntry />);
        expect(screen.getByName("field")).toHaveAccessibleName("Search terms");
        expect(screen.getByName("field")).toHaveAccessibleErrorMessage("Search terms");
    });

    it("read a name from every labelled-by target, however many there are", async () => {
        const labels = Array.from({ length: 12 }, (_, index) => `Part ${String(index)}`);

        const buildForm = (targets?: Gtk.Widget[]): ReactNode => (
            <VBox>
                {labels.map((label) => (
                    <GtkLabel key={label} label={label} />
                ))}
                <GtkEntry name="field" accessibleLabelledBy={targets} />
            </VBox>
        );

        const { rerender } = await render(buildForm());
        await rerender(buildForm(screen.getAllByText(/^Part/)));
        expect(screen.getByName("field")).toHaveAccessibleName(labels.join(" "));
    });

    it("read the name of an entry labelled by itself from its accessibleLabel and its other targets", async () => {
        await render(<SelfLabelledEntry accessibleLabel="own" />);
        expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "own First" })).toHaveAccessibleName("own First");
        expect(screen.getByName("field")).not.toHaveAccessibleDescription();
    });

    it("read the label text of an entry labelled by itself once", async () => {
        await render(<SelfLabelledEntry />);
        expect(screen.getByLabelText("First")).toHaveAccessibleName("First");
    });

    it("read the names of entries labelled by each other from the other's accessibleLabel", async () => {
        await render(<MutuallyLabelledEntries />);
        expect(screen.getByName("street")).toHaveAccessibleName("City");
        expect(screen.getByName("city")).toHaveAccessibleName("Street");
    });

    it.each(TARGET_PLACES)("read the error message from a target in %s", async (place) => {
        await renderWithTargetIn(place, "Name is required", (targets) => (
            <GtkEntry
                name="field"
                accessibleInvalid={Gtk.AccessibleInvalidState.TRUE}
                accessibleErrorMessage={targets}
            />
        ));

        expect(screen.getByName("field")).toHaveAccessibleErrorMessage("Name is required");
    });

    it("throws when a property reading misses the expected value", async () => {
        const box = await renderNamedBox("plain");

        expect(() => {
            expect(box).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_NOW, 5);
        }).toThrow();
    });
});

describe("toHaveAccessibleDescription", () => {
    it("reads the description GTK gives a spin row's spin button from the row's tooltip", async () => {
        await render(
            <AdwPreferencesGroup>
                <AdwSpinRow title="Guests" tooltipText="Invite a guest" adjustment={<GtkAdjustment upper={10} />} />
            </AdwPreferencesGroup>,
        );

        const button = screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { name: "Guests", hidden: true });
        expect(button).toHaveAccessibleDescription("Invite a guest");
    });

    it("describes the spin button of a spin row as GTK does", async () => {
        await render(
            <AdwPreferencesGroup>
                <AdwSpinRow title="Seats" adjustment={<GtkAdjustment upper={10} />} />
            </AdwPreferencesGroup>,
        );

        const isHidden = !future.v3UseGlitter;
        const button = screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { name: "Seats", hidden: isHidden });
        expect(button).toHaveAccessibleDescription(isHidden ? "0" : "");
    });

    it("reads a row's subtitle", async () => {
        await render(
            <AdwPreferencesGroup>
                <AdwActionRow title="Account" subtitle="Signed in" />
                <AdwActionRow title="Plain row" />
                <AdwSwitchRow title="Sync" subtitle="Keeps devices in step" />
                <AdwComboRow
                    title="Theme"
                    subtitle="Applies everywhere"
                    model={<GtkStringList strings={["None", "Dark"]} />}
                />
            </AdwPreferencesGroup>,
        );

        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Account" })).toHaveAccessibleDescription(
            "Signed in",
        );

        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Plain row" })).not.toHaveAccessibleDescription();

        expect(
            screen.getByRole(Gtk.AccessibleRole.SWITCH, { name: "Sync", as: Adw.SwitchRow }),
        ).toHaveAccessibleDescription("Keeps devices in step");

        expect(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX, { name: "Theme" })).toHaveAccessibleDescription(
            "Applies everywhere",
        );
    });

    it("reads the tooltip of a row without a subtitle on Glitter alone", async () => {
        await render(
            <AdwPreferencesGroup>
                <AdwSwitchRow title="Accept the terms" tooltipText="Accept the terms to continue" />
                <AdwComboRow
                    title="Theme"
                    tooltipText="Choose a theme"
                    model={<GtkStringList strings={["None", "Dark"]} />}
                />
            </AdwPreferencesGroup>,
        );

        expect(
            screen.getByRole(Gtk.AccessibleRole.SWITCH, { name: "Accept the terms", as: Adw.SwitchRow }),
        ).toHaveAccessibleDescription(future.v3UseGlitter ? "Accept the terms to continue" : "");

        expect(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX, { name: "Theme" })).toHaveAccessibleDescription(
            future.v3UseGlitter ? "Choose a theme" : "",
        );
    });

    it("takes from a described-by target its own description or tooltip, or else its name", async () => {
        await render(
            <VBox>
                <DescribedEntry name="text" describer={(ref) => <GtkLabel ref={ref} label="Use eight characters" />} />
                <DescribedEntry
                    name="tooltip"
                    describer={(ref) => <GtkLabel ref={ref} label="Label text" tooltipText="Label tooltip" />}
                />
                <DescribedEntry
                    name="description"
                    describer={(ref) => (
                        <GtkLabel ref={ref} label="Label text" accessibleDescription="Label description" />
                    )}
                />
                <DescribedEntry
                    name="hidden"
                    describer={(ref) => (
                        <GtkLabel ref={ref} label="Hidden" visible={false} accessibleDescription="Hidden description" />
                    )}
                />
                <DescribedEntry
                    name="descendant"
                    describer={(ref) => (
                        <GtkBox ref={ref}>
                            <GtkButton label="Go" tooltipText="Child tooltip" />
                        </GtkBox>
                    )}
                />
            </VBox>,
        );

        expect(screen.getByName("text")).toHaveAccessibleDescription("Use eight characters");
        expect(screen.getByName("tooltip")).toHaveAccessibleDescription("Label tooltip");
        expect(screen.getByName("description")).toHaveAccessibleDescription("Label description");
        expect(screen.getByName("hidden")).toHaveAccessibleDescription("Hidden description");
        expect(screen.getByName("descendant")).toHaveAccessibleDescription("Child tooltip");
    });

    it("reads a widget's own description on Glitter alone when its described-by target has none", async () => {
        await render(
            <DescribedEntry
                name="described"
                accessibleDescription="Own description"
                describer={(ref) => <GtkLabel ref={ref} label="Visible text" />}
            />,
        );

        expect(screen.getByName("described")).toHaveAccessibleDescription(
            future.v3UseGlitter ? "Own description" : "Visible text",
        );
    });

    it("ignores a widget's own description when its described-by target has one", async () => {
        await render(
            <DescribedEntry
                name="described"
                accessibleDescription="Own description"
                describer={(ref) => (
                    <GtkLabel ref={ref} label="Visible text" accessibleDescription="Label description" />
                )}
            />,
        );

        expect(screen.getByName("described")).toHaveAccessibleDescription("Label description");
    });

    it("reads the names, or else the text, of described-by targets as screen readers do", async () => {
        await render(
            <VBox>
                <DescribedEntry
                    name="hidden-label"
                    describer={(ref) => <GtkLabel ref={ref} label="Hidden hint" visible={false} />}
                />
                <DescribedEntry
                    name="hidden-button"
                    describer={(ref) => <GtkButton ref={ref} label="Help" visible={false} />}
                />
                <DescribedEntry name="entry" describer={(ref) => <GtkEntry ref={ref} text="Typed hint" />} />
                <DescribedEntry name="described" describer={(ref) => <DescribedLabel labelRef={ref} />} />
                <DoublyDescribedEntry />
            </VBox>,
        );

        expect(screen.getByName("hidden-label")).toHaveAccessibleDescription("Hidden hint");
        expect(screen.getByName("hidden-button")).not.toHaveAccessibleDescription();
        expect(screen.getByName("entry")).toHaveAccessibleDescription("Typed hint");
        expect(screen.getByName("described")).toHaveAccessibleDescription("First hint");
        expect(screen.getByName("several")).toHaveAccessibleDescription("Second First");
    });

    it("drops described-by names that repeat the accessible name", async () => {
        await render(
            <DescribedEntry
                name="repeated"
                accessibleLabel="Password"
                describer={(ref) => <GtkLabel ref={ref} label="Password" />}
            />,
        );

        expect(screen.getByName("repeated")).not.toHaveAccessibleDescription();
    });

    it("reads the tooltip past an empty description", async () => {
        await render(<GtkEntry accessibleLabel="Code" accessibleDescription="" tooltipText="Entry tooltip" />);

        expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Code" })).toHaveAccessibleDescription(
            "Entry tooltip",
        );
    });

    it("reads the descriptions of a widget's content when its role takes its name from content", async () => {
        await render(
            <GtkButton>
                <GtkLabel label="Go" tooltipText="Proceed" />
            </GtkButton>,
        );

        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Go" })).toHaveAccessibleDescription("Proceed");
    });

    it("drops a tooltip that repeats the accessible name", async () => {
        await render(
            <VBox>
                <GtkButton label="Save" tooltipText="Save" />
                <GtkButton iconName="edit-find-symbolic" accessibleLabel="Find" tooltipText="Find" />
                <GtkEntry tooltipText="Entry tip" placeholderText="Type here" />
                <GtkButton label="Export" tooltipText="Export the file" />
            </VBox>,
        );

        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" })).not.toHaveAccessibleDescription();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Find" })).not.toHaveAccessibleDescription();
        expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "Entry tip" })).not.toHaveAccessibleDescription();

        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Export" })).toHaveAccessibleDescription(
            "Export the file",
        );
    });

    it("reads no description for a widget whose role takes no name", async () => {
        await render(
            <GtkBox name="tooltip-box" tooltipText="Box tooltip">
                <GtkLabel label="Inside" />
            </GtkBox>,
        );

        expect(screen.getByName("tooltip-box")).not.toHaveAccessibleDescription();
    });

    it("describes the button inside a menu button, drop-down or color button by the outer widget", async () => {
        await render(
            <VBox>
                <GtkMenuButton label="Menu" tooltipText="Open the menu" />
                <GtkDropDown tooltipText="Pick one" model={<GtkStringList strings={["Apple", "Pear"]} />} />
                <GtkColorDialogButton tooltipText="Pick a color" accessibleDescription="Brand color" />
            </VBox>,
        );

        const menu = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" });
        const dropDown = screen.getByRole(Gtk.AccessibleRole.COMBO_BOX);
        const color = screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "Pick a color" });
        expect(within(menu).getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON)).toHaveAccessibleDescription("Open the menu");
        expect(within(dropDown).getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON)).toHaveAccessibleDescription("Pick one");
        expect(within(color).getByRole(Gtk.AccessibleRole.BUTTON)).toHaveAccessibleDescription("Brand color");
    });

    it.each(TARGET_PLACES)("reads the text of a described-by target in %s", async (place) => {
        await renderWithTargetIn(place, "Use eight characters", (targets) => (
            <GtkEntry name="field" accessibleDescribedBy={targets} />
        ));

        expect(screen.getByName("field")).toHaveAccessibleDescription("Use eight characters");
    });
});

describe("order matchers", () => {
    it("compare siblings, branches and widgets the queries skip", async () => {
        const first = await renderOrderedTree();
        const alpha = await screen.findByText("Alpha");
        const beta = await screen.findByText("Beta");
        const gamma = await screen.findByText("Gamma");
        const hidden = beta.getNextSibling();
        expect(beta).toAppearBefore(gamma);
        expect(gamma).toAppearAfter(beta);
        expect(gamma).not.toAppearBefore(beta);
        expect(alpha).toAppearBefore(beta);
        expect(first).toAppearBefore(beta);
        expect(hidden).toAppearAfter(beta);
        expect(hidden).toAppearBefore(gamma);
    });

    it("reject a containing widget and a widget rooted in another tree", async () => {
        const first = await renderOrderedTree();
        const alpha = await screen.findByText("Alpha");
        expect(first).not.toAppearBefore(alpha);
        expect(alpha).not.toAppearAfter(first);
        expect(first).not.toAppearBefore(new Gtk.Label({ label: "Detached" }));
        expect(first).not.toAppearAfter(new Gtk.Label({ label: "Detached" }));
    });
});

describe("containment matchers", () => {
    it("count matches by role, text, label text, placeholder text and display value", async () => {
        const form = await renderForm();
        expect(form).toContainAnyByRole(Gtk.AccessibleRole.BUTTON);
        expect(form).not.toContainOneByRole(Gtk.AccessibleRole.BUTTON);
        expect(form).toContainOneByRole(Gtk.AccessibleRole.BUTTON, { name: "Submit" });
        expect(form).not.toContainAnyByRole(Gtk.AccessibleRole.SLIDER);
        expect(form).toContainOneByText("Sign in");
        expect(form).not.toContainAnyByText("Sign out");
        expect(form).toContainOneByLabelText("Email address");
        expect(form).not.toContainAnyByLabelText("Postal address");
        expect(form).toContainOneByPlaceholderText("Email");
        expect(form).not.toContainAnyByPlaceholderText("Password");
        expect(form).toContainOneByDisplayValue("ada@example.com");
        expect(form).not.toContainAnyByDisplayValue("grace@example.com");
    });
});
