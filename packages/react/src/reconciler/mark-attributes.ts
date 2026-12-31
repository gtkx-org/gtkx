import type * as Gtk from "@gtkx/gi/gtk";
import * as GObject from "@gtkx/gi/gobject";
import { typeFromName } from "@gtkx/runtime";
import { getExactWrapperClass } from "@gtkx/runtime/internal";
import type { ElementBehavior, Props } from "./registry.js";
import { slot } from "./behaviors.js";

type SourceView = Gtk.TextView & {
    setMarkAttributes: (category: string, attributes: GObject.Object, priority: number) => void;
};

type MarkCategory = { category: string; priority: number };

const MARK_ATTRIBUTES_TYPE = "GtkSourceMarkAttributes";
const markCategories: WeakMap<SourceView, Map<GObject.Object, MarkCategory>> = new WeakMap();
const attributesViews: WeakMap<GObject.Object, SourceView> = new WeakMap();

const markCategory: ElementBehavior = {
    update: (attributes, prev, next) => {
        const view = attributesViews.get(attributes);
        const previous = markCategoryFor(prev);
        const current = markCategoryFor(next);

        if (view !== undefined && (previous.category !== current.category || previous.priority !== current.priority)) {
            markCategoriesFor(view).set(attributes, current);
            showMarkAttributes(view, previous.category);
            showMarkAttributes(view, current.category);
        }

        return ["category", "priority"];
    },
};

const markCategoriesFor = (view: SourceView): Map<GObject.Object, MarkCategory> =>
    markCategories.getOrInsertComputed(view, () => new Map());

const markCategoryFor = (props: Props): MarkCategory => ({
    category: props.category as string,
    priority: (props.priority as number | null | undefined) ?? 0,
});

const createEmptyAttributes = (): GObject.Object => {
    const MarkAttributes = getExactWrapperClass(typeFromName(MARK_ATTRIBUTES_TYPE)) as new () => GObject.Object;

    return new MarkAttributes();
};

const showMarkAttributes = (view: SourceView, category: string): void => {
    const holding = [...markCategoriesFor(view)].findLast(([, held]) => held.category === category);
    view.setMarkAttributes(category, holding?.[0] ?? createEmptyAttributes(), holding?.[1].priority ?? 0);
};

const markAttributes: ElementBehavior = slot<SourceView, GObject.Object>("markAttributes", GObject.Object, {
    attach: (view, attributes, info) => {
        const held = markCategoryFor(info.props);
        markCategoriesFor(view).set(attributes, held);
        attributesViews.set(attributes, view);
        showMarkAttributes(view, held.category);
    },
    detach: (view, attributes, info) => {
        markCategoriesFor(view).delete(attributes);
        attributesViews.delete(attributes);
        showMarkAttributes(view, markCategoryFor(info.props).category);
    },
    reorder: () => undefined,
});

export { markAttributes, markCategory };
