import type * as Adw from "@gtkx/gi/adw";
/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwExpanderRow,
    AdwLayout,
    AdwMultiLayoutView,
    AdwPreferencesDialog,
    AdwPreferencesGroup,
    AdwPreferencesPage,
    AdwPreferencesWindow,
    AdwTabOverview,
    AdwTabPage,
    AdwTabView,
    AdwToggle,
    AdwToggleGroup,
    AdwViewStack,
    AdwViewStackPage,
} from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkCheckButton,
    GtkDropDown,
    GtkEmojiChooser,
    GtkEntry,
    GtkExpander,
    GtkLabel,
    GtkMenuButton,
    GtkNotebook,
    GtkNotebookPage,
    GtkPopover,
    GtkPopoverMenu,
    GtkScale,
    GtkSpinButton,
    GtkStack,
    GtkStackPage,
    GtkStringList,
    GtkSwitch,
    GtkTextBuffer,
    GtkTextView,
    GtkToggleButton,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { GtkSourceBuffer, GtkSourceView } from "@gtkx/jsx/gtksource";
import { rootElement } from "@gtkx/react";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef, Suspense, use, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, type MockInstance, onTestFinished, vi } from "vitest";

const STRINGS = ["Red", "Green", "Blue"];
const pending = new Promise<never>(() => undefined);

const NAMED_CHILD_CASES: [string, (name: string) => ReactNode][] = [
    [
        "AdwPreferencesDialog",
        (name) => (
            <AdwPreferencesDialog visiblePageName={name} onNotifyVisiblePageName={ignoreChange}>
                <AdwPreferencesPage name="known" title="Known" />
            </AdwPreferencesDialog>
        ),
    ],
    [
        "AdwPreferencesDialog given a default",
        (name) => (
            <AdwPreferencesDialog defaultVisiblePageName={name}>
                <AdwPreferencesPage name="known" title="Known" />
            </AdwPreferencesDialog>
        ),
    ],
    [
        "AdwPreferencesWindow",
        (name) => (
            <AdwPreferencesWindow visiblePageName={name} onNotifyVisiblePageName={ignoreChange}>
                <AdwPreferencesPage name="known" title="Known" />
            </AdwPreferencesWindow>
        ),
    ],
    [
        "GtkStack",
        (name) => (
            <GtkStack visibleChildName={name}>
                <GtkStackPage name="known">
                    <GtkLabel>Known</GtkLabel>
                </GtkStackPage>
            </GtkStack>
        ),
    ],
    [
        "AdwViewStack",
        (name) => (
            <AdwViewStack visibleChildName={name}>
                <AdwViewStackPage name="known">
                    <GtkLabel>Known</GtkLabel>
                </AdwViewStackPage>
            </AdwViewStack>
        ),
    ],
    [
        "AdwToggleGroup",
        (name) => (
            <AdwToggleGroup activeName={name}>
                <AdwToggle name="known" label="Known" />
            </AdwToggleGroup>
        ),
    ],
    [
        "AdwMultiLayoutView",
        (name) => (
            <AdwMultiLayoutView layoutName={name}>
                <AdwLayout name="known">
                    <GtkLabel>Known</GtkLabel>
                </AdwLayout>
            </AdwMultiLayoutView>
        ),
    ],
];

const ignoreChange = (): void => undefined;

const TabOverviewApp = ({ isAnswering }: { isAnswering: boolean }): ReactNode => {
    const [isOpen, setIsOpen] = useState(true);
    const [view, setView] = useState<Adw.TabView | null>(null);

    return (
        <AdwTabOverview
            view={view}
            open={isOpen || !isAnswering}
            enableNewTab
            onNotifyOpen={setIsOpen}
            onCreateTab={() => view?.append(new Gtk.Label())}
        >
            <AdwTabView ref={setView}>
                <AdwTabPage title="First">
                    <GtkLabel>First page</GtkLabel>
                </AdwTabPage>
            </AdwTabView>
        </AdwTabOverview>
    );
};

