import * as Gdk from "@gtkx/gi/gdk";
import * as Gtk from "@gtkx/gi/gtk";
import { isDeepStrictEqual } from "node:util";

type ProbedStyle = {
    color: number[];
    alpha: number;
    minWidth: number;
};

type ProbeOptions = {
    classNames: string[];
    stateFlags?: Gtk.StateFlags;
};

const readStyle = (label: Gtk.Label): ProbedStyle => {
    const color = label.getColor();
    const [minWidth] = label.measure(Gtk.Orientation.HORIZONTAL, -1);

    return { color: [color.red, color.green, color.blue], alpha: color.alpha, minWidth };
};

const readSettledStyle = (label: Gtk.Label): Promise<ProbedStyle> =>
    new Promise((resolve) => {
        const clock = label.getFrameClock();

        if (clock === null) {
            throw new Error("The probe label has no frame clock");
        }

        let previous: ProbedStyle | undefined;

        const readAfterFrame = (): void => {
            const style = readStyle(label);

            if (isDeepStrictEqual(style, previous)) {
                clock.off("after-paint", readAfterFrame);
                resolve(style);

                return;
            }

            previous = style;
            clock.requestPhase(Gdk.FrameClockPhase.AFTER_PAINT);
        };

        clock.on("after-paint", readAfterFrame);
        clock.requestPhase(Gdk.FrameClockPhase.AFTER_PAINT);
    });

const probeStyle = async (options: ProbeOptions): Promise<ProbedStyle> => {
    const label = new Gtk.Label({ label: "probe" });
    const window = new Gtk.Window();
    window.setChild(label);
    label.setCssClasses(options.classNames);
    window.present();

    if (options.stateFlags !== undefined) {
        label.setStateFlags(options.stateFlags, false);
    }

    const style = await readSettledStyle(label);
    window.destroy();

    return style;
};

const probeColor = async (classNames: string[]): Promise<number[]> => {
    const style = await probeStyle({ classNames });

    return style.color;
};

const probeMinWidth = async (classNames: string[]): Promise<number> => {
    const style = await probeStyle({ classNames });

    return style.minWidth;
};

export { probeColor, probeMinWidth, probeStyle };
