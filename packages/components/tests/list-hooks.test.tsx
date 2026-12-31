import type * as Gio from "@gtkx/gi/gio";
import {
    type ItemFactoryRenderArgs,
    ItemObject,
    ListItemFactory,
    useItemFactory,
    useListModel,
} from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkBox,
    GtkColumnView,
    GtkColumnViewColumn,
    GtkLabel,
    GtkListView,
    GtkNoSelection,
    GtkScrolledWindow,
    GtkSingleSelection,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { act, render, renderHook, screen, waitFor } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { MountedText } from "./helpers/mounted-text.js";
import { labelTexts } from "./helpers/row-texts.js";
import { countRepeatedItems, getItemKeys } from "./helpers/selection-model.js";

type Word = { id: string; text: string };
type Splice = [position: number, removed: number, added: number];
type Log = { mounts: string[]; renders: string[]; splices: Splice[]; setups: number };
type RowShape = "word" | "position";

type WordListProps = {
    items: Word[];
    log: Log;
    shape?: RowShape | undefined;
    shouldRecycle?: boolean | undefined;
    selectionRef?: RefObject<Gtk.SingleSelection | null> | undefined;
    viewRef?: RefObject<Gtk.ListView | null> | undefined;
    height?: number | undefined;
};

type Paint = { rows: number; empty: number };

const dictionary: Map<string, Word> = new Map();

const wordFor = (id: string): Word => {
    const existing = dictionary.get(id);

    if (existing !== undefined) {
        return existing;
    }

    const created = { id, text: id };
    dictionary.set(id, created);

    return created;
};

const words = (...ids: string[]): Word[] => ids.map(wordFor);
const getKey = (item: Word): string => item.id;

function WordRow({ word, log, position }: { word: Word; log: Log; position?: number | undefined }): ReactNode {
    const [initial] = useState(word.text);

    useEffect(() => {
        log.renders.push(word.id);
    });

    useEffect(() => {
        log.mounts.push(initial);
    }, [log, initial]);

    return <GtkLabel label={`${position === undefined ? "" : `${String(position)}:`}${word.text}:${initial}`} />;
}

const useKeyedWords = (items: Word[]): Gio.ListModel => useListModel(items, { key: getKey });

function useLog(model: Gio.ListModel, factory: Gtk.SignalListItemFactory, log: Log): void {
    useLayoutEffect(() => {
        const spliced = model.connect("items-changed", (position: number, removed: number, added: number) => {
            log.splices.push([position, removed, added]);
        });

        const setUp = factory.connect("setup", () => {
            log.setups += 1;
        });

        return () => {
            model.disconnect(spliced);
            factory.disconnect(setUp);
        };
    }, [model, factory, log]);
}

function WordList({
    items,
    log,
    shape = "word",
    shouldRecycle,
    selectionRef,
    viewRef,
    height = 400,
}: WordListProps): ReactNode {
    const model = useListModel(items, { key: getKey });

    const render = useCallback(
        (args: ItemFactoryRenderArgs<Word>) =>
            shape === "word" ? (
                <WordRow word={args.item} log={log} />
            ) : (
                <WordRow word={args.item} log={log} position={args.position} />
            ),
        [log, shape],
    );

    const [factory, cells] = useItemFactory(render, { shouldRecycle });
    useLog(model, factory, log);

    return (
        <>
            <GtkScrolledWindow minContentHeight={height} maxContentHeight={height} minContentWidth={200}>
                <GtkListView
                    ref={viewRef}
                    model={
                        selectionRef === undefined ? (
                            <GtkNoSelection model={model} />
                        ) : (
                            <GtkSingleSelection ref={selectionRef} model={model} />
                        )
                    }
                    factory={factory}
                />
            </GtkScrolledWindow>
            {cells}
        </>
    );
}

function StringWords({ model, mounted }: { model: Gtk.StringList; mounted: Set<string> }): ReactNode {
    const render = useCallback(
        ({ item }: ItemFactoryRenderArgs<Gtk.StringObject>) => (
            <MountedText text={item.getString() ?? ""} mounted={mounted} />
        ),
        [mounted],
    );

    const [factory, cells] = useItemFactory(render);

    return (
        <>
            <GtkBox name="parent">
                <GtkListView name="words" model={<GtkNoSelection model={model} />} factory={factory} />
            </GtkBox>
            {cells}
        </>
    );
}

