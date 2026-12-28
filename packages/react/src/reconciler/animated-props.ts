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

const getTexts = (children: unknown): string[] | null => {
    const shown = [children].flat(Infinity).filter((child) => !isEmptyNode(child));

    return shown.every(isText) ? shown.map(String) : null;
};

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
