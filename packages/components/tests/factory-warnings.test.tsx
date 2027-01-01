import { ListItemFactory, useHeaderFactory, useItemFactory, useListModel } from "@gtkx/components";
import { GtkColumnView, GtkColumnViewColumn, GtkLabel, GtkListView, GtkNoSelection } from "@gtkx/jsx/gtk";
import { render } from "@gtkx/testing";
import { type ReactElement, type ReactNode, StrictMode } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const NAMES = ["Audit", "Budget"];

const useNames = (): ReactElement => {
    const model = useListModel(NAMES, { key: (name) => name });

    return <GtkNoSelection model={model} />;
};

const useNameFactory = () => useItemFactory<string>(({ item }) => <GtkLabel label={item} />);

const NameList = (): ReactNode => {
    const names = useNames();
    const [factory, cells] = useNameFactory();
    const [headerFactory, headers] = useHeaderFactory(() => <GtkLabel label="Names" />);

    return (
        <>
            <GtkListView model={names} factory={factory} headerFactory={headerFactory} />
            {cells}
            {headers}
        </>
    );
};

const MissingCells = (): ReactNode => {
    const names = useNames();
    const [factory] = useNameFactory();

    return <GtkListView model={names} factory={factory} />;
};

const RowsFromHook = (): ReactNode => {
    const names = useNames();
    const [factory, cells] = useNameFactory();
    const [rowFactory, rows] = useNameFactory();

    return (
        <>
            <GtkColumnView model={names} rowFactory={rowFactory}>
                <GtkColumnViewColumn title="Name" factory={factory} />
            </GtkColumnView>
            {cells}
            {rows}
        </>
    );
};

const RowsFromElement = (): ReactNode => {
    const names = useNames();

    return <GtkColumnView model={names} rowFactory={<ListItemFactory renderItem={() => null} />} />;
};

const ItemsFromHeaders = (): ReactNode => {
    const names = useNames();
    const [factory, headers] = useHeaderFactory(() => null);

    return (
        <>
            <GtkListView model={names} factory={factory} />
            {headers}
        </>
    );
};

describe("a list cell factory in development", () => {
    const renderLogged = async (element: ReactNode) => {
        const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

        onTestFinished(() => {
            stderr.mockRestore();
        });

        await render(<StrictMode>{element}</StrictMode>);

        return stderr;
    };

    it.each([
        ["its cells are not rendered", <MissingCells />],
        ["useItemFactory gives it to the rowFactory of a GtkColumnView", <RowsFromHook />],
        ["ListItemFactory is the rowFactory of a GtkColumnView", <RowsFromElement />],
        ["useHeaderFactory gives it to the factory of a GtkListView", <ItemsFromHeaders />],
    ])("logs one warning when %s", async (_mistake, element) => {
        expect(await renderLogged(element)).toHaveBeenCalledOnce();
    });

    it("logs nothing when it has its cells and its place", async () => {
        expect(await renderLogged(<NameList />)).not.toHaveBeenCalled();
    });
});
