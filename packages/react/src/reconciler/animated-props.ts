import * as GObject from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import { isDeepEqual } from "@gtkx/utils";
import type { Props } from "./registry.js";
import { isAccessibleProp } from "../utils/accessible-props.js";
import { applyAdoptedProps, applyAnimatedProps, isEmptyNode } from "./apply-props.js";
import { getOrCreateContainerNode } from "./host-config.js";
import { hasSetter } from "./metadata.js";
import { type ElementNode, LAZY_KIND, type LazyNode, TEXT_KIND } from "./node.js";
import { lazyNodeFor } from "./placement.js";
import { markTextDirty } from "./text.js";

const CHILDREN_PROP = "children";
const STYLE_PROP = "style";

const isText = (value: unknown): value is string | number | bigint =>
    typeof value === "string" || typeof value === "number" || typeof value === "bigint";

/** The texts that React creates text instances for in `children`, or `null` when they hold anything but text. */
const getTexts = (children: unknown): string[] | null => {
    const shown = [children].flat(Infinity).filter((child) => !isEmptyNode(child));

    return shown.every(isText) ? shown.map(String) : null;
};

/** Gives `node` the texts of `next` when its content is exactly the texts of `held`, and returns whether it did. */
const didApplyTexts = (node: ElementNode | LazyNode, held: unknown, next: unknown): boolean => {
    if (node.kind === LAZY_KIND) {
        return false;
    }

    const texts = getTexts(next);
    const shown = node.content.map((child) => (child.kind === TEXT_KIND ? child.text : null));

    if (texts?.length !== shown.length || !isDeepEqual(shown, getTexts(held))) {
        return false;
    }

    for (const [index, child] of node.content.entries()) {
        if (child.kind === TEXT_KIND) {
            child.text = texts[index] as string;
        }
    }

    markTextDirty(node);

    return true;
};

/**
 * Whether an animation can write the prop `name` of `node`, for which the component around the element has the value
 * `held`: the element holds that value too or, when the component does not pass the prop on, has a property to write.
 * Accessible props are left to React, because {@link useAccessibleMap} applies those it rendered last again.
 */
const isAnimatable = (
    { props }: ElementNode | LazyNode,
    object: GObject.Object,
    name: string,
    held: unknown,
): boolean => {
    if (Object.hasOwn(props, name)) {
        return Object.is(props[name], held) && !isAccessibleProp(name);
    }

    return name === STYLE_PROP ? object instanceof Gtk.Widget : hasSetter(Reflect.getPrototypeOf(object), name);
};

const applyAnimatedLazyProps = (node: LazyNode, object: GObject.Object, values: Props): void => {
    const prev = node.props;
    node.props = { ...prev, ...values };
    applyAdoptedProps(node, object, prev, node.props);
};

/**
 * Writes `next`, the values that an animation gives props of the element whose ref is `object`, as an update of React
 * does, and keeps them as its props, so no later commit returns the element to what React rendered before. `held` holds
 * the values of the same props that the component around the element had until now. Returns `false` when that component
 * has to render some of the props instead, because it computes them or the element has none of the name. Call
 * {@link flushAnimatedProps} after the writes of a frame.
 */
const didApplyAnimatedProps = (object: object, held: Props, next: Props): boolean => {
    if (!(object instanceof GObject.Object)) {
        return false;
    }

    const node = lazyNodeFor(object) ?? getOrCreateContainerNode(object);
    const values: Props = {};
    let isApplied = true;

    for (const name in next) {
        if (name === CHILDREN_PROP) {
            isApplied = didApplyTexts(node, held[name], next[name]) && isApplied;
        } else if (isAnimatable(node, object, name, held[name])) {
            values[name] = next[name];
        } else {
            isApplied = false;
        }
    }

    if (node.kind === LAZY_KIND) {
        applyAnimatedLazyProps(node, object, values);
    } else {
        applyAnimatedProps(node, values);
    }

    return isApplied;
};

export { didApplyAnimatedProps };
