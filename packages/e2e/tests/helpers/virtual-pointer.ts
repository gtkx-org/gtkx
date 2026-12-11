import { once } from "node:events";
import { connect } from "node:net";
import { join } from "node:path";
import { outputSize } from "./pointer.js";

type Global = { name: number; version: number };

/** A mouse that a test adds to the headless compositor, which delivers its motion and buttons as a real mouse's. */
type VirtualPointer = {
    /** Moves the pointer to an offset from the centre of the compositor's output, where test windows float. */
    move: (dx: number, dy: number) => void;
    /** Presses or releases the primary button. */
    setButton: (isPressed: boolean) => void;
    /** Removes the mouse from the compositor. */
    close: () => void;
};

const DISPLAY_ID = 1;
const REGISTRY_ID = 2;
const SYNC_CALLBACK_ID = 3;
const BTN_LEFT = 0x110;

const encodeArg = (arg: number | string): Buffer => {
    if (typeof arg === "number") {
        const word = Buffer.alloc(4);
        word.writeUInt32LE(arg >>> 0);

        return word;
    }

    const text = Buffer.from(`${arg}\0`);
    const padded = Buffer.alloc(4 + Math.ceil(text.length / 4) * 4);
    padded.writeUInt32LE(text.length);
    text.copy(padded, 4);

    return padded;
};

/**
 * Connects to the headless compositor as a Wayland client and adds a mouse through `zwlr_virtual_pointer_v1`. Unlike
 * `swaymsg seat cursor`, which moves no pointer while a button is held, its motion reaches the window during a drag.
 */
const openVirtualPointer = async (): Promise<VirtualPointer> => {
    const { width, height } = outputSize();
    const socket = connect(join(process.env.XDG_RUNTIME_DIR ?? "", process.env.WAYLAND_DISPLAY ?? ""));
    await once(socket, "connect");
    const globals = new Map<string, Global>();
    let inbox = Buffer.alloc(0);
    let nextId = SYNC_CALLBACK_ID + 1;
    const synced = Promise.withResolvers<void>();

    socket.on("data", (chunk: Buffer) => {
        inbox = Buffer.concat([inbox, chunk]);

        while (inbox.length >= 8 && inbox.length >= inbox.readUInt32LE(4) >>> 16) {
            const size = inbox.readUInt32LE(4) >>> 16;
            const objectId = inbox.readUInt32LE(0);
            const body = inbox.subarray(8, size);

            if (objectId === REGISTRY_ID) {
                const length = body.readUInt32LE(4);
                const name = body.subarray(8, 8 + length - 1).toString();
                globals.set(name, {
                    name: body.readUInt32LE(0),
                    version: body.readUInt32LE(8 + Math.ceil(length / 4) * 4),
                });
            } else if (objectId === SYNC_CALLBACK_ID) {
                synced.resolve();
            }

            inbox = inbox.subarray(size);
        }
    });

    const send = (objectId: number, opcode: number, args: (number | string)[]): void => {
        const body = Buffer.concat(args.map(encodeArg));
        const header = Buffer.alloc(8);
        header.writeUInt32LE(objectId);
        header.writeUInt32LE(((body.length + 8) << 16) | opcode, 4);
        socket.write(Buffer.concat([header, body]));
    };

    const bind = (name: string): number => {
        const global = globals.get(name);

        if (global === undefined) {
            throw new Error(`The headless compositor has no ${name}`);
        }

        const id = nextId++;
        send(REGISTRY_ID, 0, [global.name, name, 1, id]);

        return id;
    };

    send(DISPLAY_ID, 1, [REGISTRY_ID]);
    send(DISPLAY_ID, 0, [SYNC_CALLBACK_ID]);
    await synced.promise;
    const seat = bind("wl_seat");
    const manager = bind("zwlr_virtual_pointer_manager_v1");
    const pointer = nextId++;
    send(manager, 0, [seat, pointer]);
    let time = 0;

    return {
        move: (dx, dy) => {
            send(pointer, 1, [++time, Math.round(width / 2 + dx), Math.round(height / 2 + dy), width, height]);
            send(pointer, 4, []);
        },
        setButton: (isPressed) => {
            send(pointer, 2, [++time, BTN_LEFT, isPressed ? 1 : 0]);
            send(pointer, 4, []);
        },
        close: () => {
            send(pointer, 8, []);
            socket.end();
        },
    };
};

export { openVirtualPointer };
