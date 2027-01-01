import { camelCase, sourceStringLiteral } from "@gtkx/utils";
import type { GirClass, GirSignal } from "../../gir/class.js";
import type { GirCallable, GirParameter, GirReturnValue } from "../../gir/parameter.js";
import type { GirProperty } from "../../gir/property.js";
import type { LibraryContext, ModuleContext } from "../../writer/context.js";
import type { Declaration } from "../../writer/module.js";
import {
    fallbackReturnOption,
    isCellInout,
    isReadonlyArgument,
    primaryReturnKind,
    renderDescriptor,
    renderParamDescriptor,
} from "../../analysis/descriptor-render.js";
import { tCallback, tObject, tVoid } from "../../analysis/descriptor.js";
import {
    collectInterfaceProperties,
    effectiveNaturalSignalMemberNames,
    forEachAncestor,
    resolvePrerequisiteReference,
} from "../../analysis/inheritance.js";
import {
    arrayLengthSources,
    parameterIdentifier,
    renderHandlerParameters,
    renderHandlerResultType,
    renderSignalHandlerParameters,
    signalHandlerCallable,
} from "../../analysis/param-structure.js";
import { isEmittableProperty } from "../../analysis/property-admission.js";
import { canEmitSignal, isEmittableSignal } from "../../analysis/signal-admission.js";
import { renderParameterTsType, renderReceivedTsType, renderTsType } from "../../analysis/ts-type.js";
import { resolveInterfaces } from "../../gir/ancestry.js";
import { DISPOSAL_SIGNALS } from "../../gir/disposal-signals.js";
import { globalTypeRef } from "../../gir/namespace.js";
import { isCallerAllocatedOut, isOutParameter } from "../../gir/parameter.js";
import { renderJsDoc } from "../../writer/doc.js";
import { indent, renderBlock, renderBracedOrEmpty } from "../../writer/emit.js";
import { parentCompanionRef } from "./companion.js";
import { notifySpec, signalHandlerSpec, signalNoteFor } from "./doc-spec.js";
import { isNullableInput, isRequiredParameter } from "./method.js";
import { isAllocatableCallerOut, isRecordInout, renderCallerOutInstance } from "./param-marshal.js";

type SignalMapSpec = {
    context: ModuleContext;
    klass: GirClass;
    className: string;
    isParentlessObjectSubclass: boolean;
    suffix: string;
    note: string;
    renderEntry: (context: ModuleContext, signal: GirCallable) => string | undefined;
};

type EmitArgOptions = {
    context: ModuleContext;
    parameter: GirParameter;
    descriptor: string;
    name: string;
    value: string;
};

type SignalMemberMetadataOptions = {
    context: ModuleContext;
    klass: GirClass;
    map: string;
    emitMap: string;
    lines: string[];
};

type SignalResultTypeOptions = {
    shouldIncludeCallerAllocated: boolean;
    isOptOut: boolean;
    direction: "from-native" | "to-native";
};

type NamedMember = { name: string };

const SIGNALS_SUFFIX = "Signals";
const SIGNAL_EMIT_SUFFIX = "SignalEmit";

const CONNECT_NOTE =
    "Connects `handler` to the signal named `signal` and returns the handler ID that `disconnect` takes. " +
    "The handler receives the arguments the signal lists, without the emitting instance first, and returns " +
    'the value the signal expects, if any. A detailed name such as `"notify::label"` connects to one detail ' +
    "of the signal. With `isAfter`, the handler runs after the default handler rather than before. " +
    "The handler does not keep the object alive: once only JavaScript holds the object and no code can reach it any " +
    "more, it is garbage-collected within seconds and the handler stops running.";

const EMIT_NOTE =
    "Emits the signal named `sigName` with `args`, the arguments the signal lists without the emitting " +
    "instance, and returns the signal's return value. For a signal of the generated bindings, leaving out an " +
    "argument that is not nullable and reaches C as a pointer, such as an object or a string, or passing " +
    "`undefined` or `null` for it, throws a `TypeError`.";

const isObjectClass = (context: ModuleContext, klass: GirClass): boolean =>
    context.namespace.name === "GObject" && klass.name === "Object";

