import { pascalCase, sanitizeTypeIdentifier, sourceStringLiteral } from "@gtkx/utils";
import type { GirClass, GirVirtualMethod } from "../../gir/class.js";
import type { GirField } from "../../gir/field.js";
import type { GirFunction } from "../../gir/function.js";
import type { Library } from "../../gir/library.js";
import type { GirRecord } from "../../gir/record.js";
import type { GirType } from "../../gir/type.js";
import type { ModuleContext } from "../../writer/context.js";
import type { JsDocSpec } from "../../writer/doc.js";
import { hasCallbackType, isSupportedCallback } from "../../analysis/callback-shape.js";
import { isCallerAllocatedContainer } from "../../analysis/caller-allocated.js";
import {
    callbackErrorReturn,
    errorReturnOption,
    isConstRecordPosition,
    isInlineCallbackRef,
    isReadonlyArgument,
    renderCallbackType,
    renderDescriptor,
    renderParamDescriptor,
} from "../../analysis/descriptor-render.js";
import { tScalar } from "../../analysis/descriptor.js";
import {
    hasTransferredNumericHashTable,
    hasTransferredNumericHashTableInput,
    hasUnsupportedHashTableSlot,
} from "../../analysis/hash-table-admission.js";
import {
    hasUnsupportedCallbackInlineRecordArray,
    hasUnsupportedInlineRecordArray,
} from "../../analysis/inline-record-array-admission.js";
import { hasInoutHandleIndirectionMismatch } from "../../analysis/inout-handle.js";
import { hasDetachedClosure } from "../../analysis/param-capability.js";
import {
    foldedLengthParameters,
    handlerParameters,
    parameterIdentifier,
    renamesWithInstance,
    renderHandlerResultType,
} from "../../analysis/param-structure.js";
import {
    hasUnsupportedInputIndirection,
    hasUnsupportedOpaquePointer,
    hasUnsupportedScalarParameter,
} from "../../analysis/scalar-pointer.js";
import { renderParameterTsType, renderReceivedTsType } from "../../analysis/ts-type.js";
import { typeKey } from "../../analysis/type-key.js";
import {
    hasPrimitivePointer,
    hasScalarPointer,
    hasInstancelessClass,
    hasUnknownLengthArray,
    isByteSequence,
    primitiveCategoryFor,
    underlyingType,
} from "../../analysis/type-shape.js";
import { ancestorChain, type ResolvedAncestor, resolveInterfaces } from "../../gir/ancestry.js";
import { callbackAsFunction, type GirCallback } from "../../gir/callback.js";
import { isUntypedPointer } from "../../gir/closure-convention.js";
import { HIDDEN_VTABLE_SLOTS, REQUIRED_VFUNCS, REQUIRED_VTABLE_SLOTS } from "../../gir/hidden-symbols.js";
import { globalTypeRef, namespaceDirectory } from "../../gir/namespace.js";
import { type GirParameter, isCallerAllocatedOut } from "../../gir/parameter.js";
import { renderJsDoc } from "../../writer/doc.js";
import { renderBlock, renderBraced } from "../../writer/emit.js";
import { promiseDoc } from "../../writer/promise-doc.js";
import { matchAsyncFinish } from "./async.js";
import { handlerReturnsDoc, handlerSpec, THROWS_TEXT } from "./doc-spec.js";
import { isAsyncReadyCallback, isCancellable, isRequiredParameter } from "./method.js";
import { isVfuncReturnRequired } from "./overrides.js";
import { computeRecordFieldSlots } from "./record-layout.js";

type VtableKind = "class" | "interface";
type VfuncMemberMode = "implementation" | "requirement" | "signature";

type AsyncPair = {
    finish: VtableSlot;
    readyCallback: GirParameter;
    cancellable: GirParameter | undefined;
    buffer: GirParameter | undefined;
};

type VtableSlot = {
    key: string;
    field: GirField;
    callback: GirCallback;
    vfunc: GirVirtualMethod | undefined;
    byteOffset: number;
    canCall: boolean;
    note: string | undefined;
    isRequired: boolean;
    canAnswerNegatively: boolean;
    hasInstanceArg: boolean;
    pair?: AsyncPair;
};

type VfuncMemberOptions = {
    context: ModuleContext;
    ownerRef: string;
    slot: VtableSlot;
    mode: VfuncMemberMode;
    isProtected: boolean;
    isAbstract: boolean;
};

type VfuncMembersOptions = {
    context: ModuleContext;
    klass: GirClass;
    mode: VfuncMemberMode;
};

type VfuncSignature = {
    header: string;
    returnType: string;
};

type VfuncCallable = {
    callable: GirFunction;
    returnType: string;
    renderSignature: (context: ModuleContext) => string;
};

type VfuncEntry = {
    name: string;
    signature: string;
    doc: string;
    note: string | undefined;
    tags: JsDocSpec;
};

type Vtable = {
    structName: string;
    kind: VtableKind;
    vtableSize: number;
    slots: VtableSlot[];
};

type UnfillableSlot = {
    name: string;
    byteOffset: number;
    substitutes: string[];
};

type SlotParamPlan = {
    parameters: GirParameter[];
    argIndexMap: Map<number, number>;
    decoded: Set<GirParameter>;
    userData: GirParameter | undefined;
};

const PADDING_FIELD_NAME = /^(?:reserved|padding)\d*$/i;

const UNCALLABLE_SLOT_KEYS: Set<string> = new Set([
    "vfuncDispose",
    "vfuncFinalize",
    "vfuncGetProperty",
    "vfuncSetProperty",
]);

