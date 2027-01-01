import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import {
    AdwDialog,
    AdwEntryRow,
    AdwExpanderRow,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwSpinRow,
    AdwWindow,
} from "@gtkx/jsx/adw";
import { GMenu, GSimpleAction } from "@gtkx/jsx/gio";
import {
    GtkAdjustment,
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkColorDialogButton,
    GtkDropDown,
    GtkEditableLabel,
    GtkEntry,
    GtkExpander,
    GtkFontDialogButton,
    GtkFrame,
    GtkImage,
    GtkLabel,
    GtkLevelBar,
    GtkMenuButton,
    GtkPasswordEntry,
    GtkPopover,
    GtkProgressBar,
    GtkScale,
    GtkScaleButton,
    GtkSearchEntry,
    GtkSpinButton,
    GtkStringList,
    GtkSwitch,
    GtkTextBuffer,
    GtkTextView,
    GtkToggleButton,
    GtkTreeExpander,
    type GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import { createElementComponent, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import {
    cleanup,
    computeAccessibleDescription,
    computeAccessibleName,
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
    getByName,
    getByPlaceholderText,
    getByText,
    getDefaultNormalizer,
    getSuggestedQuery,
    isInaccessible,
    prettyRoles,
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
import { useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { renderWithTargetIn, TARGET_PLACES, VBox } from "./widget-fixtures.js";

type LabelledRefs = {
    first: Gtk.Entry | null;
    second: Gtk.Entry | null;
    labelled: Gtk.Entry | null;
    label: Gtk.Label | null;
};

type LabelledByProps = {
    labelled: (targets: Gtk.Widget[] | undefined) => ReactNode;
    labeller: (ref: (target: Gtk.Widget | null) => void) => ReactNode;
};

const DOTS = /^(.)\1{6}$/u;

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

const LabelledBy = ({ labelled, labeller }: LabelledByProps): ReactNode => {
    const [target, setTarget] = useState<Gtk.Widget | null>(null);

    return (
        <VBox>
            {labelled(target ? [target] : undefined)}
            {labeller(setTarget)}
        </VBox>
    );
};

const EmptyLabelledContent = ({
    children,
}: {
    children: (labels: Gtk.Widget[] | undefined) => ReactNode;
}): ReactNode => {
    const [label, setLabel] = useState<Gtk.Widget | null>(null);
    const [content, setContent] = useState<Gtk.Widget | null>(null);

    return (
        <VBox>
            <GtkLabel ref={setLabel} />
            <GtkBox ref={setContent} accessibleRole={Gtk.AccessibleRole.GROUP}>
                {children(label ? [label] : undefined)}
            </GtkBox>
            <GtkEntry
                name="field"
                accessibleLabel="own"
                accessibleLabelledBy={label && content ? [label, content] : undefined}
            />
        </VBox>
    );
};

const LabelledMenuItem = ({ role, label }: { role: Gtk.AccessibleRole; label: string }): ReactNode => {
    const [target, setTarget] = useState<Gtk.Widget | null>(null);

    return (
        <GtkBox accessibleRole={role} accessibleLabelledBy={target ? [target] : undefined}>
            <GtkLabel ref={setTarget} accessibleRole={Gtk.AccessibleRole.PRESENTATION} label={label} />
        </GtkBox>
    );
};

const renderMenuItemBoxes = () =>
    render(
        <VBox>
            <GtkBox accessibleRole={Gtk.AccessibleRole.MENU_ITEM_CHECKBOX}>
                <GtkLabel accessibleRole={Gtk.AccessibleRole.PRESENTATION}>Words</GtkLabel>
            </GtkBox>
            <GtkBox accessibleRole={Gtk.AccessibleRole.MENU_ITEM_RADIO}>
                <GtkLabel accessibleRole={Gtk.AccessibleRole.PRESENTATION}>By Name</GtkLabel>
            </GtkBox>
        </VBox>,
    );

const renderDropDowns = () =>
    render(
        <VBox>
            <GtkDropDown name="labelled" accessibleLabel="Color" model={<GtkStringList strings={["Red"]} />} />
            <GtkDropDown name="empty" accessibleLabel="Fruit" model={<GtkStringList strings={[]} />} />
            <GtkDropDown name="unlabelled" model={<GtkStringList strings={["Small"]} />} />
            <LabelledBy
                labelled={(targets) => (
                    <GtkDropDown
                        name="related"
                        accessibleLabel="Own"
                        accessibleLabelledBy={targets}
                        model={<GtkStringList strings={["Round"]} />}
                    />
                )}
                labeller={(ref) => <GtkLabel ref={ref} label="Shape" />}
            />
        </VBox>,
    );

const renderLabelledContainers = () =>
    render(
        <VBox>
            <GtkButton name="button" accessibleLabel="Reply, 3 replies" label="3" />
            <GtkExpander name="expander" accessibleLabel="Show details" label="Details" />
            <GtkTreeExpander name="tree-expander" accessibleLabel="Fruit, new">
                <GtkLabel label="Fruit" />
            </GtkTreeExpander>
            <GtkFrame label="Post">
                <GtkEntry name="framed" accessibleLabel="Post text" />
            </GtkFrame>
            <GtkFrame label="Post">
                <GtkEntry name="framed-alone" />
            </GtkFrame>
            <LabelledBy
                labelled={(targets) => (
                    <GtkButton name="related" accessibleLabel="Own" accessibleLabelledBy={targets} label="Round" />
                )}
                labeller={(ref) => <GtkLabel ref={ref} label="Shape" />}
            />
        </VBox>,
    );

const renderEmptyLabeller = () =>
    render(
        <LabelledBy
            labelled={(targets) => <GtkEntry accessibleLabel="Search" accessibleLabelledBy={targets} />}
            labeller={(ref) => <GtkLabel ref={ref} label="" />}
        />,
    );

const renderOpenMenuButton = async () => {
    await render(
        <GtkMenuButton
            iconName="open-menu-symbolic"
            tooltipText="Main menu"
            popover={
                <GtkPopover>
                    <GtkLabel label="Inside" />
                </GtkPopover>
            }
        />,
    );

    await userEvent.click(screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON));
    await screen.findByText("Inside");
};

const renderUnspokenNames = () =>
    render(
        <VBox>
            <GtkFontDialogButton tooltipText="Pick a font" fontDesc={Pango.FontDescription.fromString("Sans 12")} />
            <AdwPreferencesPage title="Page">
                <AdwPreferencesGroup>
                    <AdwExpanderRow title="Advanced" subtitle="More options" />
                </AdwPreferencesGroup>
            </AdwPreferencesPage>
        </VBox>,
    );

const renderNestedButtons = () =>
    render(
        <VBox>
            <GtkMenuButton label="Menu" />
            <GtkMenuButton iconName="open-menu-symbolic" accessibleLabel="Main menu" />
            <GtkColorDialogButton tooltipText="Pick a color" />
            <GtkScaleButton tooltipText="Volume" />
        </VBox>,
    );

const renderContentNamedButtons = () =>
    render(
        <VBox>
            <GtkButton name="image-and-label">
                <GtkBox>
                    <GtkImage iconName="document-open-symbolic" tooltipText="Image tip" />
                    <GtkLabel label="Go" />
                </GtkBox>
            </GtkButton>
            <GtkButton name="image">
                <GtkImage iconName="user-trash-symbolic" accessibleLabel="Trash" />
            </GtkButton>
            <GtkExpander label="Expanded" expanded>
                <GtkLabel>Content</GtkLabel>
            </GtkExpander>
        </VBox>,
    );

const renderUnnamedLabellers = () =>
    render(
        <VBox>
            <LabelledBy
                labelled={(targets) => <GtkEntry name="by-entry" accessibleLabelledBy={targets} />}
                labeller={(ref) => <GtkEntry ref={ref} text="Typed" />}
            />
            <LabelledBy
                labelled={(targets) => <GtkButton name="by-scale" accessibleLabelledBy={targets} />}
                labeller={(ref) => (
                    <GtkScale ref={ref} adjustment={<GtkAdjustment value={40} lower={0} upper={100} />} />
                )}
            />
            <LabelledBy
                labelled={(targets) => <GtkButton name="by-box" accessibleLabelledBy={targets} />}
                labeller={(ref) => (
                    <GtkBox ref={ref}>
                        <GtkImage iconName="dialog-information-symbolic" tooltipText="Box image tip" />
                    </GtkBox>
                )}
            />
        </VBox>,
    );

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

const renderPresentationalBox = (role: Gtk.AccessibleRole) =>
    render(
        <GtkBox accessibleRole={role}>
            <GtkButton name="save" label="Save" />
        </GtkBox>,
    );

class RatingBase extends Gtk.Widget implements Gtk.AccessibleRangeImpl {
    vfuncSetCurrentValue(): boolean {
        return false;
    }
}

const Rating = registerClass(RatingBase, { typeName: "TestingRating", implements: [Gtk.AccessibleRange] });
const RatingElement = createElementComponent<GtkWidgetProps>("TestingRating", Rating);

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

    it("takes a missing name or description as an empty one", async () => {
        const { container } = await render(
            <VBox>
                <GtkSearchEntry name="named" accessibleLabel="Search notes" accessibleDescription="Titles only" />
                <GtkSearchEntry name="unnamed" />
            </VBox>,
        );

        const unnamed = getByName(container, "unnamed");
        const role = Gtk.AccessibleRole.SEARCH_BOX;
        expect(queryByRole(container, role, { name: "" })).toBe(unnamed);
        expect(queryByRole(container, role, { name: /^$/ })).toBe(unnamed);
        expect(queryByRole(container, role, { name: (name) => name === "" })).toBe(unnamed);
        expect(queryByRole(container, role, { description: "" })).toBe(unnamed);
        expect(queryByRole(container, role, { name: "", description: "Titles only" })).toBeNull();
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

        expect(await findByRole(container, Gtk.AccessibleRole.BUTTON, { expanded: true })).toHaveTextContent(
            "Expanded",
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

    it("matches the numbers of a widget only when assistive technologies can read them", async () => {
        const rating = {
            accessibleRole: Gtk.AccessibleRole.SLIDER,
            accessibleValueMin: 0,
            accessibleValueMax: 5,
            accessibleValueNow: 4,
            accessibleValueText: "4 stars",
        };

        const { container } = await render(
            <VBox>
                <GtkBox {...rating} name="box" />
                <RatingElement {...rating} name="range" />
            </VBox>,
        );

        const range = getByName(container, "range");

        for (const value of [{ now: 4 }, { min: 0 }, { max: 5 }]) {
            expect(queryAllByRole(container, Gtk.AccessibleRole.SLIDER, { value })).toEqual([range]);
        }

        expect(queryAllByRole(container, Gtk.AccessibleRole.SLIDER, { value: { text: "4 stars" } })).toHaveLength(2);
        expect(range).toHaveValue(4);

        expect(() => {
            expect(getByName(container, "box")).toHaveValue(4);
        }).toThrow();
    });

    it("names a button with a label as GTK does, and other widgets by their accessibleLabel", async () => {
        const { container } = await render(
            <VBox>
                <GtkButton accessibleLabel="Submit form" label="OK" />
                <GtkButton accessibleLabel="Close dialog" iconName="window-close-symbolic" />
                <GtkBox accessibleLabel="A group" accessibleRole={Gtk.AccessibleRole.GROUP} />
                <GtkLabel>visible</GtkLabel>
            </VBox>,
        );

        const name = future.v3UseGlitter ? "Submit form" : "OK";
        expect(await findByRole(container, Gtk.AccessibleRole.BUTTON, { name })).toHaveTextContent("OK");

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

        const button = await findByRole(container, Gtk.AccessibleRole.SPIN_BUTTON, { name: "Amount", hidden: true });
        expect(button).toHaveAccessibleName("Amount");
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
                screen.getByRole(Gtk.AccessibleRole.SPIN_BUTTON, { name: `Row ${String(count - 1)}`, hidden: true }),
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

    it("names check and radio menu items from the presentation labels they are labelled by, as GTK's model buttons are", async () => {
        await render(
            <VBox>
                <LabelledMenuItem role={Gtk.AccessibleRole.MENU_ITEM_CHECKBOX} label="Words" />
                <LabelledMenuItem role={Gtk.AccessibleRole.MENU_ITEM_RADIO} label="By Name" />
            </VBox>,
        );

        expect(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM_CHECKBOX, { name: "Words" })).toBeDefined();
        expect(await screen.findByRole(Gtk.AccessibleRole.MENU_ITEM_RADIO, { name: "By Name" })).toBeDefined();
    });

    it("names a widget from the name GTK gives an unnamed widget labelling it", async () => {
        await render(
            <LabelledBy
                labelled={(targets) => <GtkEntry name="outer" accessibleLabelledBy={targets} />}
                labeller={(ref) => (
                    <LabelledBy
                        labelled={(targets) => <GtkEntry ref={ref} accessibleLabelledBy={targets} />}
                        labeller={(innerRef) => <GtkLabel ref={innerRef} label="Deep" />}
                    />
                )}
            />,
        );

        expect(screen.getByName("outer")).toHaveAccessibleName("Deep");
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

    it("mentions the hidden option in the error when the tree has hidden widgets", async () => {
        await render(
            <GtkBox accessibleHidden>
                <GtkButton label="Save" />
            </GtkBox>,
        );

        expect(() => screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" })).toThrow("hidden: true");
    });

    it("includes the class of the as option in the error", async () => {
        await render(<GtkButton label="Save" />);

        expect(() => screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save", as: Gtk.ToggleButton })).toThrow(
            "ToggleButton",
        );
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

describe.skipIf(future.v3UseGlitter)("accessible names on the system's GTK", () => {
    it("names a drop-down after its item, whatever its accessibleLabel", async () => {
        await renderDropDowns();
        expect(screen.getByName("labelled")).toHaveAccessibleName("Red");
        expect(screen.getByName("unlabelled")).toHaveAccessibleName("Small");
        expect(screen.getByName("related")).toHaveAccessibleName("Shape");
    });

    it("names a menu button from the content of its open popover", async () => {
        await renderOpenMenuButton();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Inside" })).toBeInstanceOf(Gtk.MenuButton);
    });
});

describe.runIf(future.v3UseGlitter)("accessible names on Glitter", () => {
    it("names a drop-down by its accessibleLabel, unless the app relates a label to it", async () => {
        await renderDropDowns();
        expect(screen.getByRole(Gtk.AccessibleRole.COMBO_BOX, { name: "Color" })).toBe(screen.getByName("labelled"));
        expect(screen.queryByRole(Gtk.AccessibleRole.COMBO_BOX, { name: "Red" })).toBeNull();
        expect(screen.getByName("empty")).toHaveAccessibleName("Fruit");
        expect(screen.getByName("unlabelled")).toHaveAccessibleName("Small");
        expect(screen.getByName("related")).toHaveAccessibleName("Shape");
    });

    it("names a button, an expander, a tree expander and the child of a frame by their accessibleLabel", async () => {
        await renderLabelledContainers();
        expect(screen.getByName("button")).toHaveAccessibleName("Reply, 3 replies");
        expect(screen.getByName("expander")).toHaveAccessibleName("Show details");
        expect(screen.getByName("tree-expander")).toHaveAccessibleName("Fruit, new");
        expect(screen.getByName("framed")).toHaveAccessibleName("Post text");
        expect(screen.getByName("framed-alone")).toHaveAccessibleName("Post");
        expect(screen.getByName("related")).toHaveAccessibleName("Shape");
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Reply, 3 replies" })).toBeInstanceOf(Gtk.Button);
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "3" })).toBeNull();
    });

    it("names a widget by its accessibleLabel when the label it is labelled by is empty", async () => {
        await renderEmptyLabeller();
        expect(screen.getByRole(Gtk.AccessibleRole.TEXT_BOX)).toHaveAccessibleName("Search");
    });

    it("leaves the content of an open popover out of the name of its menu button", async () => {
        await renderOpenMenuButton();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main menu" })).toBeInstanceOf(Gtk.MenuButton);
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Inside" })).toBeNull();
    });
});

describe.skipIf(future.v3SpokenNames)("accessible names without future.v3SpokenNames", () => {
    it("names widgets from a font, a label property, a title and an outer row that screen readers never speak", async () => {
        await renderUnspokenNames();
        const font = screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "Pick a font" });
        expect(within(font).getByRole(Gtk.AccessibleRole.BUTTON)).toHaveAccessibleName(/^Sans .*12$/);
        expect(screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "Page" })).toBeInstanceOf(Adw.PreferencesPage);
        expect(screen.getAllByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Advanced" })).toHaveLength(2);
    });

    it("names a drop-down without an item by its accessibleLabel", async () => {
        await renderDropDowns();
        expect(screen.getByName("empty")).toHaveAccessibleName("Fruit");
    });

    it("names check and radio menu items from their presentation labels", async () => {
        await renderMenuItemBoxes();
        expect(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM_CHECKBOX)).toHaveAccessibleName("Words");
        expect(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM_RADIO)).toHaveAccessibleName("By Name");
    });

    it("leaves unnamed the buttons inside menu, color dialog and scale buttons", async () => {
        await renderNestedButtons();
        const menu = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Menu" });
        const mainMenu = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Main menu" });
        const color = screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "Pick a color" });
        const volume = screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "Volume" });
        expect(within(menu).getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON)).not.toHaveAccessibleName();
        expect(within(mainMenu).getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON)).not.toHaveAccessibleName();
        expect(within(color).getByRole(Gtk.AccessibleRole.BUTTON)).not.toHaveAccessibleName();
        expect(within(volume).getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON)).not.toHaveAccessibleName();
    });

    it("leaves unnamed the widgets labelled by an entry's text, a scale's value or an image's tooltip", async () => {
        await renderUnnamedLabellers();
        expect(screen.getByName("by-entry")).not.toHaveAccessibleName();
        expect(screen.getByName("by-scale")).not.toHaveAccessibleName();
        expect(screen.getByName("by-box")).not.toHaveAccessibleName();
        expect(screen.queryByLabelText("Typed")).toBeNull();
    });

    it("names a button or an expander from the labels inside it alone", async () => {
        await renderContentNamedButtons();
        expect(screen.getByName("image-and-label")).toHaveAccessibleName("Go");
        expect(screen.getByName("image")).not.toHaveAccessibleName();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Expanded" })).toBeInstanceOf(Gtk.Expander);
    });
});

