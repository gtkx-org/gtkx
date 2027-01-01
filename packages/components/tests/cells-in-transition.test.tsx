import type * as Gtk from "@gtkx/gi/gtk";
import { DropDown, useItemFactory } from "@gtkx/components";
import { GtkBox, GtkDropDown, GtkLabel, GtkStringList, GtkWindow } from "@gtkx/jsx/gtk";
import { render, screen, waitFor } from "@gtkx/testing";
import { type ReactNode, startTransition, use, useEffect, useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

type WindowProps = { isOpen: boolean; onRender: () => void; content?: ReactNode };

type TransitionProps = {
    onReady: (open: () => void) => void;
    children: (isOpen: boolean) => ReactNode;
};

const WordCount = ({ onRender }: Pick<WindowProps, "onRender">): ReactNode => {
    onRender();

    return <GtkLabel label="12 words" />;
};

const StyleWindow = ({ isOpen, onRender, content, children }: WindowProps & { children: ReactNode }): ReactNode =>
    isOpen && (
        <GtkWindow title="Styles">
            <GtkBox>
                {children}
                <WordCount onRender={onRender} />
                {content}
            </GtkBox>
        </GtkWindow>
    );

const useStyles = (): [factory: Gtk.SignalListItemFactory, cells: ReactNode] =>
    useItemFactory<Gtk.StringObject>(({ item }) => <GtkLabel label={item.getString()} />);

const StylesDropDown = ({ factory }: { factory: Gtk.SignalListItemFactory }): ReactNode => (
    <GtkDropDown factory={factory} model={<GtkStringList strings={["Body", "Title"]} />} />
);

const OwnStyles = (): ReactNode => {
    const [factory, cells] = useStyles();

    return (
        <>
            <StylesDropDown factory={factory} />
            {cells}
        </>
    );
};

const OutsideWindow = (props: WindowProps): ReactNode => {
    const [factory, cells] = useStyles();

    return (
        <>
            <StyleWindow {...props}>
                <StylesDropDown factory={factory} />
            </StyleWindow>
            {cells}
        </>
    );
};

const WINDOWS: [name: string, Window: (props: WindowProps) => ReactNode][] = [
    [
        "a DropDown",
        (props) => (
            <StyleWindow {...props}>
                <DropDown items={[{ id: "body", value: "Body" }]} selectedId="body" />
            </StyleWindow>
        ),
    ],
    [
        "a GtkDropDown with cells from useItemFactory",
        (props) => (
            <StyleWindow {...props}>
                <OwnStyles />
            </StyleWindow>
        ),
    ],
    ["a GtkDropDown whose cells are rendered outside the window", OutsideWindow],
];

const spyOnLog = () => {
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

    onTestFinished(() => {
        stderr.mockRestore();
    });

    return stderr;
};

const Transition = ({ onReady, children }: TransitionProps): ReactNode => {
    const [isOpen, setIsOpen] = useState(false);

    useEffect(() => {
        onReady(() => {
            startTransition(() => {
                setIsOpen(true);
            });
        });
    }, [onReady]);

    return children(isOpen);
};

const renderClosed = async (children: TransitionProps["children"]): Promise<() => void> => {
    const late = { open: (): void => undefined };

    await render(
        <Transition
            onReady={(open) => {
                late.open = open;
            }}
        >
            {children}
        </Transition>,
    );

    return late.open;
};

describe("a window that opens in a transition", () => {
    it.each(WINDOWS)("is rendered once with %s", async (_name, Window) => {
        const stderr = spyOnLog();
        const onRender = vi.fn<() => void>();
        const open = await renderClosed((isOpen) => <Window isOpen={isOpen} onRender={onRender} />);
        open();
        expect(await screen.findAllByText("Body")).not.toHaveLength(0);
        expect(onRender).toHaveBeenCalledOnce();
        expect(stderr).not.toHaveBeenCalled();
    });

    it.each(WINDOWS)("is rendered once more when its content has loaded with %s", async (_name, Window) => {
        const stderr = spyOnLog();
        const onRender = vi.fn<() => void>();
        const { promise, resolve } = Promise.withResolvers<string>();
        const Author = (): ReactNode => <GtkLabel label={use(promise)} />;

        const open = await renderClosed((isOpen) => (
            <Window isOpen={isOpen} onRender={onRender} content={<Author />} />
        ));

        open();

        await waitFor(() => {
            expect(onRender).toHaveBeenCalled();
        });

        onRender.mockClear();
        resolve("Ada");
        expect(await screen.findByText("Ada")).toBeVisible();
        expect(await screen.findAllByText("Body")).not.toHaveLength(0);
        expect(onRender).toHaveBeenCalledOnce();
        expect(stderr).not.toHaveBeenCalled();
    });
});
