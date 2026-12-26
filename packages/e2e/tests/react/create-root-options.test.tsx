import type { CaughtErrorInfo, Root, RootOptions } from "@gtkx/react";
import type { ErrorInfo, PropsWithChildren, ReactElement, ReactNode, RefObject } from "react";
import { ParamFlags, paramSpecObject } from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { createElementComponent, createRoot, rootElement } from "@gtkx/react";
import { registerClass } from "@gtkx/runtime";
import { act, waitFor } from "@gtkx/testing";
import { Component, createRef, forwardRef, memo, useId } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

type LabelProps = { labelRef: RefObject<Gtk.Label | null> };
type BoundaryProps = LabelProps & { children: ReactNode };
type BoundaryState = { hasFailed: boolean };
type CaughtRecord = { boundary: CaughtErrorInfo["errorBoundary"]; count: number };

const mounted: Root[] = [];
const flaky = { attempts: 0 };

const countFlakyAttempt = (): number => {
    flaky.attempts += 1;

    return flaky.attempts;
};

const Identified = ({ labelRef }: LabelProps): ReactNode => <GtkLabel ref={labelRef} label={useId()} />;

const Exploding = (): ReactNode => {
    throw new Error("render exploded");
};

const Flaky = ({ labelRef }: LabelProps): ReactNode => {
    if (countFlakyAttempt() === 1) {
        throw new Error("first render exploded");
    }

    return <GtkLabel ref={labelRef}>recovered</GtkLabel>;
};

class Boundary extends Component<BoundaryProps, BoundaryState> {
    static getDerivedStateFromError(): BoundaryState {
        return { hasFailed: true };
    }

    override state: BoundaryState = { hasFailed: false };

    override render(): ReactNode {
        return this.state.hasFailed ? <GtkLabel ref={this.props.labelRef}>recovered</GtkLabel> : this.props.children;
    }
}

const EditorPage = ({ children }: { children: ReactNode }): ReactNode => children;

const missingHeader = new Error("The panel needs a header");

class HeaderPanelBase extends Gtk.Widget {
    #header: Gtk.Widget | null = null;

    get header(): Gtk.Widget | null {
        return this.#header;
    }

    set header(header: Gtk.Widget | null) {
        if (header === null) {
            throw missingHeader;
        }

        this.#header = header;
    }
}

const HeaderPanel = registerClass(HeaderPanelBase, {
    typeName: "GtkxHeaderPanel",
    properties: {
        header: paramSpecObject("header", null, null, Gtk.Widget, ParamFlags.READWRITE),
    },
});

type HeaderPanel = InstanceType<typeof HeaderPanel>;

const HeaderPanelElement = createElementComponent<{ header?: ReactElement | null | undefined }>(
    "GtkxHeaderPanel",
    HeaderPanel,
);

class PanelHolderBase extends Gtk.Widget {
    readonly #panel = new HeaderPanel();

    get panel(): HeaderPanel {
        return this.#panel;
    }
}

const PanelHolder = registerClass(PanelHolderBase, {
    typeName: "GtkxPanelHolder",
    properties: {
        panel: paramSpecObject("panel", null, null, HeaderPanel, ParamFlags.READABLE),
    },
});

const PanelHolderElement = createElementComponent<{ panel?: ReactElement }>("GtkxPanelHolder", PanelHolder);

const HeaderPage = ({ header }: { header?: ReactElement }): ReactNode => (
    <PanelHolderElement panel={<HeaderPanelElement header={header} />} />
);

const ForwardedPage = forwardRef<unknown, PropsWithChildren>(function ForwardedPage({ children }) {
    return children;
});

const MemoPage = memo(function MemoPage({ children }: PropsWithChildren): ReactNode {
    return children;
});

const observeStderr = () => {
    const write = vi.spyOn(process.stderr, "write");
    onTestFinished(() => {
        write.mockRestore();
    });

    return write;
};

const nextUncaughtError = (): Promise<unknown> =>
    new Promise((resolve) => {
        process.setUncaughtExceptionCaptureCallback((error) => {
            process.setUncaughtExceptionCaptureCallback(null);
            resolve(error);
        });
    });

const openRoot = (options?: RootOptions): Root => {
    const root = createRoot({ ...rootElement }, options);
    mounted.push(root);

    return root;
};

const renderIdentifier = async (options?: RootOptions): Promise<string | undefined> => {
    const labelRef = createRef<Gtk.Label>();
    const root = openRoot(options);

    await act(() => {
        root.render(<Identified labelRef={labelRef} />);
    });

    return labelRef.current?.getLabel();
};

