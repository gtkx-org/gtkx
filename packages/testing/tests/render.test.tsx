import type { CaughtErrorInfo } from "@gtkx/react";
import type { ReactNode } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gio from "@gtkx/gi/gio";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwDialog, AdwPreferencesGroup } from "@gtkx/jsx/adw";
import { GSimpleAction } from "@gtkx/jsx/gio";
import {
    GtkApplication,
    GtkApplicationWindow,
    GtkBox,
    GtkButton,
    GtkDrawingArea,
    GtkEntry,
    GtkLabel,
    GtkWindow,
} from "@gtkx/jsx/gtk";
import { rootElement } from "@gtkx/react";
import {
    act,
    cleanup,
    configure,
    type Container,
    findByRole,
    getConfig,
    queryAllByRole,
    render,
    renderHook,
    screen,
    userEvent,
    waitFor,
    type WrapperComponent,
} from "@gtkx/testing";
import {
    Component,
    createContext,
    createRef,
    Suspense,
    use,
    useContext,
    useEffect,
    useLayoutEffect,
    useState,
} from "react";
import { afterEach, describe, expect, it } from "vitest";
import { withHostWindow, withStolenActivation } from "./widget-fixtures.js";

const NON_UNIQUE = Gio.ApplicationFlags.NON_UNIQUE;
const APPLICATION_ID = "org.gtkx.defaultapplication";
const IMPATIENT_SETTLE_MS = 20;
const initialConfig = { ...getConfig() };
const WrapperContext = createContext("default");
const entryRef = createRef<Gtk.Entry>();

const failure = new Error("boom");

const Thrower = (): ReactNode => {
    throw failure;
};

const Loaded = ({ load }: { load: Promise<string> }): ReactNode => <GtkLabel>{use(load)}</GtkLabel>;

const WrappingProvider: WrapperComponent = ({ children }) => (
    <WrapperContext.Provider value="wrapped">{children}</WrapperContext.Provider>
);

const AutoFocusedEntry = (): ReactNode => {
    useEffect(() => {
        entryRef.current?.grabFocus();
    }, []);

    return <GtkEntry ref={entryRef} placeholderText="Search tasks" />;
};

const ApplicationProbe = (): ReactNode => {
    const [count, setCount] = useState(0);

    return (
        <GtkApplication
            applicationId={APPLICATION_ID}
            flags={NON_UNIQUE}
            actions={
                <GSimpleAction
                    name="bump"
                    onActivate={() => {
                        setCount((current) => current + 1);
                    }}
                />
            }
        >
            <GtkApplicationWindow defaultWidth={100} defaultHeight={100}>
                <GtkLabel name="count">{`Count: ${String(count)}`}</GtkLabel>
            </GtkApplicationWindow>
        </GtkApplication>
    );
};

const LingeringApplication = ({ applicationId }: { applicationId: string }): ReactNode => (
    <GtkApplication applicationId={applicationId} inactivityTimeout={60_000}>
        <GtkApplicationWindow defaultWidth={100} defaultHeight={100}>
            <GtkLabel name="lingering">Lingering</GtkLabel>
        </GtkApplicationWindow>
    </GtkApplication>
);

const fullscreenParentWindow = (window: Gtk.Window | null): void => {
    window?.getTransientFor()?.fullscreen();
};

const expectFocusedEntry = (): void => {
    const root = entryRef.current?.getRoot();
    expect(root instanceof Gtk.Window ? root.isActive() : null).toBe(true);
    expect(entryRef.current).toHaveFocus();
};

const renderApplicationProbe = async (): Promise<Gtk.Application> => {
    await render(<ApplicationProbe />, { container: rootElement });
    const label = await screen.findByName("count");
    const application = (label.getRoot() as Gtk.ApplicationWindow).getApplication();

    if (application === null) {
        throw new Error("the rendered window was never attached to an application");
    }

    expect(Gio.Application.getDefault()).toBe(application);

    return application;
};

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
    static getDerivedStateFromError(): { hasError: boolean } {
        return { hasError: true };
    }

    override state = { hasError: false };

    override render(): ReactNode {
        return this.state.hasError ? <GtkLabel>error</GtkLabel> : this.props.children;
    }
}

afterEach(() => {
    configure(initialConfig);
});

