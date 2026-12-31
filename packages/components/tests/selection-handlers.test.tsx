import { ColumnView, GridView, type ListItem, ListView } from "@gtkx/components";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";
import { flushSync } from "@gtkx/react";
import { act, render, screen, userEvent } from "@gtkx/testing";
import { type ReactNode, startTransition, useEffect, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it } from "vitest";
import { frames } from "./helpers/frames.js";
import { getSelectionModel } from "./helpers/selection-model.js";

type View = Gtk.ListView | Gtk.GridView | Gtk.ColumnView;

type ViewProps = {
    items: ListItem<string>[];
    selectionMode?: Gtk.SelectionMode;
    selectedIds?: string[];
    onSelectionChanged?: (ids: string[]) => void;
};

type ViewDraw = (ref: (view: View | null) => void, props: ViewProps) => ReactNode;
type Answer = Partial<ViewProps> | "no view";
type Select = (view: View) => Promise<void>;
type SetView = (view: View | null) => void;
type AppProps = { draw: ViewDraw; setView: SetView };
type Commit = (update: () => void) => void;

const items: ListItem<string>[] = Array.from({ length: 30 }, (_, index) => ({
    id: String(index),
    value: `note ${String(index)}`,
}));

const views: [string, ViewDraw][] = [
    ["ListView", (ref, props) => <ListView ref={ref} renderItem={renderNote} {...props} />],
    ["GridView", (ref, props) => <GridView ref={ref} maxColumns={1} renderItem={renderNote} {...props} />],
    [
        "ColumnView",
        (ref, props) => (
            <ColumnView ref={ref} columns={[{ id: "note", title: "Note", renderCell: renderNote }]} {...props} />
        ),
    ],
];

const selections: [string, Select][] = [
    [
        "a click",
        async () => {
            await userEvent.click(screen.getByText("note 28"));
        },
    ],
    [
        "an arrow key",
        async () => {
            await userEvent.keyboard("{ArrowUp}");
        },
    ],
    [
        "scrollTo",
        async (view) => {
            await act(() => {
                if (view instanceof Gtk.ColumnView) {
                    view.scrollTo(28, null, Gtk.ListScrollFlags.SELECT, null);
                } else {
                    view.scrollTo(28, Gtk.ListScrollFlags.SELECT, null);
                }
            });
        },
    ],
];

const renderNote = ({ item }: { item: string }): ReactNode => <GtkLabel label={item} heightRequest={40} />;

const Answering = ({ draw, setView, answer, commit }: AppProps & { answer: Answer; commit: Commit }): ReactNode => {
    const [hasAnswered, setHasAnswered] = useState(false);

    if (hasAnswered && answer === "no view") {
        return <GtkLabel label="closed" />;
    }

    const onSelectionChanged = (): void => {
        commit(() => {
            setHasAnswered(true);
        });
    };

    return (
        <GtkScrolledWindow minContentHeight={200} maxContentHeight={200}>
            {draw(setView, {
                items,
                selectedIds: ["29"],
                onSelectionChanged,
                ...(hasAnswered && answer !== "no view" ? answer : {}),
            })}
        </GtkScrolledWindow>
    );
};

const renderView = async (app: (setView: SetView) => ReactNode): Promise<View> => {
    const shown: { view: View | null } = { view: null };

    const setView = (view: View | null): void => {
        shown.view = view ?? shown.view;
    };

    await render(app(setView));

    if (shown.view === null) {
        throw new TypeError("Expected the component to render its view");
    }

    return shown.view;
};

const commitLater: Commit = (update) => {
    update();
};

const renderAnswering = async (draw: ViewDraw, answer: Answer, commit = commitLater): Promise<View> => {
    const view = await renderView((setView) => (
        <Answering draw={draw} setView={setView} answer={answer} commit={commit} />
    ));

    await act(() => {
        if (view instanceof Gtk.ColumnView) {
            view.scrollTo(29, null, Gtk.ListScrollFlags.FOCUS, null);
        } else {
            view.scrollTo(29, Gtk.ListScrollFlags.FOCUS, null);
        }
    });

    await frames(view, 3);

    return view;
};

const EffectSelecting = ({ draw, setView }: AppProps): ReactNode => {
    const [view, setShownView] = useState<View | null>(null);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    useEffect(() => {
        setView(view);
        view?.getModel()?.selectItem(1, false);
        view?.getModel()?.selectItem(2, false);
    }, [view, setView]);

    return draw(setShownView, {
        items: items.slice(0, 4),
        selectionMode: Gtk.SelectionMode.MULTIPLE,
        selectedIds,
        onSelectionChanged: setSelectedIds,
    });
};

