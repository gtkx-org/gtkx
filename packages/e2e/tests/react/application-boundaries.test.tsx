import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwApplication, AdwApplicationWindow } from "@gtkx/jsx/adw";
import { GtkApplication, GtkApplicationWindow, GtkButton, GtkLabel } from "@gtkx/jsx/gtk";
import { createRoot, rootElement } from "@gtkx/react";
import { act, render, type RenderResult, screen, userEvent } from "@gtkx/testing";
import {
    Activity,
    type ActivityProps,
    createRef,
    Fragment,
    type ReactNode,
    StrictMode,
    Suspense,
    use,
    useEffect,
    useState,
} from "react";
import { describe, expect, it, vi } from "vitest";
import { createAppIdFactory } from "../helpers/unique-name.js";

type AppProps = { applicationId: string; children: ReactNode };
type Ending = { name: string; end: (app: Pick<RenderResult, "unmount">) => unknown };

const uniqueAppId = createAppIdFactory("org.gtkx.applicationboundariestest");

const APPS = [
    {
        name: "AdwApplication",
        App: ({ applicationId, children }: AppProps) => (
            <AdwApplication applicationId={applicationId} flags={Gio.ApplicationFlags.NON_UNIQUE}>
                <AdwApplicationWindow>{children}</AdwApplicationWindow>
            </AdwApplication>
        ),
    },
    {
        name: "GtkApplication",
        App: ({ applicationId, children }: AppProps) => (
            <GtkApplication applicationId={applicationId} flags={Gio.ApplicationFlags.NON_UNIQUE}>
                <GtkApplicationWindow>{children}</GtkApplicationWindow>
            </GtkApplication>
        ),
    },
];

const MODES = [
    { mode: "StrictMode", Mode: StrictMode },
    { mode: "a plain tree", Mode: Fragment },
];

const CASES = APPS.flatMap((app) => MODES.map((mode) => ({ ...app, ...mode })));

const ENDINGS: Ending[] = [
    { name: "the application quits", end: () => Gio.Application.getDefault()?.quit() },
    { name: "its root unmounts", end: (app) => app.unmount() },
];

const Loaded = ({ text }: { text: Promise<string> }): ReactNode => <GtkLabel label={use(text)} />;

const Reloading = ({ next }: { next: Promise<string> }): ReactNode => {
    const [text, setText] = useState<Promise<string> | null>(null);

    return (
        <GtkButton onClicked={() => setText(next)}>
            {text === null ? <GtkLabel label="First" /> : <Loaded text={text} />}
        </GtkButton>
    );
};

const Counter = (): ReactNode => {
    const [count, setCount] = useState(0);

    return <GtkButton label={`Count ${count}`} onClicked={() => setCount(count + 1)} />;
};

const renderApp = (element: ReactNode): Promise<RenderResult> => render(element, { container: rootElement });

describe.each(CASES)("$name below a Suspense boundary in $mode", ({ App, Mode }) => {
    it("opens its window when the content has loaded", async () => {
        const text = Promise.withResolvers<string>();

        const rendered = renderApp(
            <Mode>
                <Suspense fallback={null}>
                    <App applicationId={uniqueAppId()}>
                        <Loaded text={text.promise} />
                    </App>
                </Suspense>
            </Mode>,
        );

        await vi.waitFor(() => expect(Gio.Application.getDefault()?.getIsRegistered()).toBe(true));
        const application = Gio.Application.getDefault();
        text.resolve("Loaded");
        await rendered;
        expect((await screen.findByText("Loaded")).getMapped()).toBe(true);
        expect(Gio.Application.getDefault()).toBe(application);
    });

    it("hides its window while the content loads again, then shows the same one", async () => {
        const text = Promise.withResolvers<string>();

        await renderApp(
            <Mode>
                <Suspense fallback={null}>
                    <App applicationId={uniqueAppId()}>
                        <Reloading next={text.promise} />
                    </App>
                </Suspense>
            </Mode>,
        );

        const application = Gio.Application.getDefault();
        const window = (await screen.findByText("First")).getRoot();
        await userEvent.click(await screen.findByRole(Gtk.AccessibleRole.BUTTON));
        expect(window).toHaveProperty("visible", false);
        text.resolve("Second");
        expect((await screen.findByText("Second")).getRoot()).toBe(window);
        expect(window).toHaveProperty("visible", true);
        expect(Gio.Application.getDefault()).toBe(application);
    });
});

describe.each(CASES)("$name below an Activity boundary in $mode", ({ App, Mode }) => {
    it("keeps the state of its content while it is hidden", async () => {
        const applicationId = uniqueAppId();

        const tree = (activity: ActivityProps["mode"]): ReactNode => (
            <Mode>
                <Activity mode={activity}>
                    <App applicationId={applicationId}>
                        <Counter />
                    </App>
                </Activity>
            </Mode>
        );

        const app = await renderApp(tree("visible"));
        const button = await screen.findByText("Count 0");
        const window = button.getRoot();
        await userEvent.click(button);
        await app.rerender(tree("hidden"));
        expect(window).toHaveProperty("visible", false);
        await app.rerender(tree("visible"));
        expect((await screen.findByText("Count 1")).getRoot()).toBe(window);
        expect(window).toHaveProperty("visible", true);
    });
});

describe("an application that a boundary hides", () => {
    it.each(ENDINGS)("ends when $name before its first window", async ({ end }) => {
        const onShutdown = vi.fn();

        const text = Promise.withResolvers<string>();
        const root = createRoot({ ...rootElement });

        await act(() => {
            root.render(
                <Suspense fallback={null}>
                    <AdwApplication
                        applicationId={uniqueAppId()}
                        flags={Gio.ApplicationFlags.NON_UNIQUE}
                        onShutdown={onShutdown}
                    >
                        <AdwApplicationWindow>
                            <Loaded text={text.promise} />
                        </AdwApplicationWindow>
                    </AdwApplication>
                </Suspense>,
            );
        });

        expect(Gio.Application.getDefault()?.getIsRegistered()).toBe(true);
        await act(() => end(root));
        await vi.waitFor(() => expect(Gio.Application.getDefault()).toBeNull());
        expect(onShutdown).toHaveBeenCalledOnce();
    });

    it.each(ENDINGS)("ends and cleans up its content when $name", async ({ end }) => {
        const onCleanup = vi.fn();
        const appRef = createRef<Gtk.Application>();

        const Content = (): ReactNode => {
            useEffect(() => onCleanup, []);

            return <Counter />;
        };

        const tree = (mode: ActivityProps["mode"]): ReactNode => (
            <Activity mode={mode}>
                <GtkApplication ref={appRef} applicationId={uniqueAppId()} flags={Gio.ApplicationFlags.NON_UNIQUE}>
                    <GtkApplicationWindow>
                        <Content />
                    </GtkApplicationWindow>
                </GtkApplication>
            </Activity>
        );

        const app = await renderApp(tree("visible"));
        await screen.findByText("Count 0");
        await app.rerender(tree("hidden"));
        await act(() => end(app));
        await vi.waitFor(() => expect(Gio.Application.getDefault()).toBeNull());
        expect(onCleanup).toHaveBeenCalledOnce();
    });
});