const VTABLE_CACHE: WeakMap<GirClass, Vtable> = new WeakMap();
const PROTECTED_SLOT_NOTE = "It is `protected`, so only a subclass chaining up reaches it.";
const PUBLIC_SLOT_NOTE = "Calling it from anywhere else re-enters the slot on a live instance.";
const ASYNC_SLOT_NOTE = "When the promise rejects, the operation fails with the reason as its error.";

const REQUIRED_SLOT_NOTE =
    "The library calls it without checking that it exists, so every direct subclass must implement it. When one does " +
    "not, the call ends the process.";

const SIGNAL_DOC = "a signal that aborts when the caller cancels the operation";

const UNCALLABLE_SLOT_NOTE =
    "Calling the native implementation through this member, `super`, `callVfunc` or `callParent` throws. " +
    "Overriding it remains supported.";

const SLOT_NOTES: Map<string, string> = new Map([
    [
        "Gdk.ContentProviderClass.write_mime_type_async",
        "An override must close `stream` once it has written the data. The stream otherwise stays open until JavaScript " +
            "collects its object, and the app that reads the data waits until then.",
    ],
]);

const NEGATIVE_ANSWERS: Set<string> = new Set([
    "Camel.SaslClass.try_empty_password_sync",
    "Camel.SessionClass.addressbook_contains_sync",
    "Camel.StoreClass.can_refresh_folder",
    "EDataBook.BookBackendSyncClass.contains_email_sync",
    "GUPnP.AclInterface.is_allowed_finish",
    "Gcr.PromptInterface.prompt_password_finish",
    "Gio.TlsDatabaseClass.lookup_certificate_issuer",
    "Gio.TlsDatabaseClass.lookup_certificate_issuer_finish",
    "NM.VpnPluginOldClass.need_secrets",
    "NM.VpnServicePluginClass.need_secrets",
    "Polkit.SubjectIface.exists_finish",
    "Polkit.SubjectIface.exists_sync",
    "Secret.BackendInterface.clear_finish",
    "Secret.BackendInterface.lookup_finish",
    "Secret.ServiceClass.prompt_finish",
    "Secret.ServiceClass.prompt_sync",
]);

const vfuncMemberName = (fieldName: string): string => `vfunc${pascalCase(fieldName)}`;

const slotLabel = ({ field, pair }: VtableSlot): string =>
    pair === undefined
        ? `\`${field.name}\` vtable slot`
        : `\`${field.name}\` and \`${pair.finish.field.name}\` vtable slots`;

const vfuncOverrideNote = (slot: VtableSlot, isProtected: boolean): string =>
    slot.canCall
        ? [
              `Invokes the ${slotLabel(slot)}. Override it on a class passed to \`registerClass\``,
              `and chain up with \`super.${slot.key}()\` to keep what the parent class does. The call`,
              "throws when the parent class leaves the slot empty.",
              isProtected ? PROTECTED_SLOT_NOTE : PUBLIC_SLOT_NOTE,
              ...(slot.isRequired ? [REQUIRED_SLOT_NOTE] : []),
          ].join("\n")
        : `Fills the ${slotLabel(slot)}. Override it on a class passed to \`registerClass\`.`;

const abstractVfuncNote = (slot: VtableSlot): string =>
    [`Fills the ${slotLabel(slot)}. Implement it on a class passed to \`registerClass\`.`, REQUIRED_SLOT_NOTE].join(
        "\n",
    );

const vfuncRequirementNote = (slot: VtableSlot, ownerRef: string): string =>
    [
        `Fills the ${slotLabel(slot)}. Declare it on a class passed to \`registerClass\``,
        `with \`${ownerRef}\` in \`implements\`, which installs it in the interface vtable. Leaving it out`,
        "keeps whatever the interface installs by default, the way it does for a C implementer.",
    ].join("\n");

const vfuncImplementationNote = ({ slot, isProtected, isAbstract }: VfuncMemberOptions): string =>
    isAbstract ? abstractVfuncNote(slot) : vfuncOverrideNote(slot, isProtected);

const vfuncMemberNote = (options: VfuncMemberOptions): string => {
    const note =
        options.mode === "requirement"
            ? vfuncRequirementNote(options.slot, options.ownerRef)
            : vfuncImplementationNote(options);

    return options.slot.pair === undefined ? note : `${note}\n${ASYNC_SLOT_NOTE}`;
};

const isPaddingField = (field: GirField): boolean => field.name.startsWith("_") || PADDING_FIELD_NAME.test(field.name);

const vtableCallbackType = (context: ModuleContext, field: GirField): GirCallback | undefined => {
    if (field.type === undefined) {
        return undefined;
    }

    const type = context.library.typeFor(field.type);

    if (type?.kind !== "callback") {
        return undefined;
    }

    return type.value;
};

const isDecodedCallbackParam = (context: ModuleContext, parameter: GirParameter, index: number): boolean => {
    const type = underlyingType(context.library, parameter.type);

    return (
        type?.kind === "callback" &&
        isSupportedCallback(context.library, type.value) &&
        type.value.parameters.every((input) => !hasTransferredNumericHashTableInput(context.library, input)) &&
        parameter.closureIndex !== undefined &&
        !hasDetachedClosure(parameter, index)
    );
};

const decodedSlotParams = (context: ModuleContext, callback: GirCallback): Set<GirParameter> => {
    const decoded: Set<GirParameter> = new Set();

    for (const [index, parameter] of callback.parameters.entries()) {
        if (isDecodedCallbackParam(context, parameter, index)) {
            decoded.add(parameter);
        }
    }

    return decoded;
};