const renderWords = async (items: Word[], props: Omit<WordListProps, "items" | "log"> = {}) => {
    const log: Log = { mounts: [], renders: [], splices: [], setups: 0 };
    const draw = (next: Word[]): ReactNode => <WordList items={next} log={log} {...props} />;
    const { rerender, container } = await render(draw(items));

    const reset = (): void => {
        log.mounts.length = 0;
        log.renders.length = 0;
        log.splices.length = 0;
        log.setups = 0;
    };

    return {
        log,
        container,
        reset,
        to: async (next: Word[]) => {
            reset();
            await rerender(draw(next));
        },
        texts: (expected: string[]) =>
            waitFor(() => {
                expect(labelTexts(container)).toEqual(expected);
            }),
    };
};

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("useListModel", () => {
    it("splices only the rows that change and keeps the state of the others", async () => {
        const list = await renderWords(words("a", "b", "c"));
        await list.texts(["a:a", "b:b", "c:c"]);
        await list.to(words("a", "b", "c", "d"));
        await list.texts(["a:a", "b:b", "c:c", "d:d"]);
        expect(list.log.splices).toEqual([[3, 0, 1]]);
        expect(list.log.mounts).toEqual(["d"]);
        await list.to(words("a", "c", "d"));
        await list.texts(["a:a", "c:c", "d:d"]);
        expect(list.log.splices).toEqual([[1, 1, 0]]);
        expect(list.log.mounts).toEqual([]);
    });

    it("moves rows with their state in one splice over the rows they cross", async () => {
        const list = await renderWords(words("a", "b", "c", "d", "e", "f", "g", "h", "i"));
        await list.texts(["a:a", "b:b", "c:c", "d:d", "e:e", "f:f", "g:g", "h:h", "i:i"]);
        await list.to(words("b", "a", "c", "d", "e", "f", "g", "i", "h"));
        await list.texts(["b:b", "a:a", "c:c", "d:d", "e:e", "f:f", "g:g", "i:i", "h:h"]);

        expect(list.log.splices).toEqual([
            [0, 2, 2],
            [7, 2, 2],
        ]);

        expect(list.log.mounts).toEqual([]);
    });

    it("removes the rows it shows one stretch at a time, and keeps the state and selection of the rows between them", async () => {
        const selectionRef = createRef<Gtk.SingleSelection>();
        const list = await renderWords(words("a", "b", "c", "d", "e", "f"), { selectionRef });
        await list.texts(["a:a", "b:b", "c:c", "d:d", "e:e", "f:f"]);

        await act(() => {
            selectionRef.current?.setSelected(3);
        });

        await list.to(words("a", "d", "f"));
        await list.texts(["a:a", "d:d", "f:f"]);
        const selected = selectionRef.current?.getSelectedItem();

        expect(list.log.splices).toEqual([
            [1, 2, 0],
            [2, 1, 0],
        ]);

        expect(selected instanceof ItemObject ? selected.key : null).toBe("d");
        expect(list.log.mounts).toEqual([]);
    });

    it("keeps the selected item and every row's state through a re-sort", async () => {
        const selectionRef = createRef<Gtk.SingleSelection>();
        const items = words("a", "b", "c", "d", "e", "f");
        const list = await renderWords(items, { selectionRef });
        await list.texts(["a:a", "b:b", "c:c", "d:d", "e:e", "f:f"]);

        await act(() => {
            selectionRef.current?.setSelected(3);
        });

        await list.to(items.toReversed());
        await list.texts(["f:f", "e:e", "d:d", "c:c", "b:b", "a:a"]);
        const selected = selectionRef.current?.getSelectedItem();
        expect(selectionRef.current?.getSelected()).toBe(2);
        expect(selected instanceof ItemObject ? selected.key : null).toBe("d");
        expect(list.log.mounts).toEqual([]);
    });

    it.each([
        [4096, [[0, 4096, 4096]]],
        [
            4097,
            [
                [0, 4096, 4096],
                [4096, 1, 1],
            ],
        ],
    ])("reverses %i rows in one splice up to 4,096 rows, and in blocks of 4,096 rows above", async (count, splices) => {
        const items = words(...Array.from({ length: count }, (_, index) => `w${String(index)}`));
        const list = await renderWords(items);
        await list.to(items.toReversed());
        expect(list.log.splices).toEqual(splices);
    });

    it("keeps the object of a row that moves within one splice of a change of more than 4,096 rows", async () => {
        const items = words("first", ...Array.from({ length: 9000 }, (_, index) => `old${String(index)}`), "last");
        const added = words(...Array.from({ length: 4500 }, (_, index) => `new${String(index)}`));
        const { result, rerender } = await renderHook(useKeyedWords, { initialProps: items });
        const last = result.current.getItem(9001);
        await rerender([...added, ...words("last", "first")]);
        expect(result.current.getItem(4500)).toBe(last);
    });

    it("never shows one object at two positions while it splices a reorder of more than 4,096 rows", async () => {
        const items = words(...Array.from({ length: 4200 }, (_, index) => `w${String(index)}`));
        const { result, rerender } = await renderHook(useKeyedWords, { initialProps: items });
        const repeated: number[] = [countRepeatedItems(result.current)];

        result.current.connect("items-changed", () => {
            repeated.push(countRepeatedItems(result.current));
        });

        await rerender(items.toReversed());
        expect(repeated).toEqual([0, 0, 0]);
    });

    it("announces the item whose value changed, and renders only its row again", async () => {
        const items = words("a", "b");
        const list = await renderWords(items);
        await list.texts(["a:a", "b:b"]);
        await list.to([{ id: "a", text: "A" }, ...items.slice(1)]);
        await list.texts(["A:a", "b:b"]);
        expect(list.log.splices).toEqual([[0, 1, 1]]);
        expect(list.log.renders).toEqual(["a"]);
        expect(list.log.mounts).toEqual([]);
    });

    it("throws in development when two items have the same key", async () => {
        await expect(renderWords(words("a", "b", "a"))).rejects.toThrow();
    });

    it("gives each item with the same key its own row in production, and pairs them by their order", async () => {
        vi.stubEnv("NODE_ENV", "production");
        const selectionRef = createRef<Gtk.SingleSelection>();
        const first = { id: "a", text: "first" };
        const second = { id: "a", text: "second" };
        const other = { id: "b", text: "other" };
        const list = await renderWords([first, second, other], { selectionRef });
        await list.texts(["first:first", "second:second", "other:other"]);
        expect(countRepeatedItems(selectionRef.current)).toBe(0);
        expect(getItemKeys(selectionRef.current)).toEqual(["a", "a", "b"]);

        await act(() => {
            selectionRef.current?.setSelected(1);
        });

        await list.to([first, other, { id: "a", text: "changed" }]);
        await list.texts(["first:first", "other:other", "changed:second"]);
        expect(selectionRef.current?.getSelected()).toBe(2);
        expect(countRepeatedItems(selectionRef.current)).toBe(0);
        expect(list.log.mounts).toEqual([]);
        await list.to([other]);
        await list.texts(["other:other"]);
    });

    it('gives the keys 1 and "1", each repeated, their own rows in production', async () => {
        vi.stubEnv("NODE_ENV", "production");
        const { result } = await renderHook(() => useListModel([1, "1", 1, "1"], { key: (item) => item }));
        expect(countRepeatedItems(result.current)).toBe(0);
    });
});

