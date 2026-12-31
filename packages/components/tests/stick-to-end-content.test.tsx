import { ListView, useStickToEnd } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkButton,
    GtkLabel,
    GtkOverlay,
    GtkScrolledWindow,
    GtkTextBuffer,
    GtkTextView,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { useAfterLayout } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, useState } from "react";
import { describe, expect, it } from "vitest";
import { frames, settle } from "./helpers/frames.js";
import { recordPaints } from "./helpers/paints.js";

type ContentProps = { lines: string[] };
type Content = (props: ContentProps) => ReactNode;
type ScrolledProps = ContentProps & { Content: Content; width?: number; height?: number; follows?: boolean };

const TALLEST_LINE = 150;

const linesFrom = (first: number, count: number): string[] =>
    Array.from(
        { length: count },
        (_, index) => `line ${String(first + index)} ${"some wrapped text ".repeat(((first + index) % 9) * 2)}`,
    );

const Labels: Content = ({ lines }) => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL}>
        {lines.map((line) => (
            <GtkLabel key={line} label={line} wrap xalign={0} />
        ))}
    </GtkBox>
);

const Answer: Content = ({ lines }) => <GtkLabel label={lines.join("\n")} wrap xalign={0} />;

const Log: Content = ({ lines }) => (
    <GtkTextView
        editable={false}
        wrapMode={Gtk.WrapMode.WORD}
        buffer={<GtkTextBuffer>{lines.map((line) => `${line}\n`)}</GtkTextBuffer>}
    />
);

const Rows: Content = ({ lines }) => (
    <ListView
        items={lines.map((line) => ({ id: line, value: line }))}
        renderItem={({ item }) => <GtkLabel label={item} wrap xalign={0} maxWidthChars={30} />}
    />
);

const contents: [string, Content][] = [
    ["a box of labels", Labels],
    ["one label", Answer],
    ["a text view", Log],
    ["a list view", Rows],
];

const Scrolled = ({ Content, lines, width = 400, height = 300, follows = true }: ScrolledProps): ReactNode => {
    const [window, setWindow] = useState<Gtk.ScrolledWindow | null>(null);
    const isFollowing = useStickToEnd(follows ? window : null);

    const jump = (): void => {
        window?.getVadjustment().setValue(window.getVadjustment().getUpper());
    };

    return (
        <GtkOverlay
            overlay={
                isFollowing ? null : (
                    <GtkButton label="Jump to Latest" valign={Gtk.Align.END} onClicked={jump} canFocus={false} />
                )
            }
        >
            <GtkScrolledWindow
                ref={setWindow}
                name="scrolled"
                widthRequest={width}
                heightRequest={height}
                halign={Gtk.Align.START}
                valign={Gtk.Align.START}
            >
                <Content lines={lines} />
            </GtkScrolledWindow>
        </GtkOverlay>
    );
};

const getDistance = (adjustment: Gtk.Adjustment): number =>
    Math.round(adjustment.getUpper() - adjustment.getPageSize() - adjustment.getValue());

const settleHeight = async (window: Gtk.ScrolledWindow): Promise<void> => {
    await settle(window, () => window.getVadjustment().getUpper());
};

const renderContent = async (Content: Content, initial: string[]) => {
    const { rerender } = await render(<Scrolled Content={Content} lines={initial} />);
    const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
    await settleHeight(window);

    return {
        window,
        adjustment: window.getVadjustment(),
        show: async (lines: string[], props: Partial<ScrolledProps> = {}) => {
            await rerender(<Scrolled Content={Content} lines={lines} {...props} />);
            await settleHeight(window);
        },
        rerender: async (lines: string[]) => {
            await rerender(<Scrolled Content={Content} lines={lines} />);
        },
    };
};

