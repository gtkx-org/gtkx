import { useLatestRef } from "@gtkx/react/internal";
import { useCallback, useEffect, useRef } from "react";
import type { StackNavigationEventMap, StackNavigationHelpers, StackTransitionData } from "./types.js";

type TransitionEvent = { type: keyof StackNavigationEventMap; data: StackTransitionData; target: string };

type TransitionEvents = {
    emit: (event: TransitionEvent) => void;
    holdUntilEffects: () => void;
};

const useTransitionEvents = (navigation: StackNavigationHelpers): TransitionEvents => {
    const navigationRef = useLatestRef(navigation);
    const heldRef = useRef<TransitionEvent[] | null>(null);

    const holdUntilEffects = useCallback(() => {
        heldRef.current ??= [];
    }, []);

    const emit = useCallback(
        (event: TransitionEvent) => {
            if (heldRef.current === null) {
                navigationRef.current.emit(event);
            } else {
                heldRef.current.push(event);
            }
        },
        [navigationRef],
    );

    useEffect(() => {
        const held = heldRef.current ?? [];
        heldRef.current = null;

        for (const event of held) {
            emit(event);
        }
    });

    return { emit, holdUntilEffects };
};

export { type TransitionEvent, useTransitionEvents };