const companionIndices = (decoded: Set<GirParameter>): Set<number> => {
    const companions: Set<number> = new Set();

    for (const parameter of decoded) {
        if (parameter.closureIndex !== undefined) {
            companions.add(parameter.closureIndex);
        }

        if (parameter.destroyIndex !== undefined) {
            companions.add(parameter.destroyIndex);
        }
    }

    return companions;
};

const slotParamPlan = (context: ModuleContext, callback: GirCallback): SlotParamPlan => {
    const decoded = decodedSlotParams(context, callback);
    const companions = companionIndices(decoded);
    const parameters: GirParameter[] = [];
    const argIndexMap: Map<number, number> = new Map();

    for (const [index, parameter] of callback.parameters.entries()) {
        if (companions.has(index)) {
            continue;
        }

        argIndexMap.set(index, parameters.length);
        parameters.push(parameter);
    }

    const userData = parameters.find(
        (parameter) =>
            callback.parameters[parameter.closureIndex ?? -1] === parameter &&
            isUntypedPointer(context.library, parameter),
    );

    return { parameters, argIndexMap, decoded, userData };
};

const renderSlotParamDescriptor = (
    context: ModuleContext,
    parameter: GirParameter,
    plan: SlotParamPlan,
    pair: AsyncPair | undefined,
): string => {
    if (parameter === pair?.buffer) {
        return tScalar("biguint64");
    }

    if (plan.decoded.has(parameter)) {
        const callbackDescriptor = renderCallbackType(context, parameter);

        if (callbackDescriptor !== undefined) {
            return callbackDescriptor;
        }
    }

    return renderParamDescriptor(context, parameter, parameter.type, {
        argIndexMap: plan.argIndexMap,
        ...slotBorrower(pair),
    });
};

const slotBorrower = (pair: AsyncPair | undefined): { borrower?: "vfunc" } =>
    pair === undefined ? { borrower: "vfunc" } : {};

const vtableSlotEntry = (
    context: ModuleContext,
    field: GirField,
    claimedNames: Set<string>,
): { key: string; callback: GirCallback } | undefined => {
    if (field.name === "constructor" || isPaddingField(field)) {
        return undefined;
    }

    const callback = vtableCallbackType(context, field);

    if (callback === undefined) {
        return undefined;
    }

    const key = vfuncMemberName(field.name);

    if (claimedNames.has(key)) {
        return undefined;
    }

    if (!isVtableSlotEligible(context, callback)) {
        return undefined;
    }

    return { key, callback };
};

const collectVtableSlots = (
    context: ModuleContext,
    namespaceName: string,
    record: GirRecord,
): { slots: VtableSlot[]; vtableSize: number } => {
    const { slots, size } = computeRecordFieldSlots(context, record.fields, record.isUnion);
    const entries: VtableSlot[] = [];
    const claimedNames: Set<string> = new Set();

    for (const { field, slot } of slots) {
        const name = `${namespaceName}.${record.name}.${field.name}`;

        if (HIDDEN_VTABLE_SLOTS.has(name)) {
            continue;
        }

        const entry = vtableSlotEntry(context, field, claimedNames);

        if (entry !== undefined) {
            claimedNames.add(entry.key);

            entries.push({
                ...entry,
                field,
                vfunc: undefined,
                hasInstanceArg:
                    entry.callback.parameters[0]?.direction === "in" &&
                    ["class", "interface"].includes(
                        underlyingType(context.library, entry.callback.parameters[0]?.type)?.kind ?? "",
                    ),
                byteOffset: slot.byteOffset,
                canCall: name !== "OSTree.RepoFinderInterface.resolve_finish",
                note: SLOT_NOTES.get(name),
                isRequired: REQUIRED_VFUNCS.has(name),
                canAnswerNegatively: NEGATIVE_ANSWERS.has(name),
            });
        }
    }

    return { slots: entries, vtableSize: size };
};

const resolveVtableRecord = (
    context: ModuleContext,
    namespaceName: string,
    klass: GirClass,
): { namespaceName: string; typeStruct: string; record: GirRecord } | undefined => {
    const typeStruct = klass.glibTypeStruct;
    const resolved = typeStruct === undefined ? undefined : context.library.resolveType(namespaceName, typeStruct);

    if (typeStruct === undefined || resolved?.kind !== "record" || resolved.value.fields.length === 0) {
        return undefined;
    }

    return { namespaceName: resolved.namespace.name, typeStruct, record: resolved.value };
};

const attachVirtualMethods = (slots: VtableSlot[], klass: GirClass): VtableSlot[] => {
    const byKey: Map<string, GirVirtualMethod> = new Map(
        klass.vfuncs.map((vfunc) => [vfuncMemberName(vfunc.name), vfunc]),
    );

    return slots.map((slot) => ({ ...slot, vfunc: byKey.get(slot.key) }));
};

const buildVtable = (context: ModuleContext, namespaceName: string, klass: GirClass): Vtable | undefined => {
    const resolved = resolveVtableRecord(context, namespaceName, klass);

    if (resolved === undefined) {
        return undefined;
    }

    const { slots, vtableSize } = collectVtableSlots(context, resolved.namespaceName, resolved.record);

    if (slots.length === 0) {
        return undefined;
    }

    return {
        structName: pascalCase(resolved.typeStruct),
        kind: klass.isInterface ? "interface" : "class",
        vtableSize,
        slots: disambiguateSlots(
            context,
            namespaceName,
            klass,
            pairAsyncSlots(context, klass, attachVirtualMethods(slots, klass)),
        ),
    };
};

const slotCallable = (klass: GirClass, slot: VtableSlot): GirFunction =>
    klass.methods.find((method) => method.name === slot.vfunc?.invoker) ?? {
        ...callbackAsFunction(slot.callback),
        name: slot.field.name,
        parameters: slot.callback.parameters.slice(slot.hasInstanceArg ? 1 : 0),
    };

