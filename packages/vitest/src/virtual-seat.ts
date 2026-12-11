import { connectWayland, type WaylandClient } from "@gtkx/utils";

const CREATE_DEVICE = 0;
const SEAT_INTERFACE = "wl_seat";
const KEYBOARD_MANAGER_INTERFACE = "zwp_virtual_keyboard_manager_v1";
const POINTER_MANAGER_INTERFACE = "zwlr_virtual_pointer_manager_v1";

const createDevices = (client: WaylandClient): void => {
    const seat = client.bind(SEAT_INTERFACE, 1);
    const keyboardManager = client.bind(KEYBOARD_MANAGER_INTERFACE, 1);
    const pointerManager = client.bind(POINTER_MANAGER_INTERFACE, 1);
    client.request(keyboardManager, CREATE_DEVICE, [seat, client.newId()]);
    client.request(pointerManager, CREATE_DEVICE, [seat, client.newId()]);
};

const startVirtualSeat = async (socketPath: string, closedReason: () => Promise<Error>): Promise<() => void> => {
    const client = await connectWayland(socketPath, closedReason);
    createDevices(client);
    await client.roundtrip();

    return client.close;
};

export { startVirtualSeat };
