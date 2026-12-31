import {
    ColumnView,
    GridView,
    type ListItem,
    type ListSection,
    ListView,
    useItemFactory,
    useListModel,
    useStickToEnd,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel, GtkListView, GtkNoSelection, GtkPopover, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { createPortal, useAfterLayout } from "@gtkx/react";
import { act, render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useImperativeHandle, useState } from "react";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";
import { recordPaints } from "./helpers/paints.js";
import { clickWithPointer } from "./helpers/real-click.js";

type Message = ListItem<string>;

type ViewProps = {
    messages: Message[];
    viewRef: RefObject<Gtk.ListView | null>;
    follows?: boolean;
    onFollowingChanged?: ((isFollowing: boolean) => void) | undefined;
};

type View = (props: ViewProps) => ReactNode;
type Position = { value: number; end: number };
type Grow = (messages: Message[]) => void;

const sectionedViews: [string, (props: { sections: ListSection<string, string>[] }) => ReactNode][] = [
    [
        "ListView",
        ({ sections }) => (
            <ListView sections={sections} renderHeader={renderSection} renderItem={renderMessage} shouldStickToEnd />
        ),
    ],
    [
        "ColumnView",
        ({ sections }) => (
            <ColumnView
                sections={sections}
                renderHeader={renderSection}
                columns={[{ id: "text", title: "Text", renderCell: renderMessage }]}
                shouldStickToEnd
            />
        ),
    ],
];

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

const rowsOfHeights = (heights: number[]): Message[] =>
    heights.map((height, index) => ({ id: `row ${String(index)}`, value: String(height) }));

const renderSizedRow = ({ item }: { item: string }): ReactNode => (
    <GtkLabel label={item} heightRequest={Number(item)} />
);

const renderAnswer = ({ item }: { item: string }): ReactNode => (
    <GtkBox orientation={Gtk.Orientation.VERTICAL} heightRequest={Number(item)}>
        <GtkButton label={`Copy ${item}`} marginTop={60} />
        <GtkLabel label={`Answer ${item}`} />
    </GtkBox>
);

const NativeList: View = ({ messages, follows = true }) => {
    const [view, setView] = useState<Gtk.ListView | null>(null);
    const model = useListModel(messages, { key: (message) => message.id });
    const [factory, cells] = useItemFactory<Message>(({ item }) => renderMessage({ item: item.value }));
    useStickToEnd(follows ? view : null);

    return (
        <>
            <GtkListView ref={setView} model={<GtkNoSelection model={model} />} factory={factory} />
            {cells}
        </>
    );
};

const LabelList = ({ model }: { model: Gtk.SelectionModel }): ReactNode => {
    const [view, setView] = useState<Gtk.ListView | null>(null);

    const [factory, cells] = useItemFactory(({ item }) => renderMessage({ item: item.getString() }), {
        itemClass: Gtk.StringObject,
    });

    useStickToEnd(view);

    return (
        <>
            <GtkListView ref={setView} model={model} factory={factory} />
            {cells}
        </>
    );
};

const viewsWith = (renderItem: (props: { item: string }) => ReactNode): Record<"list" | "grid" | "column", View> => ({
    list: ({ messages, viewRef, follows = true, onFollowingChanged }) => (
        <ListView
            ref={viewRef}
            items={messages}
            renderItem={renderItem}
            shouldStickToEnd={follows}
            onFollowingChanged={onFollowingChanged}
        />
    ),
    grid: ({ messages, follows = true, onFollowingChanged }) => (
        <GridView
            items={messages}
            renderItem={renderItem}
            maxColumns={1}
            shouldStickToEnd={follows}
            onFollowingChanged={onFollowingChanged}
        />
    ),
    column: ({ messages, follows = true, onFollowingChanged }) => (
        <ColumnView
            items={messages}
            columns={[{ id: "text", title: "Text", renderCell: renderItem }]}
            shouldStickToEnd={follows}
            onFollowingChanged={onFollowingChanged}
        />
    ),
});

const { list: ChatList, grid: ChatGrid, column: ChatColumns } = viewsWith(renderMessage);
const { list: NoteList, grid: NoteGrid, column: NoteColumns } = viewsWith(renderNote);
const { list: SizedList, grid: SizedGrid, column: SizedColumns } = viewsWith(renderSizedRow);
const { list: AnswerList, grid: AnswerGrid, column: AnswerColumns } = viewsWith(renderAnswer);

const views: [string, View][] = [
    ["ListView", ChatList],
    ["GridView", ChatGrid],
    ["ColumnView", ChatColumns],
    ["GtkListView through useStickToEnd", NativeList],
];

const noteViews: [string, View][] = [
    ["ListView", NoteList],
    ["GridView", NoteGrid],
    ["ColumnView", NoteColumns],
];

const sizedViews: [string, View][] = [
    ["ListView", SizedList],
    ["GridView", SizedGrid],
    ["ColumnView", SizedColumns],
];

const answerViews: [string, View][] = [
    ["ListView", AnswerList],
    ["GridView", AnswerGrid],
    ["ColumnView", AnswerColumns],
];

const answerClicks = answerViews.flatMap(([name, View]) => [
    [
        name,
        "a button",
        { View, click: () => userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Copy 2000" })) },
    ] as const,
    [name, "its text", { View, click: () => clickWithPointer(screen.getByText("Answer 2000")) }] as const,
]);

const Chat = ({
    View,
    scrolled,
    height,
    ...props
}: ViewProps & { View: View; scrolled: RefObject<Gtk.ScrolledWindow | null>; height: number }): ReactNode => (
    <GtkScrolledWindow ref={scrolled} minContentHeight={height} maxContentHeight={height} minContentWidth={200}>
        <View {...props} />
    </GtkScrolledWindow>
);

const ChatOpenedAtRow = ({ View, position }: { View: View; position: number }): ReactNode => {
    const [scrolled, setScrolled] = useState<Gtk.ScrolledWindow | null>(null);

    useAfterLayout(scrolled, (window) => {
        scrollTo(window.getChild(), position, Gtk.ListScrollFlags.NONE);
    });

    return (
        <GtkScrolledWindow ref={setScrolled} name="chat" minContentHeight={200} maxContentHeight={200}>
            <View messages={messagesUpTo(40)} viewRef={createRef()} />
        </GtkScrolledWindow>
    );
};

const renderSection = ({ section }: { section: string }): ReactNode => <GtkLabel label={section} heightRequest={40} />;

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

const countLayouts = async (window: Gtk.ScrolledWindow): Promise<number> => {
    const surface = window.getNative()?.getSurface();
    let layouts = 0;

    const onLayout = (): void => {
        layouts++;
    };

    surface?.on("layout", onLayout);
    await frames(window, 10);
    surface?.off("layout", onLayout);

    return layouts;
};

const renderChat = async (View: View, messages: Message[], initialHeight = 200, initiallyFollows = true) => {
    const scrolled = createRef<Gtk.ScrolledWindow>();
    const viewRef = createRef<Gtk.ListView>();

    const draw = (next: Message[], height: number, follows: boolean): ReactNode => (
        <Chat View={View} messages={next} viewRef={viewRef} scrolled={scrolled} height={height} follows={follows} />
    );

    const { rerender } = await render(draw(messages, initialHeight, initiallyFollows));
    const window = mounted(scrolled);
    await frames(window, 3);

    return {
        window,
        viewRef,
        adjustment: window.getVadjustment(),
        rerender: async (next: Message[], height = initialHeight, follows = true) => {
            await rerender(draw(next, height, follows));
            await frames(window, 3);
        },
    };
};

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

const scrollTo = (view: Gtk.Widget | null, position: number, flags: Gtk.ListScrollFlags): void => {
    if (view instanceof Gtk.ColumnView) {
        view.scrollTo(position, null, flags, null);
    } else if (view instanceof Gtk.ListView || view instanceof Gtk.GridView) {
        view.scrollTo(position, flags, null);
    }
};

const moveFocus = (view: Gtk.Widget, position: number): void => {
    scrollTo(view, position, Gtk.ListScrollFlags.FOCUS);
};

const focusRow = async (window: Gtk.ScrolledWindow, view: Gtk.Widget, position: number): Promise<void> => {
    await act(() => {
        moveFocus(view, position);
    });

    await frames(window, 3);
};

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
        const paints = recordPaints(window, () => getPosition(adjustment));

        for (let count = 11; count <= 16; count++) {
            await rerender(messagesUpTo(count));
        }

        expect(adjustment.getUpper()).toBeGreaterThanOrEqual(16 * 40);
        expect(paints.length).toBeGreaterThan(0);
        expect(paints.filter(({ value, end }) => value !== end)).toEqual([]);
    });

    it.each(noteViews)("keeps a %s at its end while rows of varying heights arrive in bursts", async (_name, View) => {
        const { adjustment, rerender } = await renderChat(View, notesUpTo(5));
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

    it("stays where the user scrolled while a popover of the app opens in the view", async () => {
        const popover = createRef<Gtk.Popover>();
        const { window, viewRef, adjustment } = await renderChat(ChatList, messagesUpTo(20));

        await render(
            createPortal(
                <GtkPopover ref={popover}>
                    <GtkLabel focusable label="Details" />
                </GtkPopover>,
                mounted(viewRef),
            ),
        );

        await userEvent.scroll(window, { y: -100 });
        const scrolledTo = adjustment.getValue();

        await act(() => {
            mounted(popover).popup();
        });

        await frames(window, 3);
        expect(screen.getByText("Details")).toBeVisible();
        expect(adjustment.getValue()).toBe(scrolledTo);
        expect(getPosition(adjustment).end).toBeGreaterThan(scrolledTo);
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
        const paints = recordPaints(window, () => getPosition(adjustment));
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

    it.each(views)("follows a %s to its end when the focus moves to an item that just arrived", async (_name, View) => {
        const { window, view, adjustment, grow } = await renderGrowingChat(View, messagesUpTo(100));
        await focusRow(window, view, 0);
        const offsets: number[] = [];

        for (const first of [1, 2]) {
            await act(() => {
                grow(messagesUpTo(first + 100).slice(first));
            });

            moveFocus(view, 99);
            await frames(window, 3);
            const { value, end } = getPosition(adjustment);
            offsets.push(end - value);
        }

        expect(getPosition(adjustment).end).toBeGreaterThan(1000);
        expect(offsets).toEqual([0, 0]);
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

    it.each(sizedViews)("settles at the end of a %s whose last row outgrows its viewport", async (_name, View) => {
        const { window, adjustment, rerender } = await renderChat(View, rowsOfHeights([150, 150, 100]));

        for (const heights of [
            [150, 150, 500],
            [150, 150, 500, 600],
        ]) {
            await rerender(rowsOfHeights(heights));
            expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
            expect(await countLayouts(window)).toBe(0);
        }

        expect(adjustment.getUpper()).toBeGreaterThanOrEqual(1400);
    });

    it.each(sizedViews)("keeps a %s at its end when its last row grows as another shrinks", async (_name, View) => {
        const heightsWithTall = (tall: number, count: number): number[] =>
            Array.from({ length: count }, (_, index) => (index === tall ? 90 : 40));

        const { adjustment, rerender } = await renderChat(View, rowsOfHeights(heightsWithTall(57, 60)));
        const { end } = getPosition(adjustment);
        await rerender(rowsOfHeights(heightsWithTall(59, 60)));
        expect(getPosition(adjustment)).toEqual({ value: end, end });
        await rerender(rowsOfHeights(heightsWithTall(59, 70)));
        expect(getPosition(adjustment).end).toBeGreaterThan(end);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
    });

    it.each(sectionedViews)("opens a %s with sections at its end and lets the user go", async (_name, View) => {
        const edges: Gtk.PositionType[] = [];

        const draw = (count: number): ReactNode => (
            <GtkScrolledWindow
                name="chat"
                minContentHeight={200}
                maxContentHeight={200}
                onEdgeReached={(edge) => edges.push(edge)}
            >
                <View
                    sections={[
                        { id: "old", value: "Yesterday", data: messagesUpTo(30, "old") },
                        { id: "new", value: "Today", data: messagesUpTo(count) },
                    ]}
                />
            </GtkScrolledWindow>
        );

        const { rerender } = await render(draw(5));
        const window = screen.getByName("chat", { as: Gtk.ScrolledWindow });
        const adjustment = window.getVadjustment();
        await frames(window, 3);
        expect(getPosition(adjustment).end).toBeGreaterThan(30 * 40);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
        expect(edges).not.toContain(Gtk.PositionType.TOP);

        await act(() => {
            adjustment.setValue(0);
        });

        await rerender(draw(8));
        await frames(window, 3);
        expect(adjustment.getValue()).toBe(0);
    });

    it.each(views)("shows the row that the app scrolls a %s to as it opens", async (_name, View) => {
        await render(<ChatOpenedAtRow View={View} position={10} />);
        const window = screen.getByName("chat", { as: Gtk.ScrolledWindow });
        await frames(window, 5);
        const { value, end } = getPosition(window.getVadjustment());
        const rowHeight = window.getVadjustment().getUpper() / 40;
        expect(value).toBeGreaterThan(0);
        expect(value).toBeLessThanOrEqual(10 * rowHeight);
        expect(end - value).toBeGreaterThan(20 * rowHeight);
    });

    it.each(views)("follows a %s once turned on, only when it is at its end", async (_name, View) => {
        const { adjustment, rerender } = await renderChat(View, messagesUpTo(100), 200, false);

        await act(() => {
            adjustment.setValue(1000);
        });

        await rerender(messagesUpTo(100), 200, true);
        await rerender(messagesUpTo(101), 200, true);
        expect(adjustment.getValue()).toBe(1000);
        await rerender(messagesUpTo(101), 200, false);

        await act(() => {
            adjustment.setValue(adjustment.getUpper());
        });

        await rerender(messagesUpTo(101), 200, true);
        await rerender(messagesUpTo(110), 200, true);
        expect(getPosition(adjustment).end).toBeGreaterThan(1000);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
    });

    it.each(views)("keeps a %s at its end as its focused row leaves with the oldest ones", async (_name, View) => {
        const { window, view, adjustment, grow } = await renderGrowingChat(View, messagesUpTo(100));
        await focusRow(window, view, 97);

        await act(() => {
            adjustment.setValue(adjustment.getUpper());
        });

        const offsets: number[] = [];

        for (const first of [40, 98, 110, 300]) {
            await act(() => {
                grow(messagesUpTo(first + 100).slice(first));
            });

            await frames(window, 3);
            const { value, end } = getPosition(adjustment);
            offsets.push(end - value);
        }

        expect(getPosition(adjustment).end).toBeGreaterThan(1000);
        expect(offsets).toEqual([0, 0, 0, 0]);
    });

    it.each(views)("keeps a reader of a %s where they are when its focused last row leaves", async (_name, View) => {
        const { window, view, adjustment, grow } = await renderGrowingChat(View, messagesUpTo(100));
        await focusRow(window, view, 99);

        await act(() => {
            adjustment.setValue(1000);
        });

        await frames(window, 3);

        for (const last of ["sent", "read"]) {
            await act(() => {
                grow([...messagesUpTo(99), ...messagesUpTo(1, last)]);
            });

            await frames(window, 3);
        }

        expect(adjustment.getValue()).toBe(1000);
    });

    it("leaves a reader above the end when the focused last item of the app's own model is replaced", async () => {
        const items = Gtk.StringList.new(messagesUpTo(100).map(({ value }) => value));
        const scrolled = createRef<Gtk.ScrolledWindow>();

        await render(
            <GtkScrolledWindow ref={scrolled} minContentHeight={200} maxContentHeight={200}>
                <LabelList model={new Gtk.NoSelection({ model: items })} />
            </GtkScrolledWindow>,
        );

        const window = mounted(scrolled);
        const view = window.getChild();
        const adjustment = window.getVadjustment();

        if (view === null) {
            throw new Error("Expected the scrolled window to have a child");
        }

        await frames(window, 3);
        await focusRow(window, view, 99);

        await act(() => {
            adjustment.setValue(1000);
        });

        await frames(window, 3);

        for (const last of ["sent", "read"]) {
            await act(() => {
                items.splice(99, 1, [last]);
            });

            await frames(window, 3);
        }

        expect(getPosition(adjustment).end).toBeGreaterThan(1000);
        expect(adjustment.getValue()).toBeLessThanOrEqual(1000);
    });

    it.each(views)("follows a %s again after it is emptied at its top", async (_name, View) => {
        const { window, adjustment, rerender } = await renderChat(View, messagesUpTo(100));
        const offsets: number[] = [];

        for (const left of [0, 2]) {
            await act(() => {
                adjustment.setValue(0);
            });

            await frames(window, 3);
            await rerender(messagesUpTo(left));
            await rerender(messagesUpTo(100));
            const { value, end } = getPosition(adjustment);
            offsets.push(end - value);
        }

        expect(getPosition(adjustment).end).toBeGreaterThan(1000);
        expect(offsets).toEqual([0, 0]);
    });

    it.each(answerClicks)(
        "keeps a reader in the tall last row of a %s who clicks %s",
        async (_name, _what, options) => {
            const { window, adjustment, rerender } = await renderChat(options.View, rowsOfHeights([100, 2000]));

            await act(() => {
                adjustment.setValue(150);
            });

            await frames(window, 3);
            await options.click();
            await frames(window, 3);
            const offsets = [Math.abs(adjustment.getValue() - 150)];
            await rerender(rowsOfHeights([100, 2000, 60]));
            offsets.push(Math.abs(adjustment.getValue() - 150));
            expect(getPosition(adjustment).end).toBeGreaterThan(1900);
            expect(Math.max(...offsets)).toBeLessThanOrEqual(1);
        },
    );

    it.each(answerViews)("goes to the end of the tall last row of a %s when End is pressed", async (_name, View) => {
        const { window, view, adjustment, grow } = await renderGrowingChat(View, rowsOfHeights([100, 2000]));
        await focusRow(window, view, 0);

        await act(() => {
            adjustment.setValue(0);
        });

        await userEvent.keyboard("{End}");
        await frames(window, 3);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);

        await act(() => {
            grow(rowsOfHeights([100, 2000, 500]));
        });

        await frames(window, 3);
        expect(getPosition(adjustment).end).toBeGreaterThan(2300);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
    });

    it.each(sizedViews)("reaches the end of a %s after a jump over rows of varying heights", async (_name, View) => {
        const heights = Array.from({ length: 1001 }, (_, index) => (index % 3 === 0 ? 60 : 30));
        const rows = rowsOfHeights(heights.slice(0, 1000));
        const { window, adjustment, rerender } = await renderChat(View, rows, 300, false);

        await act(() => {
            adjustment.setValue(adjustment.getUpper() / 2);
        });

        await rerender(rows);

        await act(() => {
            adjustment.setValue(adjustment.getUpper());
        });

        await frames(window, 5);
        expect(getPosition(adjustment).end).toBeGreaterThan(20_000);
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
        await rerender(rowsOfHeights(heights));
        expect(getPosition(adjustment).value).toBe(getPosition(adjustment).end);
    });

    it("stays where the app scrolls right after it reaches the end", async () => {
        const { window, adjustment, rerender } = await renderChat(SizedList, rowsOfVaryingHeights(1000));

        await act(() => {
            adjustment.setValue(0);
        });

        await frames(window, 3);

        await act(() => {
            adjustment.setValue(adjustment.getUpper());
            adjustment.setValue(1000);
        });

        await rerender(rowsOfVaryingHeights(1001));
        expect(adjustment.getValue()).toBeLessThan(2000);
        expect(getPosition(adjustment).end).toBeGreaterThan(20_000);
    });
});

describe("onFollowingChanged", () => {
    it.each(sizedViews)("reports whether a %s follows its end", async (_name, View) => {
        const changes: boolean[] = [];
        const Reporting: View = (props) => <View {...props} onFollowingChanged={(is) => changes.push(is)} />;
        const tallRows = rowsOfHeights([100, 100, 2000]);
        const { window, adjustment, rerender } = await renderChat(Reporting, tallRows);
        expect(changes).toEqual([true]);
        await rerender(rowsOfHeights([100, 100, 2000, 60, 2000]));
        expect(changes).toEqual([true]);
        await userEvent.scroll(window, { y: -100 });
        await frames(window, 3);
        expect(changes).toEqual([true, false]);

        await act(() => {
            adjustment.setValue(adjustment.getUpper());
        });

        await frames(window, 3);
        expect(changes).toEqual([true, false, true]);
        await rerender(tallRows, 200, false);
        expect(changes).toEqual([true, false, true, false]);
        await rerender(tallRows, 200, true);
        expect(changes).toEqual([true, false, true, false, true]);
    });

    it("reports nothing for a view that keeps to no edge or that leaves", async () => {
        const changes: boolean[] = [];

        const draw = (follows: boolean): ReactNode => (
            <ChatList
                messages={messagesUpTo(5)}
                viewRef={createRef()}
                follows={follows}
                onFollowingChanged={(isFollowing) => changes.push(isFollowing)}
            />
        );

        const { rerender } = await render(draw(false));
        expect(changes).toEqual([]);
        await rerender(draw(true));
        await rerender(<GtkLabel label="Gone" />);
        expect(changes).toEqual([true]);
    });
});
