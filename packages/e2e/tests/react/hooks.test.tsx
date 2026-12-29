import type { ParamSpec } from "@gtkx/gi/gobject";
import type { RenderHookResult } from "@gtkx/testing";
import type { ComponentProps, ForwardedRef, ReactNode } from "react";
import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as GObject from "@gtkx/gi/gobject";
import { ParamFlags, paramSpecBoxed, paramSpecInt, paramSpecString } from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkEntry, GtkEventControllerKey, GtkLabel } from "@gtkx/jsx/gtk";
import { useProperty, useSignal } from "@gtkx/react";
import { registerClass, typeName } from "@gtkx/runtime";
import { act, render, renderHook, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, forwardRef, memo, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";
import { createTypeNameFactory } from "../helpers/unique-name.js";

type Reading = InstanceType<typeof Reading>;
type Thermometer = InstanceType<typeof Thermometer>;
type Gauge = InstanceType<typeof Gauge>;
type Humidity = InstanceType<typeof Humidity>;
type Annotated = InstanceType<typeof Annotated>;
type Swatch = InstanceType<typeof Swatch>;
type ReadingProperty = "celsius" | "dewPoint";
type HumidityProperty = "dewPoint" | "heatIndex";
type AddressableNames<T extends GObject.Object> = keyof NonNullable<T["__properties__"]> & keyof T;
type IsConstructible<T> = T extends new (...args: never) => unknown ? true : false;
type LabelTargetProps = { object: Gtk.Label | null | undefined };
type LabelTargetResult = RenderHookResult<string | undefined, LabelTargetProps>;
type TickProbeProps = { button: Gtk.Button; tick: number; seen: number[] };

const READING_CASES: [ReadingProperty, number][] = [
    ["celsius", 21],
    ["dewPoint", 14],
];

const HUMIDITY_CASES: [HumidityProperty, number][] = [
    ["dewPoint", 12],
    ["heatIndex", 9],
];

function TickProbeImpl({ button, tick, seen }: TickProbeProps): ReactNode {
    useSignal(button, "clicked", () => {
        seen.push(tick);
    });

    return <GtkLabel>{String(tick)}</GtkLabel>;
}

function ImmediateTickProbeImpl({ button, tick, seen }: TickProbeProps): ReactNode {
    useSignal(
        button,
        "clicked",
        () => {
            seen.push(tick);
        },
        { isImmediate: true },
    );

    return <GtkLabel>{String(tick)}</GtkLabel>;
}

function ForwardedTickProbeImpl(
    { button, tick, seen }: TickProbeProps,
    ref: ForwardedRef<Gtk.Label | null>,
): ReactNode {
    useSignal(button, "clicked", () => {
        seen.push(tick);
    });

    return <GtkLabel ref={ref}>{String(tick)}</GtkLabel>;
}

function deref<T>(ref: { current: T | null }): T {
    const value = ref.current;

    if (value === null) {
        throw new Error("ref is null");
    }

    return value;
}

const renderMountedLabel = async (props: ComponentProps<typeof GtkLabel>): Promise<Gtk.Label> => {
    const ref = createRef<Gtk.Label>();
    await render(<GtkLabel ref={ref} {...props} />);

    return deref(ref);
};

const renderLabelTarget = async (object: Gtk.Label | null | undefined): Promise<LabelTargetResult> =>
    renderHook(({ object: target }: LabelTargetProps) => useProperty(target, "label"), {
        initialProps: { object },
    });

const useCelsius = (reading: Reading) => useProperty(reading, "celsius");
const useInstalledCaption = (gauge: Gauge) => useProperty(gauge, "caption");
const useInheritedLabel = (gauge: Gauge) => useProperty(gauge, "label");
const useBoxedColor = (swatch: Swatch) => useProperty(swatch, "color");
const useDashedKey = (humidity: Humidity) => useProperty(humidity, "dewPoint");
const useUnderscoredKey = (humidity: Humidity) => useProperty(humidity, "heatIndex");
const useOptionalCelsius = (reading: Reading | null) => useProperty(reading, "celsius");
const useMaybeLabel = (label: Gtk.Label | undefined) => useProperty(label, "label");

const useUnknownLabelProperty = (label: Gtk.Label) =>
    // @ts-expect-error "labl" is not a property of Gtk.Label
    useProperty(label, "labl");

const useMisspelledInstalledProperty = (reading: Reading) =>
    // @ts-expect-error "celsuis" is not among the properties Reading installs
    useProperty(reading, "celsuis");

const usePlainField = (gauge: Gauge) =>
    // @ts-expect-error "tally" is a plain field, not an installed property
    useProperty(gauge, "tally");

const useAnnotatedProperty = (annotated: Annotated) =>
    // @ts-expect-error a properties map annotated Record<string, ParamSpec> declares no names
    useProperty(annotated, "caption");

const useMarkedCaption = (annotated: Annotated) => useProperty(annotated, GObject.undeclared("caption"));
const useMarkedOptionalCaption = (annotated: Annotated | null) => useProperty(annotated, GObject.undeclared("caption"));

vi.mock("@gtkx/runtime", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@gtkx/runtime")>();

    return { ...actual, typeName: vi.fn(actual.typeName) };
});

