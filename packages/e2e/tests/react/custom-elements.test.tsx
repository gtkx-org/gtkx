import type { ComponentProps, ReactElement, ReactNode, Ref } from "react";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import {
    BindingFlags,
    getProperty,
    Object as GObject,
    ParamFlags,
    paramSpecDouble,
    paramSpecJsobject,
    paramSpecObject,
    paramSpecString,
    setProperty,
    TYPE_INT,
} from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import {
    AdwApplication,
    type AdwApplicationProps,
    AdwApplicationWindow,
    type AdwApplicationWindowProps,
    type AdwDialogProps,
} from "@gtkx/jsx/adw";
import { GMenuItem, type GMenuProps } from "@gtkx/jsx/gio";
import {
    GtkAdjustment,
    GtkAspectFrame,
    GtkBox,
    type GtkEditableProps,
    GtkFrame,
    type GtkFrameProps,
    GtkLabel,
    type GtkLabelProps,
    type GtkListBoxProps,
    GtkMediaControls,
    type GtkMediaStreamProps,
    type GtkWidgetProps,
} from "@gtkx/jsx/gtk";
import { createElementComponent, createPortal, rootElement, useApplication } from "@gtkx/react";
import { defineBehavior, type ElementBehavior, ELEMENTS, type Props } from "@gtkx/react/config";
import { callParent, registerClass, withSignals } from "@gtkx/runtime";
import { render, screen, userEvent, waitFor } from "@gtkx/testing";
import { createRef, useState } from "react";
import { assert, describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";
import { AdjustmentAdapter, type AdjustmentAdapterProps } from "../fixtures/adjustment-adapter.js";
import { getChildLabels } from "../helpers/child-labels.js";
import { createAppIdFactory } from "../helpers/unique-name.js";

type TaggedScaleProps = {
    name?: string;
    tag?: string;
    adjustment?: unknown;
};

type CaptionedBin = InstanceType<typeof CaptionedBin>;
type Gauge = InstanceType<typeof Gauge>;
type Sparkline = InstanceType<typeof Sparkline>;
type Row = InstanceType<typeof Row>;
type Catalog = InstanceType<typeof Catalog>;
type DelegatingEntry = InstanceType<typeof DelegatingEntry>;

declare module "@gtkx/jsx/gtk" {
    interface GtkWidgetProps {
        cursorName?: string | null | undefined;
    }

    interface GtkFrameProps {
        labelSlot?: ReactNode;
        customTooltip?: string | null | undefined;
    }
}

type Note = InstanceType<typeof Note>;

const TaggedScaleElement = createElementComponent<TaggedScaleProps>("GtkxTaggedScale");

const DialogApp = ({ children }: { children: ReactNode }) => {
    const [applicationId] = useState(nextAppId);

    return (
        <AdwApplication applicationId={applicationId}>
            <AdwApplicationWindow>
                <GtkFrame>{children}</GtkFrame>
            </AdwApplicationWindow>
        </AdwApplication>
    );
};

class TaggedScale extends Gtk.Scale {
    declare tag: string;
}

class CatalogBase extends GObject {
    declare store: Gio.ListStore;
}

registerClass(TaggedScale, {
    typeName: "GtkxTaggedScale",
    properties: { tag: paramSpecString("tag", null, null, "none", ParamFlags.READWRITE) },
});

class CaptionedBinBase extends Gtk.Widget {
    declare caption: string;
    declare label: Gtk.Label;

    override vfuncConstructed(): void {
        super.vfuncConstructed();
        this.label = new Gtk.Label();
        this.label.setParent(this);
        this.bindProperty("caption", this.label, "label", BindingFlags.SYNC_CREATE);
    }
}

const CaptionedBin = registerClass(CaptionedBinBase, {
    typeName: "GtkxCaptionedBin",
    properties: { caption: paramSpecString("caption", null, null, "none", ParamFlags.READWRITE) },
    classInit(klass: Gtk.WidgetClass) {
        klass.setLayoutManagerType(Gtk.BinLayout);
    },
});

const CaptionedBinElement = createElementComponent<GtkWidgetProps<CaptionedBin> & { caption?: string }>(
    "GtkxCaptionedBin",
    CaptionedBin,
);

class GaugeBase extends withSignals(Gtk.Widget, { "level-reached": { paramTypes: [TYPE_INT] } }) {
    declare maximum: number;
    declare color: string;
}

const Gauge = registerClass(GaugeBase, {
    typeName: "GtkxGauge",
    properties: {
        maximum: paramSpecDouble("maximum", null, null, 0, 100, 0, ParamFlags.READWRITE),
        color: paramSpecString("color", null, null, "", ParamFlags.READWRITE),
    },
    signals: { "level-cleared": {} },
});

const GaugeElement = createElementComponent<GtkWidgetProps<Gauge>>("GtkxGauge", Gauge);

const Sparkline = registerClass(
    class Sparkline extends Gtk.Widget {
        declare values: number[] | null;
        declare format: ((value: number) => string) | null;
    },
    {
        typeName: "GtkxSparkline",
        properties: {
            values: paramSpecJsobject("values", null, null, ParamFlags.READWRITE),
            format: paramSpecJsobject("format", null, null, ParamFlags.READWRITE | ParamFlags.CONSTRUCT_ONLY),
        },
    },
);

const SparklineElement = createElementComponent<GtkWidgetProps<Sparkline>>("GtkxSparkline", Sparkline);

class RowBase extends Gtk.Widget {
    override vfuncMeasure(orientation: Gtk.Orientation, forSize: number): [number, number, number, number] {
        let minimum = 0;
        let natural = 0;

        for (let child = this.getFirstChild(); child !== null; child = child.getNextSibling()) {
            const [childMinimum, childNatural] = child.measure(orientation, forSize);
            const isHorizontal = orientation === Gtk.Orientation.HORIZONTAL;
            minimum = isHorizontal ? minimum + childMinimum : Math.max(minimum, childMinimum);
            natural = isHorizontal ? natural + childNatural : Math.max(natural, childNatural);
        }

        return [minimum, natural, -1, -1];
    }

    override vfuncSizeAllocate(_width: number, height: number, baseline: number): void {
        let x = 0;

        for (let child = this.getFirstChild(); child !== null; child = child.getNextSibling()) {
            const [, natural] = child.measure(Gtk.Orientation.HORIZONTAL, -1);
            child.sizeAllocate(new Gdk.Rectangle({ x, y: 0, width: natural, height }), baseline);
            x += natural;
        }
    }
}

const Row = registerClass(RowBase, { typeName: "GtkxRow" });
const RowElement = createElementComponent<GtkWidgetProps<Row>>("GtkxRow", Row);

const AdjustmentAdapterElement = createElementComponent<
    AdjustmentAdapterProps & { ref?: Ref<InstanceType<typeof AdjustmentAdapter> | null> }
>("GtkxE2eAdjustmentAdapter", AdjustmentAdapter);

const Catalog = registerClass(CatalogBase, {
    typeName: "GtkxCatalog",
    properties: {
        store: paramSpecObject("store", null, null, Gio.ListStore, ParamFlags.READWRITE | ParamFlags.CONSTRUCT_ONLY),
    },
});

const CatalogElement = createElementComponent<{ ref?: Ref<Catalog>; store: ReactNode }>("GtkxCatalog", Catalog);

const StoreOfClass = createElementComponent<{ itemType: typeof Gtk.FileFilter | typeof Gtk.StringObject }>(
    "GListStore",
    Gio.ListStore,
);

const RegisteredListBox = registerClass(class extends Gtk.ListBox {}, { typeName: "GtkxRegisteredListBox" });

const RegisteredListBoxElement = createElementComponent<GtkListBoxProps<InstanceType<typeof RegisteredListBox>>>(
    "GtkxRegisteredListBox",
    RegisteredListBox,
);

const nextAppId = createAppIdFactory("com.gtkx.test.customelements");

const RegisteredApplication = registerClass(class extends Adw.Application {}, {
    typeName: "GtkxRegisteredApplication",
});

const RegisteredApplicationElement = createElementComponent<
    AdwApplicationProps<InstanceType<typeof RegisteredApplication>>
>("GtkxRegisteredApplication", RegisteredApplication);

const RegisteredWindow = registerClass(class extends Adw.ApplicationWindow {}, { typeName: "GtkxRegisteredWindow" });

const RegisteredWindowElement = createElementComponent<
    AdwApplicationWindowProps<InstanceType<typeof RegisteredWindow>>
>("GtkxRegisteredWindow", RegisteredWindow);

const RegisteredDialog = registerClass(class extends Adw.Dialog {}, { typeName: "GtkxRegisteredDialog" });

const RegisteredDialogElement = createElementComponent<AdwDialogProps<InstanceType<typeof RegisteredDialog>>>(
    "GtkxRegisteredDialog",
    RegisteredDialog,
);

const RegisteredMenu = registerClass(class extends Gio.Menu {}, { typeName: "GtkxRegisteredMenu" });

const RegisteredMenuElement = createElementComponent<GMenuProps<InstanceType<typeof RegisteredMenu>>>(
    "GtkxRegisteredMenu",
    RegisteredMenu,
);

class ClockBase extends Gtk.MediaStream {
    protected override vfuncPlay(): boolean {
        return true;
    }

    protected override vfuncPause(): void {}
}

const Clock = registerClass(ClockBase, { typeName: "GtkxClock" });
const ClockElement = createElementComponent<GtkMediaStreamProps<InstanceType<typeof Clock>>>("GtkxClock", Clock);

class ClipBase extends Gtk.MediaFile {
    protected override vfuncPlay(): boolean {
        return true;
    }

    protected override vfuncPause(): void {}
}

const Clip = registerClass(ClipBase, { typeName: "GtkxClip" });
const ClipElement = createElementComponent<GtkMediaStreamProps<InstanceType<typeof Clip>>>("GtkxClip", Clip);

describe("the element of a registered class whose parent's element does more than its widget", () => {
    it("runs an application and gives it to its children", async () => {
        const ref = createRef<InstanceType<typeof RegisteredApplication>>();
        const Identity = () => <GtkLabel label={useApplication().getApplicationId() ?? ""} />;
        const applicationId = nextAppId();

        await render(
            <RegisteredApplicationElement ref={ref} applicationId={applicationId}>
                <AdwApplicationWindow>
                    <Identity />
                </AdwApplicationWindow>
            </RegisteredApplicationElement>,
        );

        expect(await screen.findByText(applicationId)).toBeVisible();
        expect(ref.current).toBeInstanceOf(RegisteredApplication);
    });

    it("presents a window of its application", async () => {
        const ref = createRef<InstanceType<typeof RegisteredWindow>>();

        await render(
            <AdwApplication applicationId={nextAppId()}>
                <RegisteredWindowElement ref={ref}>
                    <GtkLabel label="In a window" />
                </RegisteredWindowElement>
            </AdwApplication>,
        );

        expect(await screen.findByText("In a window")).toBeVisible();
        expect(ref.current?.getApplication()).toBeInstanceOf(Adw.Application);
    });

    it("opens a dialog inside a widget and closes it when the user dismisses it", async () => {
        const ref = createRef<InstanceType<typeof RegisteredDialog>>();

        const App = () => {
            const [isOpen, setIsOpen] = useState(true);

            return (
                <DialogApp>
                    {isOpen && (
                        <RegisteredDialogElement
                            ref={ref}
                            onClosed={() => {
                                setIsOpen(false);
                            }}
                        >
                            <GtkLabel label="In a dialog" />
                        </RegisteredDialogElement>
                    )}
                </DialogApp>
            );
        };

        await render(<App />);
        expect(await screen.findByText("In a dialog")).toBeVisible();
        const dialog = ref.current;
        assert(dialog !== null);
        await userEvent.keyboard(dialog, "{Escape}");

        await waitFor(() => {
            expect(ref.current).toBeNull();
        });

        expect(dialog).not.toBeRooted();
    });

    it("closes a dialog that the app stops rendering", async () => {
        const ref = createRef<InstanceType<typeof RegisteredDialog>>();
        const app = (isOpen: boolean) => <DialogApp>{isOpen && <RegisteredDialogElement ref={ref} />}</DialogApp>;
        const { rerender } = await render(app(true));
        const dialog = ref.current;
        expect(dialog).toBeRooted();
        await rerender(app(false));

        await waitFor(() => {
            expect(dialog).not.toBeRooted();
        });
    });

    it("takes the props that the parent's element adds", async () => {
        const ref = createRef<InstanceType<typeof RegisteredMenu>>();

        await render(
            createPortal(
                <RegisteredMenuElement ref={ref} items={[{ label: "Open" }]}>
                    <GMenuItem label="Quit" />
                </RegisteredMenuElement>,
                rootElement,
            ),
        );

        expect(ref.current?.getNItems()).toBe(2);
    });

    it("pauses a media stream that React removes, without telling the app", async () => {
        const clock = createRef<InstanceType<typeof Clock>>();
        const clip = createRef<InstanceType<typeof Clip>>();
        const onNotifyPlaying = vi.fn();

        const { rerender } = await render(
            <GtkBox>
                <GtkMediaControls
                    mediaStream={<ClockElement ref={clock} playing onNotifyPlaying={onNotifyPlaying} />}
                />
                <GtkMediaControls mediaStream={<ClipElement ref={clip} playing onNotifyPlaying={onNotifyPlaying} />} />
            </GtkBox>,
        );

        const streams = [clock.current, clip.current];
        expect(streams.map((stream) => stream?.getPlaying())).toEqual([true, true]);
        await rerender(<GtkBox />);
        expect(streams.map((stream) => stream?.getPlaying())).toEqual([false, false]);
        expect(onNotifyPlaying).not.toHaveBeenCalled();
    });
});

describe("createElementComponent for a type codegen does not cover", () => {
    it("builds a new object when the item class of the list store it is constructed with changes", async () => {
        const ref = createRef<Catalog>();

        const catalog = (itemType: typeof Gtk.FileFilter | typeof Gtk.StringObject) =>
            createPortal(<CatalogElement ref={ref} store={<StoreOfClass itemType={itemType} />} />, rootElement);

        const { rerender } = await render(catalog(Gtk.FileFilter));
        const built = ref.current;
        expect(built?.store.getItemType()).toBe(Gtk.FileFilter.prototype.__type__);
        await rerender(catalog(Gtk.FileFilter));
        expect(ref.current).toBe(built);
        await rerender(catalog(Gtk.StringObject));
        expect(ref.current?.store.getItemType()).toBe(Gtk.StringObject.prototype.__type__);
    });

    it("renders a registered subclass with its own props", async () => {
        await render(<TaggedScaleElement name="tagged" tag="mine" />);
        const found = await screen.findByName("tagged");
        expect(found).toBeInstanceOf(TaggedScale);
        expect((found as TaggedScale).tag).toBe("mine");
    });

    it("routes an element-valued prop into its slot", async () => {
        await render(
            <TaggedScaleElement name="slotted" adjustment={<GtkAdjustment value={7} lower={0} upper={10} />} />,
        );

        const found = await screen.findByName("slotted");
        expect((found as Gtk.Scale).getAdjustment().getValue()).toBe(7);
    });

    it("notifies a binding made in vfuncConstructed of the props it was created with", async () => {
        const ref = createRef<CaptionedBin>();
        const { rerender } = await render(<CaptionedBinElement ref={ref} caption="Forecast" />);
        expect(ref.current?.label.getLabel()).toBe("Forecast");
        await rerender(<CaptionedBinElement ref={ref} caption="Hourly" />);
        expect(ref.current?.label.getLabel()).toBe("Hourly");
    });

    it("takes the properties and signals a registered class declares", async () => {
        const onLevelReached = vi.fn();
        const onLevelCleared = vi.fn();
        const ref = createRef<Gauge>();

        await render(
            <GaugeElement
                ref={ref}
                maximum={10}
                color="red"
                onLevelReached={onLevelReached}
                onLevelCleared={onLevelCleared}
            />,
        );

        const gauge = ref.current;
        assert(gauge !== null);
        expect(gauge.maximum).toBe(10);
        expect(gauge.color).toBe("red");
        gauge.emit("level-reached", 3);
        gauge.emit("level-cleared");
        expect(onLevelReached).toHaveBeenCalledWith(3, gauge);
        expect(onLevelCleared).toHaveBeenCalledWith(gauge);
    });

    it("takes a JavaScript value for a property a registered class declares to hold one", async () => {
        const onNotifyValues = vi.fn();
        const ref = createRef<Sparkline>();
        const format = (value: number): string => value.toFixed(1);
        const values = [1, 3, 2];

        const { rerender } = await render(
            <SparklineElement ref={ref} values={values} format={format} onNotifyValues={onNotifyValues} />,
        );

        const sparkline = ref.current;
        assert(sparkline !== null);
        expect(sparkline.values).toBe(values);
        expect(sparkline.format).toBe(format);
        const changed = [4];
        await rerender(<SparklineElement ref={ref} values={changed} format={format} onNotifyValues={onNotifyValues} />);
        expect(ref.current).toBe(sparkline);
        expect(sparkline.values).toBe(changed);
        await rerender(<SparklineElement ref={ref} format={format} onNotifyValues={onNotifyValues} />);
        expect(sparkline.values).toBeNull();
        sparkline.values = values;

        await waitFor(() => {
            expect(onNotifyValues).toHaveBeenCalledExactlyOnceWith(values, sparkline);
        });
    });

    it("reports a change of a property a registered class declares", async () => {
        const onNotifyMaximum = vi.fn();
        const ref = createRef<Gauge>();
        await render(<GaugeElement ref={ref} maximum={10} onNotifyMaximum={onNotifyMaximum} />);
        const gauge = ref.current;
        assert(gauge !== null);
        gauge.maximum = 40;

        await waitFor(() => {
            expect(onNotifyMaximum).toHaveBeenCalledExactlyOnceWith(40, gauge);
        });

        expectTypeOf<ComponentProps<typeof GaugeElement>["onNotifyMaximum"]>().toEqualTypeOf<
            ((value: number, self: Gauge) => void) | null | undefined
        >();

        // @ts-expect-error minimum is not a property Gauge declares
        void (<GaugeElement onNotifyMinimum={onNotifyMaximum} />);
    });

    it("rejects a prop that a registered class does not declare", async () => {
        // @ts-expect-error colour is not a property Gauge declares
        await expect(render(<GaugeElement colour="red" />)).rejects.toThrow();
    });

    it("rejects an element whose GType has not been registered", async () => {
        const UnknownElement = createElementComponent("GtkxUnregisteredCustomElement");
        await expect(render(<UnknownElement />)).rejects.toThrow();
    });

    it("rejects an element whose class is not registered, or is registered under another name", async () => {
        class Unregistered extends Gtk.Widget {}
        const UnregisteredElement = createElementComponent("GtkxUnregisteredWidget", Unregistered);
        const MisnamedElement = createElementComponent("Gauge", Gauge);
        await expect(render(<UnregisteredElement />)).rejects.toThrow(TypeError);
        await expect(render(<MisnamedElement />)).rejects.toThrow(TypeError);
    });
});

describe("the widget children of a registered class", () => {
    it("become its children in order as they are added, moved and removed", async () => {
        const ref = createRef<Row>();

        const app = (names: string[]) => (
            <RowElement ref={ref}>
                {names.map((name) => (
                    <GtkLabel key={name} label={name} />
                ))}
            </RowElement>
        );

        const { rerender } = await render(app(["Fill", "Stroke"]));
        const row = ref.current;
        expect(getChildLabels(row)).toEqual(["Fill", "Stroke"]);
        await rerender(app(["Stroke", "Fill"]));
        expect(getChildLabels(row)).toEqual(["Stroke", "Fill"]);
        await rerender(app(["Opacity", "Fill"]));
        expect(getChildLabels(row)).toEqual(["Opacity", "Fill"]);
    });

    it("follow the children the class creates itself", async () => {
        const ref = createRef<CaptionedBin>();

        await render(
            <CaptionedBinElement ref={ref} caption="Forecast">
                <GtkLabel label="Sunny" />
            </CaptionedBinElement>,
        );

        expect(getChildLabels(ref.current)).toEqual(["Forecast", "Sunny"]);
    });

    it("go where the class's parent type places them", async () => {
        await render(
            <RegisteredListBoxElement>
                <GtkLabel label="Inbox" />
            </RegisteredListBoxElement>,
        );

        expect(screen.getByText("Inbox").getParent()).toBeInstanceOf(Gtk.ListBoxRow);
    });
});

class DelegatingEntryBase extends Gtk.Widget implements Gtk.EditableImpl {
    declare private delegate: Gtk.Text | null;
    declare initDelegate: Gtk.Editable["initDelegate"];
    declare finishDelegate: Gtk.Editable["finishDelegate"];

    override vfuncConstructed(): void {
        super.vfuncConstructed();
        const text = new Gtk.Text();
        text.setParent(this);
        this.delegate = text;
        this.initDelegate();
    }

    vfuncGetDelegate(): Gtk.Editable | null {
        return this.delegate;
    }

    vfuncDispose(): void {
        if (this.delegate !== null) {
            this.finishDelegate();
            this.delegate.unparent();
            this.delegate = null;
        }

        callParent(DelegatingEntry, "vfuncDispose", this);
    }
}

const DelegatingEntry = registerClass(DelegatingEntryBase, {
    typeName: "GtkxDelegatingEntry",
    implements: [Gtk.Editable],
    classInit(klass: Gtk.WidgetClass) {
        klass.setLayoutManagerType(Gtk.BoxLayout);
    },
});

const DelegatingEntryElement = createElementComponent<
    GtkWidgetProps<DelegatingEntry> & GtkEditableProps<DelegatingEntry>
>("GtkxDelegatingEntry", DelegatingEntry);

const TextlessEditable = registerClass(
    class extends Gtk.Widget implements Gtk.EditableImpl {
        vfuncGetText(): string {
            return "fixed";
        }
    },
    { typeName: "GtkxTextlessEditable", implements: [Gtk.Editable] },
);

const AccessorEditable = registerClass(
    class extends Gtk.Widget {
        declare stored: string;

        get text(): string {
            return this.stored ?? "";
        }

        set text(value: string) {
            this.stored = value;
        }
    },
    { typeName: "GtkxAccessorEditable", implements: [Gtk.Editable] },
);

describe("a registered Gtk.Editable", () => {
    it("routes its editable props to the delegate it returns from vfuncGetDelegate", async () => {
        const ref = createRef<DelegatingEntry>();

        const App = ({ text }: { text: string }) => (
            <DelegatingEntryElement ref={ref} text={text} editable={false} widthChars={4} />
        );

        const { rerender } = await render(<App text="hello" />);
        const delegate = ref.current?.getDelegate();
        expect(delegate?.getText()).toBe("hello");
        expect(delegate?.getEditable()).toBe(false);
        expect(delegate?.getWidthChars()).toBe(4);
        await rerender(<App text="" />);
        expect(delegate?.getText()).toBe("");
        expect(ref.current?.text).toBe("");
        delegate?.setText("again");
        delegate?.setPosition(3);
        expect(ref.current?.text).toBe("again");
        expect(ref.current?.cursorPosition).toBe(3);
        expect(ref.current?.editable).toBe(false);
    });

    it("is a Gtk.Editable that takes the interface's properties when constructed", () => {
        const editable: Gtk.Editable = new AccessorEditable({ text: "typed" });
        expect(editable.text).toBe("typed");
    });

    it("rejects a write to a property it reads through a slot it has no setter for", () => {
        const editable = new TextlessEditable();

        expect(() => {
            editable.text = "lost";
        }).toThrow();

        expect(editable.text).toBe("fixed");
    });

    it("reads and writes a slot-backed property through the class's own accessors", () => {
        const editable = new AccessorEditable();
        setProperty(editable, "text", "typed");
        expect(getProperty(editable, "text")).toBe("typed");
    });
});

describe("custom element rules from gtkx.config.ts", () => {
    it("applies a rule declared by the configured module", async () => {
        const labelRef = createRef<Gtk.Label>();
        await render(<GtkLabel ref={labelRef} cursorName="pointer" />);
        expect(labelRef.current?.getCursor()).toHaveObjectProperty("name", "pointer");
    });

    it("consults the app config before a built-in slot behavior", async () => {
        const frameRef = createRef<Gtk.AspectFrame>();

        await render(
            <GtkAspectFrame ref={frameRef}>
                <GtkLabel>child</GtkLabel>
            </GtkAspectFrame>,
        );

        expect(frameRef.current).toHaveClass("app-claimed-children");
    });

    it("reapplies the rule when the prop changes", async () => {
        const labelRef = createRef<Gtk.Label>();
        const { rerender } = await render(<GtkLabel ref={labelRef} cursorName="pointer" />);
        await rerender(<GtkLabel ref={labelRef} cursorName="text" />);
        expect(labelRef.current?.getCursor()).toHaveObjectProperty("name", "text");
    });

    it("places children through a declared container prop", async () => {
        const frameRef = createRef<Gtk.Frame>();
        await render(<GtkFrame ref={frameRef} labelSlot={<GtkLabel>Section</GtkLabel>} />);
        expect(await screen.findByText("Section")).toBe(frameRef.current?.getLabelWidget());
    });

    it("builds an object with an element given to a read-only prop its create behavior takes", async () => {
        const adapterRef = createRef<InstanceType<typeof AdjustmentAdapter>>();
        const adjustmentRef = createRef<Gtk.Adjustment>();

        const app = (value: number) =>
            createPortal(
                <AdjustmentAdapterElement
                    ref={adapterRef}
                    adjustment={<GtkAdjustment ref={adjustmentRef} upper={10} value={value} />}
                />,
                rootElement,
            );

        const { rerender } = await render(app(3));
        const adjustment = adjustmentRef.current;
        expect(adapterRef.current?.adjustment).toBe(adjustment);
        await rerender(app(5));
        expect(adapterRef.current?.adjustment).toBe(adjustment);
        expect(adjustment?.getValue()).toBe(5);
    });

    it.each([
        { name: "null", empty: null },
        { name: "false", empty: false },
        { name: "true", empty: true },
        { name: "an empty string", empty: "" },
        { name: "an empty array", empty: [] },
        { name: "an array of empty values", empty: [false, null, [""]] },
    ])("takes $name for a declared container prop as no element", async ({ empty }) => {
        const frameRef = createRef<Gtk.Frame>();
        const app = (label: ReactNode) => <GtkFrame ref={frameRef} labelSlot={label} />;
        const { rerender } = await render(app(empty));
        expect(frameRef.current?.getLabelWidget()).toBeNull();
        await rerender(app(<GtkLabel>Section</GtkLabel>));
        expect(frameRef.current?.getLabelWidget()).toBe(screen.getByText("Section"));
        await rerender(app(empty));
        expect(frameRef.current?.getLabelWidget()).toBeNull();
        await rerender(app(null));
        expect(frameRef.current?.getLabelWidget()).toBeNull();
    });

    it("rejects text for a declared container prop", async () => {
        await expect(render(<GtkFrame labelSlot="Section" />)).rejects.toThrow();
        await expect(render(<GtkFrame labelSlot={["Section"]} />)).rejects.toThrow();
    });

    it("clears a declared container prop when its child unmounts", async () => {
        const frameRef = createRef<Gtk.Frame>();

        const App = ({ hasLabel }: { hasLabel: boolean }) => (
            <GtkFrame ref={frameRef} labelSlot={hasLabel ? <GtkLabel>Section</GtkLabel> : null} />
        );

        const { rerender } = await render(<App hasLabel={true} />);
        expect(frameRef.current?.getLabelWidget()).not.toBeNull();
        await rerender(<App hasLabel={false} />);
        expect(frameRef.current?.getLabelWidget()).toBeNull();
    });
});

it("renders, updates and unmounts a consumer element with merged behavior definitions", async () => {
    const frameRef = createRef<Gtk.Frame>();
    const labelRef = createRef<Gtk.Label>();
    const contentRef = createRef<Gtk.Label>();

    const App = ({ caption }: { caption: string | undefined }) => (
        <GtkFrame ref={frameRef} customTooltip={caption} labelSlot={<GtkLabel ref={labelRef}>Section</GtkLabel>}>
            <GtkLabel ref={contentRef}>Content</GtkLabel>
        </GtkFrame>
    );

    const { rerender, unmount } = await render(<App caption="Before" />);
    const frame = frameRef.current;
    expect(frame?.getTooltipText()).toBe("Before");
    expect(frame?.getChild()).toBe(contentRef.current);
    await rerender(<App caption="After" />);
    expect(frameRef.current).toBe(frame);
    expect(frame?.getTooltipText()).toBe("After");
    await rerender(<App caption={undefined} />);
    expect(frame?.getTooltipText()).toBeNull();
    await unmount();
    expect(frameRef.current).toBeNull();
    expect(labelRef.current).toBeNull();
    expect(contentRef.current).toBeNull();
    expect(frame?.getChild()).toBeNull();
    expect(frame?.getLabelWidget()).toBeNull();
});

describe("behavior props", () => {
    it("types the props its props type declares and reads any other prop as unknown", () => {
        defineBehavior<Gtk.Frame, GtkFrameProps>({
            update: (_frame, prev, next) => {
                expectTypeOf(next.customTooltip).toEqualTypeOf<string | null | undefined>();
                expectTypeOf(prev.undeclared).toBeUnknown();

                return ["customTooltip"];
            },
        });
    });

    it("types a prop that takes an element as its props type declares it", () => {
        type BadgeProps = { badge?: ReactElement };

        defineBehavior<Gtk.Frame, BadgeProps>({
            create: (props: BadgeProps) => {
                expectTypeOf(props.badge).toEqualTypeOf<ReactElement | undefined>();

                return new Gtk.Frame();
            },
            constructOnly: ["badge"],
            update: (_frame, prev, next) => {
                expectTypeOf(prev.badge).toEqualTypeOf<ReactElement | undefined>();
                expectTypeOf(next.badge).toEqualTypeOf<ReactElement | undefined>();

                return ["badge"];
            },
            committed: (_frame, { badge }) => {
                expectTypeOf(badge).toEqualTypeOf<ReactElement | undefined>();
            },
        });
    });

    it("accepts only consumed names its props type declares", () => {
        defineBehavior<Gtk.Frame, GtkFrameProps>({
            // @ts-expect-error "customTooltp" is not a prop GtkFrameProps declares
            update: () => ["customTooltp"],
        });

        expectTypeOf<ReturnType<NonNullable<ElementBehavior<Gtk.Frame, GtkFrameProps>["update"]>>>().toEqualTypeOf<
            Iterable<keyof GtkFrameProps & string> | undefined
        >();
    });

    it("types the props as a plain record when the behavior gives no props type", () => {
        defineBehavior<Gtk.Frame>({
            update: (_frame, _prev, next) => {
                expectTypeOf(next).toEqualTypeOf<Props>();

                return ["anything"];
            },
        });
    });
});

class NoteBase extends Gtk.Label {
    note = "";
}

const Note = registerClass(NoteBase, { typeName: "GtkxDeprecatedNote" });
const NoteElement = createElementComponent<GtkLabelProps<Note> & { note?: string }>("GtkxDeprecatedNote", Note);

it("applies behaviors assigned to the deprecated ELEMENTS table and warns once", async () => {
    const stderr = vi.spyOn(process.stderr, "write");

    onTestFinished(() => {
        stderr.mockRestore();
    });

    ELEMENTS.GtkxDeprecatedNote = {
        behaviors: [
            {
                update: (object, _prev, next) => {
                    if (object instanceof Note && typeof next.note === "string") {
                        object.note = next.note;
                    }

                    return ["note"];
                },
            },
        ],
    };

    Object.assign(ELEMENTS, { GtkxDeprecatedNoteCopy: ELEMENTS.GtkxDeprecatedNote });
    expect(stderr).toHaveBeenCalledOnce();
    const noteRef = createRef<Note>();
    await render(<NoteElement ref={noteRef} label="Note" note="Remember" />);
    expect(noteRef.current?.note).toBe("Remember");
});
