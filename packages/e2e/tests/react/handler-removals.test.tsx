import type * as Adw from "@gtkx/gi/adw";
import type * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { AdwComboRow } from "@gtkx/jsx/adw";
import {
    GtkBox,
    GtkButton,
    GtkDrawingArea,
    GtkDropDown,
    GtkEventControllerFocus,
    GtkEventControllerKey,
    GtkGestureClick,
    GtkListBox,
    GtkStack,
    GtkStackPage,
    GtkStringList,
} from "@gtkx/jsx/gtk";
import { flushSync } from "@gtkx/react";
import { act, render, userEvent } from "@gtkx/testing";
import { createRef, type ReactElement, type ReactNode, type RefObject, useState } from "react";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, vi } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type Scene = {
    area: RefObject<Gtk.DrawingArea | null>;
    button: RefObject<Gtk.Button | null>;
    setRemoved: (controller: Gtk.EventController | null) => void;
    isShown: boolean;
    remove: () => void;
};

type ControllerCase = {
    name: string;
    content: (scene: Scene) => ReactNode;
    trigger: (scene: Scene) => Promise<void>;
};

type Choice = Gtk.DropDown | Adw.ComboRow;

type ChoiceProps = {
    ref: (choice: Choice | null) => void;
    model: Gtk.StringList | ReactElement;
    selected?: number;
    accessibleValueText?: string;
    onNotifySelected?: () => void;
    onNotifySelectedItem?: (item: GObject.Object | null) => void;
};

type ChoiceCase = { name: string; element: (props: ChoiceProps) => ReactNode };

const CHOICE_CASES: ChoiceCase[] = [
    {
        name: "GtkDropDown",
        element: (props) => <GtkDropDown {...props} />,
    },
    {
        name: "AdwComboRow",
        element: (props) => (
            <GtkListBox>
                <AdwComboRow {...props} />
            </GtkListBox>
        ),
    },
];

const typeKey = async ({ area }: Scene): Promise<void> => {
    if (area.current !== null) {
        await userEvent.keyboard(area.current, "x");
    }
};

const CONTROLLER_CASES: ControllerCase[] = [
    {
        name: "a controller next to its own",
        content: ({ area, setRemoved, isShown, remove }) => (
            <GtkDrawingArea
                ref={area}
                focusable
                controllers={
                    <>
                        {isShown && <GtkEventControllerKey ref={setRemoved} />}
                        <GtkEventControllerKey
                            onKeyPressed={() => {
                                remove();

                                return false;
                            }}
                        />
                    </>
                }
            />
        ),
        trigger: typeKey,
    },
    {
        name: "the widget of its controller",
        content: ({ area, setRemoved, isShown, remove }) =>
            isShown && (
                <GtkDrawingArea
                    ref={area}
                    focusable
                    controllers={
                        <>
                            <GtkEventControllerKey ref={setRemoved} />
                            <GtkEventControllerKey
                                onKeyPressed={() => {
                                    remove();

                                    return false;
                                }}
                            />
                        </>
                    }
                />
            ),
        trigger: typeKey,
    },
    {
        name: "its own controller",
        content: ({ area, setRemoved, isShown, remove }) => (
            <GtkDrawingArea
                ref={area}
                focusable
                controllers={isShown && <GtkEventControllerFocus ref={setRemoved} onLeave={remove} />}
            />
        ),
        trigger: async ({ button }) => {
            await act(() => button.current?.grabFocus());
        },
    },
];

const renderArea = async (): Promise<{ area: Gtk.DrawingArea; button: Gtk.Button }> => {
    const area = createRef<Gtk.DrawingArea>();
    const button = createRef<Gtk.Button>();

    await render(
        <GtkBox>
            <GtkButton ref={button} />
            <GtkDrawingArea ref={area} focusable />
        </GtkBox>,
    );

    if (area.current === null || button.current === null) {
        throw new Error("Expected a drawing area and a button");
    }

    return { area: area.current, button: button.current };
};