const PRESENTATIONAL_ROLES = [Gtk.AccessibleRole.PRESENTATION, Gtk.AccessibleRole.NONE];

describe.skipIf(future.v3SpokenNames)("presentational containers without future.v3SpokenNames", () => {
    it.each(PRESENTATIONAL_ROLES)("has role queries find what a container with role %s holds", async (role) => {
        await renderPresentationalBox(role);
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" })).toBe(screen.getByName("save"));
        expect(isInaccessible(screen.getByName("save"))).toBe(false);
    });
});

describe.runIf(future.v3SpokenNames)("presentational containers under future.v3SpokenNames", () => {
    it.each(PRESENTATIONAL_ROLES)("has role queries skip what a container with role %s holds", async (role) => {
        await renderPresentationalBox(role);
        const button = screen.getByName("save");
        expect(screen.queryByRole(Gtk.AccessibleRole.BUTTON, { name: "Save" })).toBeNull();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Save", hidden: true })).toBe(button);
        expect(isInaccessible(button)).toBe(true);
    });
});

describe("text that a password field gives to another widget", () => {
    it("is the dots of the field in an accessible description", async () => {
        await render(
            <LabelledBy
                labelled={(targets) => <GtkButton name="copy" label="Copy" accessibleDescribedBy={targets} />}
                labeller={(ref) => <GtkEntry ref={ref} text="hunter2" visibility={false} />}
            />,
        );

        expect(screen.getByName("copy")).toHaveAccessibleDescription(DOTS);
    });

    it.runIf(future.v3SpokenNames)("is the dots of the field in an accessible name", async () => {
        await render(
            <VBox>
                <GtkBox name="cell" accessibleRole={Gtk.AccessibleRole.GRID_CELL}>
                    <GtkPasswordEntry text="hunter2" />
                </GtkBox>
                <LabelledBy
                    labelled={(targets) => <GtkButton name="copy" accessibleLabelledBy={targets} />}
                    labeller={(ref) => <GtkEntry ref={ref} text="hunter2" visibility={false} />}
                />
            </VBox>,
        );

        expect(screen.getByName("cell")).toHaveAccessibleName(DOTS);
        expect(screen.getByName("copy")).toHaveAccessibleName(DOTS);
    });

    it("is the text in an accessible description while the field shows it", async () => {
        await render(
            <LabelledBy
                labelled={(targets) => <GtkButton name="copy" label="Copy" accessibleDescribedBy={targets} />}
                labeller={(ref) => <GtkPasswordEntry ref={ref} text="hunter2" showPeekIcon />}
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Show Text" }));
        expect(screen.getByName("copy")).toHaveAccessibleDescription("hunter2");
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Hide Text" }));
        expect(screen.getByName("copy")).toHaveAccessibleDescription(DOTS);
    });

    it.runIf(future.v3SpokenNames)("is the text in an accessible name while the field shows it", async () => {
        await render(
            <LabelledBy
                labelled={(targets) => <GtkButton name="copy" accessibleLabelledBy={targets} />}
                labeller={(ref) => (
                    <GtkBox name="cell" accessibleRole={Gtk.AccessibleRole.GRID_CELL}>
                        <GtkPasswordEntry ref={ref} text="hunter2" showPeekIcon />
                    </GtkBox>
                )}
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Show Text" }));
        expect(screen.getByName("cell")).toHaveAccessibleName("hunter2");
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "hunter2" })).toBe(screen.getByName("copy"));
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Hide Text" }));
        expect(screen.getByName("cell")).toHaveAccessibleName(DOTS);
        expect(screen.getByName("copy")).toHaveAccessibleName(DOTS);
    });

    it("is nothing when the field has no character to show for it", async () => {
        await render(
            <LabelledBy
                labelled={(targets) => (
                    <VBox>
                        <GtkButton name="named" accessibleLabelledBy={targets} />
                        <GtkButton name="described" label="Copy" accessibleDescribedBy={targets} />
                    </VBox>
                )}
                labeller={(ref) => <GtkEntry ref={ref} text="hunter2" visibility={false} invisibleChar={0} />}
            />,
        );

        expect(computeAccessibleName(screen.getByName("named"))).toBe("");
        expect(computeAccessibleDescription(screen.getByName("described"))).toBe("");
    });
});

