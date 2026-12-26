import type { ReactNode, ViewTransitionInstance } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { render, screen, userEvent } from "@gtkx/testing";
import { createRef, startTransition, Suspense, use, useDeferredValue, useState, ViewTransition } from "react";
import { describe, expect, it } from "vitest";

const press = (name: string): Promise<void> => userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name }));

const Card = (): ReactNode => {
    const [isDone, setIsDone] = useState(false);
    const card = (
        <ViewTransition name="card">
            <GtkLabel label="Ship it" />
        </ViewTransition>
    );

    return (
        <GtkBox>
            <GtkButton
                label="Move"
                onClicked={() => {
                    startTransition(() => {
                        setIsDone(true);
                    });
                }}
            />
            <GtkBox name="todo">{!isDone && card}</GtkBox>
            <GtkBox name="done">{isDone && card}</GtkBox>
        </GtkBox>
    );
};

const Cards = (): ReactNode => {
    const [cards, setCards] = useState(["Design", "Build", "Ship"]);

    return (
        <GtkBox>
            <GtkButton
                label="Reverse"
                onClicked={() => {
                    startTransition(() => {
                        setCards(cards.toReversed());
                    });
                }}
            />
            {cards.map((title) => (
                <ViewTransition key={title}>
                    <GtkLabel label={title} />
                </ViewTransition>
            ))}
        </GtkBox>
    );
};

const Loaded = ({ data }: { data: Promise<string> }): ReactNode => <GtkLabel label={use(data)} />;

const Results = (): ReactNode => {
    const [query, setQuery] = useState("a");
    const deferred = useDeferredValue(query);

    return (
        <GtkBox>
            <GtkButton
                label="Filter"
                onClicked={() => {
                    setQuery("b");
                }}
            />
            <ViewTransition>
                <GtkLabel label={`Results for ${deferred}`} />
            </ViewTransition>
        </GtkBox>
    );
};

describe("ViewTransition", () => {
    it("moves an element to another parent in a transition", async () => {
        await render(<Card />);

        await press("Move");

        expect((await screen.findByText("Ship it")).getParent()?.getName()).toBe("done");
    });

    it("reorders elements in a transition", async () => {
        await render(<Cards />);

        await press("Reverse");

        const labels = screen.getAllByText(/Design|Build|Ship/, { as: Gtk.Label });
        expect(labels.map((label) => label.getLabel())).toEqual(["Ship", "Build", "Design"]);
    });

    it("reveals content that suspended", async () => {
        const { promise, resolve } = Promise.withResolvers<string>();
        await render(
            <ViewTransition>
                <Suspense fallback={<GtkLabel label="Loading" />}>
                    <Loaded data={promise} />
                </Suspense>
            </ViewTransition>,
        );

        resolve("Loaded");

        expect(await screen.findByText("Loaded")).toBeVisible();
    });

    it("shows a deferred value", async () => {
        await render(<Results />);

        await press("Filter");

        expect(await screen.findByText("Results for b")).toBeVisible();
    });

    it("gives its ref an instance with its name", async () => {
        const ref = createRef<ViewTransitionInstance>();

        await render(
            <ViewTransition name="card" ref={ref}>
                <GtkLabel label="Ship it" />
            </ViewTransition>,
        );

        expect(ref.current?.name).toBe("card");
    });
});
