import type { Meta } from "@gtkx/storybook";
import { GtkButton } from "@gtkx/jsx/gtk";
import { action } from "@gtkx/storybook";
import { act, screen, userEvent } from "@gtkx/testing";
import { describe, expect, it, onTestFinished } from "vitest";
import { EventFixture, OutcomeFixture, showInspector } from "./fixtures/inspector.js";

const eventMeta = {
    title: "Events",
    component: EventFixture,
    args: { onEvent: action("Explicit event") },
    argTypes: { onConfigured: { action: "Configured event" } },
} satisfies Meta<typeof EventFixture>;

const outcomeMeta = {
    title: "Outcomes",
    component: OutcomeFixture,
    args: { onEvent: () => undefined, onReceived: () => undefined },
    argTypes: { onEvent: { action: "Invoked" } },
} satisfies Meta<typeof OutcomeFixture>;

const payload = { saved: true };
const failure = new Error("Callback failure");

const showOrdinaryCallback = async (onEvent: () => unknown) => {
    const result = Promise.withResolvers<unknown>();

    await showInspector({
        default: {
            title: "Ordinary callback",
            args: { onEvent },
            render: ({ onEvent: callback }: { onEvent: () => unknown }) => (
                <GtkButton
                    label="Invoke ordinary callback"
                    onClicked={() => {
                        try {
                            result.resolve(callback());
                        } catch (error) {
                            result.reject(error);
                        }
                    }}
                />
            ),
        },
        Default: {},
    });

    return { result: result.promise };
};