describe.runIf(future.v3SpokenNames)("messages about widgets that take the text a password field shows", () => {
    it.each<[string, () => unknown]>([
        ["a failed name query", () => screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Paste" })],
        [
            "toHaveAccessibleName",
            () => {
                expect(screen.getByName("copy")).toHaveAccessibleName("Paste");
            },
        ],
        [
            "toHaveAccessibleName without an argument",
            () => {
                expect(screen.getByName("copy")).not.toHaveAccessibleName();
            },
        ],
        [
            "toHaveAccessibleDescription",
            () => {
                expect(screen.getByName("note")).toHaveAccessibleDescription("Paste");
            },
        ],
        ["a pointer helper", () => userEvent.click(screen.getByName("copy"))],
    ])("keep the dots in %s", async (_source, fail) => {
        await render(
            <LabelledBy
                labelled={(targets) => (
                    <VBox>
                        <GtkButton name="copy" canTarget={false} accessibleLabelledBy={targets} />
                        <GtkButton name="note" label="Note" accessibleDescribedBy={targets} />
                    </VBox>
                )}
                labeller={(ref) => <GtkPasswordEntry ref={ref} text="hunter2" showPeekIcon />}
            />,
        );

        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.IMG, { name: "Show Text" }));
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "hunter2" })).toBe(screen.getByName("copy"));
        const error: unknown = await Promise.try(fail).catch((reason: unknown) => reason);
        expect(String(error)).toMatch(/(\S)\1{6}/u);
        expect(String(error)).not.toContain("hunter2");
    });
});

