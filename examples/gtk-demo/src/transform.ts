import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";

const at = (x: number, y: number, transform?: Gsk.Transform): Gsk.Transform =>
    Gsk.Transform.new()
        .translate(new Graphene.Point({ x, y }))
        .transform(transform ?? null);

export { at };
