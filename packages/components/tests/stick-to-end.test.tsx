import {
    ColumnView,
    GridView,
    type ListItem,
    ListView,
    useItemFactory,
    useListModel,
    useStickToEnd,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkListView, GtkNoSelection, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { act, render, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useImperativeHandle, useState } from "react";
import { describe, expect, it, onTestFinished } from "vitest";
import { frames } from "./helpers/frames.js";

type Message = ListItem<string>;
type ViewProps = { messages: Message[]; viewRef: RefObject<Gtk.ListView | null> };
type View = (props: ViewProps) => ReactNode;
type Position = { value: number; end: number };
type Grow = (messages: Message[]) => void;

const messagesUpTo = (count: number, prefix = "message"): Message[] =>
    Array.from({ length: count }, (_, index) => ({
        id: `${prefix} ${String(index)}`,
        value: `${prefix} ${String(index)}`,
    }));

const renderMessage = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} heightRequest={40} />;

const notesUpTo = (count: number): Message[] =>
    Array.from({ length: count }, (_, index) => ({
        id: `note ${String(index)}`,
        value: `${String(index)}: ${"word ".repeat((index * 7) % 40)}`,
    }));

const renderNote = ({ item }: { item: string }): ReactNode => (
    <GtkLabel label={item} wrap maxWidthChars={20} heightRequest={10 + (item.length % 60)} />
);

const rowsOfVaryingHeights = (count: number): Message[] =>
    Array.from({ length: count }, (_, index) => ({
        id: `row ${String(index)}`,
        value: String(20 + ((index * 37) % 90)),
    }));

const renderSizedRow = ({ item }: { item: string }): ReactNode => (
    <GtkLabel label={item} heightRequest={Number(item)} />
);

const NativeList: View = ({ messages }) => {
    const [view, setView] = useState<Gtk.ListView | null>(null);
    const model = useListModel(messages, { key: (message) => message.id });
    const [factory, cells] = useItemFactory<Message>(({ item }) => renderMessage({ item: item.value }));
    useStickToEnd(view);

    return (
        <>
            <GtkListView ref={setView} model={<GtkNoSelection model={model} />} factory={factory} />
            {cells}
        </>
    );
};

const ChatList: View = ({ messages, viewRef }) => (
    <ListView ref={viewRef} items={messages} renderItem={renderMessage} shouldStickToEnd />
);

const NoteList: View = ({ messages, viewRef }) => (
    <ListView ref={viewRef} items={messages} renderItem={renderNote} shouldStickToEnd />
);

const SizedList: View = ({ messages, viewRef }) => (
    <ListView ref={viewRef} items={messages} renderItem={renderSizedRow} shouldStickToEnd />
);

const views: [string, View][] = [
    ["ListView", ChatList],
    [
        "GridView",
        ({ messages }) => <GridView items={messages} renderItem={renderMessage} maxColumns={1} shouldStickToEnd />,
    ],
    [
        "ColumnView",
        ({ messages }) => (
            <ColumnView
                items={messages}
                columns={[{ id: "text", title: "Text", renderCell: renderMessage }]}
                shouldStickToEnd
            />
        ),
    ],
    ["GtkListView through useStickToEnd", NativeList],
];

const Chat = ({
    View,
    messages,
    viewRef,
    scrolled,
    height,
}: ViewProps & { View: View; scrolled: RefObject<Gtk.ScrolledWindow | null>; height: number }): ReactNode => (
    <GtkScrolledWindow ref={scrolled} minContentHeight={height} maxContentHeight={height} minContentWidth={200}>
        <View messages={messages} viewRef={viewRef} />
    </GtkScrolledWindow>
);

const GrowingChat = ({
    messages: initial,
    grow,
    ...props
}: ViewProps & { View: View; scrolled: RefObject<Gtk.ScrolledWindow | null>; grow: RefObject<Grow | null> }) => {
    const [messages, setMessages] = useState(initial);
    useImperativeHandle(grow, () => setMessages, []);

    return <Chat {...props} messages={messages} height={200} />;
};