describe("native story actions", () => {
    it.each([() => 42, () => Promise.resolve(42)])(
        "preserves ordinary callback results without recording actions",
        async (onEvent) => {
            const { result } = await showOrdinaryCallback(onEvent);

            await Promise.all([
                expect(result).resolves.toBe(42),
                userEvent.click(screen.getByText("Invoke ordinary callback")),
            ]);

            expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);
            expect(screen.getByText("Invoke ordinary callback")).toBeVisible();
        },
    );

    it.each([
        () => {
            throw new Error("Callback failure");
        },
        () => Promise.reject(new Error("Callback failure")),
    ])("preserves ordinary callback errors without recording actions", async (onEvent) => {
        const { result } = await showOrdinaryCallback(onEvent);

        await Promise.all([
            expect(result).rejects.toThrow(),
            userEvent.click(screen.getByText("Invoke ordinary callback")),
        ]);

        expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);
        expect(screen.getByText("Invoke ordinary callback")).toBeVisible();
    });

    it("records explicit actions and argTypes callbacks through native widget events", async () => {
        await showInspector({ default: eventMeta, Default: {} });
        await userEvent.click(screen.getByText("Trigger event"));
        await userEvent.click(screen.getByText("Trigger configured event"));
        expect(screen.getAllByName(/^storybook-action-/)).toHaveLength(2);
        expect(screen.getByName("storybook-action-0")).toHaveTextContent("Explicit event");
        expect(screen.getByName("storybook-action-1")).toHaveTextContent("Configured event");
        await userEvent.click(screen.getByText("Clear actions"));
        expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);
    });

    it("leaves argTypes actions unbound while their condition excludes them", async () => {
        await showInspector({
            default: {
                ...eventMeta,
                args: { ...eventMeta.args, enabled: false },
                argTypes: { onConfigured: { action: "Configured event", if: { arg: "enabled" } } },
            },
            Default: {},
        });

        await userEvent.click(screen.getByText("Trigger configured event"));
        expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);
    });

    it("preserves the original event callback and its return value when recording an action", async () => {
        await showInspector({
            default: {
                ...eventMeta,
                args: { onEvent: () => "Callback invoked" },
                argTypes: { onEvent: { action: "Wrapped event" } },
            },
            Default: {},
        });

        await userEvent.click(screen.getByText("Trigger event"));
        expect(screen.getByName("inspector-result")).toHaveTextContent(/^Callback invoked$/);
        expect(screen.getAllByName(/^storybook-action-/)).toHaveLength(1);
    });

    it("records a successful asynchronous callback once after it settles", async () => {
        const pending = Promise.withResolvers<undefined>();
        let completions = 0;

        await showInspector({
            default: {
                ...eventMeta,
                args: {
                    onEvent: async () => {
                        await pending.promise;
                        completions++;
                    },
                },
                argTypes: { onEvent: { action: "Async event" } },
            },
            Default: {},
        });

        await userEvent.click(screen.getByText("Trigger event"));
        expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);

        await act(() => {
            pending.resolve(undefined);
        });

        expect(completions).toBe(1);
        expect(screen.getAllByName(/^storybook-action-/)).toHaveLength(1);
        expect(screen.getByName("inspector-result")).toBeVisible();
    });

    it("formats native and circular payloads without disrupting the story", async () => {
        await showInspector({ default: eventMeta, Default: {} });
        await userEvent.click(screen.getByText("Send complex payload"));
        await userEvent.click(screen.getByText("Trigger event"));
        expect(screen.getAllByName(/^storybook-action-/)).toHaveLength(2);
        expect(screen.getByName("inspector-result")).toBeVisible();
        await userEvent.click(screen.getByText("Clear actions"));
        expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);
        await userEvent.click(screen.getByText("Trigger event"));
        expect(screen.getAllByName(/^storybook-action-/)).toHaveLength(1);
    });

    it("bounds history to the newest hundred events and clears it on reset and selection", async () => {
        await showInspector({ default: eventMeta, Default: {}, Alternate: {} });
        await userEvent.click(screen.getByText("Send event burst"));
        expect(screen.getAllByName(/^storybook-action-/)).toHaveLength(100);
        expect(screen.queryByName("storybook-action-0")).toBeNull();
        expect(screen.getByName("storybook-action-104")).toBeRooted();
        await userEvent.click(screen.getByText("Reset story"));
        expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);
        await userEvent.click(screen.getByText("Trigger event"));
        await userEvent.click(screen.getByName("storybook-story-events--alternate"));
        expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);
    });

    it.each([
        { status: "Resolved", received: payload, onEvent: () => Promise.resolve(payload) },
        { status: "Rejected", received: failure, onEvent: () => Promise.reject(failure) },
        {
            status: "Threw",
            received: failure,
            onEvent: () => {
                throw failure;
            },
        },
    ])(
        "passes a callback outcome to the component as $status and records the action",
        async ({ status, received, onEvent }) => {
            const outcome = Promise.withResolvers<unknown>();

            await showInspector({
                default: { ...outcomeMeta, args: { onEvent, onReceived: outcome.resolve } },
                Default: {},
            });

            await userEvent.click(screen.getByText("Invoke callback"));
            await expect(outcome.promise).resolves.toBe(received);
            expect(await screen.findByText(status)).toBeVisible();
            expect(screen.getAllByName(/^storybook-action-/)).toHaveLength(1);
        },
    );

    it("leaves a rejection that the component ignores unhandled and keeps the preview", async () => {
        const unhandled = Promise.withResolvers<unknown>();
        process.on("unhandledRejection", unhandled.resolve);

        onTestFinished(() => {
            process.off("unhandledRejection", unhandled.resolve);
        });

        await showInspector({
            default: {
                ...eventMeta,
                args: { onEvent: () => Promise.reject(failure) },
                argTypes: { onEvent: { action: "Failed event" } },
            },
            Default: {},
        });

        await userEvent.click(screen.getByText("Trigger event"));
        await expect(unhandled.promise).resolves.toBe(failure);
        expect(screen.getByName("inspector-result")).toBeVisible();
        expect(screen.getAllByName(/^storybook-action-/)).toHaveLength(1);
    });

    it.each([
        { operation: "reset", outcome: "resolve" },
        { operation: "reset", outcome: "reject" },
        { operation: "select", outcome: "resolve" },
        { operation: "select", outcome: "reject" },
    ])("ignores an old callback that $outcome after $operation", async ({ operation, outcome }) => {
        const pending = Promise.withResolvers<undefined>();

        await showInspector({
            default: outcomeMeta,
            Default: { args: { onEvent: () => pending.promise } },
            Healthy: {},
        });

        await userEvent.click(screen.getByText("Invoke callback"));

        if (operation === "reset") {
            await userEvent.click(screen.getByText("Reset story"));
        } else {
            await userEvent.click(screen.getByName("storybook-story-outcomes--healthy"));
        }

        await act(() => {
            if (outcome === "resolve") {
                pending.resolve(undefined);
            } else {
                pending.reject(failure);
            }
        });

        expect(screen.getByName("outcome-status")).toHaveTextContent(/^Ready$/);
        expect(screen.queryAllByName(/^storybook-action-/)).toHaveLength(0);
        await userEvent.click(screen.getByName("storybook-story-outcomes--healthy"));
        await userEvent.click(screen.getByText("Invoke callback"));
        expect(await screen.findByText("Resolved")).toBeVisible();
    });
});
