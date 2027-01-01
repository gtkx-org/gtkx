import { Constraint, ConstraintLayout, DrawingArea, Widget, Window } from "../gtk.js";

const layoutMethods: { removeConstraint: ConstraintLayout["removeConstraint"] } = ConstraintLayout.prototype;
const widgetMethods: { setLayoutManager: Widget["setLayoutManager"] } = Widget.prototype;
const windowMethods: { destroy: Window["destroy"] } = Window.prototype;
const { removeConstraint } = layoutMethods;
const { setLayoutManager } = widgetMethods;
const { destroy } = windowMethods;

const listConstraints = (layout: ConstraintLayout): Constraint[] => {
    const constraints = layout.observeConstraints();

    return Array.from({ length: constraints.getNItems() }, (_, index) => constraints.getItem(index)).filter(
        (constraint) => constraint instanceof Constraint,
    );
};

/* TODO: Let a widget lose its constraint layout, and a window that has one be destroyed, while the constraints are still
 * set. The layout can still lose a constraint afterward. Remove once GTKX requires a GTK release that supports this.
 * https://github.com/gtkx-org/gtkx/issues/4246
 */
widgetMethods.setLayoutManager = function (this: Widget, manager): void {
    const previous = this.getLayoutManager();
    setLayoutManager.call(this, manager);

    if (previous instanceof ConstraintLayout && previous.getWidget() === null && this.getRoot() !== null) {
        const holder = new DrawingArea();
        setLayoutManager.call(holder, previous);
        setLayoutManager.call(holder, null);
    }
};

windowMethods.destroy = function (this: Window): void {
    destroy.call(this);

    if (this.getLayoutManager() instanceof ConstraintLayout) {
        this.setLayoutManager(null);
    }
};

layoutMethods.removeConstraint = function (this: ConstraintLayout, constraint: Constraint): void {
    const constraints = constraint.isAttached() ? [] : listConstraints(this);

    if (!constraints.includes(constraint)) {
        removeConstraint.call(this, constraint);

        return;
    }

    this.removeAllConstraints();

    for (const kept of constraints) {
        if (kept !== constraint) {
            this.addConstraint(kept);
        }
    }
};
