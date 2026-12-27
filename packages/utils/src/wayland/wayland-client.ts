import { connect, type Socket } from "node:net";

type WireGlobal = { name: number; version: number };
type PendingCallback = { resolve: () => void; reject: (error: Error) => void };

/** Receives an event the compositor sends to an object: its opcode, and the encoded arguments. */
type WaylandListener = (opcode: number, args: Buffer) => void;

type WireState = {
    socket: Socket;
    globals: Map<string, WireGlobal>;
    pending: Map<number, PendingCallback>;
    listeners: Map<number, WaylandListener>;
    inbox: Buffer;
    nextId: number;
};

/** An argument of a Wayland request: an integer, an object ID, or a string. */
type WaylandArgument = number | string;

/** A connection to a Wayland compositor through which a client sends requests to the objects it binds or creates. */
type WaylandClient = {
    /** Binds the compositor's global for the interface at the version, or at the compositor's version when lower. */
    bind: (interfaceName: string, version: number) => number;
    /** Allocates the ID of an object that a request creates. */
    newId: () => number;
    /**
     * Sends a request to an object. Requests made in the same turn reach the compositor together, so that it passes an
     * input event on with the `frame` that completes it.
     */
    request: (objectId: number, opcode: number, args: WaylandArgument[]) => void;
    /** Calls the listener with each event the compositor sends to an object from now on. */
    listen: (objectId: number, listener: WaylandListener) => void;
    /** Resolves once the compositor has handled every request sent before it. */
    roundtrip: () => Promise<void>;
    /** Closes the connection, which destroys every object the client created. */
    close: () => void;
};

const DISPLAY_ID = 1;
const REGISTRY_ID = 2;
const FIRST_CLIENT_ID = 3;
const HEADER_SIZE = 8;
const WORD_SIZE = 4;
const OPCODE_MASK = 0xff_ff;
const DISPLAY_ERROR = 0;
const DISPLAY_ERROR_MESSAGE_OFFSET = 8;
const DISPLAY_SYNC = 0;
const DISPLAY_GET_REGISTRY = 1;
const REGISTRY_GLOBAL = 0;
const REGISTRY_BIND = 0;

const align4 = (size: number): number => (size + 3) & ~3;

const encodeString = (value: string): Buffer => {
    const bytes = Buffer.from(`${value}\0`, "utf8");
    const encoded = Buffer.alloc(WORD_SIZE + align4(bytes.length));
    encoded.writeUInt32LE(bytes.length, 0);
    bytes.copy(encoded, WORD_SIZE);

    return encoded;
};

const encodeArgument = (argument: WaylandArgument): Buffer => {
    if (typeof argument === "string") {
        return encodeString(argument);
    }

    const encoded = Buffer.alloc(WORD_SIZE);
    encoded.writeUInt32LE(argument, 0);

    return encoded;
};

const sendRequest = (state: WireState, objectId: number, opcode: number, args: WaylandArgument[]): void => {
    const body = Buffer.concat(args.map(encodeArgument));
    const header = Buffer.alloc(HEADER_SIZE);
    header.writeUInt32LE(objectId, 0);
    header.writeUInt32LE(((body.length + HEADER_SIZE) << 16) | opcode, WORD_SIZE);
    state.socket.cork();
    state.socket.write(Buffer.concat([header, body]));
    process.nextTick(() => {
        state.socket.uncork();
    });
};

/** Reads the string argument of an event that starts at the offset. */
const readWaylandString = (body: Buffer, offset: number): string => {
    const length = body.readUInt32LE(offset);

    return body.subarray(offset + WORD_SIZE, offset + WORD_SIZE + length - 1).toString("utf8");
};

const allocateId = (state: WireState): number => {
    const id = state.nextId;
    state.nextId += 1;

    return id;
};

const storeGlobal = (state: WireState, body: Buffer): void => {
    const name = body.readUInt32LE(0);
    const interfaceName = readWaylandString(body, WORD_SIZE);
    const versionOffset = WORD_SIZE + WORD_SIZE + align4(interfaceName.length + 1);
    state.globals.set(interfaceName, { name, version: body.readUInt32LE(versionOffset) });
};

const rejectPending = (state: WireState, error: Error): void => {
    for (const callback of state.pending.values()) {
        callback.reject(error);
    }

    state.pending.clear();
};

