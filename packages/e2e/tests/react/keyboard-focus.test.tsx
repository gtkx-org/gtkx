import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkCheckButton,
    GtkExpander,
    GtkFlowBox,
    GtkFlowBoxChild,
    GtkLabel,
    GtkListBox,
    GtkListBoxRow,
    GtkNotebook,
    GtkNotebookPage,
    GtkScale,
    GtkScrolledWindow,
} from "@gtkx/jsx/gtk";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished } from "vitest";

const NAMES = ["Ada", "Alan", "Grace", "Linus"];

const actionRows = NAMES.map((name) => (
    <GtkListBoxRow key={name} name={name}>
        <GtkButton name={`Call ${name}`} label="Call" halign={Gtk.Align.START} />
    </GtkListBoxRow>
));

const actionChildren = NAMES.map((name) => (
    <GtkFlowBoxChild key={name} name={name}>
        <GtkButton name={`Call ${name}`} label="Call" halign={Gtk.Align.START} />
    </GtkFlowBoxChild>
));

const column = (content: ReactNode): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        <GtkButton name="before" label="Before" />
        {content}
        <GtkButton name="after" label="After" />
    </GtkBox>
);

const Sizes = () => {
    const [small, setSmall] = useState<Gtk.CheckButton | null>(null);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkCheckButton ref={setSmall} name="Small" label="Small" active />
            <GtkCheckButton name="Medium" label="Medium" group={small} focusable={false} />
            <GtkCheckButton name="Large" label="Large" group={small} />
        </GtkBox>
    );
};

const focus = (name: string): void => {
    screen.getByName(name).grabFocus();
    expect(screen.getByName(name)).toHaveFocus();
};

const tabFrom = async (name: string): Promise<void> => {
    focus(name);
    await userEvent.tab(screen.getByName(name));
};

const press = async (key: string): Promise<void> => {
    await userEvent.keyboard(`{${key}}`);
};

describe.runIf(future.v3UseGlitter)("the Tab key", () => {
    it.each([
        ["a check button", <GtkCheckButton key="check" label="Skipped" focusable={false} />],
        ["a scale", <GtkScale key="scale" focusable={false} />],
        ["an expander", <GtkExpander key="expander" label="Skipped" focusable={false} />],
        ["a scrolled window", <GtkScrolledWindow key="scrolled" focusable={false} />],
        [
            "a notebook",
            <GtkNotebook key="notebook" focusable={false}>
                <GtkNotebookPage tab="Skipped">
                    <GtkLabel label="Skipped" />
                </GtkNotebookPage>
            </GtkNotebook>,
        ],
        [
            "a flow box",
            <GtkFlowBox key="flow">
                <GtkFlowBoxChild focusable={false}>
                    <GtkLabel label="Skipped" />
                </GtkFlowBoxChild>
            </GtkFlowBox>,
        ],
    ])("passes %s that cannot take the focus", async (_widget, content) => {
        await render(column(content));
        await tabFrom("before");
        expect(screen.getByName("after")).toHaveFocus();
    });

    it("reaches the rows of a list box behind one that cannot take the focus", async () => {
        await render(
            column(
                <GtkListBox>
                    {NAMES.map((name) => (
                        <GtkListBoxRow key={name} name={name} focusable={name !== "Ada"}>
                            <GtkLabel label={name} />
                        </GtkListBoxRow>
                    ))}
                </GtkListBox>,
            ),
        );

        await tabFrom("before");
        expect(screen.getByName("Alan")).toHaveFocus();
    });

    it("goes through a row of widgets from right to left in a right-to-left language", async () => {
        Gtk.Widget.setDefaultDirection(Gtk.TextDirection.RTL);

        onTestFinished(() => {
            Gtk.Widget.setDefaultDirection(Gtk.TextDirection.LTR);
        });

        await render(
            <GtkBox>
                {NAMES.map((name) => (
                    <GtkButton key={name} name={name} label={name} />
                ))}
            </GtkBox>,
        );

        await tabFrom("Ada");
        expect(screen.getByName("Alan")).toHaveFocus();
    });
});

describe.runIf(future.v3UseGlitter)("the arrow keys", () => {
    it("start from the row of a list box that holds the focused button", async () => {
        await render(<GtkListBox>{actionRows}</GtkListBox>);
        focus("Call Grace");
        await press("ArrowDown");
        expect(screen.getByName("Linus")).toHaveFocus();
    });

    it("start from the child of a flow box that holds the focused button", async () => {
        await render(
            <GtkFlowBox minChildrenPerLine={1} maxChildrenPerLine={1}>
                {actionChildren}
            </GtkFlowBox>,
        );

        focus("Call Grace");
        await press("ArrowDown");
        expect(screen.getByName("Linus")).toHaveFocus();
    });

    it("pass a radio button that cannot take the focus", async () => {
        await render(<Sizes />);
        focus("Small");
        await press("ArrowDown");
        expect(screen.getByName("Large")).toBeChecked();
        expect(screen.getByName("Large")).toHaveFocus();
    });

    it("leave a row of linked buttons upwards and downwards", async () => {
        await render(
            column(
                <GtkBox cssClasses={["linked"]}>
                    {NAMES.map((name) => (
                        <GtkButton key={name} name={name} label={name} />
                    ))}
                </GtkBox>,
            ),
        );

        focus("Alan");
        await press("ArrowDown");
        expect(screen.getByName("after")).toHaveFocus();
    });

    it("stay in their row between columns of buttons", async () => {
        await render(
            <GtkBox>
                {["Left", "Right"].map((side) => (
                    <GtkBox key={side} orientation={Gtk.Orientation.VERTICAL}>
                        {NAMES.map((name) => (
                            <GtkButton key={name} name={`${side} ${name}`} label={name} />
                        ))}
                    </GtkBox>
                ))}
            </GtkBox>,
        );

        focus("Left Linus");
        await press("ArrowRight");
        expect(screen.getByName("Right Linus")).toHaveFocus();
    });
});

describe.runIf(future.v3UseGlitter)("a list box beside a focused button that is hidden", () => {
    it("gets the focus without selecting a row", async () => {
        const list = createRef<Gtk.ListBox>();

        const app = (isShown: boolean): ReactNode => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton name="dismiss" label="Dismiss" visible={isShown} />
                <GtkListBox ref={list}>{actionRows}</GtkListBox>
            </GtkBox>
        );

        const { rerender } = await render(app(true));
        focus("dismiss");
        await rerender(app(false));

        await waitFor(() => {
            expect(screen.getByName("Ada")).toHaveFocus();
        });

        expect(list.current?.getSelectedRow()).toBeNull();
    });
});