const mounted = <T,>(ref: RefObject<T | null>): T => {
    if (ref.current === null) {
        throw new Error("Expected the widget to be mounted");
    }

    return ref.current;
};

const getPosition = (adjustment: Gtk.Adjustment): Position => ({
    value: adjustment.getValue(),
    end: adjustment.getUpper() - adjustment.getPageSize(),
});

const recordPaints = (window: Gtk.ScrolledWindow, adjustment: Gtk.Adjustment): Position[] => {
    const paints: Position[] = [];
    const clock = window.getFrameClock();

    if (clock === null) {
        throw new Error("Expected the scrolled window to be realized");
    }

    const onPaint = (): void => {
        paints.push(getPosition(adjustment));
    };

    clock.on("paint", onPaint);
    onTestFinished(() => {
        clock.off("paint", onPaint);
    });

    return paints;
};

const renderChat = async (View: View, messages: Message[], initialHeight = 200) => {
    const scrolled = createRef<Gtk.ScrolledWindow>();
    const viewRef = createRef<Gtk.ListView>();
    const draw = (next: Message[], height: number): ReactNode => (
        <Chat View={View} messages={next} viewRef={viewRef} scrolled={scrolled} height={height} />
    );
    const { rerender } = await render(draw(messages, initialHeight));
    const window = mounted(scrolled);
    await frames(window, 3);

    return {
        window,
        viewRef,
        adjustment: window.getVadjustment(),
        rerender: async (next: Message[], height = initialHeight) => {
            await rerender(draw(next, height));
            await frames(window, 3);
        },
    };
};

/** Renders a chat whose `grow` sets its messages without waiting for a frame, so they arrive before the next one. */
const renderGrowingChat = async (View: View, messages: Message[]) => {
    const scrolled = createRef<Gtk.ScrolledWindow>();
    const viewRef = createRef<Gtk.ListView>();
    const grow = createRef<Grow>();
    await render(<GrowingChat View={View} messages={messages} viewRef={viewRef} scrolled={scrolled} grow={grow} />);
    const window = mounted(scrolled);
    const view = window.getChild();

    if (view === null) {
        throw new Error("Expected the scrolled window to hold the view");
    }

    await frames(window, 3);

    return { window, view, adjustment: window.getVadjustment(), grow: mounted(grow) };
};

/** Scrolls the view to the row at the position with `scrollTo`, moving the focus to it. */
const moveFocus = (view: Gtk.Widget, position: number): void => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(position, null, Gtk.ListScrollFlags.FOCUS, null);
    } else if (view instanceof Gtk.ListView || view instanceof Gtk.GridView) {
        view.scrollTo(position, Gtk.ListScrollFlags.FOCUS, null);
    }
};

/** Moves the focus to the row at the position and waits for the view to scroll to it. */
const focusRow = async (window: Gtk.ScrolledWindow, view: Gtk.Widget, position: number): Promise<void> => {
    await act(() => {
        moveFocus(view, position);
    });
    await frames(window, 3);
};

/** Presses the keys as messages arrive, which React commits after GTK handles the keys and before the next layout. */
const pressAsMessagesArrive = async (keys: string, grow: Grow, messages: Message[]): Promise<void> => {
    await act(async () => {
        const pressed = userEvent.keyboard(keys);
        grow(messages);
        await pressed;
    });
};