const renderSignalMembers = (context: ModuleContext, klass: GirClass): string[] => {
    if (!isObjectClass(context, klass)) {
        return [];
    }

    const connectSignalByName = context.addRuntimeInternalImport("connectSignalByName");
    const emitSignalByName = context.addRuntimeInternalImport("emitSignalByName");
    const receiver = context.addRuntimeInternalTypeImport("SignalMethodReceiver");
    const handler = context.addRuntimeInternalTypeImport("TypedSignalHandler");
    const handlerId = context.addRuntimeInternalTypeImport("SignalHandlerId");
    const signalName = context.addRuntimeInternalTypeImport("SignalName");
    const emissionName = context.addRuntimeInternalTypeImport("SignalEmitName");
    const args = context.addRuntimeInternalTypeImport("SignalEmitArguments");
    const result = context.addRuntimeInternalTypeImport("SignalEmitResult");
    const spec = { links: context.docLinks };

    const connect = renderBlock(
        `connect<TThis extends object, K extends ${signalName}<TThis>>(` +
            `this: TThis & ${receiver}<TThis, "connect">, ` +
            `signal: K, handler: ${handler}<TThis, K>, isAfter?: boolean): ${handlerId}`,
        `return ${connectSignalByName}(this, signal, handler, isAfter);`,
    );

    const emit = renderBlock(
        `emit<K extends ${emissionName}<TThis>, TThis extends object = this>(` +
            `this: TThis & ${receiver}<TThis, "emit">, ` +
            `sigName: K, ...args: ${args}<TThis, K>): ` +
            `${result}<TThis, K>`,
        `return ${emitSignalByName}(this, sigName, args) as ${result}<TThis, K>;`,
    );

    return [
        `${renderJsDoc(undefined, CONNECT_NOTE, spec)}${connect}`,
        `${renderJsDoc(undefined, EMIT_NOTE, spec)}${emit}`,
    ];
};

const renderSyntheticSignalMarker = (
    context: ModuleContext,
    klass: GirClass,
    targetName: string,
): string | undefined => {
    if (!isObjectClass(context, klass)) {
        return undefined;
    }

    const markSyntheticSignalMembers = context.addRuntimeInternalImport("markSyntheticSignalMembers");

    return `${markSyntheticSignalMembers}(${targetName}, ["connect", "disconnect", "emit", "off", "on", "once"]);`;
};

const renderSignalRegistration = (context: ModuleContext, klass: GirClass, targetName: string): string | undefined => {
    if (klass.glibGetType === undefined) {
        return undefined;
    }

    const signals = klass.signals.filter((signal) => isEmittableSignal(context.library, signal));
    const marker = renderSyntheticSignalMarker(context, klass, targetName);

    if (signals.length === 0) {
        return marker;
    }

    const canonicalSignalName = context.addRuntimeInternalImport("canonicalSignalName");
    const installSignalDispatch = context.addRuntimeInternalImport("installSignalDispatch");
    const t = context.addRuntimeInternalImport("t");
    const callbackCases = signals.map((signal) => renderCallbackCase(context, klass, signal));

    const emitCases = signals
        .filter((signal) => canEmitSignal(context.library, signal))
        .map((signal) => renderEmitCase(context, signal));

    const callbackDefault = 'default:\n    throw new globalThis.Error("Unknown signal \'" + signal + "\'");';
    const emitDefault = 'default:\n    throw new globalThis.Error("Unknown signal \'" + sigName + "\'");';
    const callbackBody = indent([...callbackCases, callbackDefault].join("\n"), 1);
    const callbackSwitch = `switch (${canonicalSignalName}(signal)) {\n${callbackBody}\n}`;
    const emitBody = indent([...emitCases, emitDefault].join("\n"), 1);
    const emitSwitch = `switch (${canonicalSignalName}(sigName)) {\n${emitBody}\n}`;

    const members = [
        renderBlock(`callback(signal: string): ReturnType<typeof ${t}.callback>`, callbackSwitch),
        renderBlock("emit(instance: object, sigName: string, args: unknown[]): unknown", emitSwitch),
        ...(context.library.future.v3SignalHandlerArguments ? ["hasUnpackedArguments: true"] : []),
    ];

    const names = signals.map((signal) => sourceStringLiteral(signal.name.replaceAll("_", "-"))).join(", ");

    const registration =
        `${installSignalDispatch}(${targetName}, [${names}], {\n` + `${indent(members.join(",\n\n"), 1)}\n});`;

    return marker === undefined ? registration : `${marker}\n${registration}`;
};