describe("render", () => {
    it("mounts a tree into a fresh queryable window and updates it on rerender", async () => {
        const {
            container,
            findByRole: find,
            findByText,
            queryByText,
            rerender,
        } = await render(
            <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                <GtkButton label="First" />
                <GtkLabel>Second</GtkLabel>
            </GtkBox>,
        );

        expect(container).toBeRooted();
        expect(await find(Gtk.AccessibleRole.WINDOW)).toBe(container);
        await find(Gtk.AccessibleRole.BUTTON, { name: "First" });
        await findByText("Second");
        await rerender(<GtkLabel>Updated</GtkLabel>);
        await findByText("Updated");
        expect(queryByText("Second")).toBeNull();
    });

    it("stacks every widget of a fragment in the window at its natural height", async () => {
        const { container } = await render(
            <>
                <GtkLabel>First</GtkLabel>
                <GtkButton label="Second" />
                <GtkLabel>Third</GtkLabel>
            </>,
        );

        const button = screen.getByRole(Gtk.AccessibleRole.BUTTON, { name: "Second" });
        expect(screen.getByText("First")).toBeVisible();
        expect(button).toBeVisible();
        expect(screen.getByText("Third")).toBeVisible();
        expect(button.getHeight()).toBeLessThan(container.getHeight());
    });

    it("mounts at the reconciler root and into a caller-provided widget", async () => {
        const { findByRole: findAtRoot } = await render(
            <GtkApplication applicationId="org.gtkx.rendertest" flags={NON_UNIQUE}>
                <GtkApplicationWindow title="Own Window">
                    <GtkButton label="Inside" />
                </GtkApplicationWindow>
            </GtkApplication>,
            { container: rootElement },
        );

        expect(await findAtRoot(Gtk.AccessibleRole.WINDOW, { name: "Own Window" })).toContainOneByRole(
            Gtk.AccessibleRole.BUTTON,
            { name: "Inside" },
        );

        const host = new Gtk.Window({ defaultWidth: 200, defaultHeight: 120 });
        const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
        host.setChild(box);
        host.present();
        const { container, findByRole: findInBox } = await render(<GtkButton label="Into Box" />, { container: box });
        expect(container).toBe(box);
        expect(box).toContainElement(await findInBox(Gtk.AccessibleRole.BUTTON, { name: "Into Box" }));
        host.destroy();

        const page = new Adw.PreferencesPage();
        const pageRender = await render(<AdwPreferencesGroup title="Into Page" />, {
            container: page,
            baseElement: page,
        });
        expect(pageRender.container).toBe(page);
        expect(page.getFirstChild()).not.toBeNull();
    });

    it("applies the wrapper on the first render and on every rerender", async () => {
        const seen: string[] = [];

        const Probe = ({ tag }: { tag: string }): ReactNode => {
            const value = useContext(WrapperContext);

            useLayoutEffect(() => {
                seen.push(`${tag}:${value}`);
            });

            return <GtkLabel>{tag}</GtkLabel>;
        };

        const { rerender, findByText } = await render(<Probe tag="first" />, { wrapper: WrappingProvider });
        await findByText("first");
        await rerender(<Probe tag="second" />);
        await findByText("second");
        expect(seen).toContain("first:wrapped");
        expect(seen).toContain("second:wrapped");
    });

    it("tears the host window down on unmount and on cleanup, and renders again after", async () => {
        const unmounted = await render(<GtkButton label="Test" />);
        await unmounted.findByRole(Gtk.AccessibleRole.BUTTON, { name: "Test" });
        await unmounted.unmount();
        expect(Gtk.Window.listToplevels()).not.toContain(unmounted.container);
        const cleaned = await render(<GtkLabel>First</GtkLabel>);
        await cleaned.findByText("First");
        await cleanup();
        expect(Gtk.Window.listToplevels()).not.toContain(cleaned.container);
        const { findByText } = await render(<GtkLabel>Second</GtkLabel>);
        expect(await findByText("Second")).toBeRooted();
    });

    it("honors strict mode, error callbacks and extra queries", async () => {
        const renders = { plain: 0, strict: 0 };

        const countPlain = (): void => {
            renders.plain += 1;
        };

        const countStrict = (): void => {
            renders.strict += 1;
        };

        const Plain = (): ReactNode => <GtkButton label="plain" ref={countPlain} />;
        const Strict = (): ReactNode => <GtkButton label="strict" ref={countStrict} />;
        await render(<Plain />);
        await render(<Strict />, { isReactStrictMode: true });
        expect(renders.plain).toBe(1);
        expect(renders.strict).toBeGreaterThan(1);
        let recoverableErrors = 0;

        const { getFirstButton } = await render(<GtkButton label="Custom" />, {
            onRecoverableError: () => {
                recoverableErrors += 1;
            },
            queries: {
                getFirstButton: (container: Container): Gtk.Widget | null =>
                    queryAllByRole(container, Gtk.AccessibleRole.BUTTON)[0] ?? null,
            },
        });

        expect(getFirstButton()).toHaveTextContent("Custom");
        expect(recoverableErrors).toBe(0);
    });

    it("renders an error boundary's fallback, reporting the caught error to onCaughtError", async () => {
        const caughtErrors: CaughtErrorInfo[] = [];

        await render(
            <ErrorBoundary>
                <Thrower />
            </ErrorBoundary>,
            {
                onCaughtError: (_error, errorInfo) => {
                    caughtErrors.push(errorInfo);
                },
            },
        );

        expect(await screen.findByText("error")).toBeVisible();
        expect(caughtErrors).toHaveLength(1);
        expect(caughtErrors[0]?.errorBoundary).toBeInstanceOf(ErrorBoundary);
        await cleanup();
    });

    it("keeps an error boundary's fallback for a load that fails after rendering", async () => {
        const load = Promise.withResolvers<string>();

        await render(
            <ErrorBoundary>
                <Suspense fallback={<GtkLabel>Loading</GtkLabel>}>
                    <Loaded load={load.promise} />
                </Suspense>
            </ErrorBoundary>,
        );

        load.reject(new Error("load failed"));

        expect(await screen.findByText("error")).toBeVisible();
        await cleanup();
    });

    it("fails with an uncaught error itself, during render or at cleanup", async () => {
        await expect(render(<Thrower />)).rejects.toBe(failure);

        const loadFailure = new Error("load failed");
        const load = Promise.withResolvers<string>();
        await render(
            <Suspense fallback={<GtkLabel>Loading</GtkLabel>}>
                <Loaded load={load.promise} />
            </Suspense>,
        );
        load.reject(loadFailure);

        await waitFor(() => {
            expect(screen.queryByText("Loading")).toBeNull();
        });
        await expect(cleanup()).rejects.toBe(loadFailure);
    });
});

