import { FLAGGED_UNSUPPORTED_PROPS } from "@gtkx/config/elements";
import { upperFirst } from "@gtkx/utils";
import type { BindingFlags } from "../../gir/library.js";

/** Props left out of the generated element props, keyed by GLib type name. */
type OmittedProps = Record<string, string[]>;

const omittedProps: Map<string, Set<string>> = new Map();

const omittedPropNamesFor = (glibName: string): string[] => [...(omittedProps.get(glibName) ?? [])];

const omittedPropKeysFor = (glibName: string): string[] =>
    omittedPropNamesFor(glibName).flatMap((name) => [name, `onNotify${upperFirst(name)}`]);

const isOmittedProp = (glibName: string | undefined, jsName: string): boolean =>
    glibName !== undefined && omittedProps.get(glibName)?.has(jsName) === true;

/** Merges omitted-prop maps keyed by GLib type name, concatenating the names each map contributes. */
const mergeOmittedProps = (...maps: OmittedProps[]): OmittedProps => {
    const merged: OmittedProps = {};

    for (const map of maps) {
        for (const [glibName, names] of Object.entries(map)) {
            merged[glibName] = [...(merged[glibName] ?? []), ...names];
        }
    }

    return merged;
};

/** Leaves `props` out of the generated element props, with those that only `future.v3ExactPropTypes` leaves out. */
const setOmittedProps = (props: OmittedProps, future: BindingFlags): void => {
    omittedProps.clear();
    const omitted = future.v3ExactPropTypes ? mergeOmittedProps(props, FLAGGED_UNSUPPORTED_PROPS) : props;

    for (const [glibName, names] of Object.entries(omitted)) {
        omittedProps.set(glibName, new Set(names));
    }
};

export {
    omittedPropKeysFor,
    omittedPropNamesFor,
    setOmittedProps,
    isOmittedProp,
    mergeOmittedProps,
    type OmittedProps,
};
