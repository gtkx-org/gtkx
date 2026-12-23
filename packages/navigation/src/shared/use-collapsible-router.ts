import { useEffect, useState } from "react";

const createFlag = (isInitial: boolean) => {
    let isCurrent = isInitial;

    return {
        read: () => isCurrent,
        update: (isNext: boolean) => {
            isCurrent = isNext;
        },
    };
};

/** Returns the router factory `create` makes once, whose routers read whether the panes are collapsed as they act. */
const useCollapsibleRouter = <RouterFactory>(
    create: (isCollapsed: () => boolean) => RouterFactory,
    isCollapsed: boolean,
): RouterFactory => {
    const [flag] = useState(() => createFlag(isCollapsed));
    const [createRouter] = useState(() => create(flag.read));

    useEffect(() => {
        flag.update(isCollapsed);
    }, [flag, isCollapsed]);

    return createRouter;
};

export { useCollapsibleRouter };
