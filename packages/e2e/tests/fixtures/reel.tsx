import { ParamFlags, paramSpecInt } from "@gtkx/gi/gobject";
import * as Gtk from "@gtkx/gi/gtk";
import type { GtkBoxProps, GtkWidgetProps } from "@gtkx/jsx/gtk";
import { createElementComponent } from "@gtkx/react";
import { defineBehavior } from "@gtkx/react/config";
import { registerClass } from "@gtkx/runtime";

class ShotBase extends Gtk.Widget {
    declare start: number;
}

const Shot = registerClass(ShotBase, {
    typeName: "GtkxE2eShot",
    properties: { start: paramSpecInt("start", null, null, 0, 1000, 0, ParamFlags.READWRITE) },
});
type Shot = InstanceType<typeof Shot>;

class ReelBase extends Gtk.Box {
    applied: number[][] = [];

    apply(): void {
        const starts: number[] = [];

        for (let child = this.getFirstChild(); child !== null; child = child.getNextSibling()) {
            if (child instanceof Shot) {
                starts.push(child.start);
            }
        }

        this.applied.push(starts);
    }
}

const Reel = registerClass(ReelBase, { typeName: "GtkxE2eReel" });
type Reel = InstanceType<typeof Reel>;

type ShotProps = GtkWidgetProps<Shot> & { isRefused?: boolean };

const ShotElement = createElementComponent<ShotProps>("GtkxE2eShot", Shot);
const ReelElement = createElementComponent<GtkBoxProps<Reel>>("GtkxE2eReel", Reel);

const events: string[] = [];
const changedReels: Set<Reel> = new Set();

const markReel = (object: Gtk.Widget | null): void => {
    if (object instanceof Reel) {
        changedReels.add(object);
    }
};

const applyChangedReels = (): void => {
    for (const reel of changedReels) {
        reel.apply();
    }

    changedReels.clear();
};

const shotTiming = defineBehavior<Shot, ShotProps>({
    init: (shot) => {
        events.push(`init ${shot.name}`);
    },
    update: (shot, prev, next) => {
        events.push(`update ${shot.name} at ${shot.start}`);

        if (prev.start !== next.start) {
            markReel(shot.getParent());
        }

        return ["isRefused"];
    },
    committed: (shot, props) => {
        events.push(`committed ${shot.name} at ${shot.start}`);

        if (props.isRefused === true) {
            throw new Error(`The reel refuses ${shot.name}`);
        }

        applyChangedReels();
    },
});

const reelShots = defineBehavior<Reel>({
    attach: (reel, child) => {
        if (!(child instanceof Shot)) {
            return undefined;
        }

        reel.append(child);
        markReel(reel);

        return child;
    },
    detach: (reel, child) => {
        if (child instanceof Shot) {
            reel.remove(child);
            markReel(reel);
        }
    },
    committed: (reel) => {
        events.push(`committed ${reel.name}`);
        applyChangedReels();
    },
});

export { events, Reel, ReelElement, reelShots, Shot, ShotElement, shotTiming };