describe("render window activation", () => {
    it("reports a widget that grabs focus on mount as focused in the harness window", async () => {
        await render(<AutoFocusedEntry />);
        expectFocusedEntry();
    });

    it("reports it as focused when the tree presents its own window", async () => {
        await render(
            <GtkWindow title="App" defaultWidth={200} defaultHeight={140}>
                <AutoFocusedEntry />
            </GtkWindow>,
            { container: rootElement },
        );

        expectFocusedEntry();
    });

    it("hands activation to a dialog rendered on its own, so keys move focus inside it", async () => {
        await render(
            <AdwDialog title="Rename">
                <GtkBox orientation={Gtk.Orientation.VERTICAL}>
                    <AutoFocusedEntry />
                    <GtkButton name="rename" label="Rename" />
                </GtkBox>
            </AdwDialog>,
        );

        expectFocusedEntry();
        const entry = screen.getByPlaceholderText("Search tasks");
        await userEvent.keyboard(entry, "{Tab}");
        expect(screen.getByName("rename")).toHaveFocus();
    });

    it("hands activation to the last of the windows the tree opens over the harness window", async () => {
        const titles = ["First", "Second", "Third"];
        await render(
            <>
                {titles.map((title) => (
                    <GtkWindow key={title} title={title} defaultWidth={160} defaultHeight={100}>
                        <GtkLabel>{title}</GtkLabel>
                    </GtkWindow>
                ))}
            </>,
        );

        const windows = await Promise.all(
            titles.map((name) => screen.findByRole(Gtk.AccessibleRole.WINDOW, { name, as: Gtk.Window })),
        );
        expect(windows.map((window) => window.isActive())).toEqual([false, false, true]);
    });

    it("resolves for a window the compositor maps without activating it", async () => {
        await render(
            <GtkWindow title="Panel" ref={fullscreenParentWindow}>
                <GtkLabel>12:00</GtkLabel>
            </GtkWindow>,
        );

        const panel = await screen.findByRole(Gtk.AccessibleRole.WINDOW, { name: "Panel", as: Gtk.Window });
        expect(panel.isActive()).toBe(false);
        expect(await screen.findByText("12:00")).toBeVisible();
    });

    it("lets a focused widget announce, which GTK's test accessibility backend cannot", async () => {
        await render(<GtkDrawingArea name="chart" focusable />);
        const chart = await screen.findByName("chart", { as: Gtk.DrawingArea });
        chart.grabFocus();
        expect(chart).toHaveFocus();
        chart.announce("Saved", Gtk.AccessibleAnnouncementPriority.MEDIUM);
        expect(chart).toHaveFocus();
    });

    it("reports it as focused when rendering into a window the caller presented", async () => {
        await withHostWindow(async (host, content) => {
            host.present();
            await render(<AutoFocusedEntry />, { container: content });
            expect(host.isActive()).toBe(true);
            expectFocusedEntry();
        });
    });

    it("takes activation back from a toplevel holding it before resolving", async () => {
        await withStolenActivation(async () => {
            await render(<AutoFocusedEntry />);
            expectFocusedEntry();
        });
    });

    it("waits for a window presented between renders, but not for stolen activation", async () => {
        await withHostWindow(async (host, content) => {
            const { rerender } = await render(<GtkLabel>Before</GtkLabel>, { container: content });
            host.present();
            await rerender(<AutoFocusedEntry />);
            expect(host.getWidth()).toBeGreaterThan(0);
            expectFocusedEntry();
        });

        const { container, findByText, rerender } = await render(<GtkLabel>Before</GtkLabel>);

        await withStolenActivation(async () => {
            await waitFor(() => {
                expect(container instanceof Gtk.Window ? container.isActive() : null).toBe(false);
            });

            await rerender(<GtkLabel>After</GtkLabel>);
            expect(container instanceof Gtk.Window ? container.isActive() : null).toBe(false);
            expect(await findByText("After")).toBeRooted();
        });
    });

    it("throws when the window it rendered into never becomes readable", async () => {
        configure({ windowActivationTimeout: IMPATIENT_SETTLE_MS });

        await withHostWindow(async (host, content) => {
            host.present();

            await waitFor(() => {
                expect(host.isActive()).toBe(true);
            });

            host.setVisible(false);
            await expect(render(<GtkLabel>Unshown</GtkLabel>, { container: content })).rejects.toThrow();
        });
    });
});

