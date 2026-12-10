import type * as Gtk from "@gtkx/gi/gtk";
import { type ControllerConstructor, getOrCreateControllers } from "./controller.js";
import { wrapPointerEvent } from "./event-wrapper.js";

type ControllerEmit<T extends Gtk.EventController> = (controller: T) => void;

const dispatchOnOrCreateControllers = <T extends Gtk.EventController>(
    widget: Gtk.Widget,
    controllerType: ControllerConstructor<T>,
    emit: ControllerEmit<T>,
): Promise<void> =>
    wrapPointerEvent(widget, () => {
        for (const controller of getOrCreateControllers(widget, controllerType)) {
            emit(controller);
        }
    });

export { dispatchOnOrCreateControllers };