const uniqueName = createTypeNameFactory("_");

const ANNOTATED_PROPERTIES: Record<string, ParamSpec> = {
    caption: paramSpecString("caption", null, null, "none", ParamFlags.READWRITE),
};

const Reading = registerClass(
    class Reading extends GObject.Object {
        declare celsius: number;

        declare dewPoint: number;
    },
    {
        typeName: uniqueName("GtkxUsePropertyReading"),
        properties: {
            celsius: paramSpecInt("celsius", null, null, 0, 255, 0, ParamFlags.READWRITE),
            dewPoint: paramSpecInt("dew-point", null, null, 0, 255, 0, ParamFlags.READWRITE),
        },
    },
);

const Thermometer = registerClass(
    class Thermometer extends GObject.Object {
        declare celsius: number;

        constructor(props: { celsius: number }) {
            super();
            this.celsius = props.celsius;
        }
    },
    {
        typeName: uniqueName("GtkxUsePropertyThermometer"),
        properties: { celsius: paramSpecInt("celsius", null, null, 0, 255, 0, ParamFlags.READWRITE) },
    },
);

const Humidity = registerClass(
    class Humidity extends GObject.Object {
        declare dewPoint: number;

        declare heatIndex: number;
    },
    {
        typeName: uniqueName("GtkxUsePropertyHumidity"),
        properties: {
            "dew-point": paramSpecInt("dew-point", null, null, 0, 255, 0, ParamFlags.READWRITE),

            heat_index: paramSpecInt("heat-index", null, null, 0, 255, 0, ParamFlags.READWRITE),
        },
    },
);

const Gauge = registerClass(
    class Gauge extends Gtk.Label {
        declare caption: string;

        tally = 0;
    },
    {
        typeName: uniqueName("GtkxUsePropertyGauge"),
        properties: { caption: paramSpecString("caption", null, null, "none", ParamFlags.READWRITE) },
    },
);

const Annotated = registerClass(
    class Annotated extends Gtk.Label {
        declare caption: string;
    },
    { typeName: uniqueName("GtkxUsePropertyAnnotated"), properties: ANNOTATED_PROPERTIES },
);

const Swatch = registerClass(
    class Swatch extends GObject.Object {
        declare color: Gdk.RGBA;
    },
    {
        typeName: uniqueName("GtkxUsePropertySwatch"),
        properties: { color: paramSpecBoxed("color", null, null, Gdk.RGBA, ParamFlags.READWRITE) },
    },
);

const MemoTickProbe = memo(TickProbeImpl);
const ImmediateTickProbe = memo(ImmediateTickProbeImpl);
const ForwardedTickProbe = forwardRef<Gtk.Label | null, TickProbeProps>(ForwardedTickProbeImpl);