const Suspended = (): ReactNode => use(pending);

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

const expectWarned = (stderr: MockInstance): void => {
    if (future.v3ControlledRestore) {
        expect(stderr).toHaveBeenCalled();
    } else {
        expect(stderr).not.toHaveBeenCalled();
    }
};

describe("switching a controlled prop while mounted", () => {
    it("warns when a given prop is left out", async () => {
        const { rerender } = await render(<GtkEntry text="draft" onChanged={ignoreChange} />);
        const stderr = observeStderr();
        await rerender(<GtkEntry onChanged={ignoreChange} />);
        expectWarned(stderr);
    });

    it("warns when a left-out prop is given", async () => {
        const { rerender } = await render(<GtkSwitch onNotifyActive={ignoreChange} />);
        const stderr = observeStderr();
        await rerender(<GtkSwitch active onNotifyActive={ignoreChange} />);
        expectWarned(stderr);
    });

    it("does not warn while the prop stays given", async () => {
        const { rerender } = await render(<GtkCheckButton active={false} onToggled={ignoreChange} />);
        const stderr = observeStderr();
        await rerender(<GtkCheckButton active onToggled={ignoreChange} />);
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe("a controlled prop without a change handler", () => {
    it("does not warn with the change signal's handler", async () => {
        const stderr = observeStderr();
        await render(<GtkCheckButton active onToggled={ignoreChange} />);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn with the property's notify handler", async () => {
        const stderr = observeStderr();

        await render(
            <GtkSpinButton
                adjustment={<GtkAdjustment upper={10} stepIncrement={1} />}
                value={5}
                onNotifyValue={ignoreChange}
            />,
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn with a bare notify handler", async () => {
        const stderr = observeStderr();
        await render(<GtkSwitch active onNotify={ignoreChange} />);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn with a handler for another signal that reports the change", async () => {
        const stderr = observeStderr();

        await render(
            <GtkNotebook page={0} onSwitchPage={ignoreChange}>
                <GtkNotebookPage tabLabel="First">
                    <GtkLabel>First page</GtkLabel>
                </GtkNotebookPage>
                <GtkNotebookPage tabLabel="Second">
                    <GtkLabel>Second page</GtkLabel>
                </GtkNotebookPage>
            </GtkNotebook>,
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn on an entry the user cannot edit", async () => {
        const stderr = observeStderr();
        await render(<GtkEntry text="Read only" editable={false} />);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn on an insensitive widget", async () => {
        const stderr = observeStderr();
        await render(<GtkDropDown model={<GtkStringList strings={STRINGS} />} selected={1} sensitive={false} />);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn on an expander row without its enable switch", async () => {
        const stderr = observeStderr();

        await render(
            <AdwPreferencesGroup>
                <AdwExpanderRow title="Details" enableExpansion={false} showEnableSwitch={false} />
            </AdwPreferencesGroup>,
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn about an element React discards", async () => {
        const stderr = observeStderr();

        await render(
            <Suspense fallback={<GtkLabel label="Loading" />}>
                <GtkCheckButton active />
                <Suspended />
            </Suspense>,
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn inside an insensitive parent", async () => {
        const stderr = observeStderr();

        await render(
            <GtkBox sensitive={false}>
                <GtkExpander label="More" expanded />
            </GtkBox>,
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn on a text buffer in a view the user cannot edit", async () => {
        const stderr = observeStderr();
        await render(<GtkTextView editable={false} buffer={<GtkTextBuffer text="Log" />} />);
        expect(stderr).not.toHaveBeenCalled();
    });

    it("warns on a text buffer in a view the user can edit", async () => {
        const stderr = observeStderr();
        await render(<GtkTextView buffer={<GtkTextBuffer text="Draft" />} />);
        expectWarned(stderr);
    });

    it("warns on a source buffer in a view the user can edit", async () => {
        const stderr = observeStderr();
        await render(<GtkSourceView buffer={<GtkSourceBuffer text="Draft" />} />);
        expectWarned(stderr);
    });

    it("warns on a widget the user can change", async () => {
        const stderr = observeStderr();
        await render(<GtkToggleButton label="Bold" active />);
        expectWarned(stderr);
    });

    it("does not warn on an adjustment, whose widget reports its change", async () => {
        const stderr = observeStderr();
        await render(<GtkScale adjustment={<GtkAdjustment upper={100} value={50} />} onValueChanged={ignoreChange} />);
        expect(stderr).not.toHaveBeenCalled();
    });
});

describe("a controlled window, popover or menu without a change handler", () => {
    it("does not warn about a window with onCloseRequest", async () => {
        const stderr = observeStderr();

        await render(
            <GtkWindow title="Main">
                <GtkWindow title="Statistics" visible onCloseRequest={() => false} />
            </GtkWindow>,
            { container: rootElement },
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn about a window with hideOnClose and onNotifyVisible", async () => {
        const stderr = observeStderr();

        await render(
            <GtkWindow title="Main">
                <GtkWindow title="Statistics" visible hideOnClose onNotifyVisible={ignoreChange} />
            </GtkWindow>,
            { container: rootElement },
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("warns about a window without onCloseRequest, even with onNotifyVisible and onNotify", async () => {
        const stderr = observeStderr();

        await render(
            <GtkWindow title="Main">
                <GtkWindow title="Statistics" visible onNotifyVisible={ignoreChange} onNotify={ignoreChange} />
            </GtkWindow>,
            { container: rootElement },
        );

        expectWarned(stderr);
    });

    it("does not warn about a popover with onClosed", async () => {
        const stderr = observeStderr();

        await render(
            <GtkEntry>
                <GtkPopover visible onClosed={ignoreChange}>
                    <GtkLabel>Popover</GtkLabel>
                </GtkPopover>
            </GtkEntry>,
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("does not warn about a popover that only the app can close", async () => {
        const stderr = observeStderr();

        await render(
            <GtkEntry>
                <GtkPopover autohide={false} canFocus={false} visible>
                    <GtkLabel>Popover</GtkLabel>
                </GtkPopover>
            </GtkEntry>,
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it.each([
        ["Escape", <GtkPopoverMenu key="menu" autohide={false} visible />],
        ["a click outside it", <GtkEmojiChooser key="chooser" canFocus={false} visible />],
    ])("warns about a popover that %s closes", async (_name, popover) => {
        const stderr = observeStderr();
        await render(<GtkEntry>{popover}</GtkEntry>);
        expectWarned(stderr);
    });

    it("warns about a popover without onClosed or onNotifyVisible", async () => {
        const stderr = observeStderr();

        await render(
            <GtkEntry>
                <GtkPopover visible>
                    <GtkLabel>Popover</GtkLabel>
                </GtkPopover>
            </GtkEntry>,
        );

        expectWarned(stderr);
    });

    it("does not warn about a menu button with onNotifyActive", async () => {
        const stderr = observeStderr();

        await render(
            <GtkMenuButton active={false} onNotifyActive={ignoreChange}>
                <GtkPopover>
                    <GtkLabel>Menu</GtkLabel>
                </GtkPopover>
            </GtkMenuButton>,
        );

        expect(stderr).not.toHaveBeenCalled();
    });

    it("warns about a menu button without onNotifyActive", async () => {
        const stderr = observeStderr();

        await render(
            <GtkMenuButton active={false}>
                <GtkPopover>
                    <GtkLabel>Menu</GtkLabel>
                </GtkPopover>
            </GtkMenuButton>,
        );

        expectWarned(stderr);
    });

    it("warns about a window given both visible and defaultVisible", async () => {
        const stderr = observeStderr();

        await render(
            <GtkWindow title="Main">
                <GtkWindow title="Statistics" visible defaultVisible onCloseRequest={() => false} />
            </GtkWindow>,
            { container: rootElement },
        );

        expect(stderr).toHaveBeenCalled();
    });

    it("warns about a menu button given both active and defaultActive", async () => {
        const stderr = observeStderr();

        await render(
            <GtkMenuButton active={false} defaultActive onNotifyActive={ignoreChange}>
                <GtkPopover>
                    <GtkLabel>Menu</GtkLabel>
                </GtkPopover>
            </GtkMenuButton>,
        );

        expect(stderr).toHaveBeenCalled();
    });
});

describe("a tab overview its New Tab button closes", () => {
    it.each([
        ["does not warn when the app renders it closed", true],
        ["warns when the app keeps rendering it open", false],
    ])("%s", async (_name, isAnswering) => {
        await render(<TabOverviewApp isAnswering={isAnswering} />);
        const stderr = observeStderr();
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON, { name: "New Tab" }));
        expect(stderr).toHaveBeenCalledTimes(isAnswering ? 0 : 1);
    });
});

describe("a prop that takes the name of a child", () => {
    it.each(NAMED_CHILD_CASES)("warns when no child of the %s has the name", async (_name, field) => {
        const stderr = observeStderr();
        await render(field("unknown"));
        expect(stderr).toHaveBeenCalled();
    });

    it.each(NAMED_CHILD_CASES)("does not warn when a child of the %s has the name", async (_name, field) => {
        const stderr = observeStderr();
        await render(field("known"));
        expect(stderr).not.toHaveBeenCalled();
    });

    it("warns when the named page is removed and shows it once it is back", async () => {
        const stack = createRef<Gtk.Stack>();

        const pages = (names: string[]) => (
            <GtkStack ref={stack} visibleChildName="details">
                {names.map((name) => (
                    <GtkStackPage key={name} name={name}>
                        <GtkLabel>{name}</GtkLabel>
                    </GtkStackPage>
                ))}
            </GtkStack>
        );

        const { rerender } = await render(pages(["list", "details"]));
        const stderr = observeStderr();
        await rerender(pages(["list"]));
        expect(stderr).toHaveBeenCalled();
        await rerender(pages(["list", "details"]));
        expect(stack.current?.getVisibleChildName()).toBe("details");
    });

    it("tells a named page without content from a page that is missing", async () => {
        const stderr = observeStderr();

        const warningsFor = async (name: string, pages: ReactNode) => {
            stderr.mockClear();
            await render(<GtkStack visibleChildName={name}>{pages}</GtkStack>);

            return stderr.mock.calls.map(([text]) => String(text).replaceAll(name, "page"));
        };

        const empty = await warningsFor("empty-page", <GtkStackPage name="empty-page">{null}</GtkStackPage>);
        const missing = await warningsFor("missing-page", null);
        expect(empty).toHaveLength(missing.length);
        expect(empty).not.toEqual(missing);
    });

    it("warns when the page a preferences dialog names is removed", async () => {
        const dialog = (names: string[]) => (
            <AdwPreferencesDialog visiblePageName="details" onNotifyVisiblePageName={ignoreChange}>
                {names.map((name) => (
                    <AdwPreferencesPage key={name} name={name} title={name} />
                ))}
            </AdwPreferencesDialog>
        );

        const { rerender } = await render(dialog(["list", "details"]));
        const stderr = observeStderr();
        await rerender(dialog(["list"]));
        expect(stderr).toHaveBeenCalled();
    });

    it("does not warn about an open tab overview that has no page to show yet", async () => {
        const stderr = observeStderr();

        await render(
            <AdwTabOverview open onNotifyOpen={ignoreChange}>
                <AdwTabView />
            </AdwTabOverview>,
        );

        expect(stderr).not.toHaveBeenCalled();
    });
});