const renderSignalDeclarations = (
    context: ModuleContext,
    klass: GirClass,
    className: string,
    isParentlessObjectSubclass: boolean,
): Declaration[] => {
    const base = { context, klass, className, isParentlessObjectSubclass };
    const qualified = `${context.namespace.name}.${className}`;

    const declarations: Declaration[] = [
        {
            name: `${className}${SIGNALS_SUFFIX}`,
            code: renderSignalMap({
                ...base,
                suffix: SIGNALS_SUFFIX,
                note: `Maps each signal of a \`${qualified}\` to the handler type \`connect\` takes for it.`,
                renderEntry: renderSignalHandlerType,
            }),
        },
        {
            name: `${className}${SIGNAL_EMIT_SUFFIX}`,
            code: renderSignalMap({
                ...base,
                suffix: SIGNAL_EMIT_SUFFIX,
                note: `Maps each signal of a \`${qualified}\` that \`emit\` can raise to its arguments and result.`,
                renderEntry: renderSignalEmitEntry,
            }),
        },
    ];

    if (
        klass.glibGetType !== undefined &&
        (collectClassSignals(context, klass).length > 0 ||
            collectNotifyDetails(context, klass).length > 0 ||
            klass.implements.length > 0 ||
            klass.prerequisites.length > 1 ||
            effectiveNaturalSignalMemberNames(context, klass).length > 0)
    ) {
        declarations.push({
            name: className,
            code: renderSignalMetadataInterface(context, klass, className),
        });
    }

    return declarations;
};

const renderSignalMap = (spec: SignalMapSpec): string => {
    const { context, klass, className, isParentlessObjectSubclass, suffix, renderEntry } = spec;
    const extendsRefs = signalMapParentRefs(context, klass, isParentlessObjectSubclass, suffix);
    const extendsClause = extendsRefs.length === 0 ? "" : ` extends ${extendsRefs.join(", ")}`;
    const signals = collectClassSignals(context, klass);

    const signalEntries = signals.flatMap((signal) => {
        const value = renderEntry(context, signal);

        if (value === undefined) {
            return [];
        }

        const handlerSpec = signalHandlerSpec(context.docLinks, context.library, signal);
        const doc = renderJsDoc(signal.doc, signalNoteFor(klass, signal), handlerSpec);
        const entry = `${doc}${sourceStringLiteral(signal.name)}: ${value};`;

        if (!signal.isDetailed || hasDeclaredDetails(context, klass, signal)) {
            return [entry];
        }

        return [entry, `[detail: \`${signal.name}::\${string}\`]: ${value};`];
    });

    const entries = [...signalEntries, ...renderNotifyDetailEntries(context, klass, suffix)];
    const doc = renderJsDoc(undefined, spec.note, { links: context.docLinks });

    return `${doc}${renderBracedOrEmpty(`export interface ${className}${suffix}${extendsClause}`, entries.join("\n"))}`;
};

const hasDeclaredDetails = (context: ModuleContext, klass: GirClass, signal: GirSignal): boolean =>
    context.library.future.v3ExactPropTypes && isObjectClass(context, klass) && signal.name === "notify";

const renderNotifyDetailEntries = (context: ModuleContext, klass: GirClass, suffix: string): string[] => {
    const notifyValue = `${gobjectObjectMapRef(context, suffix)}["notify"]`;

    return collectNotifyDetails(context, klass).map((property) => {
        const detailedSignal = `notify::${property.name}`;
        const doc = renderJsDoc(property.doc, undefined, notifySpec(context.docLinks, property));

        return `${doc}${sourceStringLiteral(detailedSignal)}: ${notifyValue};`;
    });
};

const signalMapParentRefs = (
    context: ModuleContext,
    klass: GirClass,
    isParentlessObjectSubclass: boolean,
    suffix: string,
): string[] => {
    const parentRef = parentCompanionRef(context, klass, suffix);

    if (parentRef !== undefined) {
        return [parentRef];
    }

    if (!isParentlessObjectSubclass) {
        return [];
    }

    const prerequisiteRefs = klass.prerequisites
        .map((name) => resolvePrerequisiteReference(context, name))
        .filter((entry): entry is string => entry !== undefined)
        .map((entry) => `${entry}${suffix}`);

    if (prerequisiteRefs.length > 0) {
        return prerequisiteRefs;
    }

    return [gobjectObjectMapRef(context, suffix)];
};