const renderBoundary = async (options?: RootOptions): Promise<string | undefined> => {
    const labelRef = createRef<Gtk.Label>();
    const root = openRoot(options);

    await act(() => {
        root.render(
            <Boundary labelRef={labelRef}>
                <EditorPage>
                    <Exploding />
                </EditorPage>
            </Boundary>,
        );
    });

    return labelRef.current?.getLabel();
};

const renderRecovering = async (options?: RootOptions): Promise<string | undefined> => {
    const labelRef = createRef<Gtk.Label>();
    const root = openRoot(options);
    flaky.attempts = 0;

    await act(() => {
        root.render(
            <EditorPage>
                <Flaky labelRef={labelRef} />
            </EditorPage>,
        );
    });

    return labelRef.current?.getLabel();
};

type UncaughtReports = { root: Root; errors: unknown[]; componentStacks: ErrorInfo["componentStack"][] };

const observeUncaughtErrors = (): UncaughtReports => {
    const errors: unknown[] = [];
    const componentStacks: ErrorInfo["componentStack"][] = [];
    const root = openRoot({
        onUncaughtError: (error, { componentStack }) => {
            errors.push(error);
            componentStacks.push(componentStack);
        },
    });

    return { root, errors, componentStacks };
};

const renderFailingWrite = async (root: Root): Promise<void> => {
    const labelRef = createRef<Gtk.Label>();
    const notText: unknown = 42;

    for (const accessibleLabel of ["Title", notText as string]) {
        await act(() => {
            root.render(
                <EditorPage>
                    <Boundary labelRef={labelRef}>
                        <ForwardedPage>
                            <MemoPage>
                                <GtkLabel label="Title" accessibleLabel={accessibleLabel} />
                            </MemoPage>
                        </ForwardedPage>
                    </Boundary>
                </EditorPage>,
            );
        });
    }
};

afterEach(async () => {
    const roots = [...mounted];
    mounted.length = 0;

    for (const root of roots) {
        await act(() => {
            root.unmount();
        });
    }
});