describe("a signal handler that removes elements", () => {
    it.each(CONTROLLER_CASES)("returns before $name leaves its widget", async ({ content, trigger }) => {
        const removed = createRef<Gtk.EventController>();
        const widgets: (Gtk.Widget | null | undefined)[] = [];

        const scene: Scene = {
            area: createRef(),
            button: createRef(),
            setRemoved: (controller) => {
                removed.current = controller;
            },
            isShown: true,
            remove: () => undefined,
        };

        const App = () => {
            const [isShown, setShown] = useState(true);

            const remove = (): void => {
                const controller = removed.current;
                flushSync(() => setShown(false));
                widgets.push(controller?.getWidget());
            };

            return (
                <GtkBox>
                    {content({ ...scene, isShown, remove })}
                    <GtkButton ref={scene.button} />
                </GtkBox>
            );
        };

        await render(<App />);
        const area = scene.area.current;
        const controller = removed.current;
        await act(() => area?.grabFocus());
        await trigger(scene);
        expect(widgets).toEqual([area]);
        expect(controller?.getWidget()).toBeNull();
    });

    it.each<{ name: string; inPage: (content: ReactNode) => ReactNode }>([
        { name: "a widget", inPage: (content) => content },
        {
            name: "a widget in a stack page",
            inPage: (content) => <GtkStack>{content && <GtkStackPage>{content}</GtkStackPage>}</GtkStack>,
        },
    ])("hears nothing more from the gestures of $name it removes", async ({ inPage }) => {
        const area = createRef<Gtk.DrawingArea>();
        const onEnd = vi.fn();

        const App = () => {
            const [isShown, setShown] = useState(true);

            const remove = (): void => {
                flushSync(() => setShown(false));
            };

            return inPage(
                isShown && (
                    <GtkDrawingArea
                        ref={area}
                        contentWidth={100}
                        contentHeight={100}
                        controllers={<GtkGestureClick onPressed={remove} onCancel={onEnd} onEnd={onEnd} />}
                    />
                ),
            );
        };

        await render(<App />);

        if (area.current !== null) {
            await userEvent.click(area.current);
        }

        expect(area.current).toBeNull();
        expect(onEnd).not.toHaveBeenCalled();
    });

    it("hears nothing more from a gesture it removes", async () => {
        const area = createRef<Gtk.DrawingArea>();
        const onPressed = vi.fn();
        const onEnd = vi.fn();

        const App = () => {
            const [isShown, setShown] = useState(true);

            const remove = (): void => {
                onPressed();
                flushSync(() => setShown(false));
            };

            return (
                <GtkDrawingArea
                    ref={area}
                    contentWidth={100}
                    contentHeight={100}
                    controllers={isShown && <GtkGestureClick onPressed={remove} onCancel={onEnd} onEnd={onEnd} />}
                />
            );
        };

        await render(<App />);

        if (area.current !== null) {
            await userEvent.click(area.current);
        }

        expect(onPressed).toHaveBeenCalledOnce();
        expect(onEnd).not.toHaveBeenCalled();
    });

    it("keeps the controllers it moves, adds and removes in their order", async () => {
        const area = createRef<Gtk.DrawingArea>();

        const App = () => {
            const [names, setNames] = useState(["first", "second", "third"]);

            return (
                <GtkDrawingArea
                    ref={area}
                    focusable
                    controllers={names.map((name) => (
                        <GtkEventControllerKey
                            key={name}
                            name={name}
                            onKeyPressed={() => {
                                flushSync(() => setNames(["third", "fourth", "first"]));

                                return false;
                            }}
                        />
                    ))}
                />
            );
        };

        await render(<App />);

        if (area.current !== null) {
            await userEvent.keyboard(area.current, "x");
        }

        const names = [...(area.current?.observeControllers() ?? [])].map(
            (controller) => controller instanceof Gtk.EventController && controller.getName(),
        );

        expect(names.toReversed()).toEqual(["third", "fourth", "first"]);
    });

    it.each(CHOICE_CASES)("returns before a removed $name gives up its model", async ({ element }) => {
        const choice = createRef<Choice>();
        const model = Gtk.StringList.new(["One", "Two"]);
        const models: unknown[] = [];

        const setChoice = (widget: Choice | null): void => {
            choice.current = widget;
        };

        const App = () => {
            const [isShown, setShown] = useState(true);

            const remove = (): void => {
                const widget = choice.current;
                flushSync(() => setShown(false));
                models.push(widget?.getModel());
            };

            return isShown && element({ ref: setChoice, model, onNotifySelected: remove });
        };

        await render(<App />);
        const widget = choice.current;

        const criticals = await collectCriticals(async () => {
            await act(() => widget?.setSelected(1));
        });

        expect(models).toEqual([model]);
        expect(widget?.getModel()).toBeNull();
        expect(criticals).toEqual([]);
    });
});