const settlePending = (state: WireState, objectId: number): void => {
    const callback = state.pending.get(objectId);

    if (callback === undefined) {
        return;
    }

    state.pending.delete(objectId);
    callback.resolve();
};

const handleEvent = (state: WireState, objectId: number, opcode: number, body: Buffer): void => {
    if (objectId === DISPLAY_ID && opcode === DISPLAY_ERROR) {
        rejectPending(
            state,
            new Error(`The compositor rejected a request: ${readWaylandString(body, DISPLAY_ERROR_MESSAGE_OFFSET)}`),
        );

        return;
    }

    if (objectId === REGISTRY_ID && opcode === REGISTRY_GLOBAL) {
        storeGlobal(state, body);

        return;
    }

    state.listeners.get(objectId)?.(opcode, body);
    settlePending(state, objectId);
};

const consumeMessages = (state: WireState): void => {
    while (state.inbox.length >= HEADER_SIZE) {
        const objectId = state.inbox.readUInt32LE(0);
        const word = state.inbox.readUInt32LE(WORD_SIZE);
        const size = word >>> 16;

        if (size < HEADER_SIZE || state.inbox.length < size) {
            return;
        }

        handleEvent(state, objectId, word & OPCODE_MASK, state.inbox.subarray(HEADER_SIZE, size));
        state.inbox = state.inbox.subarray(size);
    }
};

const receive = (state: WireState, chunk: Buffer): void => {
    state.inbox = Buffer.concat([state.inbox, chunk]);
    consumeMessages(state);
};

const noop = (): void => undefined;

const attachHandlers = (state: WireState, onOpen: () => void, onClose: () => void): void => {
    state.socket.on("data", (chunk: Buffer) => {
        receive(state, chunk);
    });

    state.socket.on("error", noop);
    state.socket.on("close", onClose);
    state.socket.once("connect", onOpen);
};

const openConnection = (socketPath: string, closedReason: () => Promise<Error>): Promise<WireState> =>
    new Promise((resolve, reject) => {
        const socket = connect(socketPath);

        const state: WireState = {
            socket,
            globals: new Map(),
            pending: new Map(),
            listeners: new Map(),
            inbox: Buffer.alloc(0),
            nextId: FIRST_CLIENT_ID,
        };

        attachHandlers(
            state,
            () => {
                resolve(state);
            },
            () => {
                void closedReason().then((error) => {
                    reject(error);
                    rejectPending(state, error);
                });
            },
        );
    });

const roundtrip = (state: WireState): Promise<void> =>
    new Promise((resolve, reject) => {
        const callbackId = allocateId(state);
        state.pending.set(callbackId, { resolve, reject });
        sendRequest(state, DISPLAY_ID, DISPLAY_SYNC, [callbackId]);
    });

const bindGlobal = (state: WireState, interfaceName: string, version: number): number => {
    const entry = state.globals.get(interfaceName);

    if (entry === undefined) {
        throw new Error(`The compositor does not implement ${interfaceName}`);
    }

    const id = allocateId(state);
    sendRequest(state, REGISTRY_ID, REGISTRY_BIND, [entry.name, interfaceName, Math.min(version, entry.version), id]);

    return id;
};

/**
 * Connects to the Wayland compositor listening on the socket and reads the globals it offers. The connection does not
 * keep the process alive. When it closes, pending round trips reject with the error `closedReason` resolves to.
 */
const connectWayland = async (socketPath: string, closedReason: () => Promise<Error>): Promise<WaylandClient> => {
    const state = await openConnection(socketPath, closedReason);
    sendRequest(state, DISPLAY_ID, DISPLAY_GET_REGISTRY, [REGISTRY_ID]);
    await roundtrip(state);
    state.socket.unref();

    return {
        bind: (interfaceName, version) => bindGlobal(state, interfaceName, version),
        newId: () => allocateId(state),
        request: (objectId, opcode, args) => {
            sendRequest(state, objectId, opcode, args);
        },
        listen: (objectId, listener) => {
            state.listeners.set(objectId, listener);
        },
        roundtrip: () => roundtrip(state),
        close: () => {
            state.socket.destroy();
        },
    };
};

export { connectWayland, readWaylandString, type WaylandClient };