const gobjectObjectMapRef = (context: ModuleContext, suffix: string): string => {
    if (context.namespace.name === "GObject") {
        return `Object${suffix}`;
    }

    return `${context.addCrossNamespaceImport("GObject")}.Object${suffix}`;
};

const renderSignalMetadataInterface = (context: ModuleContext, klass: GirClass, className: string): string => {
    const map = `${className}${SIGNALS_SUFFIX}`;
    const emitMap = `${className}${SIGNAL_EMIT_SUFFIX}`;
    const lines = [`__signals__?: ${map};`, `__signalEmit__?: ${emitMap};`];
    appendSignalMemberMetadata({ context, klass, map, emitMap, lines });

    return renderBracedOrEmpty(`export interface ${className}`, lines.join("\n"));
};

const classSignalMemberNames = (context: ModuleContext, klass: GirClass): string[] => {
    if (klass.isInterface) {
        return [];
    }

    const names: Set<string> = new Set();

    const addSignals = (owner: GirClass): void => {
        for (const signal of owner.signals) {
            if (isEmittableSignal(context.library, signal)) {
                names.add(signal.name.replaceAll("_", "-"));
            }
        }
    };

    addSignals(klass);

    forEachAncestor(context, klass, (ancestor) => {
        addSignals(ancestor.klass);
    });

    return [...names];
};

const renderMemberRecord = (context: ModuleContext, names: string[]): string =>
    `${globalTypeRef(context.namespace, "Record")}<${names.map(sourceStringLiteral).join(" | ")}, true>`;

const appendSignalMemberMetadata = (options: SignalMemberMetadataOptions): void => {
    const { context, klass, map, emitMap, lines } = options;
    const signalEmitMapOverride = context.addRuntimeInternalImport("signalEmitMapOverride");
    const signalMapOverride = context.addRuntimeInternalImport("signalMapOverride");
    lines.push(`[${signalMapOverride}]?: () => ${map};`, `[${signalEmitMapOverride}]?: () => ${emitMap};`);
    const naturalMembers = effectiveNaturalSignalMemberNames(context, klass);

    if (naturalMembers.length > 0) {
        const naturalSignalMember = context.addRuntimeInternalImport("naturalSignalMember");
        lines.push(`[${naturalSignalMember}]?: ${renderMemberRecord(context, naturalMembers)};`);
    }

    const classSignals = classSignalMemberNames(context, klass);

    if (classSignals.length > 0) {
        const classSignalMember = context.addRuntimeInternalImport("classSignalMember");
        lines.push(`[${classSignalMember}]?: ${renderMemberRecord(context, classSignals)};`);
    }
};

const renderSignalHandlerType = (context: ModuleContext, signal: GirCallable): string => {
    const handler = signalHandlerCallable(context.library, signal);

    const params = renderSignalHandlerParameters(context.library, handler, (ref, isNullable, _transfer, parameter) =>
        renderReceivedTsType(context, ref, {
            isNullable,
            isReadonly: isReadonlySignalArgument(context, parameter),
        }),
    );

    return `(${params.join(", ")}) => ${renderResultType(context, handler, {
        shouldIncludeCallerAllocated: false,
        isOptOut: true,
        direction: "to-native",
    })}`;
};

const renderResultType = (context: ModuleContext, signal: GirCallable, options: SignalResultTypeOptions): string => {
    const { shouldIncludeCallerAllocated, isOptOut, direction } = options;

    return renderHandlerResultType({
        library: context.library,
        signal,
        renderType: (ref, isNullable, transfer) =>
            direction === "to-native"
                ? renderParameterTsType(context, ref, {
                      isNullable,
                      isValueWidened: false,
                      isClosureWidened: true,
                      canAcceptReadonlyArrays: context.library.future.v3WiderPropTypes,
                      canAcceptTypedArrayViews: transfer === "none",
                  })
                : renderTsType(context, ref, isNullable),
        shouldIncludeCallerAllocated,
        isOptOut,
    });
};

