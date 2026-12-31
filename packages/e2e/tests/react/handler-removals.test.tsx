import type * as Adw from "@gtkx/gi/adw";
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
} from "@gtkx/jsx/gtk";
import { flushSync } from "@gtkx/react";
import { act, render, userEvent } from "@gtkx/testing";
import { createRef, type ReactNode, type RefObject, useState } from "react";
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

type ChoiceCase = {
    name: string;
    element: (ref: (choice: Choice | null) => void, model: Gtk.StringList, onNotifySelected: () => void) => ReactNode;
};

const CHOICE_CASES: ChoiceCase[] = [
    {
        name: "GtkDropDown",
        element: (ref, model, onNotifySelected) => (
            <GtkDropDown ref={ref} model={model} onNotifySelected={onNotifySelected} />
        ),
    },
    {
        name: "AdwComboRow",
        element: (ref, model, onNotifySelected) => (
            <GtkListBox>
                <AdwComboRow ref={ref} model={model} onNotifySelected={onNotifySelected} />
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

    it("hears nothing more from the gestures of a widget it removes", async () => {
        const area = createRef<Gtk.DrawingArea>();
        const onEnd = vi.fn();

        const App = () => {
            const [isShown, setShown] = useState(true);

            const remove = (): void => {
                flushSync(() => setShown(false));
            };

            return (
                isShown && (
                    <GtkDrawingArea
                        ref={area}
                        contentWidth={100}
                        contentHeight={100}
                        controllers={<GtkGestureClick onPressed={remove} onCancel={onEnd} onEnd={onEnd} />}
                    />
                )
            );
        };

        await render(<App />);

        if (area.current !== null) {
            await userEvent.click(area.current);
        }

        expect(area.current).toBeNull();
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

            return isShown && element(setChoice, model, remove);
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

        const setChoice = (widget: Choice | null): void => {
            choice.current = widget;
        };

        const App = () => {
            const [model, setModel] = useState(() => Gtk.StringList.new(["One", "Two"]));

            return element(setChoice, model, () => {
                flushSync(() => setModel(next));
            });
        };

        await render(<App />);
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