describe.runIf(future.v3UseGlitter)("a signal handler that changes its own widget", () => {
    it.runIf(future.v3RealKeyEvents)("removes the controller that comes after its own", async () => {
        const { area } = await renderArea();
        const heard: string[] = [];

        const listen = (name: string, onKeyPressed?: () => void): Gtk.EventController => {
            const controller = new Gtk.EventControllerKey();

            controller.connect("key-pressed", () => {
                heard.push(name);
                onKeyPressed?.();

                return false;
            });

            area.addController(controller);

            return controller;
        };

        listen("last");
        const next = listen("next");

        listen("first", () => {
            area.removeController(next);
        });

        await act(() => area.grabFocus());
        await userEvent.keyboard(area, "x");
        expect(heard).toEqual(["first", "last"]);
        expect(next.getWidget()).toBeNull();
    });

    it("removes its own controller", async () => {
        const { area, button } = await renderArea();
        const onLeave = vi.fn();
        const other = new Gtk.EventControllerFocus();
        const own = new Gtk.EventControllerFocus();
        other.connect("leave", onLeave);

        own.connect("leave", () => {
            area.removeController(own);
        });

        area.addController(other);
        area.addController(own);
        await act(() => area.grabFocus());
        await act(() => button.grabFocus());
        expect(own.getWidget()).toBeNull();
        expect(onLeave).toHaveBeenCalledOnce();
    });

    it.each(CHOICE_CASES)("replaces the model of a $name while its selection changes", async ({ element }) => {
        const choice = createRef<Choice>();
        const next = Gtk.StringList.new(["Three", "Four"]);
        const onNotifySelectedItem = vi.fn();

        await render(
            element({
                ref: (widget) => {
                    choice.current = widget;
                },
                model: Gtk.StringList.new(["One", "Two"]),
                onNotifySelected: () => {
                    choice.current?.setModel(next);
                },
            }),
        );

        choice.current?.connect("notify::selected-item", onNotifySelectedItem);

        const criticals = await collectCriticals(async () => {
            await act(() => choice.current?.setSelected(1));
        });

        expect(choice.current?.getModel()).toBe(next);
        expect(choice.current?.getSelected()).toBe(0);
        expect(onNotifySelectedItem).toHaveBeenCalledOnce();
        expect(criticals).toEqual([]);
    });
});

describe("a selection handler that renders another model", () => {
    it.each(CHOICE_CASES)("returns before $name takes the model and its selection", async ({ element }) => {
        const choice = createRef<Choice>();
        const first = Gtk.StringList.new(["One", "Two", "Three"]);
        const second = Gtk.StringList.new(["Four", "Five", "Six"]);
        const models: unknown[] = [];
        const items: Set<unknown> = new Set();

        const App = () => {
            const [isReplaced, setReplaced] = useState(false);

            return element({
                ref: (widget) => {
                    choice.current = widget;
                },
                model: isReplaced ? second : first,
                selected: isReplaced ? 2 : 1,
                accessibleValueText: "A number",
                onNotifySelected: () => {
                    flushSync(() => setReplaced(true));
                    models.push(choice.current?.getModel());
                },
                onNotifySelectedItem: (item) => {
                    items.add(item instanceof Gtk.StringObject && item.getString());
                },
            });
        };

        await render(<App />);
        items.clear();

        const criticals = await collectCriticals(async () => {
            await act(() => choice.current?.setSelected(0));
        });

        expect(models).toEqual([first]);
        expect(choice.current?.getModel()).toBe(second);
        expect(choice.current?.getSelected()).toBe(2);
        expect(choice.current).toHaveAccessibleProperty(Gtk.AccessibleProperty.VALUE_TEXT, "A number");
        expect([...items]).toEqual(["One", "Six"]);
        expect(criticals).toEqual([]);
    });

    it.each(CHOICE_CASES)("returns before $name takes a model that is an element", async ({ element }) => {
        const choice = createRef<Choice>();
        const counts: unknown[] = [];

        const App = () => {
            const [strings, setStrings] = useState(["One", "Two"]);

            return element({
                ref: (widget) => {
                    choice.current = widget;
                },
                model: <GtkStringList key={strings.length} strings={strings} />,
                onNotifySelected: () => {
                    if (choice.current?.getSelected() === 1) {
                        flushSync(() => setStrings(["Three", "Four", "Five"]));
                        counts.push(choice.current.getModel()?.getNItems());
                    }
                },
            });
        };

        await render(<App />);
        await act(() => choice.current?.setSelected(1));
        expect(counts).toEqual([2]);
        expect(choice.current?.getModel()?.getNItems()).toBe(3);
        expect(choice.current?.getSelected()).toBe(0);
    });

    it.each(CHOICE_CASES)("leaves $name with the model that is rendered last", async ({ element }) => {
        const choice = createRef<Choice>();
        const models = ["One", "Two", "Three"].map((name) => Gtk.StringList.new([name, `${name} more`]));
        const showModel = createRef<(index: number) => void>();

        const App = () => {
            const [index, setIndex] = useState(0);
            showModel.current = setIndex;

            return element({
                ref: (widget) => {
                    choice.current = widget;
                },
                model: models[index] ?? Gtk.StringList.new([]),
                onNotifySelected: () => {
                    if (choice.current?.getSelected() === 1) {
                        flushSync(() => setIndex(1));
                    }
                },
            });
        };

        await render(<App />);

        await act(() => {
            choice.current?.setSelected(1);
            flushSync(() => showModel.current?.(2));
        });

        expect(choice.current?.getModel()).toBe(models[2]);
    });
});