describe("useProperty", () => {
    it("reads the initial property value", async () => {
        const label = await renderMountedLabel({ label: "Hello" });
        const { result } = await renderHook(() => useProperty(label, "label"));
        expect(result.current).toBe("Hello");
    });

    it("updates when the property changes externally", async () => {
        const label = await renderMountedLabel({ label: "Before" });
        const { result } = await renderHook(() => useProperty(label, "label"));
        expect(result.current).toBe("Before");

        await act(() => {
            label.setLabel("After");
        });

        await waitFor(() => {
            expect(result.current).toBe("After");
        });
    });

    it("reads boolean properties", async () => {
        const label = await renderMountedLabel({ visible: true, children: "Test" });
        const { result } = await renderHook(() => useProperty(label, "visible"));
        expect(result.current).toBe(true);
    });

    it("reads a property hidden by a method of the same name", async () => {
        const model = Gtk.MapListModel.new(null, null);
        const { result } = await renderHook(() => useProperty(model, "hasMap"));
        expect(model.hasMap()).toBe(false);
        expect(result.current).toBe(false);
    });

    it.runIf(future.v3UseGlitter)("follows the length of an entry's text", async () => {
        const entry = new Gtk.Entry();
        const { result } = await renderHook(() => useProperty(entry, "textLength"));
        expect(result.current).toBe(0);

        await act(() => {
            entry.setText("hello");
        });

        expect(result.current).toBe(5);
    });

    it("reads and writes a property contributed by an implemented interface", async () => {
        const button = new Gtk.Button({});
        const { result } = await renderHook(() => useProperty(button, "actionName"));
        expect(result.current).toBeNull();

        await act(() => {
            GObject.setProperty(button, "actionName", "app.inspect");
        });

        expect(result.current).toBe("app.inspect");
    });

    it("derives the notify detail from a multi-word property name", async () => {
        const label = await renderMountedLabel({ label: "Test" });
        const { result } = await renderHook(() => useProperty(label, "maxWidthChars"));
        expect(result.current).toBe(-1);

        await act(() => {
            label.setMaxWidthChars(12);
        });

        await waitFor(() => {
            expect(result.current).toBe(12);
        });
    });

    it("cleans up signal on unmount", async () => {
        const label = await renderMountedLabel({ label: "Test" });
        const notifySignal = GObject.signalLookup("notify", Gtk.Label);
        const labelDetail = GLib.quarkFromString("label");
        expect(GObject.signalHasHandlerPending(label, notifySignal, labelDetail, true)).toBe(false);
        const { result, unmount } = await renderHook(() => useProperty(label, "label"));
        expect(result.current).toBe("Test");
        expect(GObject.signalHasHandlerPending(label, notifySignal, labelDetail, true)).toBe(true);
        await unmount();
        expect(GObject.signalHasHandlerPending(label, notifySignal, labelDetail, true)).toBe(false);

        await act(() => {
            label.setLabel("Changed");
        });

        expect(label.getLabel()).toBe("Changed");
    });

    it("asks GLib for an object's type name once rather than on every render", async () => {
        const adjustment = new Gtk.Adjustment({ value: 5, upper: 10 });

        function Value({ round }: { round: number }) {
            const value = useProperty(adjustment, "value");

            return <GtkLabel label={`${String(value)}:${String(round)}`} onNotifyLabel={() => round} />;
        }

        const { rerender } = await render(<Value round={0} />);
        vi.mocked(typeName).mockClear();

        for (const round of [1, 2, 3]) {
            await rerender(<Value round={round} />);
        }

        expect(typeName).not.toHaveBeenCalled();
    });
});

describe("useProperty (targets)", () => {
    it("follows an object as it appears and clears", async () => {
        const label = new Gtk.Label({ label: "Hello" });
        const { result, rerender } = await renderLabelTarget(null);
        expect(result.current).toBeUndefined();
        await rerender({ object: label });
        expect(result.current).toBe("Hello");
        await rerender({ object: null });
        expect(result.current).toBeUndefined();
    });

    it("re-reads and resubscribes when the object is replaced", async () => {
        const first = new Gtk.Label({ label: "First" });
        const second = new Gtk.Label({ label: "Second" });
        const { result, rerender } = await renderLabelTarget(first);
        expect(result.current).toBe("First");
        await rerender({ object: second });
        expect(result.current).toBe("Second");

        await act(() => {
            first.setLabel("Stale");
        });

        expect(result.current).toBe("Second");
    });
});

