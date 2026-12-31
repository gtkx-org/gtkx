import { useEffect, useEffectEvent, useInsertionEffect, useLayoutEffect, useRef } from "react";

type Disconnect = () => void;
type Handler<Args extends unknown[]> = (...args: Args) => unknown;

const ignore = (): void => undefined;

function useConnection<Args extends unknown[]>(
    connect: (emit: Handler<Args>) => Disconnect | undefined,
    handler: Handler<Args> = ignore,
): void {
    const emit = useEffectEvent(handler);
    const disconnectRef = useRef<Disconnect | undefined>(undefined);

    useInsertionEffect(
        () => () => {
            disconnectRef.current?.();
            disconnectRef.current = undefined;
        },
        [connect],
    );

    useLayoutEffect(() => {
        disconnectRef.current ??= connect((...args) => emit(...args));
    }, [connect]);

    useEffect(() => {
        const disconnect = disconnectRef.current;

        return () => {
            if (disconnectRef.current === disconnect) {
                disconnect?.();
                disconnectRef.current = undefined;
            }
        };
    }, [connect]);
}

export { useConnection };
