import type { Meta, Preview } from "@gtkx/storybook";
import type { ReactNode } from "react";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkLabel } from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import { StoryCatalog, Storybook } from "@gtkx/storybook/explorer";
import { render, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it } from "vitest";

const showStories = async (stories: object, preview?: Preview) => {
    const catalog = new StoryCatalog();
    await catalog.load([{ id: "stories.tsx", title: "Stories", load: () => Promise.resolve(stories) }], preview);

    return render(<Storybook catalog={catalog} />, { container: rootElement });
};

const selectStory = (name: string) => userEvent.click(screen.getByName(`storybook-story-stories--${name}`));
const resetStory = () => userEvent.click(screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Reset story" }));

describe("beforeEach", () => {
    it("prepares the state a story renders and restores it when another story is selected", async () => {
        const session = { user: "nobody" };

        const Greeting = ({ greeting }: { greeting: string }): ReactNode => (
            <GtkLabel name="greeting">{`${greeting} ${session.user}`}</GtkLabel>
        );

        const meta = { component: Greeting, args: { greeting: "Hello" } } satisfies Meta<typeof Greeting>;

        const SignedIn = {
            beforeEach: () => {
                session.user = "Ada";

                return () => {
                    session.user = "nobody";
                };
            },
        } satisfies Meta<typeof Greeting>;

        const result = await showStories({ default: meta, SignedIn, SignedOut: {} });
        expect(screen.getByName("greeting")).toHaveTextContent("Hello Ada");
        await selectStory("signed-out");
        expect(screen.getByName("greeting")).toHaveTextContent("Hello nobody");
        await selectStory("signed-in");
        expect(screen.getByName("greeting")).toHaveTextContent("Hello Ada");
        await result.unmount();
        expect(session.user).toBe("nobody");
    });

    it("runs every scope in order with the story's context and undoes them in reverse", async () => {
        const calls: string[] = [];

        const record =
            (scope: string): NonNullable<Meta["beforeEach"]> =>
            ({ id, args, globals }) => {
                calls.push(`${scope} ${id} ${String(args.label)} ${String(globals.theme)}`);

                return () => calls.push(`undo ${scope}`);
            };

        const Shown = {
            args: { label: "Save" },
            beforeEach: record("story"),
        };

        await showStories(
            { default: { beforeEach: [record("first"), record("second")], render: () => null }, Shown, Other: {} },
            { beforeEach: record("preview"), initialGlobals: { theme: "dark" } },
        );

        await selectStory("other");

        expect(calls).toEqual([
            "preview stories--shown Save dark",
            "first stories--shown Save dark",
            "second stories--shown Save dark",
            "story stories--shown Save dark",
            "undo story",
            "undo second",
            "undo first",
            "undo preview",
            "preview stories--other undefined dark",
            "first stories--other undefined dark",
            "second stories--other undefined dark",
        ]);
    });

    it("waits for asynchronous functions and their cleanup before it renders a story again", async () => {
        const connections = { open: 0, most: 0 };

        const Connected = {
            beforeEach: async () => {
                await Promise.resolve();
                connections.open += 1;
                connections.most = Math.max(connections.most, connections.open);

                return async () => {
                    await Promise.resolve();
                    connections.open -= 1;
                };
            },
            render: () => <GtkLabel name="connections">{String(connections.open)}</GtkLabel>,
        };

        await showStories({ default: {}, Connected });
        expect(await screen.findByName("connections")).toHaveTextContent(/^1$/);
        await resetStory();
        expect(await screen.findByName("connections")).toHaveTextContent(/^1$/);
        expect(connections.most).toBe(1);
    });

    it("keeps the state while the story's args change", async () => {
        let runs = 0;

        const Labeled = {
            args: { label: "Save" },
            argTypes: { label: { control: "text" } },
            beforeEach: () => {
                runs += 1;
            },
            render: ({ label }: { label: string }) => <GtkLabel name="label">{label}</GtkLabel>,
        };

        await showStories({ default: {}, Labeled });
        const control = screen.getByRole(Gtk.AccessibleRole.TEXT_BOX, { name: "label" });
        await userEvent.clear(control);
        await userEvent.type(control, "Open");
        expect(screen.getByName("label")).toHaveTextContent("Open");
        expect(runs).toBe(1);
    });

    it("shows a function that fails and runs it again when the story is reset", async () => {
        const attempts: string[] = [];

        const Flaky = {
            beforeEach: [
                () => () => attempts.push("undone"),
                () => {
                    attempts.push("run");

                    if (attempts.length === 1) {
                        throw new Error("No connection");
                    }
                },
            ],
            render: () => <GtkLabel name="recovered">Recovered</GtkLabel>,
        };

        await showStories({ default: {}, Flaky });
        expect(await screen.findByName("storybook-preview-error")).toBeVisible();
        expect(screen.queryByName("recovered")).toBeNull();
        await resetStory();
        expect(await screen.findByName("recovered")).toBeVisible();
        expect(attempts).toEqual(["run", "undone", "run"]);
    });
});
