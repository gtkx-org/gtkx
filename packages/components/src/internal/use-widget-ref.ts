import type { Ref, RefObject } from "react";
import { useMergedRef } from "@gtkx/react/internal";
import { useRef, useState } from "react";

/**
 * Tracks a component's widget as state, for rendering, and as a ref object that is current in the layout effects of
 * the commit that mounts it.
 */
const useWidgetRef = <T>(
    external: Ref<T | null> | null | undefined,
): [T | null, Ref<T | null>, RefObject<T | null>] => {
    const [widget, setWidget] = useState<T | null>(null);
    const current = useRef<T | null>(null);

    return [widget, useMergedRef<T | null>(external, useMergedRef<T | null>(setWidget, current)), current];
};

export { useWidgetRef };
