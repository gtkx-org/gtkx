import type { ModuleContext } from "../../writer/context.js";

type WrapperClassRegistration = {
    className: string;
    gtypeExpr?: string | undefined;
    vfuncs?: string | undefined;
    descriptor?: string | undefined;
};

type InterfaceRegistration = {
    className: string;
    makerName: string;
    gtypeExpr?: string | undefined;
    layout?: string | undefined;
    /** The classes and interfaces an object must have to implement the interface. */
    prerequisites: string[];
};

const appendWrapperClassRegistration = (context: ModuleContext, registration: WrapperClassRegistration): void => {
    const { className, gtypeExpr, vfuncs, descriptor } = registration;
    const layout = vfuncs ?? descriptor;

    if (gtypeExpr === undefined) {
        return;
    }

    context.addRuntimeInternalImport("registerWrapperClass");
    const args = layout === undefined ? gtypeExpr : `${gtypeExpr}, ${layout}`;
    context.collectRegistration(`registerWrapperClass(${className}, ${args});`);
};

const appendInterfaceRegistration = (context: ModuleContext, registration: InterfaceRegistration): void => {
    const { className, makerName, gtypeExpr, layout, prerequisites } = registration;

    if (gtypeExpr === undefined) {
        return;
    }

    context.addRuntimeInternalImport("registerInterface");
    const base = `${className}, ${gtypeExpr}, ${makerName}`;
    const args = layout === undefined ? base : `${base}, ${layout}`;
    context.collectRegistration(`registerInterface(${args});`);

    if (prerequisites.length > 0) {
        context.addRuntimeInternalImport("retainWrapperClasses");
        context.collectRegistration(`retainWrapperClasses(() => [${prerequisites.join(", ")}]);`);
    }
};

export { appendWrapperClassRegistration, appendInterfaceRegistration };