const renderSignalEmitEntry = (context: ModuleContext, signal: GirCallable): string | undefined => {
    if (!canEmitSignal(context.library, signal)) {
        return undefined;
    }

    const args = renderHandlerParameters(
        signalHandlerCallable(context.library, signal).parameters,
        (ref, isNullable, transfer) =>
            renderParameterTsType(context, ref, {
                isNullable,
                canAcceptTypedArrayViews: transfer === "none",
            }),
        isCallerAllocatedOut,
    );

    const result = renderResultType(context, signal, {
        shouldIncludeCallerAllocated: true,
        isOptOut: false,
        direction: "from-native",
    });

    return `{ args: [${args.join(", ")}]; result: ${result} }`;
};

const nonVarargParameters = (signal: GirCallable): GirParameter[] =>
    signal.parameters.filter((parameter) => !parameter.isVarargs);

const renderCallbackCase = (context: ModuleContext, klass: GirClass, signal: GirCallable): string => {
    const callback = renderCallback(context, klass, signal);

    return renderBlock(`case ${sourceStringLiteral(signal.name)}:`, `return ${callback};`);
};

const renderEmitArgLiteral = (options: EmitArgOptions): string => {
    const { context, parameter, descriptor, name, value } = options;
    const required = isRequiredParameter(context, parameter) ? "isRequired: true, " : "";

    const input = isNullableInput(parameter)
        ? `value: ${value}`
        : `${required}name: ${sourceStringLiteral(name)}, value: ${value}`;

    if (isOutParameter(parameter)) {
        return `{ type: ${descriptor}, direction: "out" }`;
    }

    if (isCellInout(context.library, parameter)) {
        return `{ type: ${descriptor}, direction: "inout", ${input} }`;
    }

    if (isCallerAllocatedOut(parameter)) {
        const instance = renderCallerOutInstance(context, parameter);

        return `{ type: ${descriptor}, direction: "out", isCallerAllocated: true, value: ${instance} }`;
    }

    if (isRecordInout(context, parameter)) {
        return `{ type: ${descriptor}, direction: "inout", isCallerAllocated: true, ${input} }`;
    }

    return `{ type: ${descriptor}, ${input} }`;
};

const renderEmitReturnArg = (context: ModuleContext, returnValue: GirReturnValue): string => {
    if (primaryReturnKind(context.library, returnValue) === "void") {
        return "";
    }

    return `, ${renderDescriptor(context, returnValue.type, returnValue.transferOwnership, { isReceived: true })}`;
};

const renderEmitCase = (context: ModuleContext, signal: GirCallable): string => {
    const params = nonVarargParameters(signal);

    if (params.some((parameter) => isCallerAllocatedOut(parameter) && !isAllocatableCallerOut(context, parameter))) {
        return renderUnsupportedEmitCase(signal);
    }

    const { parameters: passed } = signalHandlerCallable(context.library, signal);
    const lengthSources = arrayLengthSources(context.library, signal);
    const isPassed = (parameter: GirParameter): boolean => parameter.direction !== "out" && passed.includes(parameter);
    const argument = (index: number): string => `args[${String(params.slice(0, index).filter(isPassed).length)}]`;

    const argLiterals = params.map((parameter, index) => {
        const descriptor =
            parameter.direction === "in"
                ? renderParamDescriptor(context, parameter, parameter.type)
                : renderDescriptor(context, parameter.type, parameter.transferOwnership, { isReceived: true });

        return parameter.direction === "in" && !passed.includes(parameter) && lengthSources.has(index)
            ? `{ type: ${descriptor} }`
            : renderEmitArgLiteral({
                  context,
                  parameter,
                  descriptor,
                  name: parameterIdentifier(parameter, index),
                  value: argument(index),
              });
    });

    const returnArg = renderEmitReturnArg(context, signal.returnValue);
    const emitSignal = context.addRuntimeInternalImport("emitSignal");
    const call = `return ${emitSignal}(instance, sigName, [${argLiterals.join(", ")}]${returnArg});`;

    return renderBlock(`case ${sourceStringLiteral(signal.name)}:`, call);
};

const renderUnsupportedEmitCase = (signal: GirCallable): string => {
    const message = `emit() cannot allocate the caller-allocated out-parameter of '${signal.name}'`;

    return renderBlock(
        `case ${sourceStringLiteral(signal.name)}:`,
        `throw new globalThis.Error(${sourceStringLiteral(message)});`,
    );
};