describe("useProperty (registered classes)", () => {
    it.each(READING_CASES)("re-renders when the installed property %s changes", async (property, written) => {
        const reading = new Reading({});
        const { result } = await renderHook(() => useProperty(reading, property));
        expect(result.current).toBe(0);

        await act(() => {
            reading[property] = written;
        });

        await waitFor(() => {
            expect(result.current).toBe(written);
        });
    });

    it.each(HUMIDITY_CASES)(
        "re-renders when %s, keyed by its dashed or underscored spelling, changes",
        async (property, written) => {
            const humidity = new Humidity({});
            const { result } = await renderHook(() => useProperty(humidity, property));
            expect(result.current).toBe(0);

            await act(() => {
                humidity[property] = written;
            });

            await waitFor(() => {
                expect(result.current).toBe(written);
            });
        },
    );

    it("reads the installed and the inherited properties of a subclass", async () => {
        const gauge = new Gauge({ label: "Hello" });

        const { result } = await renderHook(() => ({
            caption: useProperty(gauge, "caption"),
            label: useProperty(gauge, "label"),
        }));

        expect(result.current).toEqual({ caption: "none", label: "Hello" });

        await act(() => {
            gauge.caption = "outside";
        });

        await waitFor(() => {
            expect(result.current).toEqual({ caption: "outside", label: "Hello" });
        });
    });

    it("reads installed properties passed to the constructor", async () => {
        const gauge = new Gauge({ caption: "inside", label: "Hello" });
        const reading = new Reading({ celsius: 21, dewPoint: 14 });
        const thermometer: Thermometer = new Thermometer({ celsius: 30 });
        // @ts-expect-error a props bag the constructor requires stays required once registered
        const unconfigured = () => new Thermometer();

        const { result } = await renderHook(() => ({
            caption: useProperty(gauge, "caption"),
            celsius: useProperty(reading, "celsius"),
            dewPoint: useProperty(reading, "dewPoint"),
            outside: useProperty(thermometer, "celsius"),
        }));

        expect(result.current).toEqual({ caption: "inside", celsius: 21, dewPoint: 14, outside: 30 });
        expectTypeOf(unconfigured).toBeFunction();
    });
});

describe("useProperty (registration)", () => {
    it("reads an installed property on a subclass of a registered abstract class", async () => {
        abstract class Sensor extends GObject.Object {
            declare depth: number;

            abstract describe(): string;
        }

        const Abstract = registerClass(Sensor, {
            typeName: uniqueName("GtkxUsePropertySensor"),
            properties: { depth: paramSpecInt("depth", null, null, 0, 255, 0, ParamFlags.READWRITE) },
        });

        const Concrete = registerClass(
            class Concrete extends Abstract {
                override describe(): string {
                    return "concrete";
                }
            },
            { typeName: uniqueName("GtkxUsePropertyConcrete") },
        );

        expectTypeOf<IsConstructible<typeof Abstract>>().toEqualTypeOf<false>();
        expectTypeOf<IsConstructible<typeof Concrete>>().toEqualTypeOf<true>();
        const concrete = new Concrete({});
        const { result } = await renderHook(() => useProperty(concrete, "depth"));
        expect(result.current).toBe(0);

        await act(() => {
            concrete.depth = 4;
        });

        await waitFor(() => {
            expect(result.current).toBe(4);
        });
    });

    it("refuses a ParamSpec named anything but the canonical form of its key", () => {
        class Drift extends GObject.Object {
            declare dewPoint: number;
        }

        const register = (): unknown =>
            registerClass(Drift, {
                typeName: uniqueName("GtkxUsePropertyDrift"),
                properties: { dewPoint: paramSpecInt("dewPoint", null, null, 0, 255, 0, ParamFlags.READWRITE) },
            });

        expect(register).toThrow();
    });
});