describe("Gio.Application.getDefault", () => {
    it("hands back the mounted application on every render, not the first one built", async () => {
        const first = await renderApplicationProbe();
        await cleanup();
        const second = await renderApplicationProbe();
        expect(second).not.toBe(first);
        expect(second.getIsRegistered()).toBe(true);
    });

    it("activates an action through the application the current render started", async () => {
        await renderApplicationProbe();
        const current = Gio.Application.getDefault();
        expect(current?.listActions()).toContain("bump");

        await act(() => {
            current?.activateAction("bump", null);
        });

        expect(await screen.findByText("Count: 1")).toBeRooted();
    });

    it("hands back nothing after cleanup, and ignores an application that is never rendered", async () => {
        await renderApplicationProbe();
        await cleanup();
        expect(Gio.Application.getDefault()).toBeNull();

        const unrendered = new Gio.Application({
            applicationId: `${APPLICATION_ID}.unrendered`,
            flags: NON_UNIQUE,
        });

        expect(unrendered.getIsRegistered()).toBe(false);
        expect(Gio.Application.getDefault()).toBeNull();
        await renderApplicationProbe();
    });

    it("quits an application that would outlive its tree, so the next render registers the same ID", async () => {
        const applicationId = `${APPLICATION_ID}.lingering`;
        await render(<LingeringApplication applicationId={applicationId} />, { container: rootElement });
        const first = Gio.Application.getDefault();
        first?.hold();

        try {
            await cleanup();
            await render(<LingeringApplication applicationId={applicationId} />, { container: rootElement });
            expect(await screen.findByName("lingering")).toBeRooted();
            expect(Gio.Application.getDefault()).not.toBe(first);
        } finally {
            first?.release();
        }
    });
});

describe("configure", () => {
    it("merges a partial object and a function into the current configuration", () => {
        expect(getConfig().throwSuggestions).toBe(false);
        configure({ throwSuggestions: true });
        expect(getConfig().throwSuggestions).toBe(true);
        configure((current) => ({ throwSuggestions: !current.throwSuggestions }));
        expect(getConfig().throwSuggestions).toBe(false);
    });

    it("turns Strict Mode on for each render that does not set its own", async () => {
        const mounts = { rendered: 0, overridden: 0, hook: 0 };

        const useMount = (name: keyof typeof mounts): void => {
            useEffect(() => {
                mounts[name] += 1;
            }, [name]);
        };

        const Mounted = ({ name }: { name: keyof typeof mounts }): ReactNode => {
            useMount(name);

            return <GtkLabel>{name}</GtkLabel>;
        };

        configure({ isReactStrictMode: true });
        await render(<Mounted name="rendered" />);
        await render(<Mounted name="overridden" />, { isReactStrictMode: false });

        await renderHook(() => {
            useMount("hook");
        });

        expect(mounts).toEqual({ rendered: 2, overridden: 1, hook: 2 });
    });

    it("routes query failures through the configured error factory", async () => {
        let factoryCalls = 0;
        configure({
            getElementError: (message) => {
                factoryCalls += 1;

                return new Error(message);
            },
        });

        const { container } = await render(<GtkLabel>Test</GtkLabel>);
        expect(factoryCalls).toBe(0);
        await expect(findByRole(container, Gtk.AccessibleRole.BUTTON, { timeout: 100 })).rejects.toThrow();
        expect(factoryCalls).toBeGreaterThan(0);
    });
});