describe("createRoot options", () => {
    it("gives useId the identifier prefix the root was created with", async () => {
        expect(await renderIdentifier({ identifierPrefix: "gtkx" })).toContain("gtkx");
    });

    it("gives every useId call under one root a distinct identifier", async () => {
        const firstRef = createRef<Gtk.Label>();
        const secondRef = createRef<Gtk.Label>();
        const root = openRoot({ identifierPrefix: "gtkx" });

        await act(() => {
            root.render(
                <GtkBox>
                    <Identified labelRef={firstRef} />
                    <Identified labelRef={secondRef} />
                </GtkBox>,
            );
        });

        const first = firstRef.current?.getLabel();
        const second = secondRef.current?.getLabel();

        expect(first).toBeTruthy();
        expect(second).toBeTruthy();
        expect(first).not.toBe(second);
    });

    it("leaves useId unprefixed when no options are given", async () => {
        const identifier = await renderIdentifier();

        expect(identifier).toBeTruthy();
        expect(identifier).not.toContain("gtkx");
    });

    it("keeps the default container working when only options are given", async () => {
        const labelRef = createRef<Gtk.Label>();
        const root = createRoot(undefined, { identifierPrefix: "defaulted" });
        mounted.push(root);

        await act(() => {
            root.render(<Identified labelRef={labelRef} />);
        });

        expect(labelRef.current?.getLabel()).toContain("defaulted");
    });

    it("passes an error an error boundary caught to onCaughtError with the boundary", async () => {
        const caught: CaughtRecord = { boundary: null, count: 0 };

        const onCaughtError = (_error: unknown, errorInfo: CaughtErrorInfo): void => {
            caught.boundary = errorInfo.errorBoundary;
            caught.count += 1;
        };

        expect(await renderBoundary({ identifierPrefix: "caught", onCaughtError })).toBe("recovered");
        expect(caught.count).toBe(1);
        expect(caught.boundary).toBeInstanceOf(Boundary);
    });

    it("logs a caught error with the components it came from when no callbacks are given", async () => {
        const stderr = observeStderr();

        expect(await renderBoundary()).toBe("recovered");
        expect(stderr).toHaveBeenCalledWith(expect.stringContaining(EditorPage.name));
    });

    it("passes an error React recovered from to onRecoverableError", async () => {
        let recoverableErrorCount = 0;
        const onRecoverableError = (): void => {
            recoverableErrorCount += 1;
        };

        expect(await renderRecovering({ onRecoverableError })).toBe("recovered");
        expect(recoverableErrorCount).toBe(1);
    });

    it("logs a recovered error with the components it came from when no callbacks are given", async () => {
        const stderr = observeStderr();

        expect(await renderRecovering()).toBe("recovered");
        expect(stderr).toHaveBeenCalledWith(expect.stringContaining(EditorPage.name));
    });

    it("rethrows an uncaught error with the components it came from when no callbacks are given", async () => {
        const uncaught = nextUncaughtError();

        openRoot().render(
            <EditorPage>
                <Exploding />
            </EditorPage>,
        );

        expect(await uncaught).toHaveProperty("stack", expect.stringContaining(EditorPage.name));
    });

    it("passes an uncaught render error to onUncaughtError instead of rethrowing it", async () => {
        let uncaughtErrorCount = 0;
        const onUncaughtError = (): void => {
            uncaughtErrorCount += 1;
        };
        const root = openRoot({ onUncaughtError });

        root.render(<Exploding />);

        await waitFor(() => {
            expect(uncaughtErrorCount).toBe(1);
        });
    });

    it("passes an error from a write for an element already on screen to the onUncaughtError of its root", async () => {
        const notText: unknown = 42;
        const onFirstUncaughtError = vi.fn();
        const onSecondUncaughtError = vi.fn();
        const first = createRoot(undefined, { onUncaughtError: onFirstUncaughtError });
        const second = createRoot(undefined, { onUncaughtError: onSecondUncaughtError });
        mounted.push(first, second);

        await act(() => {
            first.render(<GtkLabel label="First" />);
            second.render(<GtkLabel label="Second" accessibleLabel="Second" />);
        });
        await act(() => {
            second.render(<GtkLabel label="Second" accessibleLabel={notText as string} />);
        });

        await waitFor(() => {
            expect(onSecondUncaughtError).toHaveBeenCalledOnce();
        });
        expect(onFirstUncaughtError).not.toHaveBeenCalled();
    });

    it("reports the components around an element already on screen to onUncaughtError when a write for it fails", async () => {
        const { root, componentStacks } = observeUncaughtErrors();

        await renderFailingWrite(root);

        await waitFor(() => {
            expect(componentStacks[0]).toMatch(/GtkLabel[^]*MemoPage[^]*ForwardedPage[^]*Boundary[^]*EditorPage/);
        });
    });

    it("reports the components around an element that configures an object its parent owns when a write for it fails", async () => {
        const { root, componentStacks } = observeUncaughtErrors();

        await act(() => {
            root.render(<HeaderPage header={<GtkLabel label="Title" />} />);
        });
        await act(() => {
            root.render(<HeaderPage />);
        });

        await waitFor(() => {
            expect(componentStacks[0]).toContain(HeaderPage.name);
        });
    });

    it("reports the error of a prop's setter as the cause when its write for an element already on screen fails", async () => {
        const { root, errors } = observeUncaughtErrors();

        await act(() => {
            root.render(<HeaderPanelElement header={<GtkLabel label="Title" />} />);
        });
        await act(() => {
            root.render(<HeaderPanelElement />);
        });

        await waitFor(() => {
            expect(errors[0]).toHaveProperty("cause", missingHeader);
        });
        expect(errors[0]).toHaveProperty("stack", expect.stringContaining(import.meta.filename));
    });

    it("reports the native error as the cause when an accessible prop's write for an element already on screen fails", async () => {
        const { root, errors } = observeUncaughtErrors();

        await renderFailingWrite(root);

        await waitFor(() => {
            expect(errors[0]).toHaveProperty("cause.cause", expect.any(TypeError));
        });
    });

    it("throws the error of a prop's setter itself while React mounts the element", async () => {
        const mountWithoutHeader = async (): Promise<void> => {
            const root = openRoot();

            await act(() => {
                root.render(<HeaderPanelElement header={null} />);
            });
        };

        await expect(mountWithoutHeader()).rejects.toBe(missingHeader);
    });

    it("rethrows an error from a write for an element already on screen with the components around it", async () => {
        const uncaught = nextUncaughtError();

        await renderFailingWrite(openRoot());

        expect(await uncaught).toHaveProperty("stack", expect.stringContaining(EditorPage.name));
    });
});
