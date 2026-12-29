import type * as GObject from "@gtkx/gi/gobject";
import { getInstanceType, offSignal, onSignal, typeName } from "@gtkx/runtime";
import { createLogger, type Logger } from "@gtkx/utils";
import type { Props } from "../reconciler/registry.js";
import { isApplyingWrite } from "../reconciler/signals.js";

type DescribedElement = { object: GObject.Object; props: Props };

const log: Logger = createLogger("react");
const warned: Set<string> = new Set();
const appHandlerNames: WeakMap<WeakKey, string> = new WeakMap();

const withAppHandlerName = <T extends WeakKey>(name: string, handler: T): T => {
    appHandlerNames.set(handler, name);

    return handler;
};

const appHandlerNameFor = (handler: unknown): string | undefined =>
    typeof handler === "function" ? appHandlerNames.get(handler) : undefined;

const warnDismissal = (key: string, message: string): void => {
    if (warned.has(key)) {
        return;
    }

    warned.add(key);
    log.warn(message);
};

const getTypeName = (object: GObject.Object): string => typeName(getInstanceType(object)) ?? "GObject";

const describeElement = (object: GObject.Object, props: Props): string => {
    const title = props.title;

    return typeof title === "string" && title !== ""
        ? `<${getTypeName(object)} title="${title}">`
        : `<${getTypeName(object)}>`;
};

const warnMissingChild = ({ object, props }: DescribedElement, prop: string, value: unknown, child: string): void => {
    const name = String(value);

    warnDismissal(
        `${getTypeName(object)}:${prop}:${name}`,
        `${describeElement(object, props)} is given ${prop}="${name}", but has no ${child} with that name. GTKX ` +
            `applies ${prop} once one is added.`,
    );
};

const watchDismissal = (
    object: GObject.Object,
    signal: string,
    key: string,
    check: () => string | null,
): (() => void) => {
    let isWatching = true;

    const handler = (): void => {
        if (isApplyingWrite()) {
            return;
        }

        setTimeout(() => {
            const message = isWatching ? check() : null;

            if (message !== null) {
                warnDismissal(key, message);
            }
        }, 0);
    };

    onSignal(object, signal, handler);

    return () => {
        isWatching = false;
        offSignal(object, signal, handler);
    };
};

export {
    appHandlerNameFor,
    describeElement,
    getTypeName,
    warnDismissal,
    warnMissingChild,
    watchDismissal,
    withAppHandlerName,
};