describe("useItemFactory", () => {
    it("does not render a row that ignores its position when a row is inserted before it", async () => {
        const list = await renderWords(words("b", "c"));
        await list.texts(["b:b", "c:c"]);
        await list.to(words("a", "b", "c"));
        await list.texts(["a:a", "b:b", "c:c"]);
        expect(list.log.renders).toEqual(["a"]);
    });

    it("renders again a row that reads its position when a row is inserted before it", async () => {
        const list = await renderWords(words("b", "c"), { shape: "position" });
        await list.texts(["0:b:b", "1:c:c"]);
        await list.to(words("a", "b", "c"));
        await list.texts(["0:a:a", "1:b:b", "2:c:c"]);
        expect(list.log.mounts).toEqual(["a"]);
    });

    it.each([false, true])(
        "mounts new content on a rebind unless it recycles cells (shouldRecycle: %s)",
        async (shouldRecycle) => {
            const viewRef = createRef<Gtk.ListView>();
            const ids = Array.from({ length: 2000 }, (_, index) => String(index));
            const list = await renderWords(words(...ids), { shouldRecycle, viewRef, height: 120 });

            await waitFor(() => {
                expect(labelTexts(list.container)).toContain("0:0");
            });

            list.reset();

            await act(() => {
                viewRef.current?.scrollTo(1999, Gtk.ListScrollFlags.NONE, null);
            });

            await waitFor(() => {
                expect(labelTexts(list.container).some((text) => text.startsWith("1999:"))).toBe(true);
            });

            expect(list.log.renders.length).toBeGreaterThan(list.log.setups);
            expect(list.log.mounts.length > list.log.setups).toBe(!shouldRecycle);
        },
    );

    it("passes the model's own object and the tree row of any model", async () => {
        function TreeList(): ReactNode {
            const [model] = useState(() =>
                Gtk.TreeListModel.new(Gtk.StringList.new(["alpha", "beta"]), false, false, () => null),
            );

            const render = useCallback(
                ({ item, row }: ItemFactoryRenderArgs<Gtk.StringObject>) => (
                    <GtkLabel label={`${String(row?.getDepth())}:${item.getString()}`} />
                ),
                [],
            );

            const [factory, cells] = useItemFactory(render);

            return (
                <>
                    <GtkListView model={<GtkNoSelection model={model} />} factory={factory} />
                    {cells}
                </>
            );
        }

        const { container } = await render(<TreeList />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["0:alpha", "0:beta"]);
        });
    });

    it("types each item with its item class and checks the item of a tree row against it", async () => {
        const drawTree = ([factory, cells]: [Gtk.SignalListItemFactory, ReactNode]): ReactNode => (
            <>
                <GtkListView
                    model={
                        <GtkNoSelection
                            model={Gtk.TreeListModel.new(
                                Gtk.StringList.new(["alpha", "beta"]),
                                false,
                                false,
                                () => null,
                            )}
                        />
                    }
                    factory={factory}
                />
                {cells}
            </>
        );

        function Strings(): ReactNode {
            return drawTree(
                useItemFactory(
                    ({ item }) => {
                        expectTypeOf(item).toEqualTypeOf<Gtk.StringObject>();

                        return <GtkLabel label={item.getString()} />;
                    },
                    { itemClass: Gtk.StringObject },
                ),
            );
        }

        function Rows(): ReactNode {
            return drawTree(useItemFactory(() => null, { itemClass: Gtk.TreeListRow }));
        }

        const { container, rerender } = await render(<Strings />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["alpha", "beta"]);
        });

        await expect(rerender(<Rows />)).rejects.toThrow(TypeError);
    });

    it("renders the cells of a column view column", async () => {
        function Columns(): ReactNode {
            const model = useListModel(words("a", "b"), { key: getKey });
            const render = useCallback(({ item }: ItemFactoryRenderArgs<Word>) => <GtkLabel label={item.text} />, []);
            const [factory, cells] = useItemFactory(render);

            return (
                <>
                    <GtkColumnView model={<GtkNoSelection model={model} />}>
                        <GtkColumnViewColumn title="Word" factory={factory} />
                    </GtkColumnView>
                    {cells}
                </>
            );
        }

        const { container } = await render(<Columns />);

        await waitFor(() => {
            expect(labelTexts(container)).toEqual(["Word", "a", "b"]);
        });
    });

    it("unmounts the cells of the rows a model not from useListModel removes while the test still holds those rows", async () => {
        const mounted = new Set<string>();
        const model = Gtk.StringList.new(["one", "two", "three"]);
        await render(<StringWords model={model} mounted={mounted} />);
        const rows = await screen.findAllByRole(Gtk.AccessibleRole.LIST_ITEM);

        await act(() => {
            model.splice(1, 2, []);
        });

        expect(rows.filter((row) => row.getParent() === null)).not.toEqual([]);
        expect(mounted).toEqual(new Set(["one"]));
    });

    it("keeps the cells of a view that leaves its window and comes back", async () => {
        const mounted = new Set<string>();
        await render(<StringWords model={Gtk.StringList.new(["one", "two"])} mounted={mounted} />);
        const one = await screen.findByText("one");
        const parent = screen.getByName("parent", { as: Gtk.Box });
        const view = screen.getByName("words", { as: Gtk.ListView });

        await act(() => {
            parent.remove(view);
        });

        expect(mounted).toEqual(new Set(["one", "two"]));

        await act(() => {
            parent.append(view);
        });

        expect(screen.getByText("one")).toBe(one);
        expect(mounted).toEqual(new Set(["one", "two"]));
    });
});