describe("useStickToEnd on a scrolled window", () => {
    it.each(contents)("opens at the end of %s and stays there as it grows", async (_name, Content) => {
        const { window, adjustment, show } = await renderContent(Content, linesFrom(0, 40));
        expect(adjustment.getValue()).toBeGreaterThan(300);
        expect(getDistance(adjustment)).toBe(0);
        const paints = recordPaints(window, () => getDistance(adjustment));

        for (const count of [41, 42, 60, 200]) {
            const upper = adjustment.getUpper();
            await show(linesFrom(0, count));
            expect(adjustment.getUpper()).toBeGreaterThan(upper);
            expect(getDistance(adjustment)).toBe(0);
        }

        expect(paints.length).toBeGreaterThan(0);
        expect(Math.max(...paints)).toBeLessThanOrEqual(Content === Log ? TALLEST_LINE : 0);
    });

    it.each(contents)("stays at the end of %s as its oldest lines leave", async (_name, Content) => {
        const { adjustment, rerender, show } = await renderContent(Content, linesFrom(0, 120));

        for (let first = 20; first <= 120; first += 20) {
            await rerender(linesFrom(first, 120));
        }

        await show(linesFrom(200, 120));
        expect(adjustment.getValue()).toBeGreaterThan(300);
        expect(getDistance(adjustment)).toBe(0);
    });

    it.each(contents)("stays at the end of %s as its last lines are replaced", async (_name, Content) => {
        const { adjustment, show } = await renderContent(Content, linesFrom(0, 60));

        for (const [kept, first, count] of [
            [57, 100, 1],
            [57, 200, 9],
            [40, 300, 2],
            [40, 400, 40],
        ] as const) {
            await show([...linesFrom(0, kept), ...linesFrom(first, count)]);
            expect(adjustment.getValue()).toBeGreaterThan(300);
            expect(getDistance(adjustment)).toBe(0);
        }
    });

    it.each(contents)("leaves a reader of %s in place, and follows again at its end", async (_name, Content) => {
        const { window, adjustment, show } = await renderContent(Content, linesFrom(0, 100));
        await userEvent.scroll(window, { y: -600 });
        await frames(window, 3);
        const value = adjustment.getValue();
        expect(getDistance(adjustment)).toBeGreaterThan(300);
        await show(linesFrom(0, 130));
        await show(linesFrom(0, 160));
        expect(Math.abs(adjustment.getValue() - value)).toBeLessThanOrEqual(1);
        await userEvent.scroll(window, { y: 100_000 });
        await show(linesFrom(0, 190));
        expect(getDistance(adjustment)).toBe(0);
    });

    it("leaves a reader of a text view who scrolls as old lines leave and new ones arrive", async () => {
        const { window, adjustment, rerender, show } = await renderContent(Log, linesFrom(0, 200));

        for (let first = 5; first <= 100; first += 5) {
            await rerender(linesFrom(first, 200));

            if (first === 50) {
                await act(() => {
                    adjustment.setValue(adjustment.getValue() - 1500);
                });
            }
        }

        const view = window.getChild();
        expect(getDistance(adjustment)).toBeGreaterThan(1000);

        if (!(view instanceof Gtk.TextView)) {
            throw new Error("Expected the scrolled window to hold the text view");
        }

        const getTopText = (): string => {
            const buffer = view.getBuffer();
            const [start] = view.getLineAtY(adjustment.getValue());
            const end = start.copy();
            end.forwardToLineEnd();

            return buffer.getText(start, end, false);
        };

        const top = getTopText();
        await show(linesFrom(110, 200));
        expect(getTopText()).toBe(top);
        expect(getDistance(adjustment)).toBeGreaterThan(1000);
    });

    it.each(contents)("follows %s again when the reader returns as lines arrive and leave", async (_name, Content) => {
        const { window, adjustment, rerender } = await renderContent(Content, linesFrom(0, 150));

        await act(() => {
            adjustment.setValue(adjustment.getValue() - 600);
        });

        for (let first = 2; first <= 20; first += 2) {
            await rerender(linesFrom(first, 150));
        }

        expect(getDistance(adjustment)).toBeGreaterThan(300);

        await act(() => {
            adjustment.setValue(adjustment.getUpper());
        });

        for (let first = 22; first <= 80; first += 2) {
            await rerender(linesFrom(first, 150));
        }

        await settleHeight(window);
        expect(adjustment.getValue()).toBeGreaterThan(300);
        expect(getDistance(adjustment)).toBe(0);
    });

    it.each([1, 2, 6, 20])(
        "follows a text view again when the reader returns in the tick that %s lines leave",
        async (count) => {
            const { window, adjustment } = await renderContent(Log, linesFrom(0, 150));
            const view = window.getChild();

            if (!(view instanceof Gtk.TextView)) {
                throw new Error("Expected the scrolled window to hold the text view");
            }

            const buffer = view.getBuffer();

            const replaceLines = (first: number): void => {
                buffer.insert(buffer.getEndIter(), `${linesFrom(first, count).join("\n")}\n`, -1);
                const [, end] = buffer.getIterAtLine(count);
                buffer.delete(buffer.getStartIter(), end);
            };

            await act(() => {
                adjustment.setValue(adjustment.getValue() - 600);
            });

            await frames(window, 2);

            await act(() => {
                replaceLines(150);
                adjustment.setValue(adjustment.getUpper());
            });

            await frames(window, 1);

            await act(() => {
                replaceLines(150 + count);
            });

            await settleHeight(window);
            expect(adjustment.getValue()).toBeGreaterThan(300);
            expect(getDistance(adjustment)).toBe(0);
        },
    );

    it.each(contents)("keeps to the end of %s as the window takes another size", async (_name, Content) => {
        const { adjustment, show } = await renderContent(Content, linesFrom(0, 60));

        for (const [width, height] of [
            [400, 150],
            [250, 400],
            [500, 200],
        ] as const) {
            await show(linesFrom(0, 60), { width, height });
            expect(adjustment.getPageSize()).toBe(height);
            expect(getDistance(adjustment)).toBe(0);
        }
    });

    it.each(contents)("follows %s once turned on, only when the window is at its end", async (_name, Content) => {
        const { adjustment, show } = await renderContent(Content, linesFrom(0, 60));
        await show(linesFrom(0, 60), { follows: false });
        await show(linesFrom(0, 90), { follows: false });
        const distance = getDistance(adjustment);
        expect(distance).toBeGreaterThan(300);
        await show(linesFrom(0, 90));
        expect(getDistance(adjustment)).toBe(distance);

        await act(() => {
            adjustment.setValue(adjustment.getUpper());
        });

        await show(linesFrom(0, 120));
        expect(getDistance(adjustment)).toBe(0);
    });

    it("follows on once another text buffer takes the place of the first", async () => {
        const { window, adjustment } = await renderContent(Log, linesFrom(0, 60));
        const view = window.getChild();

        if (!(view instanceof Gtk.TextView)) {
            throw new Error("Expected the scrolled window to hold the text view");
        }

        const buffer = new Gtk.TextBuffer();
        buffer.setText(linesFrom(200, 90).join("\n"), -1);

        await act(() => {
            view.setBuffer(buffer);
        });

        await settleHeight(window);
        expect(adjustment.getValue()).toBeGreaterThan(300);
        expect(getDistance(adjustment)).toBe(0);
    });

    it.each([
        ["", 0],
        [", and whose top lines leave as it opens", 50],
    ])("opens at the end of a text view that GTK measures before its window shows%s", async (_name, dropped) => {
        const top = createRef<Gtk.Window>();
        const view = createRef<Gtk.TextView>();
        const buffer = new Gtk.TextBuffer();
        buffer.setText(linesFrom(0, 80).join("\n"), -1);

        const Hidden = (): ReactNode => {
            const [window, setWindow] = useState<Gtk.ScrolledWindow | null>(null);
            useStickToEnd(window);

            return (
                <GtkWindow ref={top} visible={false} defaultWidth={400} defaultHeight={300}>
                    <GtkScrolledWindow ref={setWindow}>
                        <GtkTextView ref={view} buffer={buffer} wrapMode={Gtk.WrapMode.WORD} />
                    </GtkScrolledWindow>
                </GtkWindow>
            );
        };

        await render(<Hidden />);
        const window = view.current?.getParent();

        if (!(window instanceof Gtk.ScrolledWindow)) {
            throw new Error("Expected the scrolled window to hold the text view");
        }

        const adjustment = window.getVadjustment();
        view.current?.realize();

        await waitFor(() => {
            expect(adjustment.getUpper()).toBeGreaterThan(1000);
        });

        await act(() => {
            top.current?.setVisible(true);
        });

        await frames(window, 1);
        buffer.insert(buffer.getEndIter(), `\n${linesFrom(80, dropped).join("\n")}`, -1);
        const [, end] = buffer.getIterAtLine(dropped);
        buffer.delete(buffer.getStartIter(), end);
        await settleHeight(window);
        expect(adjustment.getValue()).toBeGreaterThan(300);
        expect(getDistance(adjustment)).toBe(0);
    });

    it("opens at the end of content whose first widget takes the focus", async () => {
        const Buttons: Content = ({ lines }) => (
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                {lines.map((line) => (
                    <GtkButton key={line} label={line} />
                ))}
            </GtkBox>
        );

        await render(
            <GtkWindow defaultWidth={400} defaultHeight={300}>
                <Scrolled Content={Buttons} lines={linesFrom(0, 40)} />
            </GtkWindow>,
        );

        const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
        await settleHeight(window);
        expect(window.getVadjustment().getValue()).toBeGreaterThan(300);
        expect(getDistance(window.getVadjustment())).toBe(0);
    });

    it.each([
        ["a box of labels", Labels],
        ["one label", Answer],
        ["a list view", Rows],
    ])("shows what the app scrolls %s to as the window opens", async (_name, Content) => {
        const Opened = (): ReactNode => {
            const [window, setWindow] = useState<Gtk.ScrolledWindow | null>(null);
            useStickToEnd(window);

            useAfterLayout(window, (opened) => {
                opened.getVadjustment().setValue(200);
            });

            return (
                <GtkScrolledWindow ref={setWindow} name="scrolled" minContentHeight={300} maxContentHeight={300}>
                    <Content lines={linesFrom(0, 60)} />
                </GtkScrolledWindow>
            );
        };

        await render(<Opened />);
        const window = screen.getByName("scrolled", { as: Gtk.ScrolledWindow });
        await settleHeight(window);
        expect(getDistance(window.getVadjustment())).toBeGreaterThan(300);
    });

    it.each(contents)("returns whether it follows the end of %s", async (_name, Content) => {
        const { window, adjustment, rerender, show } = await renderContent(Content, linesFrom(0, 40));
        const paints = recordPaints(window, () => screen.queryByText("Jump to Latest") !== null);

        for (const count of [41, 60, 300, 301, 1000]) {
            await rerender(linesFrom(0, count));
        }

        await settleHeight(window);
        expect(paints.length).toBeGreaterThan(0);
        expect(paints).not.toContain(true);
        await userEvent.scroll(window, { y: -100 });
        await frames(window, 3);
        await userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Jump to Latest" }));
        await settleHeight(window);
        expect(getDistance(adjustment)).toBe(0);
        expect(screen.queryByText("Jump to Latest")).toBeNull();
        await show(linesFrom(0, 1000), { follows: false });
        expect(screen.getByText("Jump to Latest")).toBeVisible();
    });
});
