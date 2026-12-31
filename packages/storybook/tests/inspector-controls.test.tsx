import type { ComponentProps, ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { Storybook, StoryCatalog } from "@gtkx/storybook/explorer";
import { render, screen, userEvent, waitFor, within } from "@gtkx/testing";
import { describe, expect, it } from "vitest";
import { ControlFixture, controlMeta, controlStories, replaceControl, showInspector } from "./fixtures/inspector.js";

const RecoverableControlFixture = (args: ComponentProps<typeof ControlFixture>): ReactNode => {
    if (args.enabled) {
        throw new Error("Unsupported enabled state");
    }

    return <ControlFixture {...args} />;
};

describe("native story controls", () => {
    it("edits boolean, text, numeric, and choice arguments without remounting the component", async () => {
        await showInspector(controlStories);
        await userEvent.click(screen.getByText("Increment local state"));
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        await replaceControl("text", "Updated");
        await replaceControl("quantity", "7");
        await userEvent.selectOptions(screen.getByName("storybook-control-choice"), 3);
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^true$/);
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Updated$/);
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^7$/);
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^"red"$/);
        expect(screen.getByName("inspector-clicks")).toHaveTextContent(/^1$/);
    });

    it("recovers a failed render when controls repair the arguments", async () => {
        const catalog = new StoryCatalog();

        await catalog.load([
            {
                id: "inspector.stories.tsx",
                title: "Inspector",
                load: () =>
                    Promise.resolve({
                        default: { ...controlMeta, component: RecoverableControlFixture },
                        Default: {},
                    }),
            },
        ]);

        await render(<Storybook catalog={catalog} />, { container: rootElement });
        await userEvent.click(screen.getByText("Increment local state"));
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        expect(await screen.findByName("storybook-preview-error")).toBeVisible();
        await replaceControl("text", "Repaired");
        expect(screen.getByName("storybook-preview-error")).toBeVisible();
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^false$/);
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Repaired$/);
        expect(screen.getByName("inspector-clicks")).toHaveTextContent(/^0$/);
        await userEvent.click(screen.getByText("Increment local state"));
        expect(screen.getByName("inspector-clicks")).toHaveTextContent(/^1$/);
    });

    it("resets composed defaults and component state and isolates arguments when switching", async () => {
        await showInspector(controlStories);
        await replaceControl("text", "Edited");
        await userEvent.click(screen.getByText("Increment local state"));
        await userEvent.click(screen.getByText("Reset story"));
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Initial$/);
        expect(screen.getByName("inspector-clicks")).toHaveTextContent(/^0$/);
        await replaceControl("text", "Edited again");
        await userEvent.click(screen.getByName("storybook-story-inspector--alternate"));
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Alternate$/);
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^true$/);
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^8$/);
        await userEvent.click(screen.getByName("storybook-story-inspector--default"));
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Initial$/);
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^2$/);
    });

    it("leaves absent arguments unset until controls are edited and restores absence on reset", async () => {
        await showInspector({ default: { ...controlMeta, args: {} }, Default: {} });

        for (const argument of ["text", "enabled", "quantity", "choice"]) {
            expect(screen.getByName(`inspector-${argument}`)).toHaveTextContent(/^unset$/);
        }

        expect(screen.getByName("storybook-control-choice")).toHaveDisplayValue("Choose option...");
        await replaceControl("text", "Defined");
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^false$/);
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        await userEvent.click(screen.getByName("storybook-control-quantity"));
        await replaceControl("quantity", "5");
        await userEvent.selectOptions(screen.getByName("storybook-control-choice"), 2);
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Defined$/);
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^true$/);
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^5$/);
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^"blue"$/);
        await userEvent.selectOptions(screen.getByName("storybook-control-choice"), 0);
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^unset$/);
        expect(screen.getByName("storybook-control-choice")).toHaveDisplayValue("Choose option...");
        await userEvent.selectOptions(screen.getByName("storybook-control-choice"), 2);
        await userEvent.click(screen.getByText("Reset story"));

        for (const argument of ["text", "enabled", "quantity", "choice"]) {
            expect(screen.getByName(`inspector-${argument}`)).toHaveTextContent(/^unset$/);
        }
    });

    it("shows a boolean, a number and a color that the story leaves unset as unset until they are set", async () => {
        await showInspector({
            default: {
                ...controlMeta,
                args: {},
                argTypes: {
                    enabled: { control: "boolean" },
                    quantity: { control: { type: "range", min: 5, max: 10 } },
                    choice: { control: "color" },
                },
            },
            Default: {},
        });

        expect(screen.queryByRole(Gtk.AccessibleRole.SWITCH)).toBeNull();
        expect(screen.queryByRole(Gtk.AccessibleRole.SPIN_BUTTON)).toBeNull();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Set boolean" }));
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^false$/);
        expect(screen.getByName("storybook-control-enabled")).toHaveFocus();
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^true$/);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Set number" }));
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^5$/);
        expect(screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON)).toHaveFocus();
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Set color" }));
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^"#000000"$/);
        expect(screen.getByName("storybook-control-choice")).toHaveFocus();
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        expect(screen.getByName("storybook-control-enabled")).toHaveFocus();
        await userEvent.click(screen.getByText("Reset story"));
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^unset$/);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Set boolean" })).toBeVisible();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Set number" })).toBeVisible();
    });

    it.each([
        { control: { disable: true } },
        { control: false },
        { control: { type: "text", disable: true } },
    ] as const)("keeps the row of an argument with $control but shows no control for it", async ({ control }) => {
        await showInspector({
            default: { ...controlMeta, argTypes: { ...controlMeta.argTypes, text: { control } } },
            Default: {},
        });

        expect(screen.queryByName("storybook-control-text")).toBeNull();
        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "text" })).toBeDisabled();
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Initial$/);
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^true$/);
    });

    it.each([
        { form: "table.disable", annotation: { control: "text", table: { disable: true } } },
        { form: "no control", annotation: { description: "Shown text" } },
    ] as const)("leaves an argument with $form out of the controls", async ({ annotation }) => {
        await showInspector({
            default: { ...controlMeta, argTypes: { ...controlMeta.argTypes, text: annotation } },
            Default: {},
        });

        expect(screen.queryByName("storybook-control-text")).toBeNull();
        expect(screen.queryByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "text" })).toBeNull();
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Initial$/);
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        expect(screen.getByName("inspector-enabled")).toHaveTextContent(/^true$/);
    });

    it("keeps a control editable when it sets readOnly, which Storybook 11 does not read", async () => {
        await showInspector({
            default: { ...controlMeta, argTypes: { ...controlMeta.argTypes, text: { control: { readOnly: true } } } },
            Default: {},
        });

        expect(screen.getByName("storybook-control-text")).toBeEnabled();
        await replaceControl("text", "Edited");
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Edited$/);
    });

    it("keeps read-only story arguments visible without allowing edits", async () => {
        await showInspector({
            default: {
                ...controlMeta,
                argTypes: {
                    text: { control: "text", table: { readonly: true } },
                    enabled: { control: "boolean", table: { readonly: true } },
                    quantity: { control: "number", table: { readonly: true } },
                    choice: { control: "select", options: ["green", "blue"], table: { readonly: true } },
                },
            },
            Default: {},
        });

        for (const argument of ["text", "enabled", "quantity", "choice"]) {
            expect(screen.getByName(`storybook-control-${argument}`)).toBeDisabled();
        }

        expect(
            within(screen.getByName("storybook-control-text")).getByRole(Gtk.AccessibleRole.TEXT_BOX),
        ).toHaveDisplayValue("Initial");

        expect(screen.getByName("storybook-control-choice")).toHaveDisplayValue("green");
        await userEvent.click(screen.getByText("Increment local state"));
        expect(screen.getByName("inspector-clicks")).toHaveTextContent(/^1$/);
    });

    it.each([
        { type: "number", min: 10, max: 0 },
        { type: "number", step: 0 },
        { type: "number", min: NaN },
        { type: "number", min: 3, max: 10 },
        { type: "number", min: 0, max: 1 },
        { type: "date" },
    ])("keeps invalid numeric or unsupported control settings from changing the preview", async (control) => {
        await showInspector({
            default: { ...controlMeta, argTypes: { quantity: { control } } },
            Default: {},
        });

        expect(screen.queryByName("storybook-control-quantity")).toBeNull();
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^2$/);
        await userEvent.click(screen.getByText("Increment local state"));
        expect(screen.getByName("inspector-clicks")).toHaveTextContent(/^1$/);
    });

    it("rejects unsupported option values while leaving the selected story interactive", async () => {
        await showInspector({
            default: {
                ...controlMeta,
                argTypes: { choice: { control: "select", options: [{ nested: "value" }] } },
            },
            Default: {},
        });

        expect(screen.queryByName("storybook-control-choice")).toBeNull();
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^"green"$/);
        await userEvent.click(screen.getByText("Increment local state"));
        expect(screen.getByName("inspector-clicks")).toHaveTextContent(/^1$/);
    });

    it.each([NaN, Infinity, "invalid"])(
        "keeps unsupported numeric arguments out of editable number controls",
        async (quantity) => {
            await showInspector({
                default: { ...controlMeta, args: { quantity }, argTypes: { quantity: { control: "number" } } },
                Default: {},
            });

            expect(screen.queryByName("storybook-control-quantity")).toBeNull();
            await userEvent.click(screen.getByText("Increment local state"));
            expect(screen.getByName("inspector-clicks")).toHaveTextContent(/^1$/);
        },
    );

    it("keeps numeric edits finite and within declared bounds", async () => {
        await showInspector(controlStories);
        await replaceControl("quantity", "999");
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^10$/);
        await replaceControl("quantity", "not a number");
        await replaceControl("quantity", "4");
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^4$/);
        await userEvent.click(screen.getByText("Reset story"));
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^2$/);
    });

    it("preserves primitive option types when selecting booleans and numbers", async () => {
        await showInspector({
            default: {
                title: "Inspector",
                component: ControlFixture,
                args: { choice: null },
                argTypes: { choice: { control: "select", options: [null, true, 42] } },
            },
            Default: {},
        });

        await userEvent.selectOptions(screen.getByName("storybook-control-choice"), 2);
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^true$/);
        await userEvent.selectOptions(screen.getByName("storybook-control-choice"), 3);
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^42$/);
    });

    it("passes the color picked in the color dialog as a CSS color", async () => {
        await showInspector({
            default: { ...controlMeta, args: { choice: "#3584e4" }, argTypes: { choice: { control: "color" } } },
            Default: {},
        });

        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^"#3584e4"$/);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "choice" }));
        const dialog = await screen.findByRole(Gtk.AccessibleRole.DIALOG);
        await userEvent.click(within(dialog).getByRole(Gtk.AccessibleRole.RADIO, { name: "Red" }));
        await userEvent.click(within(dialog).getByRole(Gtk.AccessibleRole.BUTTON, { name: "Select" }));
        await waitFor(() => expect(screen.getByName("inspector-choice")).toHaveTextContent(/^"rgb\(224,27,36\)"$/));
        await userEvent.click(screen.getByText("Reset story"));
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^"#3584e4"$/);
    });

    it.each(["not a color", 7])(
        "keeps %s, which is not a CSS color, out of an editable color control",
        async (choice) => {
            await showInspector({
                default: { ...controlMeta, args: { choice }, argTypes: { choice: { control: "color" } } },
                Default: {},
            });

            expect(screen.queryByName("storybook-control-choice")).toBeNull();
            expect(screen.getByName("inspector-choice")).toHaveTextContent(JSON.stringify(choice));
        },
    );

    it("leaves an object unset until the text is valid JSON", async () => {
        await showInspector({
            default: { ...controlMeta, args: {}, argTypes: { choice: { control: "object" } } },
            Default: {},
        });

        const text = within(screen.getByName("storybook-control-choice")).getByRole(Gtk.AccessibleRole.TEXT_BOX);
        expect(text).toHaveDisplayValue("");
        expect(text).toBeValid();
        await userEvent.type(text, "[1");
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^unset$/);
        expect(text).toBeInvalid();
        await userEvent.type(text, "]");
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^\[1\]$/);
        expect(text).toBeValid();
    });

    it("keeps an object that JSON cannot represent out of an editable control", async () => {
        const circular: { self?: object } = {};
        circular.self = circular;

        await showInspector({
            default: {
                title: "Circular",
                args: { settings: circular },
                argTypes: { settings: { control: "object" } },
                render: ({ settings }: { settings: object }) => (
                    <GtkLabel name="inspector-circular">{String(settings === circular)}</GtkLabel>
                ),
            },
            Default: {},
        });

        expect(screen.queryByName("storybook-control-settings")).toBeNull();
        expect(screen.getByName("inspector-circular")).toHaveTextContent(/^true$/);
    });

    it("passes the JSON typed for an object and keeps the last value while it is not valid", async () => {
        await showInspector({
            default: { ...controlMeta, args: { choice: [0, 100] }, argTypes: { choice: { control: "object" } } },
            Default: {},
        });

        const row = screen.getByName("storybook-control-choice");
        const text = within(row).getByRole(Gtk.AccessibleRole.TEXT_BOX);
        expect(text).toHaveDisplayValue("[0,100]");
        await replaceControl("choice", '{{ "low": 5 }');
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^\{"low":5\}$/);
        expect(text).toHaveDisplayValue('{ "low": 5 }');
        expect(text).toBeValid();
        await replaceControl("choice", "[1, 2");
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^\{"low":5\}$/);
        expect(text).toBeInvalid();
        await userEvent.click(screen.getByText("Reset story"));
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^\[0,100\]$/);

        expect(
            within(screen.getByName("storybook-control-choice")).getByRole(Gtk.AccessibleRole.TEXT_BOX),
        ).toHaveDisplayValue("[0,100]");
    });

    it("renders the mapped value of an option with an argTypes mapping", async () => {
        await showInspector({
            default: {
                ...controlMeta,
                args: { choice: "accent" },
                argTypes: {
                    choice: {
                        control: "select",
                        options: ["accent", "warning"],
                        mapping: { accent: { tone: "blue" }, warning: { tone: "yellow" } },
                    },
                },
            },
            Default: {},
        });

        expect(screen.getByName("storybook-control-choice")).toHaveDisplayValue("accent");
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^\{"tone":"blue"\}$/);
        await userEvent.selectOptions(screen.getByName("storybook-control-choice"), 2);
        expect(screen.getByName("inspector-choice")).toHaveTextContent(/^\{"tone":"yellow"\}$/);
    });

    it("passes arguments without an argTypes mapping through unchanged", async () => {
        const settings = Object.create(null) as Record<string, string>;
        settings.tone = "plain";

        await showInspector({
            default: {
                title: "Unmapped",
                args: { settings, tags: ["accent"] },
                argTypes: { tags: { mapping: { accent: "Mapped accent" } } },
                render: ({ settings: values, tags }: { settings: Record<string, string>; tags: string[] }) => (
                    <GtkLabel name="inspector-unmapped">{`${values.tone ?? "unset"} ${tags.join(",")}`}</GtkLabel>
                ),
            },
            Default: {},
        });

        expect(screen.getByName("inspector-unmapped")).toHaveTextContent(/^plain Mapped accent$/);
    });

    it("preserves fractional values and step increments in range controls", async () => {
        await showInspector({
            default: {
                ...controlMeta,
                args: { quantity: 0.25 },
                argTypes: { quantity: { control: { type: "range", min: -1, max: 1, step: 0.25 } } },
            },
            Default: {},
        });

        const spin = within(screen.getByName("storybook-control-quantity")).getByRole(Gtk.AccessibleRole.SPIN_BUTTON);
        expect(spin).toHaveDisplayValue("0.25");
        await userEvent.keyboard(spin, "{ArrowUp}");
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^0.5$/);
        await replaceControl("quantity", "-0.75");
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^-0.75$/);
    });

    it("shows conditional controls and arguments only while their arg or global condition holds", async () => {
        await showInspector({
            default: {
                ...controlMeta,
                argTypes: {
                    ...controlMeta.argTypes,
                    text: { control: "text", if: { arg: "enabled" } },
                    quantity: { control: "number", if: { global: "density", eq: "compact" } },
                },
            },
            Default: {},
            Compact: { globals: { density: "compact" } },
        });

        expect(screen.queryByName("storybook-control-text")).toBeNull();
        expect(screen.queryByName("storybook-control-quantity")).toBeNull();
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^unset$/);
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^unset$/);
        await userEvent.click(screen.getByName("storybook-control-enabled"));
        expect(screen.getByName("storybook-control-text")).toBeVisible();
        expect(screen.getByName("inspector-text")).toHaveTextContent(/^Initial$/);
        await userEvent.click(screen.getByName("storybook-story-inspector--compact"));
        expect(screen.getByName("storybook-control-quantity")).toBeVisible();
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^2$/);
    });

    it("shows and keeps fractional arguments in number controls without a fractional step", async () => {
        await showInspector({
            default: { ...controlMeta, args: { quantity: 0.25 }, argTypes: { quantity: { control: "number" } } },
            Default: {},
        });

        const control = within(screen.getByName("storybook-control-quantity")).getByRole(
            Gtk.AccessibleRole.SPIN_BUTTON,
        );

        expect(control).toHaveDisplayValue("0.25");
        await userEvent.keyboard(control, "{Enter}");
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^0.25$/);
        await replaceControl("quantity", "1.5");
        expect(screen.getByName("inspector-quantity")).toHaveTextContent(/^1.5$/);
        expect(control).toHaveDisplayValue("1.5");
    });
});