describe("ListItemFactory", () => {
    function StatefulText({ text }: { text: string }): ReactNode {
        const [initial] = useState(text);

        return <GtkLabel label={`${text}:${initial}`} />;
    }

    it.each([false, true])(
        "keeps a cell's state with its list item only when it recycles (%s)",
        async (shouldRecycle) => {
            const viewRef = createRef<Gtk.ListView>();
            const strings = Array.from({ length: 2000 }, (_, index) => String(index));

            const { container } = await render(
                <GtkScrolledWindow minContentHeight={120} maxContentHeight={120} minContentWidth={200}>
                    <GtkListView
                        ref={viewRef}
                        model={<GtkNoSelection model={<GtkStringList strings={strings} />} />}
                        factory={
                            <ListItemFactory<Gtk.StringObject>
                                shouldRecycle={shouldRecycle}
                                renderItem={({ item }) => <StatefulText text={item.getString() ?? ""} />}
                            />
                        }
                    />
                </GtkScrolledWindow>,
            );

            await act(() => {
                viewRef.current?.scrollTo(1999, Gtk.ListScrollFlags.NONE, null);
            });

            await waitFor(() => {
                expect(labelTexts(container).some((text) => text.startsWith("1999:"))).toBe(true);
            });

            const carried = labelTexts(container).filter((text) => {
                const [shown, initial] = text.split(":");

                return shown !== initial;
            });

            expect(carried.length > 0).toBe(shouldRecycle);
        },
    );
});