describe("useProperty (addressable names)", () => {
    it("types an installed property with the value type the class declares", () => {
        expectTypeOf(useProperty<Gtk.Label, "label">)
            .parameter(0)
            .toEqualTypeOf<Gtk.Label | null | undefined>();

        expectTypeOf(useSignal<Gtk.Button, "clicked">)
            .parameter(0)
            .toEqualTypeOf<Gtk.Button | null | undefined>();

        expectTypeOf(useCelsius).returns.toEqualTypeOf<number>();
        expectTypeOf(useInstalledCaption).returns.toEqualTypeOf<string>();
        expectTypeOf(useInheritedLabel).returns.toEqualTypeOf<string>();
        expectTypeOf(useBoxedColor).returns.toEqualTypeOf<Gdk.RGBA>();
        expectTypeOf(useDashedKey).returns.toEqualTypeOf<number>();
        expectTypeOf(useUnderscoredKey).returns.toEqualTypeOf<number>();
    });

    it("adds undefined to the value only when the object can be null", () => {
        expectTypeOf(useOptionalCelsius).returns.toEqualTypeOf<number | undefined>();
        expectTypeOf(useMaybeLabel).returns.toEqualTypeOf<string | undefined>();
    });

    it("names every installed property in camelCase, whichever spelling keyed it", () => {
        expectTypeOf<AddressableNames<Reading>>().toEqualTypeOf<ReadingProperty>();
        expectTypeOf<AddressableNames<Humidity>>().toEqualTypeOf<HumidityProperty>();
    });

    it("rejects a name no installed property backs", () => {
        expectTypeOf<Extract<AddressableNames<Gauge>, "caption" | "label">>().toEqualTypeOf<"caption" | "label">();
        expectTypeOf<Extract<AddressableNames<Gauge>, "tally" | "setProperty">>().toBeNever();
        expectTypeOf<Extract<AddressableNames<Gtk.Label>, "labl">>().toBeNever();
        expectTypeOf<Extract<AddressableNames<Reading>, "celsuis">>().toBeNever();
        expectTypeOf<Extract<AddressableNames<Annotated>, "caption">>().toBeNever();
        expectTypeOf(useUnknownLabelProperty).toBeFunction();
        expectTypeOf(useMisspelledInstalledProperty).toBeFunction();
        expectTypeOf(usePlainField).toBeFunction();
        expectTypeOf(useAnnotatedProperty).toBeFunction();
    });
});

describe("useProperty (undeclared names)", () => {
    it("follows a property no type declares when its name is marked", async () => {
        const annotated = new Annotated({});
        annotated.setProperty("caption", "first");
        const { result } = await renderHook(() => useProperty(annotated, GObject.undeclared("caption")));
        expect(result.current).toBe("first");

        await act(() => {
            annotated.setProperty("caption", "second");
        });

        expect(result.current).toBe("second");
    });

    it("types the value of a marked name unknown", () => {
        expectTypeOf(useMarkedCaption).returns.toBeUnknown();
        expectTypeOf(useMarkedOptionalCaption).returns.toBeUnknown();
    });
});

describe("useSignal (undeclared names)", () => {
    it("connects a signal by a marked name and gives the handler unknown arguments", async () => {
        const button = new Gtk.Button({});
        const seen: unknown[][] = [];

        await renderHook(() =>
            useSignal(button, GObject.undeclared("clicked"), (...args) => {
                expectTypeOf(args).toEqualTypeOf<unknown[]>();
                seen.push(args);
            }),
        );

        await act(() => {
            button.emit("clicked");
        });

        expect(seen).toEqual([[]]);
    });

    it("throws for a marked name GLib does not accept, without a critical", async () => {
        const button = new Gtk.Button({});

        const criticals = await collectCriticals(async () => {
            await expect(
                renderHook(() => {
                    useSignal(button, GObject.undeclared("clicked.twice"), () => undefined);
                }),
            ).rejects.toThrow(TypeError);
        });

        expect(criticals).toEqual([]);
    });

    it("rejects a misspelt signal name that is not marked", () => {
        const useMisspeltSignal = (button: Gtk.Button) =>
            // @ts-expect-error "clickd" is not a signal of Gtk.Button
            useSignal(button, "clickd", () => undefined);

        expectTypeOf(useMisspeltSignal).toBeFunction();
    });
});

