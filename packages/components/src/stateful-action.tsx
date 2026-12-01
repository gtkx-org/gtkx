import type { ReactNode } from "react";
import * as GLib from "@gtkx/gi/glib";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { useMemo } from "react";
import type { StatefulActionProps, TypedStatefulActionProps } from "./types.js";

/**
 * Call signatures of {@link StatefulAction}: a boolean or string state infers its GVariant type, and any other
 * state names it in `stateType`.
 */
type StatefulActionComponent = {
    (props: StatefulActionProps<boolean>): ReactNode;
    <T extends string>(props: StatefulActionProps<T>): ReactNode;
    <S extends string>(props: TypedStatefulActionProps<S>): ReactNode;
};

type StatefulActionImplProps = Omit<StatefulActionProps, "state" | "onStateChange" | "stateType"> & {
    state: unknown;
    stateType?: string | undefined;
    onStateChange?: ((state: unknown) => void) | null | undefined;
};

const BOOLEAN_TYPE = "b";
const STRING_TYPE = "s";

/**
 * Renders a `Gio.SimpleAction` whose state is a plain JavaScript value instead of a `GLib.Variant`. The state is
 * controlled: a menu item, a button or an activation only requests a new state through `onStateChange`, and the
 * action changes when `state` does. A boolean state makes a toggle. Any other state makes a choice that an item
 * selects by passing the value as its target.
 */
const StatefulAction: StatefulActionComponent = StatefulActionImpl as StatefulActionComponent;

function StatefulActionImpl({ state, stateType, onStateChange, ...rest }: StatefulActionImplProps): ReactNode {
    const type = stateType ?? (typeof state === "boolean" ? BOOLEAN_TYPE : STRING_TYPE);
    const variant = useMemo(() => new GLib.Variant(type, state), [type, state]);
    const parameterType = useMemo(() => (type === BOOLEAN_TYPE ? null : GLib.VariantType.new(type)), [type]);

    return (
        <GSimpleAction
            {...rest}
            parameterType={parameterType}
            state={variant}
            onChangeState={(requested) => {
                if (requested !== null) {
                    onStateChange?.(requested.deepUnpack());
                }
            }}
        />
    );
}

export { StatefulAction };
