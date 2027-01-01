import type * as Gtk from "@gtkx/gi/gtk";
import * as Gdk from "@gtkx/gi/gdk";
import type { Step } from "../act.js";
import type { UserEventState } from "./state.js";
import { usageError } from "../usage-error.js";
import { clickSteps, createClickSequence } from "./click.js";
import { wrapPointerSteps, wrapPress } from "./event-wrapper.js";
import {
    approachPress,
    crossingSteps,
    dropPointer,
    movePointerOnto,
    type PointerOptions,
    type PointerSequence,
    pressPointer,
    releasePointer,
    restPointer,
} from "./pointer-sequence.js";
import { locateTarget } from "./pointer-target.js";

/**
 * A pointer action token, as in Testing Library: a full click (`[MouseLeft]`, `[MouseRight]`, `[MouseMiddle]`), a
 * button press (`[MouseLeft>]`) or a button release (`[/MouseLeft]`). `click`, `down` and `up` are the left button.
 * The left button clicks the widget as `click` does; the right and middle buttons reach only the gestures listening
 * for them, such as a `GtkGestureClick` with `button={Gdk.BUTTON_SECONDARY}` that opens a context menu, the one with
 * which a text field opens its own, or that of a spin button's "+" and "−".
 */
type PointerInput =
    | "click"
    | "down"
    | "up"
    | `[Mouse${"Left" | "Middle" | "Right"}]`
    | `[Mouse${"Left" | "Middle" | "Right"}>]`
    | `[/Mouse${"Left" | "Middle" | "Right"}]`;

type PointerAction = "click" | "press" | "release";
type PointerToken = { action: PointerAction; button: number };

const BUTTONS: Record<string, number> = {
    Left: Gdk.BUTTON_PRIMARY,
    Middle: Gdk.BUTTON_MIDDLE,
    Right: Gdk.BUTTON_SECONDARY,
};

const ALIASES: Record<string, PointerAction> = { click: "click", down: "press", up: "release" };
const TOKEN_PATTERN = /^\[(\/?)Mouse(Left|Middle|Right)(>?)\]$/;

const tokenAction = (isRelease: boolean, isPress: boolean): PointerAction | null => {
    if (isRelease) {
        return isPress ? null : "release";
    }

    return isPress ? "press" : "click";
};

const parsePointerInput = (input: string): PointerToken => {
    const alias = ALIASES[input];

    if (alias !== undefined) {
        return { action: alias, button: Gdk.BUTTON_PRIMARY };
    }

    const match = TOKEN_PATTERN.exec(input);
    const action = match === null ? null : tokenAction(match[1] === "/", match[3] === ">");
    const button = match?.[2] === undefined ? undefined : BUTTONS[match[2]];

    if (action === null || button === undefined) {
        throw usageError(
            new TypeError(
                `Unknown pointer input "${input}"; use [MouseLeft], [MouseRight] or [MouseMiddle], ` +
                    "with > to press and a leading / to release, or click, down and up",
            ),
        );
    }

    return { action, button };
};

const releaseStep =
    (state: UserEventState, sequence: PointerSequence, button: number): Step =>
    () => {
        state.heldButtons.delete(button);
        sequence.modifiers = state.modifierState;
        releasePointer(sequence);
    };

const restStep =
    (sequence: PointerSequence): Step =>
    () => {
        restPointer(sequence);
    };

const pointerSteps = (
    state: UserEventState,
    widget: Gtk.Widget,
    { action, button }: PointerToken,
    options: PointerOptions,
): Iterable<Step> => {
    const held = state.heldButtons.get(button);
    const sequence = createClickSequence(state, widget, { button, point: options });

    if (action === "click") {
        if (held !== undefined) {
            dropPointer(held);
            state.heldButtons.delete(button);
        }

        return clickSteps(sequence, 1);
    }

    if (action === "press" && held === undefined) {
        return [
            ...crossingSteps(() => {
                approachPress(sequence);
            }),
            () => {
                state.heldButtons.set(button, sequence);
                pressPointer(sequence);
            },
        ];
    }

    if (action !== "release" || held === undefined) {
        return [];
    }

    return [
        ...crossingSteps(() => {
            movePointerOnto(held, widget, options);
        }),
        releaseStep(state, held, button),
        restStep(held),
    ];
};

const pointer = async (
    state: UserEventState,
    target: Gtk.Accessible,
    input: PointerInput,
    options: PointerOptions = {},
): Promise<void> => {
    const token = parsePointerInput(input);
    const { widget, at } = await locateTarget(target, options);
    const steps = pointerSteps(state, widget, token, at);
    await (token.action === "release" ? wrapPointerSteps(widget, steps) : wrapPress(widget, at, steps));
};

export { pointer, type PointerInput };
