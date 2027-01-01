import type { VariantInput } from "@gtkx/gi/glib";
import type { ReactNode } from "react";
import * as GLib from "@gtkx/gi/glib";
import { GSimpleAction } from "@gtkx/jsx/gio";
import { useMemo } from "react";
import type { StatefulActionProps, TypedStatefulActionProps } from "./types.js";

/**
 * What {@link StatefulAction} takes as a state of type string `S`, or `S` itself when it is not a type string but the
 * choices of a string state. The second part of the union gives the items of an array or object literal a type while
 * TypeScript does not know `S`, and is `never` once it does. The intersection in it keeps a generic call among those items
 * from inferring its result from this type.
 */
type StateInput<S extends string> =
    | (unknown extends VariantInput<S> ? S : VariantInput<S>)
    | ([S] extends [string] ? never : { readonly [key: string]: StateInput<S> & (S extends string ? unknown : never) });

/**
 * Call signatures of {@link StatefulAction}: a boolean or string state infers its GVariant type, and any other
 * state gives it in `stateType`.
 *
 * TypeScript checks a call inside `state`, such as `map()`, before it reads `stateType`, and the other signatures keep
 * the type that the first one gives it. Until then `S` is its default, an array of tuples, so a tuple that the callback
 * returns does not become an array. A generic call whose result only `state` can infer is a boolean. `ComponentProps`
 * reads the last signature.
 */
type StatefulActionComponent = {
    <S extends string = "a()">(
        props: Omit<TypedStatefulActionProps<S>, "state"> & {
            /** State the action reports, as a JavaScript value of type `stateType`. */
            state: StateInput<S> | ([S] extends [never] ? boolean : never);
        },
    ): ReactNode;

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
const StatefulAction: StatefulActionComponent = function StatefulAction({
    state,
    stateType,
    onStateChange,
    ...rest
}: StatefulActionImplProps): ReactNode {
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
} as StatefulActionComponent;

export { StatefulAction };
