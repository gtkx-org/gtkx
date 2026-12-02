/// <reference types="@gtkx/react/env" />
import type { ReactNode } from "react";
import { AdwExpanderRow, AdwPreferencesGroup } from "@gtkx/jsx/adw";
import {
    GtkAdjustment,
    GtkBox,
    GtkCheckButton,
    GtkDropDown,
    GtkEntry,
    GtkExpander,
    GtkLabel,
    GtkMenuButton,
    GtkNotebook,
    GtkNotebookPage,
    GtkPopover,
    GtkScale,
    GtkSpinButton,
    GtkStringList,
    GtkSwitch,
    GtkTextBuffer,
    GtkTextView,
    GtkToggleButton,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { GtkSourceBuffer, GtkSourceView } from "@gtkx/jsx/gtksource";
import { rootElement } from "@gtkx/react";
import { render } from "@gtkx/testing";
import { Suspense, use } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, type MockInstance, onTestFinished, vi } from "vitest";

const STRINGS = ["Red", "Green", "Blue"];
const ignoreChange = (): void => undefined;
const pending = new Promise<never>(() => undefined);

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

    it("warns on a text buffer given as its view's child", async () => {
        const stderr = observeStderr();
        await render(
            <GtkSourceView>
                <GtkSourceBuffer text="Draft" />
            </GtkSourceView>,
        );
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