describe("useSignal (emission)", () => {
    it("fires the handler on emission", async () => {
        const button = new Gtk.Button();
        const calls: unknown[][] = [];

        const handler = (...args: unknown[]): void => {
            calls.push(args);
        };

        await renderHook(() => {
            useSignal(button, "clicked", handler);
        });

        await act(() => {
            button.emit("clicked");
        });

        expect(calls).toHaveLength(1);
    });

    it("reads the latest handler without resubscribing", async () => {
        const button = new Gtk.Button();
        const seen: string[] = [];

        const first = (): void => {
            seen.push("first");
        };

        const second = (): void => {
            seen.push("second");
        };

        const { rerender } = await renderHook(
            ({ handler }: { handler: () => void }) => {
                useSignal(button, "clicked", handler);
            },
            { initialProps: { handler: first } },
        );

        await rerender({ handler: second });

        await act(() => {
            button.emit("clicked");
        });

        expect(seen).toEqual(["second"]);
    });

    it("passes the emission arguments to the handler", async () => {
        const label = new Gtk.Label();
        const names: string[] = [];

        const handler = (pspec: GObject.ParamSpec): void => {
            names.push(pspec.getName());
        };

        await renderHook(() => {
            useSignal(label, "notify", handler);
        });

        await act(() => {
            label.setLabel("changed");
        });

        await waitFor(() => {
            expect(names).toContain("label");
        });
    });

    it("uses the updated handler for notifications emitted by the same commit", async () => {
        const seen: string[] = [];

        const SignalLabel = ({ value }: { value: string }): ReactNode => {
            const [label, setLabel] = useState<Gtk.Label | null>(null);

            useSignal(label, "notify::label", () => {
                seen.push(value);
            });

            return <GtkLabel ref={setLabel} label={value} />;
        };

        const { rerender } = await render(<SignalLabel value="first" />);
        await rerender(<SignalLabel value="second" />);
        expect(seen).toEqual(["second"]);
    });

    it("runs each key press on the state the previous press set", async () => {
        const Counter = (): ReactNode => {
            const [count, setCount] = useState(0);
            const [controller, setController] = useState<Gtk.EventControllerKey | null>(null);

            useSignal(controller, "key-pressed", () => {
                setCount(count + 1);

                return true;
            });

            return (
                <GtkEntry
                    accessibleLabel={`Count ${count}`}
                    controllers={<GtkEventControllerKey ref={setController} />}
                />
            );
        };

        await render(<Counter />);
        await userEvent.keyboard(screen.getByLabelText("Count 0"), "{ArrowUp}{ArrowUp}");
        expect(screen.queryByLabelText("Count 2")).not.toBeNull();
    });

    it("runs the committed handler for a signal that constructing another element emits", async () => {
        const buffer = new Gtk.EntryBuffer();

        const Length = ({ unit }: { unit: string }): ReactNode => {
            const [length, setLength] = useState("empty");

            useSignal(buffer, "notify::length", () => {
                setLength(`${buffer.getLength()} ${unit}`);
            });

            return <GtkLabel label={length} />;
        };

        const Page = ({ unit, isEntryShown }: { unit: string; isEntryShown: boolean }): ReactNode => (
            <GtkBox>
                <Length unit={unit} />
                {isEntryShown && <GtkEntry buffer={buffer} text="abc" />}
            </GtkBox>
        );

        const { rerender } = await render(<Page unit="letters" isEntryShown={false} />);
        await rerender(<Page unit="characters" isEntryShown={false} />);
        await rerender(<Page unit="characters" isEntryShown />);
        expect(await screen.findByText("3 characters")).toBeInstanceOf(Gtk.Label);
    });
});

describe("useSignal (targets)", () => {
    it("stays inactive for a null target and subscribes when one appears", async () => {
        const button = new Gtk.Button();
        const calls: unknown[][] = [];

        const handler = (...args: unknown[]): void => {
            calls.push(args);
        };

        const { rerender } = await renderHook(
            ({ target }: { target: Gtk.Button | null }) => {
                useSignal(target, "clicked", handler);
            },
            { initialProps: { target: null as Gtk.Button | null } },
        );

        await act(() => {
            button.emit("clicked");
        });

        expect(calls).toHaveLength(0);
        await rerender({ target: button });

        await act(() => {
            button.emit("clicked");
        });

        expect(calls).toHaveLength(1);
    });
});