describe("a list mounted into a shown window", () => {
    const strings = Array.from({ length: 20 }, (_, index) => `Row ${String(index)}`);
    const items = strings.map((text) => ({ id: text, text }));

    function HookList({ viewRef }: { viewRef: RefObject<Gtk.ListView | null> }): ReactNode {
        const model = useListModel(items, { key: getKey });
        const render = useCallback(({ item }: ItemFactoryRenderArgs<Word>) => <GtkLabel label={item.text} />, []);
        const [factory, cells] = useItemFactory(render);

        return (
            <>
                <GtkListView ref={viewRef} model={<GtkNoSelection model={model} />} factory={factory} />
                {cells}
            </>
        );
    }

    function FactoryList({ viewRef }: { viewRef: RefObject<Gtk.ListView | null> }): ReactNode {
        return (
            <GtkListView
                ref={viewRef}
                model={<GtkNoSelection model={<GtkStringList strings={strings} />} />}
                factory={
                    <ListItemFactory<Gtk.StringObject>
                        renderItem={({ item }) => <GtkLabel label={item.getString() ?? ""} />}
                    />
                }
            />
        );
    }

    function Late({ children, onReady }: { children: ReactNode; onReady: (show: () => void) => void }): ReactNode {
        const [isShown, setIsShown] = useState(false);

        useEffect(() => {
            onReady(() => {
                setIsShown(true);
            });
        }, [onReady]);

        return isShown ? children : null;
    }

    const getPaint = (view: Gtk.ListView): Paint => {
        const paint: Paint = { rows: 0, empty: 0 };

        for (let row = view.getFirstChild(); row !== null; row = row.getNextSibling()) {
            paint.rows += 1;
            paint.empty += row.getFirstChild() instanceof Gtk.Label ? 0 : 1;
        }

        return paint;
    };

    const firstPaint = (container: Gtk.Widget, viewRef: RefObject<Gtk.ListView | null>): Promise<Paint> =>
        new Promise((resolve) => {
            const clock = container.getFrameClock();

            if (clock === null) {
                throw new Error("Expected the container to be realized");
            }

            const handler = clock.connect("after-paint", () => {
                const view = viewRef.current;

                if (view?.getMapped() !== true) {
                    return;
                }

                clock.disconnect(handler);
                resolve(getPaint(view));
            });
        });

    it.each([
        ["useItemFactory", HookList],
        ["ListItemFactory", FactoryList],
    ])("paints the rows of %s in its first frame", async (_name, List) => {
        const viewRef = createRef<Gtk.ListView>();
        const late = { show: (): void => undefined };

        const { container } = await render(
            <Late
                onReady={(show) => {
                    late.show = show;
                }}
            >
                <List viewRef={viewRef} />
            </Late>,
        );

        const painted = firstPaint(container, viewRef);
        late.show();
        const paint = await painted;
        expect(paint.rows).toBeGreaterThan(0);
        expect(paint.empty).toBe(0);
    });
});
