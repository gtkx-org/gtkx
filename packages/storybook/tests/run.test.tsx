import type { Decorator, Meta, Preview, StoryObj } from "@gtkx/storybook";
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwWindow } from "@gtkx/jsx/adw";
import { GtkBox, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { composeStories, composeStory } from "@gtkx/storybook";
import { cleanup, screen } from "@gtkx/testing";
import { useEffect, useState } from "react";
import { describe, expect, it, onTestFinished } from "vitest";

type GreetingProps = { greeting: string };

const session = { user: "nobody" };

const signIn = () => {
    session.user = "Ada";

    return () => {
        session.user = "nobody";
    };
};

const Greeting = ({ greeting }: GreetingProps): ReactNode => <GtkLabel>{`${greeting}, ${session.user}`}</GtkLabel>;

const greetingMeta = {
    component: Greeting,
    args: { greeting: "Hello" },
    beforeEach: signIn,
} satisfies Meta<typeof Greeting>;

describe("run", () => {
    it("renders the story with the state of its beforeEach and restores it after the test", async () => {
        onTestFinished(() => {
            expect(session.user).toBe("nobody");
        });

        const { SignedIn } = composeStories({ default: greetingMeta, SignedIn: {} });
        await SignedIn.run();
        expect(screen.getByText("Hello, Ada")).toBeVisible();
    });

    it("runs every scope, the story and its play function in order and undoes them in reverse", async () => {
        const calls: string[] = [];

        const record =
            (scope: string): NonNullable<Meta["beforeEach"]> =>
            ({ id, args, globals }) => {
                calls.push(`${scope} ${id} ${String(args.label)} ${String(globals.theme)}`);

                return () => calls.push(`undo ${scope}`);
            };

        const Recorder = ({ label }: { label: string }): ReactNode => {
            useEffect(() => {
                calls.push(`mount ${label}`);

                return () => {
                    calls.push(`unmount ${label}`);
                };
            }, [label]);

            return <GtkLabel label={label} />;
        };

        const preview: Preview = { beforeEach: record("preview"), initialGlobals: { theme: "dark" } };

        const { Shown } = composeStories(
            {
                default: { title: "Stories", component: Recorder, beforeEach: [record("first"), record("second")] },
                Shown: {
                    args: { label: "Save" },
                    beforeEach: record("story"),
                    play: () => {
                        calls.push("play");
                    },
                },
            },
            preview,
        );

        await Shown.run();
        await cleanup();

        expect(calls).toEqual([
            "preview stories--shown Save dark",
            "first stories--shown Save dark",
            "second stories--shown Save dark",
            "story stories--shown Save dark",
            "mount Save",
            "play",
            "unmount Save",
            "undo story",
            "undo second",
            "undo first",
            "undo preview",
        ]);
    });

    it("plays the story with queries, user events and steps for its widgets", async () => {
        const Counter = ({ label }: { label: string }): ReactNode => {
            const [count, setCount] = useState(0);

            return (
                <GtkBox>
                    <GtkButton
                        label={label}
                        onClicked={() => {
                            setCount((value) => value + 1);
                        }}
                    />
                    <GtkLabel name="count">{String(count)}</GtkLabel>
                </GtkBox>
            );
        };

        const meta = { component: Counter, args: { label: "Add" } } satisfies Meta<typeof Counter>;

        const Counted: StoryObj<typeof meta> = {
            play: async ({ args, canvas, canvasElement, step, userEvent }) => {
                await userEvent.click(canvas.getByRole(Gtk.AccessibleRole.BUTTON, { name: args.label }));

                await step("again", async (context) => {
                    await context.userEvent.click(
                        context.canvas.getByRole(Gtk.AccessibleRole.BUTTON, { name: context.args.label }),
                    );
                });

                expect(canvasElement).toContainElement(canvas.getByName("count"));
            },
        };

        const composed = composeStory(Counted, meta);
        await composed.run();
        expect(screen.getByName("count")).toHaveTextContent(/^2$/);
        await composed.run({ args: { label: "Increase" } });
        expect(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Increase" })).toBeVisible();
    });

    it("shows a window story in its own window", async () => {
        const { Shown } = composeStories({
            default: { parameters: { gtkx: { preview: "window" } } },
            Shown: { render: () => <AdwWindow title="Progress" defaultWidth={300} defaultHeight={200} /> },
        });

        await Shown.run();
        expect(screen.getAllByRole(Gtk.AccessibleRole.WINDOW)).toHaveLength(1);
        expect(screen.getByRole(Gtk.AccessibleRole.WINDOW, { name: "Progress" })).toBeVisible();
    });

    it("rejects when a beforeEach function fails and undoes the earlier ones", async () => {
        const { Broken } = composeStories({
            default: greetingMeta,
            Broken: {
                beforeEach: () => {
                    throw new Error("No connection");
                },
            },
        });

        await expect(Broken.run()).rejects.toThrow();
        expect(session.user).toBe("Ada");
        await cleanup();
        expect(session.user).toBe("nobody");
    });

    it("rejects when the play function fails", async () => {
        const { Broken } = composeStories({
            default: greetingMeta,
            Broken: { play: () => Promise.reject(new Error("No button")) },
        });

        await expect(Broken.run()).rejects.toThrow();
    });
});

describe("decorators", () => {
    const withFrame: Decorator = (Story) => (
        <GtkBox name="frame">
            <Story />
        </GtkBox>
    );

    it("accepts a shared decorator for props of an interface and for a component without props", async () => {
        interface CardProps {
            title: string;
        }

        const Card = ({ title }: CardProps): ReactNode => <GtkLabel label={title} />;
        const Empty = (): ReactNode => <GtkLabel label="No cards" />;
        const cardMeta = { component: Card, args: { title: "Card" }, decorators: [withFrame] } satisfies Meta<typeof Card>;
        const emptyMeta = { component: Empty, decorators: [withFrame] } satisfies Meta<typeof Empty>;
        const cardStory: StoryObj<typeof cardMeta> = { decorators: [withFrame] };
        const emptyStory: StoryObj<typeof emptyMeta> = { decorators: [withFrame] };
        const typedStory: StoryObj<typeof Empty> = { decorators: [withFrame] };
        await composeStory(cardStory, cardMeta).run();
        expect(screen.getAllByName("frame")).toHaveLength(2);
        expect(screen.getByText("Card")).toBeVisible();
        await cleanup();
        await composeStory(emptyStory, emptyMeta).run();
        expect(screen.getAllByName("frame")).toHaveLength(2);
        await cleanup();
        await composeStory(typedStory, emptyMeta).run();
        expect(screen.getByText("No cards")).toBeVisible();
    });

    it("accepts one decorator in place of an array in every scope", async () => {
        const Badge = ({ text }: { text: string }): ReactNode => <GtkLabel label={text} />;
        const meta = { component: Badge, args: { text: "New" }, decorators: withFrame } satisfies Meta<typeof Badge>;
        const story: StoryObj<typeof meta> = { decorators: withFrame };
        await composeStory(story, meta, { decorators: withFrame }).run();
        expect(screen.getAllByName("frame")).toHaveLength(3);
    });
});