describe("shouldStickToEnd", () => {
    it.each(views)("keeps a %s at its end in every frame while items arrive", async (_name, View) => {
        const { window, adjustment, rerender } = await renderChat(View, messagesUpTo(10));
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);

        const paints = recordPaints(window, adjustment);

        for (let count = 11; count <= 16; count++) {
            await rerender(messagesUpTo(count));
        }

        expect(adjustment.getUpper()).toBeGreaterThanOrEqual(16 * 40);
        expect(paints.length).toBeGreaterThan(0);
        expect(paints.filter(({ value, end }) => value !== end)).toEqual([]);
    });

    it("keeps a list at its end while rows of varying heights arrive one by one and in bursts", async () => {
        const { adjustment, rerender } = await renderChat(NoteList, notesUpTo(5));
        const offsets: number[] = [];

        for (const count of [6, 7, 400, 401, 3000, 3001]) {
            await rerender(notesUpTo(count));
            const { value, end } = getPosition(adjustment);
            offsets.push(end - value);
        }

        expect(adjustment.getUpper()).toBeGreaterThan(3000 * 10);
        expect(offsets).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it("stops following once the user scrolls up, and follows again once the user scrolls back to the end", async () => {
        const { window, adjustment, rerender } = await renderChat(ChatList, messagesUpTo(10));

        await userEvent.scroll(window, { y: -100 });
        const scrolledTo = adjustment.getValue();
        await rerender(messagesUpTo(12));
        expect(adjustment.getValue()).toBe(scrolledTo);
        expect(getPosition(adjustment).end).toBeGreaterThan(scrolledTo + 100);

        await userEvent.scroll(window, { y: 10_000 });
        await rerender(messagesUpTo(14));
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
        expect(adjustment.getUpper()).toBeGreaterThanOrEqual(14 * 40);
    });

    it("stops following once the app scrolls to an earlier row, and follows again at the end", async () => {
        const { window, viewRef, adjustment, rerender } = await renderChat(NoteList, notesUpTo(2000));
        const view = mounted(viewRef);

        await act(() => {
            view.scrollTo(1000, Gtk.ListScrollFlags.NONE, null);
        });
        await frames(window, 3);
        const scrolledTo = adjustment.getValue();
        await rerender(notesUpTo(2001));
        expect(adjustment.getValue()).toBe(scrolledTo);
        expect(getPosition(adjustment).end - scrolledTo).toBeGreaterThan(1000);

        await act(() => {
            view.scrollTo(2000, Gtk.ListScrollFlags.NONE, null);
        });
        await waitFor(() => {
            expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
        });
        await rerender(notesUpTo(2002));
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
    });

    it("follows again once the user scrolls back to the end of rows of varying heights", async () => {
        const { window, adjustment, rerender } = await renderChat(NoteList, notesUpTo(3000));

        for (const [distance, count] of [
            [30_000, 3001],
            [200_000, 3002],
        ] as const) {
            await userEvent.scroll(window, { y: -distance });
            await frames(window, 3);
            await userEvent.scroll(window, { y: adjustment.getUpper() });
            await frames(window, 3);
            await rerender(notesUpTo(count));
            expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
        }
    });

    it("stays at its end when an update replaces its last item, and when its viewport shrinks", async () => {
        const { adjustment, rerender } = await renderChat(ChatList, messagesUpTo(20));

        await rerender([...messagesUpTo(20), ...messagesUpTo(1, "pending")]);
        await rerender([...messagesUpTo(20), ...messagesUpTo(1, "sent")]);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);

        await rerender([...messagesUpTo(20), ...messagesUpTo(1, "sent")], 120);
        await rerender([...messagesUpTo(20), ...messagesUpTo(2, "sent")], 120);
        expect(adjustment.getPageSize()).toBe(120);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
        expect(adjustment.getUpper()).toBeGreaterThanOrEqual(22 * 40);
    });

    it("stays at its end when its viewport narrows and widens, and its rows wrap to other heights", async () => {
        const scrolled = createRef<Gtk.ScrolledWindow>();
        const viewRef = createRef<Gtk.ListView>();
        const draw = (width: number): ReactNode => (
            <GtkScrolledWindow
                ref={scrolled}
                minContentHeight={200}
                maxContentHeight={200}
                widthRequest={width}
                halign={Gtk.Align.START}
                hscrollbarPolicy={Gtk.PolicyType.NEVER}
            >
                <NoteList messages={notesUpTo(60)} viewRef={viewRef} />
            </GtkScrolledWindow>
        );
        const { rerender } = await render(draw(200));
        const window = mounted(scrolled);
        await frames(window, 3);
        const adjustment = window.getVadjustment();
        const offsets: number[] = [];

        for (const width of [120, 300]) {
            await rerender(draw(width));
            await frames(window, 3);
            const { value, end } = getPosition(adjustment);
            offsets.push(end - value);
        }

        expect(offsets).toEqual([0, 0]);
    });

    it.each(views)("follows a %s to its end when End is pressed as an item arrives", async (_name, View) => {
        const { window, view, adjustment, grow } = await renderGrowingChat(View, messagesUpTo(2000));
        await focusRow(window, view, 0);
        expect(adjustment.getValue()).toBe(0);

        const paints = recordPaints(window, adjustment);
        await pressAsMessagesArrive("{End}", grow, messagesUpTo(2001));
        await frames(window, 3);
        await act(() => {
            grow(messagesUpTo(2002));
        });
        await frames(window, 3);

        expect(adjustment.getUpper()).toBeGreaterThanOrEqual(2002 * 40);
        expect(paints.length).toBeGreaterThan(0);
        expect(paints.filter(({ value, end }) => value !== end)).toEqual([]);
    });

    it("follows a list to its end when End is pressed and GTK underestimates its last row's height", async () => {
        const { window, view, adjustment, grow } = await renderGrowingChat(SizedList, rowsOfVaryingHeights(2000));
        await focusRow(window, view, 0);

        await userEvent.keyboard("{End}");
        await frames(window, 3);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);

        await act(() => {
            grow(rowsOfVaryingHeights(2001));
        });
        await frames(window, 3);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
    });

    it("keeps a reader who moves to the top with the keyboard as an item arrives where they are", async () => {
        const { window, view, adjustment, grow } = await renderGrowingChat(ChatList, messagesUpTo(2000));
        await focusRow(window, view, 1999);

        await pressAsMessagesArrive("{Home}", grow, messagesUpTo(2001));
        await frames(window, 3);
        expect(adjustment.getValue()).toBe(0);

        for (const count of [2002, 2003]) {
            await act(() => {
                grow(messagesUpTo(count));
            });
            await frames(window, 3);
        }

        expect(adjustment.getValue()).toBe(0);
    });

    it.each(views)("keeps a %s at the later row the app moves the focus to as an item arrives", async (_name, View) => {
        const { window, view, adjustment, grow } = await renderGrowingChat(View, messagesUpTo(2000));
        await focusRow(window, view, 0);

        await act(() => {
            moveFocus(view, 1000);
            grow(messagesUpTo(2001));
        });
        await frames(window, 3);
        const movedTo = adjustment.getValue();
        expect(getPosition(adjustment).end - movedTo).toBeGreaterThan(1000);

        await act(() => {
            grow(messagesUpTo(2002));
        });
        await frames(window, 3);
        expect(adjustment.getValue()).toBe(movedTo);
    });

    it.each(views)(
        "keeps a reader of a %s where they are when the focus returns to a row below them",
        async (_name, View) => {
            const { window, view, adjustment, grow } = await renderGrowingChat(View, messagesUpTo(2000));
            const root = window.getRoot();

            if (!(root instanceof Gtk.Window)) {
                throw new Error("Expected the chat to sit in a window");
            }

            await focusRow(window, view, 1500);
            await act(() => {
                adjustment.setValue(0);
                root.setFocus(null);
            });
            await frames(window, 3);

            await act(() => {
                view.grabFocus();
                grow(messagesUpTo(2001));
            });
            await frames(window, 3);
            expect(adjustment.getValue()).toBe(0);
        },
    );
});