const receivedSignalParameter = (context: LibraryContext, parameter: GirParameter): GirParameter => {
    const isProduced =
        isOutParameter(parameter) || isCallerAllocatedOut(parameter) || isCellInout(context.library, parameter);

    return isProduced ? parameter : { ...parameter, transferOwnership: "none" };
};

const isReadonlySignalArgument = (context: LibraryContext, parameter: GirParameter): boolean =>
    isReadonlyArgument(context, receivedSignalParameter(context, parameter), "callback");

const renderEmitterDescriptor = (klass: GirClass, signal: GirCallable): string => {
    const emitter = tObject("borrowed");

    return DISPOSAL_SIGNALS.has(`${String(klass.cType)}::${signal.name}`)
        ? `{ ...${emitter}, isCallScoped: true }`
        : emitter;
};

const renderCallback = (context: ModuleContext, klass: GirClass, signal: GirCallable): string => {
    const params = nonVarargParameters(signal);

    const callbackParamDescriptors = params.map((parameter) =>
        renderParamDescriptor(context, receivedSignalParameter(context, parameter), parameter.type, {
            argIndexOffset: 1,
            borrower: "callback",
        }),
    );

    const callbackArgs = [renderEmitterDescriptor(klass, signal), ...callbackParamDescriptors, tVoid];
    const userDataIndex = String(params.length + 1);

    return tCallback({
        argTypes: callbackArgs,
        returns: renderDescriptor(context, signal.returnValue.type, signal.returnValue.transferOwnership, {
            isReceived: true,
        }),
        options: [
            "hasDestroy: true",
            'destroyKind: "closureNotify"',
            "hasUserData: true",
            `userDataIndex: ${userDataIndex}`,
            ...fallbackReturnOption(context, signal.returnValue.type),
        ],
    });
};

const forEachInterfaceSignal = (
    context: ModuleContext,
    klass: GirClass,
    consider: (signal: GirSignal) => void,
): void => {
    for (const iface of resolveInterfaces(context.library, context.namespace.name, klass.implements)) {
        for (const signal of iface.klass.signals) {
            consider(signal);
        }
    }
};

const collectClassSignals = (context: ModuleContext, klass: GirClass): GirSignal[] => {
    const inheritedNames = collectInheritedSignalNames(context, klass);
    const seen: Set<string> = new Set();
    const result: GirSignal[] = [];

    const consider = (signal: GirSignal): void => {
        const name = camelCase(signal.name);

        if (inheritedNames.has(name) || seen.has(name)) {
            return;
        }

        seen.add(name);

        if (isEmittableSignal(context.library, signal)) {
            result.push(signal);
        }
    };

    for (const signal of klass.signals) {
        consider(signal);
    }

    forEachInterfaceSignal(context, klass, consider);

    return result;
};

const addMemberNames = (target: Set<string>, source: GirClass, select: (source: GirClass) => NamedMember[]): void => {
    for (const member of select(source)) {
        target.add(camelCase(member.name));
    }
};

const collectInheritedMemberNames = (
    context: ModuleContext,
    klass: GirClass,
    select: (source: GirClass) => NamedMember[],
): Set<string> => {
    const names: Set<string> = new Set();

    forEachAncestor(context, klass, (ancestor, interfaces) => {
        addMemberNames(names, ancestor.klass, select);

        for (const iface of interfaces) {
            addMemberNames(names, iface.klass, select);
        }
    });

    return names;
};

const collectInheritedSignalNames = (context: ModuleContext, klass: GirClass): Set<string> =>
    collectInheritedMemberNames(context, klass, (source) => source.signals);

const collectNotifyDetails = (context: ModuleContext, klass: GirClass): GirProperty[] => {
    const inherited = collectInheritedMemberNames(context, klass, (source) => source.properties);
    const seen: Set<string> = new Set();
    const result: GirProperty[] = [];

    const consider = (property: GirProperty): void => {
        const name = camelCase(property.name);

        if (inherited.has(name) || seen.has(name)) {
            return;
        }

        seen.add(name);

        if (isEmittableProperty(context.library, property)) {
            result.push(property);
        }
    };

    for (const property of klass.properties) {
        consider(property);
    }

    for (const { property } of collectInterfaceProperties(context, klass)) {
        consider(property);
    }

    return result;
};

export { isReadonlySignalArgument, renderSignalDeclarations, renderSignalMembers, renderSignalRegistration };
