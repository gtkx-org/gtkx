import type { ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkDragSource, GtkLabel } from "@gtkx/jsx/gtk";
import { createTabViewNavigator, NavigationContainer, type TabViewNavigatorProps } from "@gtkx/navigation";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

type BoardParams = { Todo: undefined; Done: undefined };

type BoardsAppProps = Pick<
    TabViewNavigatorProps<BoardParams>,
    "extraDropTarget" | "extraDragPreload" | "onExtraDragValue" | "onExtraDragDrop" | "overview"
> & {
    onDragEnd?: (action: Gdk.DragAction) => void;
};

const Boards = createTabViewNavigator<BoardParams>();

const BoardsApp = ({ onDragEnd, ...navigator }: BoardsAppProps): ReactNode => {
    const renderBoard = (): ReactNode => (
        <GtkLabel
            controllers={
                <GtkDragSource
                    actions={Gdk.DragAction.COPY | Gdk.DragAction.MOVE}
                    onPrepare={() => Gdk.ContentProvider.newForValue("card")}
                    onDragEnd={(drag) => onDragEnd?.(drag.getSelectedAction())}
                />
            }
        >
            Card
        </GtkLabel>
    );

    return (
        <NavigationContainer initialState={{ routes: [{ name: "Todo" }, { name: "Done" }], index: 0 }}>
            <Boards.Navigator {...navigator}>
                <Boards.Screen name="Todo">{renderBoard}</Boards.Screen>
                <Boards.Screen name="Done">{renderBoard}</Boards.Screen>
            </Boards.Navigator>
        </NavigationContainer>
    );
};

const findTab = async (name: string): Promise<Gtk.Widget> => {
    const tabs = await screen.findAllByRole(Gtk.AccessibleRole.TAB, { name });
    const tab = tabs.find((widget) => widget.getCssName() === "tab");

    if (tab === undefined) {
        throw new Error(`The tab bar has no tab named ${name}`);
    }

    return tab;
};

const pointerTargetAt = (widget: Gtk.Widget): Gtk.Widget => {
    let target = widget;

    for (let current: Gtk.Widget | null = widget; current !== null; current = current.getParent()) {
        target = current.getCanTarget() ? target : (current.getParent() ?? target);
    }

    return target;
};

const findThumbnail = async (name: string): Promise<Gtk.Widget> => {
    const tab = await findTab(name);
    const title = (await screen.findAllByText(name)).find((label) => !label.isAncestor(tab));

    if (title === undefined) {
        throw new Error(`The overview has no thumbnail titled ${name}`);
    }

    return pointerTargetAt(title);
};

describe("tab view navigator drops", () => {
    it("refuses dropped files on the tab whose route the handler refuses", async () => {
        const asked: [string, boolean][] = [];
        const dropped: string[] = [];

        await render(
            <BoardsApp
                extraDropTarget={{ actions: Gdk.DragAction.COPY, types: [Gdk.FileList] }}
                extraDragPreload
                onExtraDragValue={(route, value) => {
                    asked.push([route.name, value !== null && GObject.typeCheckValueHolds(value, Gdk.FileList)]);

                    return route.name === "Done" ? Gdk.DragAction.COPY : Gdk.DragAction.NONE;
                }}
                onExtraDragDrop={(route) => {
                    dropped.push(route.name);

                    return true;
                }}
            />,
        );

        const files = Gdk.FileList.newFromArray([Gio.File.newForPath("/tmp/agenda.txt")]);
        await userEvent.drop(await findTab("Todo"), files);
        expect(asked).toContainEqual(["Todo", true]);
        expect(dropped).toEqual([]);
        await userEvent.drop(await findTab("Done"), files);
        expect(asked).toContainEqual(["Done", true]);
        expect(dropped).toEqual(["Done"]);
    });

    it("performs the action the handler chooses on a target that only takes a move", async () => {
        const dropped: string[] = [];
        const actions: Gdk.DragAction[] = [];

        await render(
            <BoardsApp
                extraDropTarget={{ actions: Gdk.DragAction.MOVE, types: [GObject.TYPE_STRING] }}
                onExtraDragValue={() => Gdk.DragAction.MOVE}
                onExtraDragDrop={(route, value) => {
                    dropped.push(`${route.name}: ${value.getString() ?? ""}`);

                    return true;
                }}
                onDragEnd={(action) => actions.push(action)}
            />,
        );

        await userEvent.dragAndDrop(await screen.findByText("Card"), await findTab("Done"));
        expect(dropped).toEqual(["Done: card"]);
        expect(actions).toEqual([Gdk.DragAction.MOVE]);
    });

    it("copies when the app gives no handler that chooses the action", async () => {
        const actions: Gdk.DragAction[] = [];

        await render(
            <BoardsApp
                extraDropTarget={{
                    actions: Gdk.DragAction.COPY | Gdk.DragAction.MOVE,
                    types: [GObject.TYPE_STRING],
                }}
                onExtraDragDrop={() => true}
                onDragEnd={(action) => actions.push(action)}
            />,
        );

        await userEvent.dragAndDrop(await screen.findByText("Card"), await findTab("Done"));
        expect(actions).toEqual([Gdk.DragAction.COPY]);
    });

    it("refuses a drop on a thumbnail of the overview", async () => {
        const dropped: string[] = [];

        await render(
            <BoardsApp
                overview={{ open: true }}
                extraDropTarget={{ actions: Gdk.DragAction.COPY, types: [GObject.TYPE_STRING] }}
                extraDragPreload
                onExtraDragValue={(route) => (route.name === "Done" ? Gdk.DragAction.COPY : Gdk.DragAction.NONE)}
                onExtraDragDrop={(route) => {
                    dropped.push(route.name);

                    return true;
                }}
            />,
        );

        await userEvent.drop(await findThumbnail("Todo"), "card");
        expect(dropped).toEqual([]);
        await userEvent.drop(await findThumbnail("Done"), "card");
        expect(dropped).toEqual(["Done"]);
    });
});