const lentBuffer = (context: ModuleContext, callback: GirCallback): GirParameter | undefined => {
    const { future } = context.library;

    if (!future.v3AsyncVfuncs || !callback.parameters.some((parameter) => isAsyncReadyCallback(context, parameter))) {
        return undefined;
    }

    return callback.parameters.find((parameter, index) => {
        const type = underlyingType(context.library, parameter.type);

        return (
            isCallerAllocatedOut(parameter) &&
            type?.kind === "carray" &&
            type.lengthParameterIndex === index + 1 &&
            isByteSequence(context.library, type)
        );
    });
};

const asyncPairFor = (context: ModuleContext, slot: VtableSlot, finish: VtableSlot): AsyncPair | undefined => {
    const { parameters } = slot.callback;
    const readyCallback = parameters.find((parameter) => isAsyncReadyCallback(context, parameter));

    return readyCallback === undefined
        ? undefined
        : {
              finish,
              readyCallback,
              cancellable: parameters.find((parameter) => isCancellable(context, parameter)),
              buffer: lentBuffer(context, slot.callback),
          };
};

const pairAsyncSlots = (context: ModuleContext, klass: GirClass, slots: VtableSlot[]): VtableSlot[] => {
    if (!context.library.future.v3AsyncVfuncs) {
        return slots;
    }

    const callables = slots.map((slot) => slotCallable(klass, slot));
    const finishes: Set<VtableSlot> = new Set();

    const paired = slots.map((slot, index) => {
        const callable = callables[index];
        const finishFn = callable && matchAsyncFinish(context.library, callable, callables);
        const finish = finishFn && slots[callables.indexOf(finishFn)];
        const pair = finish && asyncPairFor(context, slot, finish);

        if (pair === undefined) {
            return slot;
        }

        finishes.add(pair.finish);

        return { ...slot, pair, canCall: slot.canCall && pair.finish.canCall && pair.buffer === undefined };
    });

    return paired.filter(
        (slot, index) =>
            !finishes.has(slots[index] ?? slot) &&
            (slot.pair !== undefined || lentBuffer(context, slot.callback) === undefined),
    );
};

const collectVtable = (context: ModuleContext, namespaceName: string, klass: GirClass): Vtable | undefined => {
    const cached = VTABLE_CACHE.get(klass);

    if (cached !== undefined) {
        return cached;
    }

    const vtable = buildVtable(context, namespaceName, klass);

    if (vtable !== undefined) {
        VTABLE_CACHE.set(klass, vtable);
    }

    return vtable;
};

const shadowedSlotKey = (klass: GirClass, slot: VtableSlot): string =>
    `vfunc${sanitizeTypeIdentifier(klass.name)}${pascalCase(slot.field.name)}`;

const slotSignatureKey = (library: Library, slot: VtableSlot): string => {
    const parameters = slot.callback.parameters.slice(slot.hasInstanceArg ? 1 : 0);

    const parts = parameters.map(
        (parameter) => `${typeKey(library, parameter.type)}/${parameter.direction}/${String(parameter.nullable)}`,
    );

    const signature = `${parts.join(",")}->${typeKey(library, slot.callback.returnValue.type)}`;

    return slot.pair === undefined ? signature : `${signature}|${slotSignatureKey(library, slot.pair.finish)}`;
};

const isShadowingSlot = (library: Library, slot: VtableSlot, inherited: VtableSlot[]): boolean =>
    inherited.some(
        (other) =>
            other.key === slot.key &&
            slotIdentity(other) !== slotIdentity(slot) &&
            slotSignatureKey(library, other) !== slotSignatureKey(library, slot),
    );

const disambiguateSlots = (
    context: ModuleContext,
    namespaceName: string,
    klass: GirClass,
    slots: VtableSlot[],
): VtableSlot[] => {
    const inherited = ancestorSlots(context, namespaceName, klass);

    return slots.map((slot) =>
        isShadowingSlot(context.library, slot, inherited) ? { ...slot, key: shadowedSlotKey(klass, slot) } : slot,
    );
};

const ancestorSlots = (context: ModuleContext, namespaceName: string, klass: GirClass): VtableSlot[] => {
    const [, ...ancestors] = [...ancestorChain(context.library, klass, namespaceName)];

    return ancestors.flatMap((ancestor) => collectVtable(context, ancestor.namespaceName, ancestor.klass)?.slots ?? []);
};

const vfuncMemberNames = (context: ModuleContext, namespaceName: string, klass: GirClass): string[] =>
    collectVtable(context, namespaceName, klass)?.slots.map((slot) => slot.key) ?? [];

const unfillableSlots = (context: ModuleContext, namespaceName: string, klass: GirClass): UnfillableSlot[] => {
    const resolved = resolveVtableRecord(context, namespaceName, klass);

    if (resolved === undefined) {
        return [];
    }

    const { fields, isUnion, name: structName } = resolved.record;
    const required = REQUIRED_VTABLE_SLOTS.get(`${resolved.namespaceName}.${structName}`);

    if (required === undefined) {
        return [];
    }

    const slots = collectVtable(context, namespaceName, klass)?.slots ?? [];
    const members = new Map(slots.map(({ field, key }) => [field.name, key]));

    return computeRecordFieldSlots(context, fields, isUnion).slots.flatMap(({ field, slot }) => {
        const substitutes = required[field.name];

        if (substitutes === undefined || members.has(field.name)) {
            return [];
        }

        const keys = substitutes.map((name) => members.get(name)).filter((key) => key !== undefined);

        return [
            {
                name: field.name,
                byteOffset: slot.byteOffset,
                substitutes: keys.length === substitutes.length ? keys : [],
            },
        ];
    });
};

