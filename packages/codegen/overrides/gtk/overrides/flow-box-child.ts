import { FlowBox, FlowBoxChild } from "../gtk.js";

const methods: { getIndex: FlowBoxChild["getIndex"] } = FlowBoxChild.prototype;
const { getIndex } = methods;

/* TODO: GTK 4.22 reports a position for a child that is no longer in a flow box. Remove once every GTK release that
 * GTKX supports reports -1 for it, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/3981
 */
methods.getIndex = function (this: FlowBoxChild): number {
    return this.getParent() instanceof FlowBox ? getIndex.call(this) : -1;
};
