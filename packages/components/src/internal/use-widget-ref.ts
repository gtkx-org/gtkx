import type { Ref, RefObject } from "react";
import { useMergedRef } from "@gtkx/react/internal";
import { useRef, useState } from "react";

const useWidgetRef = <T>(
    external: Ref<T | null> | null | undefined,
): [T | null, Ref<T | null>, RefObject<T | null>] => {
    const [widget, setWidget] = useState<T | null>(null);
    const current = useRef<T | null>(null);

    return [widget, useMergedRef<T | null>(external, useMergedRef<T | null>(setWidget, current)), current];
};

export { useWidgetRef };