const renderUnfillableSlots = (context: ModuleContext, klass: GirClass): string | undefined => {
    const slots = unfillableSlots(context, context.namespace.name, klass);

    return slots.length === 0
        ? undefined
        : `[${slots
              .map(
                  ({ name, byteOffset, substitutes }) =>
                      `{ name: ${sourceStringLiteral(name)}, byteOffset: ${String(byteOffset)}, ` +
                      `substitutes: [${substitutes.map(sourceStringLiteral).join(", ")}] }`,
              )
              .join(", ")}]`;
};

const unfillableSlotNames = (context: ModuleContext, namespaceName: string, klass: GirClass): string[] =>
    unfillableSlots(context, namespaceName, klass)
        .filter(({ substitutes }) => substitutes.length === 0)
        .map(({ name }) => name);

const renderVfuncMetadata = (context: ModuleContext, klass: GirClass): string | undefined => {
    const vtable = collectVtable(context, context.namespace.name, klass);

    if (vtable === undefined) {
        return undefined;
    }

    const entries = vtable.slots.map((slot) => renderVtableSlotDescriptor(context, vtable, slot));

    return renderBraced(entries.join("\n"));
};

const slotIdentity = (slot: VtableSlot): string => `${slot.key}:${String(slot.byteOffset)}`;

const inheritedSlotIdentities = (context: ModuleContext, namespaceName: string, klass: GirClass): Set<string> =>
    new Set(ancestorSlots(context, namespaceName, klass).map(slotIdentity));

const addInterfaceSlotKeys = (
    context: ModuleContext,
    iface: ResolvedAncestor,
    keys: Set<string>,
    seen: Set<string>,
): void => {
    const identity = `${iface.namespaceName}.${iface.klass.name}`;

    if (seen.has(identity)) {
        return;
    }

    seen.add(identity);

    for (const key of vfuncMemberNames(context, iface.namespaceName, iface.klass)) {
        keys.add(key);
    }

    for (const ref of resolveInterfaces(context.library, iface.namespaceName, iface.klass.prerequisites)) {
        addInterfaceSlotKeys(context, ref, keys, seen);
    }
};

const implementedSlotKeys = (context: ModuleContext, namespaceName: string, klass: GirClass): Set<string> => {
    const keys: Set<string> = new Set();
    const seen: Set<string> = new Set();

    for (const ancestor of ancestorChain(context.library, klass, namespaceName)) {
        for (const ref of resolveInterfaces(context.library, ancestor.namespaceName, ancestor.klass.implements)) {
            addInterfaceSlotKeys(context, ref, keys, seen);
        }
    }

    return keys;
};

const protectedSlotKeys = (options: VfuncMembersOptions, slots: VtableSlot[]): Set<string> => {
    const { context, klass } = options;

    if (klass.isInterface) {
        return new Set();
    }

    const shared = implementedSlotKeys(context, context.namespace.name, klass);

    return new Set(slots.map((slot) => slot.key).filter((key) => !shared.has(key)));
};

const vfuncCallables = (context: ModuleContext, namespaceName: string, klass: GirClass): Map<string, VfuncCallable> => {
    const members: Map<string, VfuncCallable> = new Map();

    for (const slot of callableVfuncSlots(context, namespaceName, klass)) {
        const parameters = slot.callback.parameters.slice(slot.hasInstanceArg ? 1 : 0);

        members.set(slot.key, {
            callable: { ...callbackAsFunction(slot.callback), parameters },
            returnType: vfuncSlotSignature(context, slot).returnType,
            renderSignature: (target) => `${vfuncSlotSignature(target, slot).header};`,
        });
    }

    return members;
};

const addProtectedSlotKeys = (context: ModuleContext, ancestor: ResolvedAncestor, keys: Set<string>): void => {
    const shared = implementedSlotKeys(context, ancestor.namespaceName, ancestor.klass);

    for (const slot of callableVfuncSlots(context, ancestor.namespaceName, ancestor.klass)) {
        if (!shared.has(slot.key)) {
            keys.add(slot.key);
        }
    }
};

const protectedChainSlotKeys = (context: ModuleContext, klass: GirClass): Set<string> => {
    const keys: Set<string> = new Set();

    for (const ancestor of ancestorChain(context.library, klass, context.namespace.name)) {
        addProtectedSlotKeys(context, ancestor, keys);
    }

    return keys;
};

const callableVfuncSlots = (context: ModuleContext, namespaceName: string, klass: GirClass): VtableSlot[] => {
    const vtable = collectVtable(context, namespaceName, klass);

    if (vtable === undefined) {
        return [];
    }

    const inherited = inheritedSlotIdentities(context, namespaceName, klass);

    return vtable.slots.filter((slot) => isCallableSlot(slot) && !inherited.has(slotIdentity(slot)));
};

const vfuncSlotCallbacks = (context: ModuleContext, namespaceName: string, klass: GirClass): GirCallback[] =>
    callableVfuncSlots(context, namespaceName, klass).flatMap(({ callback, pair }) =>
        pair === undefined ? [callback] : [callback, pair.finish.callback],
    );

const vfuncMemberKey = (
    context: ModuleContext,
    namespaceName: string,
    klass: GirClass,
    name: string,
): string | undefined =>
    callableVfuncSlots(context, namespaceName, klass).find(
        ({ field, pair }) => field.name === name || pair?.finish.field.name === name,
    )?.key;

