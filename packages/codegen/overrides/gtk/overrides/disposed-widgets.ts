import { emulatedProperties } from "@gtkx/runtime/internal";
import {
    ActionBar,
    AppChooserDialog,
    CustomFilter,
    FlowBox,
    InfoBar,
    MenuButton,
    Popover,
    PrintSettings,
    PrintUnixDialog,
    Widget,
} from "../gtk.js";

type Answers<Name extends string> = Record<Name, () => unknown>;
type Methods<Name extends string> = Record<Name, (...args: never[]) => unknown>;
type DisposalCheck = (widget: Widget) => boolean;

const disposedBoxes: WeakSet<Widget> = new WeakSet();
const boxMethods: { runDispose: FlowBox["runDispose"] } = FlowBox.prototype;
const buttonMethods: { runDispose: MenuButton["runDispose"] } = MenuButton.prototype;
const filterMethods: { runDispose: CustomFilter["runDispose"] } = CustomFilter.prototype;
const { runDispose: disposeBox } = boxMethods;
const { runDispose: disposeButton } = buttonMethods;
const { runDispose: disposeFilter } = filterMethods;

const answerNull = (): null => null;
const answerNothing = (): void => undefined;
const isDisposedBox: DisposalCheck = (box) => disposedBoxes.has(box);
const isEmptied: DisposalCheck = (widget) => widget.getFirstChild() === null;
const isEmptiedDialog: DisposalCheck = (dialog) => isEmptied(dialog) && !dialog.inDestruction();

function answerOnceDisposed<Name extends string>(
    prototype: Methods<NoInfer<Name>>,
    isDisposed: DisposalCheck,
    answers: Answers<Name>,
): void {
    for (const name of Object.keys(answers) as Name[]) {
        const { [name]: method } = prototype;

        Object.defineProperty(prototype, name, {
            value: function (this: Widget, ...args: never[]): unknown {
                return isDisposed(this) ? answers[name]() : method.apply(this, args);
            },
            writable: true,
            configurable: true,
        });
    }
}

function emulateOnceDisposed(prototype: Widget, isDisposed: DisposalCheck, answers: Answers<string>): void {
    Object.defineProperty(prototype, emulatedProperties, {
        get(this: Widget): ReadonlyMap<string, unknown> | undefined {
            return isDisposed(this)
                ? new Map(Object.entries(answers).map(([name, answer]) => [name, answer()]))
                : undefined;
        },
    });
}

/* TODO: A disposed widget of GTK 4.22 still uses the widgets inside it that it released, which ends the app. Answer for
 * it as Glitter does. Each of these widgets has a child of its own until it is disposed, and the two dialogs keep theirs
 * for a `destroy` handler. Remove once every GTK release that GTKX supports answers for a disposed widget, or GTKX
 * requires Glitter.
 * https://github.com/gtkx-org/gtkx/issues/4226
 */
answerOnceDisposed(ActionBar.prototype, isEmptied, { getCenterWidget: answerNull });
answerOnceDisposed(Popover.prototype, isEmptied, { getChild: answerNull });
emulateOnceDisposed(Popover.prototype, isEmptied, { child: answerNull });

answerOnceDisposed(MenuButton.prototype, isEmptied, {
    getChild: answerNull,
    getIconName: answerNull,
    getLabel: answerNull,
});

emulateOnceDisposed(MenuButton.prototype, isEmptied, { child: answerNull, "icon-name": answerNull, label: answerNull });
answerOnceDisposed(InfoBar.prototype, isEmptied, { getShowCloseButton: () => false });
emulateOnceDisposed(InfoBar.prototype, isEmptied, { "show-close-button": () => false });
answerOnceDisposed(AppChooserDialog.prototype, isEmptiedDialog, { getAppInfo: answerNull, getWidget: answerNull });
answerOnceDisposed(PrintUnixDialog.prototype, isEmptiedDialog, { getSettings: () => new PrintSettings() });
emulateOnceDisposed(PrintUnixDialog.prototype, isEmptiedDialog, { "print-settings": () => new PrintSettings() });

Object.defineProperty(PrintUnixDialog.prototype, "printSettings", {
    ...Object.getOwnPropertyDescriptor(PrintUnixDialog.prototype, "printSettings"),
    get(this: PrintUnixDialog): PrintSettings {
        return this.getSettings();
    },
});

answerOnceDisposed(FlowBox.prototype, isDisposedBox, {
    getChildAtIndex: answerNull,
    getSelectedChildren: () => [],
    selectAll: answerNothing,
    selectedForeach: answerNothing,
    setFilterFunc: answerNothing,
    setSelectionMode: answerNothing,
    setSortFunc: answerNothing,
    unselectAll: answerNothing,
});

/* TODO: GTK 4.22 releases the functions of these objects each time they are disposed, so `runDispose()` ends the app at
 * the latest when the object is freed. Take the functions away first. Remove once every GTK release that GTKX supports
 * releases each function once, or GTKX requires Glitter, which does.
 * https://github.com/gtkx-org/gtkx/issues/4227
 */
boxMethods.runDispose = function (this: FlowBox): void {
    if (!isDisposedBox(this)) {
        this.setFilterFunc(null);
        this.setSortFunc(null);
        disposedBoxes.add(this);
    }

    disposeBox.call(this);
};

buttonMethods.runDispose = function (this: MenuButton): void {
    if (!isEmptied(this)) {
        this.setCreatePopupFunc(null);
    }

    disposeButton.call(this);
};

filterMethods.runDispose = function (this: CustomFilter): void {
    this.setFilterFunc(null);
    disposeFilter.call(this);
};
