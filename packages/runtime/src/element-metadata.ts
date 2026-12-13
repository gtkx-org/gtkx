/**
 * A property an element can set: its GObject name, its `GParamFlags` access bits, and whether it never holds null,
 * because its setter refuses null or its class fills it with an object of its own.
 */
type ElementPropertyEntry = [name: string, flags: number, isNeverNull?: true];

const registeredElementSignals: Record<string, Record<string, string>> = {};
const registeredElementProperties: Record<string, Record<string, ElementPropertyEntry>> = {};
const state = { version: 0 };

const registerElementMetadata = (
    name: string,
    ownSignals: Record<string, string>,
    ownProperties: Record<string, ElementPropertyEntry>,
): void => {
    registeredElementSignals[name] = ownSignals;
    registeredElementProperties[name] = ownProperties;
    state.version += 1;
};

const elementMetadataVersion = (): number => state.version;

export {
    type ElementPropertyEntry,
    registerElementMetadata,
    elementMetadataVersion,
    registeredElementProperties,
    registeredElementSignals,
};