describe("useSignal (options and lifecycle)", () => {
    it("invokes the handler immediately when isImmediate is set", async () => {
        const button = new Gtk.Button();
        const calls: unknown[][] = [];

        const handler = (...args: unknown[]): void => {
            calls.push(args);
        };

        await renderHook(() => {
            useSignal(button, "clicked", handler, { isImmediate: true });
        });

        expect(calls).toHaveLength(1);
        expect(calls).toEqual([[]]);
    });

    it("types the arguments of an isImmediate handler as possibly missing", async () => {
        const label = new Gtk.Label();
        const names: (string | undefined)[] = [];

        await renderHook(() => {
            useSignal(
                label,
                "notify::label",
                (pspec) => {
                    expectTypeOf(pspec).toEqualTypeOf<GObject.ParamSpec | undefined>();
                    names.push(pspec?.getName());
                },
                { isImmediate: true },
            );

            useSignal(
                label,
                "notify::label",
                (pspec) => {
                    expectTypeOf(pspec).toEqualTypeOf<GObject.ParamSpec>();
                },
                { isAfter: true },
            );
        });

        expect(names).toEqual([undefined]);
    });

    it("subscribes detailed signal names", async () => {
        const label = new Gtk.Label();
        const calls: unknown[][] = [];

        const handler = (...args: unknown[]): void => {
            calls.push(args);
        };

        await renderHook(() => {
            useSignal(label, "notify::label", handler);
        });

        await act(() => {
            label.setLabel("changed");
        });

        await waitFor(() => {
            expect(calls).toHaveLength(1);
        });
    });

    it("unsubscribes on unmount", async () => {
        const button = new Gtk.Button();
        const calls: unknown[][] = [];

        const handler = (...args: unknown[]): void => {
            calls.push(args);
        };

        const { unmount } = await renderHook(() => {
            useSignal(button, "clicked", handler);
        });

        await unmount();

        await act(() => {
            button.emit("clicked");
        });

        expect(calls).toHaveLength(0);
    });

    it("resubscribes when the signal name changes", async () => {
        const button = new Gtk.Button();
        const calls: unknown[][] = [];

        const handler = (...args: unknown[]): void => {
            calls.push(args);
        };

        const { rerender } = await renderHook(
            ({ signal }: { signal: "clicked" | "activate" }) => {
                useSignal(button, signal, handler);
            },
            { initialProps: { signal: "clicked" } },
        );

        await rerender({ signal: "activate" });

        await act(() => {
            button.emit("clicked");
        });

        expect(calls).toHaveLength(0);

        await act(() => {
            button.emit("activate");
        });

        expect(calls).toHaveLength(1);
    });
});

describe("useSignal (wrapped components)", () => {
    it("runs the latest handler of a memo-wrapped component", async () => {
        const button = new Gtk.Button();
        const seen: number[] = [];
        const { rerender } = await render(<MemoTickProbe button={button} tick={1} seen={seen} />);
        await rerender(<MemoTickProbe button={button} tick={2} seen={seen} />);

        await act(() => {
            button.emit("clicked");
        });

        expect(seen).toEqual([2]);
    });

    it("runs the latest handler of a forwardRef-wrapped component", async () => {
        const button = new Gtk.Button();
        const seen: number[] = [];
        const ref = createRef<Gtk.Label>();
        const { rerender } = await render(<ForwardedTickProbe ref={ref} button={button} tick={1} seen={seen} />);
        await rerender(<ForwardedTickProbe ref={ref} button={button} tick={2} seen={seen} />);

        await act(() => {
            button.emit("clicked");
        });

        expect(deref(ref)).toBeInstanceOf(Gtk.Label);
        expect(seen).toEqual([2]);
    });

    it("does not reconnect a memo-wrapped component when only the handler changes", async () => {
        const button = new Gtk.Button();
        const seen: number[] = [];
        const { rerender } = await render(<ImmediateTickProbe button={button} tick={1} seen={seen} />);
        await rerender(<ImmediateTickProbe button={button} tick={2} seen={seen} />);

        await act(() => {
            button.emit("clicked");
        });

        expect(seen).toEqual([1, 2]);
    });

    it("reconnects a memo-wrapped component when the object changes", async () => {
        const first = new Gtk.Button();
        const second = new Gtk.Button();
        const seen: number[] = [];
        const { rerender } = await render(<MemoTickProbe button={first} tick={1} seen={seen} />);
        await rerender(<MemoTickProbe button={second} tick={2} seen={seen} />);

        await act(() => {
            first.emit("clicked");
        });

        expect(seen).toEqual([]);

        await act(() => {
            second.emit("clicked");
        });

        expect(seen).toEqual([2]);
    });

    it("stops running a memo-wrapped component's handler after unmount", async () => {
        const button = new Gtk.Button();
        const seen: number[] = [];
        const { unmount } = await render(<MemoTickProbe button={button} tick={1} seen={seen} />);
        await unmount();

        await act(() => {
            button.emit("clicked");
        });

        expect(seen).toEqual([]);
    });
});
