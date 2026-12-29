import type { AnyClass } from "@gtkx/runtime";
import { getObjectProperty, setObjectProperty } from "@gtkx/runtime/internal";

type ChildProxy = { getChildByName: (name: string) => object | null };
type PropertyTarget = { target: object; propertyName: string };

const isChildProxy = (object: object): object is ChildProxy => "getChildByName" in object;

const resolveTarget = (object: object, name: string): PropertyTarget => {
    const separator = name.indexOf("::");

    if (separator === -1) {
        return { target: object, propertyName: name };
    }

    const childName = name.slice(0, separator);
    const child = isChildProxy(object) ? object.getChildByName(childName) : null;

    if (child === null) {
        throw new TypeError(`Gst.ChildProxy: no child named '${childName}' to find the property '${name}' on`);
    }

    return resolveTarget(child, name.slice(separator + 2));
};

function getProperty(this: ChildProxy, name: string): unknown {
    const { target, propertyName } = resolveTarget(this, name);

    return getObjectProperty(target, propertyName);
}

function setProperty(this: ChildProxy, name: string, value: unknown): void {
    const { target, propertyName } = resolveTarget(this, name);
    setObjectProperty(target, propertyName, value);
}

function extendChildProxy<T extends AnyClass>(layer: T): T {
    Object.defineProperties(layer.prototype, {
        getProperty: { value: getProperty, writable: true, configurable: true },
        setProperty: { value: setProperty, writable: true, configurable: true },
    });

    return layer;
}

export { extendChildProxy };
