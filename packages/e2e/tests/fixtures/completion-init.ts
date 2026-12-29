import type * as GtkSource from "@gtkx/gi/gtksource";
import { defineBehavior } from "@gtkx/react/config";

const initialPageSizes: number[] = [];

const recordPageSize = defineBehavior<GtkSource.Completion>({
    init: (completion) => {
        initialPageSizes.push(completion.getPageSize());
    },
});

export { initialPageSizes, recordPageSize };