const hasCallableVfuncSlots = (context: ModuleContext, namespaceName: string, klass: GirClass): boolean =>
    callableVfuncSlots(context, namespaceName, klass).length > 0;

const slotDoc = (slot: VtableSlot): string => {
    const cDoc = slot.vfunc?.doc ?? slot.field.doc ?? slot.callback.doc;
    const doc = slot.pair === undefined || cDoc === undefined ? cDoc : promiseDoc(cDoc);

    return [doc, slot.note, slot.canCall ? undefined : UNCALLABLE_SLOT_NOTE].filter(Boolean).join("\n\n");
};

const slotDocParameters = (context: ModuleContext, slot: VtableSlot): GirParameter[] => {
    const plan = slotParamPlan(context, slot.callback);
    const parameters = slot.callback.parameters.slice(slot.hasInstanceArg ? 1 : 0);
    const vfuncParameters = slot.vfunc?.parameters ?? [];
    const folded = foldedLengthParameters(context.library, slot.callback);

    return parameters
        .map((parameter, index) => ({ parameter, index }))
        .filter(
            ({ parameter, index }) =>
                plan.argIndexMap.has(index + (slot.hasInstanceArg ? 1 : 0)) &&
                !folded.has(parameter) &&
                parameter !== plan.userData &&
                !isLeftOut(slot, parameter),
        )
        .map(({ parameter, index }) =>
            parameter === slot.pair?.cancellable
                ? { ...signalParameter(parameter), doc: SIGNAL_DOC }
                : { ...parameter, doc: vfuncParameters[index]?.doc ?? parameter.doc },
        );
};

const isLeftOut = ({ pair }: VtableSlot, parameter: GirParameter): boolean =>
    pair !== undefined && (parameter === pair.readyCallback || parameter === pair.buffer);

const signalParameter = (cancellable: GirParameter): GirParameter => ({ ...cancellable, name: "signal" });

const slotIdentifiers = (slot: VtableSlot, parameters: GirParameter[]): Map<string, string> =>
    renamesWithInstance(parameters, slot.hasInstanceArg ? slot.callback.parameters[0] : undefined);

const slotReturnsDoc = (context: ModuleContext, slot: VtableSlot, isSuccessPrimary = false): string | undefined => {
    const { callback, vfunc } = slot;
    const returnValue = { ...callback.returnValue, doc: vfunc?.returnValue.doc ?? callback.returnValue.doc };

    return handlerReturnsDoc({
        library: context.library,
        signal: { ...callback, returnValue, parameters: slotDocParameters(context, slot) },
        shouldIncludeCallerAllocated: true,
        isSuccessPrimary,
    });
};

const asyncResultDoc = (context: ModuleContext, { buffer, finish }: AsyncPair): string | undefined =>
    buffer === undefined
        ? slotReturnsDoc(context, finish, isSuccessResult(context, finish))
        : "the bytes that were read, or none at the end of the stream";

const slotDocSpec = (context: ModuleContext, slot: VtableSlot): JsDocSpec => {
    const parameters = slotDocParameters(context, slot);
    const source = slot.vfunc ?? slot.callback;

    return {
        ...handlerSpec(context.docLinks, source, parameters, slotIdentifiers(slot, parameters)),
        returns: slot.pair === undefined ? slotReturnsDoc(context, slot) : asyncResultDoc(context, slot.pair),
        throws: slot.pair === undefined && slot.callback.throws ? THROWS_TEXT : undefined,
    };
};

const vfuncEntryNote = (slot: VtableSlot): string | undefined => {
    if (slot.isRequired) {
        return REQUIRED_SLOT_NOTE;
    }

    return slot.pair === undefined ? undefined : ASYNC_SLOT_NOTE;
};

const vfuncEntries = (context: ModuleContext, namespaceName: string, klass: GirClass): VfuncEntry[] =>
    callableVfuncSlots(context, namespaceName, klass).map((slot) => ({
        name: slot.key,
        signature: vfuncSlotSignature(context, slot).header,
        doc: slotDoc(slot),
        note: vfuncEntryNote(slot),
        tags: slotDocSpec(context, slot),
    }));

const abstractVfuncSlots = (context: ModuleContext, namespaceName: string, klass: GirClass): VtableSlot[] =>
    context.library.future.v3RequiredVfuncs
        ? callableVfuncSlots(context, namespaceName, klass).filter((slot) => slot.isRequired)
        : [];

const renderImplementedVfuncMembers = (context: ModuleContext, klass: GirClass): string[] => {
    const [, parent] = ancestorChain(context.library, klass, context.namespace.name);

    if (parent === undefined) {
        return [];
    }

    return abstractVfuncSlots(context, parent.namespaceName, parent.klass).map((slot) =>
        renderVfuncMember({
            context,
            ownerRef: context.qualify(parent.namespaceName, sanitizeTypeIdentifier(parent.klass.name)),
            slot: { ...slot, isRequired: false },
            mode: "implementation",
            isProtected: true,
            isAbstract: false,
        }),
    );
};

const renderVfuncMembers = (options: VfuncMembersOptions): string[] => {
    const { context, klass, mode } = options;
    const ownerRef = sanitizeTypeIdentifier(klass.name);
    const slots = callableVfuncSlots(context, context.namespace.name, klass);
    const protectedKeys = protectedSlotKeys(options, slots);
    const abstractSlots = new Set(abstractVfuncSlots(context, context.namespace.name, klass));

    const members = slots.map((slot) =>
        renderVfuncMember({
            context,
            ownerRef,
            slot,
            mode,
            isProtected: protectedKeys.has(slot.key),
            isAbstract: abstractSlots.has(slot),
        }),
    );

    return [...members, ...renderImplementedVfuncMembers(context, klass)];
};