const HiddenRowKeeping = ({ draw, setView }: AppProps): ReactNode => {
    const [selectedIds, setSelectedIds] = useState(["hidden"]);

    const onSelectionChanged = (ids: string[]): void => {
        startTransition(() => {
            setSelectedIds(["hidden", ...ids]);
        });
    };

    return draw(setView, { items: items.slice(0, 4), selectedIds, onSelectionChanged });
};

const TransitionAdopting = ({ draw, setView }: AppProps): ReactNode => {
    const [selectedIds, setSelectedIds] = useState(["0"]);

    const onSelectionChanged = (ids: string[]): void => {
        startTransition(() => {
            setSelectedIds(ids);
        });
    };

    return draw(setView, {
        items: items.slice(0, 4),
        selectionMode: Gtk.SelectionMode.MULTIPLE,
        selectedIds,
        onSelectionChanged,
    });
};

const DeselectedRowRemoving = ({ draw, setView }: AppProps): ReactNode => {
    const [selectedIds, setSelectedIds] = useState(["0", "1", "2", "3"]);

    return draw(setView, {
        items: items.filter((item) => selectedIds.includes(item.id)),
        selectionMode: Gtk.SelectionMode.MULTIPLE,
        selectedIds,
        onSelectionChanged: setSelectedIds,
    });
};

const getSelected = (view: View): number[] => {
    const selection = getSelectionModel({ current: view }).getSelection();

    return Array.from({ length: Number(selection.getSize()) }, (_, index) => selection.getNth(index));
};

describe.each(views)("a %s whose app answers a selection", (_view, draw) => {
    it.each(selections)("with fewer items after %s shows them", async (_name, select) => {
        const view = await renderAnswering(draw, { items: items.slice(0, 2), selectedIds: ["1"] });
        await select(view);
        await frames(view, 3);
        expect(getSelectionModel({ current: view }).getNItems()).toBe(2);
        expect(getSelected(view)).toEqual([1]);
    });

    it.each(selections)("with fewer items in flushSync after %s shows them", async (_name, select) => {
        const view = await renderAnswering(draw, { items: items.slice(0, 2), selectedIds: ["1"] }, flushSync);
        await select(view);
        await frames(view, 3);
        expect(getSelected(view)).toEqual([1]);
    });

    it.each(selections)("with another selectionMode after %s selects in that mode", async (_name, select) => {
        const view = await renderAnswering(draw, {
            selectionMode: Gtk.SelectionMode.MULTIPLE,
            selectedIds: ["27", "28"],
        });

        await select(view);
        await frames(view, 3);
        expect(getSelected(view)).toEqual([27, 28]);
    });

    it.each(selections)("without the view after %s removes it", async (_name, select) => {
        const view = await renderAnswering(draw, "no view");
        await select(view);
        expect(screen.queryAllByText("closed")).toHaveLength(1);
        expect(view.getRoot()).toBeNull();
    });
});

describe.each(views)("a %s", (_view, draw) => {
    it("keeps every row that one effect selects", async () => {
        const view = await renderView((setView) => <EffectSelecting draw={draw} setView={setView} />);
        expect(getSelected(view)).toEqual([1, 2]);
    });

    it("keeps a click that the app adopts in a transition next to the id of a missing row", async () => {
        const view = await renderView((setView) => <HiddenRowKeeping draw={draw} setView={setView} />);
        await userEvent.click(screen.getByText("note 2"));
        expect(getSelected(view)).toEqual([2]);
    });

    it.skipIf(future.v3ControlledRestore)("keeps rows selected in turn before a transition commits", async () => {
        const view = await renderView((setView) => <TransitionAdopting draw={draw} setView={setView} />);

        await act(() => {
            view.getModel()?.selectItem(1, false);
            view.getModel()?.selectItem(2, false);
        });

        expect(getSelected(view)).toEqual([0, 1, 2]);
    });

    it("deselects the given options when the app removes rows as they are deselected", async () => {
        const view = await renderView((setView) => <DeselectedRowRemoving draw={draw} setView={setView} />);
        await userEvent.deselectOptions(view, [0, 1]);
        expect(getSelected(view)).toEqual([0, 1]);
        expect(screen.queryAllByText("note 2")).toHaveLength(1);
        expect(screen.queryAllByText("note 3")).toHaveLength(1);
    });
});