describe.runIf(future.v3SpokenNames)("accessible names under future.v3SpokenNames", () => {
    it("leaves a cell that holds a text view without a name", async () => {
        await render(
            <GtkBox name="cell" accessibleRole={Gtk.AccessibleRole.GRID_CELL}>
                <GtkTextView buffer={<GtkTextBuffer text="Dear Ada" />} />
            </GtkBox>,
        );

        expect(computeAccessibleName(screen.getByName("cell"))).toBe("");
    });

    it("leaves a font button's font, a page title and an outer row naming nothing", async () => {
        await renderUnspokenNames();
        const font = screen.getByRole(Gtk.AccessibleRole.GROUP, { name: "Pick a font" });
        expect(within(font).getByRole(Gtk.AccessibleRole.BUTTON)).toHaveAccessibleName("Pick a font");
        expect(screen.queryByRole(Gtk.AccessibleRole.GROUP, { name: "Page" })).toBeNull();

        expect(screen.getByRole(Gtk.AccessibleRole.LIST_ITEM, { name: "Advanced" })).not.toBeInstanceOf(
            Adw.ExpanderRow,
        );
    });

    it("names a widget from every target that is labelled by one empty label, on Glitter alone", async () => {
        await render(
            <EmptyLabelledContent>
                {(labels) => (
                    <>
                        <GtkEntry accessibleLabel="one" accessibleLabelledBy={labels} />
                        <GtkEntry accessibleLabel="two" accessibleLabelledBy={labels} />
                    </>
                )}
            </EmptyLabelledContent>,
        );

        expect(screen.getByName("field")).toHaveAccessibleName(future.v3UseGlitter ? "one two" : "");
    });

    it("names a widget from the value of a spin button that its empty label also labels, on Glitter alone", async () => {
        await render(
            <EmptyLabelledContent>
                {(labels) => <GtkSpinButton accessibleLabelledBy={labels} adjustment={<GtkAdjustment upper={10} />} />}
            </EmptyLabelledContent>,
        );

        expect(screen.getByName("field")).toHaveAccessibleName(future.v3UseGlitter ? "0" : "");
    });

    it.skipIf(future.v3UseGlitter)("leaves a drop-down without an item unnamed by its accessibleLabel", async () => {
        await renderDropDowns();
        expect(screen.getByName("empty")).not.toHaveAccessibleName();
    });

    it("names the button inside a drop-down as the drop-down", async () => {
        await renderDropDowns();

        expect(within(screen.getByName("labelled")).getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON)).toHaveAccessibleName(
            future.v3UseGlitter ? "Color" : "Red",
        );
    });

    it("leaves check and radio menu items unnamed by their presentation labels", async () => {
        await renderMenuItemBoxes();
        expect(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM_CHECKBOX)).not.toHaveAccessibleName();
        expect(screen.getByRole(Gtk.AccessibleRole.MENU_ITEM_RADIO)).not.toHaveAccessibleName();
    });

    it("names the buttons inside menu, color dialog and scale buttons as the outer widget", async () => {
        await renderNestedButtons();
        expect(screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Menu" })).toBeInstanceOf(Gtk.ToggleButton);
        expect(screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Main menu" })).toBeDefined();
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Pick a color" })).toBeInstanceOf(Gtk.Button);
        expect(screen.getByRole(Gtk.AccessibleRole.TOGGLE_BUTTON, { name: "Volume" })).toBeDefined();
    });

    it("names widgets from an entry's text, a scale's value or an image's tooltip labelling them", async () => {
        await renderUnnamedLabellers();
        expect(screen.getByName("by-entry")).toHaveAccessibleName("Typed");
        expect(screen.getByName("by-scale")).toHaveAccessibleName("40");
        expect(screen.getByName("by-box")).toHaveAccessibleName("Box image tip");
        expect(screen.getByLabelText("Typed")).toBe(screen.getByName("by-entry"));
    });

    it("names a button from all of its content, and an expander too without Glitter", async () => {
        const name = future.v3UseGlitter ? "Expanded" : "Expanded Content";
        const { container } = await renderContentNamedButtons();
        expect(screen.getByName("image-and-label")).toHaveAccessibleName("Image tip Go");
        expect(screen.getByName("image")).toHaveAccessibleName("Trash");
        const expander = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name });
        expect(expander).toBeInstanceOf(Gtk.Expander);

        expect(getSuggestedQuery(expander)?.toString()).toBe(
            `getByRole(Gtk.AccessibleRole.BUTTON, { name: "${name}" })`,
        );

        expect(prettyRoles(container)).toContain(`Name "${name}"`);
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

    it("matches a widget that has a text field inside it once", async () => {
        const { container } = await render(
            <VBox>
                <GtkEditableLabel name="budget" text="200" />
                <GtkSearchEntry name="search" text="milk" />
                <GtkPasswordEntry name="password" text="secret" />
                <GtkSpinButton name="seats" adjustment={<GtkAdjustment upper={10} value={4} />} />
                <AdwEntryRow title="Email" text="ada@example.com" />
            </VBox>,
        );

        expect(getByDisplayValue(container, "200")).toBe(getByName(container, "budget"));
        expect(getByDisplayValue(container, "milk")).toBe(getByName(container, "search"));
        expect(getByDisplayValue(container, "secret")).toBe(getByName(container, "password"));
        expect(getByDisplayValue(container, "4")).toBe(getByName(container, "seats"));
        expect(getAllByDisplayValue(container, "ada@example.com")).toHaveLength(1);
    });

    it("matches an editable label once while it is edited", async () => {
        const { container } = await render(<GtkEditableLabel name="budget" text="200" />);
        const budget = getByName(container, "budget", { as: Gtk.EditableLabel });
        budget.startEditing();
        expect(getByDisplayValue(container, "200")).toBe(budget);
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

    it("finds nothing once cleanup has ended the render", async () => {
        await render(<GtkButton label="First" />);
        await cleanup();
        await expect(screen.findByRole(Gtk.AccessibleRole.BUTTON, { timeout: 100 })).rejects.toThrow();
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