const isCallableSlot = (slot: VtableSlot): boolean => !UNCALLABLE_SLOT_KEYS.has(slot.key);

const slotInputParameters = (context: ModuleContext, slot: VtableSlot): GirParameter[] => {
    const { parameters, userData } = slotParamPlan(context, slot.callback);
    const folded = foldedLengthParameters(context.library, slot.callback);

    return handlerParameters(
        parameters.slice(slot.hasInstanceArg ? 1 : 0),
        (parameter) => parameter === userData || folded.has(parameter),
    );
};

const vfuncInputParameters = (context: ModuleContext, slot: VtableSlot): GirParameter[] =>
    slotInputParameters(context, slot)
        .filter((parameter) => !isLeftOut(slot, parameter))
        .map((parameter) => (parameter === slot.pair?.cancellable ? signalParameter(parameter) : parameter));

const vfuncSlotSignature = (context: ModuleContext, slot: VtableSlot, isOptional = false): VfuncSignature => {
    const { pair } = slot;

    const renderType = (parameter: GirParameter): string =>
        pair !== undefined && isCancellable(context, parameter)
            ? "AbortSignal"
            : renderReceivedTsType(context, parameter.type, {
                  isNullable: parameter.nullable,
                  isReadonly: isReadonlyArgument(context, parameter, slotBorrower(pair).borrower),
              });

    const signature = vfuncInputParameters(context, slot)
        .map((parameter, index) => `${parameterIdentifier(parameter, index)}: ${renderType(parameter)}`)
        .join(", ");

    const returnType =
        pair === undefined
            ? slotResultType(context, slot)
            : `${globalTypeRef(context.namespace, "Promise")}<${asyncResultType(context, pair)}>`;

    return { header: `${slot.key}${isOptional ? "?" : ""}(${signature}): ${returnType}`, returnType };
};

const isSuccessResult = (context: ModuleContext, { callback }: VtableSlot): boolean =>
    callback.throws && primitiveCategoryFor(context.library, callback.returnValue.type) === "boolean";

const asyncResultType = (context: ModuleContext, { buffer, finish }: AsyncPair): string =>
    buffer === undefined ? slotResultType(context, finish, isSuccessResult(context, finish)) : "Uint8Array";

const slotResultType = (context: ModuleContext, slot: VtableSlot, isSuccessPrimary = false): string => {
    const parameters = slotParamPlan(context, slot.callback).parameters.slice(slot.hasInstanceArg ? 1 : 0);
    const folded = foldedLengthParameters(context.library, slot.callback);

    return renderHandlerResultType({
        library: context.library,
        signal: { ...slot.callback, parameters },
        renderType: (ref, isNullable, transfer) =>
            renderParameterTsType(context, ref, {
                isNullable,
                isValueWidened: false,
                isClosureWidened: true,
                canAcceptReadonlyArrays: false,
                canAcceptTypedArrayViews: transfer === "none",
            }),
        shouldIncludeCallerAllocated: true,
        isOptOut: false,
        shouldExcludeOut: (parameter) => folded.has(parameter),
        isSuccessPrimary,
    });
};

const renderVfuncMember = (options: VfuncMemberOptions): string => {
    const { context, ownerRef, slot, mode, isProtected, isAbstract } = options;
    const { header, returnType } = vfuncSlotSignature(context, slot, mode === "requirement");
    const declaration = `${isProtected ? "protected " : ""}${isAbstract ? "abstract " : ""}${header}`;
    const doc = renderJsDoc(slotDoc(slot), vfuncMemberNote(options), slotDocSpec(context, slot));

    if (mode !== "implementation" || isAbstract) {
        return `${doc}${declaration};`;
    }

    const inputs = vfuncInputParameters(context, slot).map(parameterIdentifier);
    const callVfunc = context.addRuntimeInternalImport("callVfunc");
    const call = `${callVfunc}(${ownerRef}, ${sourceStringLiteral(slot.key)}, this, [${inputs.join(", ")}])`;
    const body = returnType === "void" ? `${call};` : `return ${call} as ${returnType};`;

    return `${doc}${renderBlock(declaration, body)}`;
};

const isEligibleVtableParam = (context: ModuleContext, param: GirParameter): boolean => {
    if (param.isVarargs || isCallerAllocatedContainer(context.library, param)) {
        return false;
    }

    return !isInlineCallbackRef(context.library, param.type);
};

const isVtableSlotEligible = (context: ModuleContext, callback: GirCallback): boolean => {
    if (
        !callback.introspectable ||
        hasUnsupportedHashTableSlot(context.library, callback.returnValue.type) ||
        hasTransferredNumericHashTable(
            context.library,
            callback.returnValue.type,
            callback.returnValue.transferOwnership,
        ) ||
        hasScalarPointer(context.library, callback.returnValue.type, callback.returnValue.cType) ||
        hasUnknownLengthArray(context.library, callback.returnValue.type) ||
        hasInstancelessClass(context.library, callback.returnValue.type) ||
        hasPrimitivePointer(context.library, callback.returnValue.type) ||
        hasCallbackType(context.library, callback.returnValue.type) ||
        hasUnsupportedInlineRecordArray(context, callback.returnValue.type, callback.returnValue.transferOwnership, {
            direction: "to-native",
            isRetained: true,
        })
    ) {
        return false;
    }

    const plan = slotParamPlan(context, callback);
    const buffer = lentBuffer(context, callback);

    return plan.parameters.every(
        (parameter) =>
            parameter === buffer ||
            parameter === plan.userData ||
            (isEligibleVtableParam(context, parameter) &&
                !hasUnsupportedCallbackInlineRecordArray(context, parameter) &&
                !hasUnsupportedHashTableSlot(context.library, parameter.type) &&
                !hasTransferredNumericHashTable(context.library, parameter.type, parameter.transferOwnership) &&
                !hasInoutHandleIndirectionMismatch(context.library, parameter) &&
                !hasUnsupportedScalarParameter(context.library, parameter) &&
                !hasUnsupportedInputIndirection(context.library, parameter) &&
                !hasUnsupportedOpaquePointer(context.library, parameter.type, parameter.transferOwnership) &&
                !hasUnknownLengthArray(context.library, parameter.type) &&
                !hasInstancelessClass(context.library, parameter.type) &&
                (!hasCallbackType(context.library, parameter.type) || plan.decoded.has(parameter))),
    );
};

const requiredArgIndices = (context: ModuleContext, slot: VtableSlot, parameters: GirParameter[]): number[] =>
    parameters.flatMap((parameter, index) =>
        (index > 0 || !slot.hasInstanceArg) && isRequiredParameter(context, parameter) ? [index] : [],
    );

const renderAsyncPair = (context: ModuleContext, vtable: Vtable, slot: VtableSlot, pair: AsyncPair): string => {
    const inputs = slotInputParameters(context, slot);

    const positions = [
        ["callbackIndex", pair.readyCallback],
        ["cancellableIndex", pair.cancellable],
        ["bufferIndex", pair.buffer],
    ] as const;

    return renderBraced(
        [
            ...positions.flatMap(([name, parameter]) =>
                parameter === undefined ? [] : [`${name}: ${String(inputs.indexOf(parameter))},`],
            ),
            `finish: ${renderBraced(slotDescriptorLines(context, vtable, pair.finish).join("\n"))},`,
        ].join("\n"),
    );
};

const renderVtableSlotDescriptor = (context: ModuleContext, vtable: Vtable, slot: VtableSlot): string =>
    `${slot.key}: ${renderBraced(slotDescriptorLines(context, vtable, slot).join("\n"))},`;

const failsWithZero = (type: GirType | undefined, isNullable: boolean): boolean => {
    switch (type?.kind) {
        case "primitive":
            return type.category === "boolean" || (type.category === "string" && !isNullable);
        case "carray":
            return type.isZeroTerminated && !isNullable;
        case "class":
        case "interface":
        case "record":
            return !isNullable;
        default:
            return false;
    }
};

const failureReturn = (context: ModuleContext, { callback, canAnswerNegatively }: VtableSlot): string | undefined => {
    const type = underlyingType(context.library, callback.returnValue.type);

    if (canAnswerNegatively || (type?.kind === "enum" && type.value.kind === "bitfield")) {
        return undefined;
    }

    return failsWithZero(type, callback.returnValue.nullable) ? "0" : callbackErrorReturn(context, callback);
};

const slotErrorLines = (context: ModuleContext, slot: VtableSlot): string[] => {
    if (!slot.callback.throws) {
        return [];
    }

    const failure = failureReturn(context, slot);

    return [
        "canThrow: true,",
        ...errorReturnOption(context, slot.callback).map((option) => `${option},`),
        ...(failure === undefined ? [] : [`failureReturn: ${failure},`]),
    ];
};

const slotDescriptorLines = (context: ModuleContext, vtable: Vtable, slot: VtableSlot): string[] => {
    const { field, callback, byteOffset, pair } = slot;
    const plan = slotParamPlan(context, callback);

    const argDescriptors = plan.parameters
        .map((param) => renderSlotParamDescriptor(context, param, plan, pair))
        .join(", ");

    const returnDescriptor = renderDescriptor(
        context,
        callback.returnValue.type,
        callback.returnValue.transferOwnership,
        { isReceived: true, isConst: isConstRecordPosition(context, callback.returnValue) },
    );

    const lines = [
        `className: ${sourceStringLiteral(vtable.structName)},`,
        `vfuncName: ${sourceStringLiteral(field.name)},`,
        `byteOffset: ${String(byteOffset)},`,
    ];

    if (vtable.kind === "interface") {
        lines.push(`vtableSize: ${String(vtable.vtableSize)},`);
    }

    lines.push(`argDescriptors: [${argDescriptors}],`, `returnDescriptor: ${returnDescriptor},`);
    const requiredArgs = requiredArgIndices(context, slot, plan.parameters);

    if (requiredArgs.length > 0) {
        lines.push(`requiredArgs: [${requiredArgs.join(", ")}],`);
    }

    if (plan.userData !== undefined) {
        lines.push(`hiddenArgs: [${String(plan.parameters.indexOf(plan.userData))}],`);
    }

    if (!slot.hasInstanceArg) {
        lines.push("hasInstanceArg: false,");
    }

    if (!slot.canCall) {
        lines.push("canCall: false,");
    }

    lines.push(...slotErrorLines(context, slot));

    if (isVfuncReturnRequired(namespaceDirectory(context.namespace), vtable.structName, field.name)) {
        lines.push("isReturnRequired: true,");
    }

    if (pair !== undefined) {
        lines.push(`async: ${renderAsyncPair(context, vtable, slot, pair)},`);
    }

    return lines;
};

export {
    hasCallableVfuncSlots,
    protectedChainSlotKeys,
    renderUnfillableSlots,
    renderVfuncMembers,
    unfillableSlotNames,
    vfuncCallables,
    renderVfuncMetadata,
    vfuncEntries,
    vfuncMemberKey,
    vfuncMemberNames,
    vfuncSlotCallbacks,
    type VfuncCallable,
    type VfuncMemberMode,
};
