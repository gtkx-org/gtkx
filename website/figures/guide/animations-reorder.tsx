import { animated, type SpringValue, useSpringValue } from "@gtkx/animated";
import * as Gtk from "@gtkx/gi/gtk";
import { GtkBox, GtkLabel } from "@gtkx/jsx/gtk";
import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from "react";

const AnimatedLabel = animated(GtkLabel);

type TaskProps = { ref: Ref<SpringValue<number>>; title: string };

const Task = ({ ref, title }: TaskProps) => {
    const offset = useSpringValue(0);
    useImperativeHandle(ref, () => offset, [offset]);

    return (
        <AnimatedLabel
            label={title}
            cssClasses={["card"]}
            heightRequest={32}
            style={{ transform: offset.to((y) => `translateY(${y}px)`) }}
        />
    );
};

const paintedOffsets = (list: Gtk.Box): number[] => {
    const offsets: number[] = [];
    let top = 0;

    for (let row = list.getFirstChild(); row; row = row.getNextSibling()) {
        const [, painted] = row.computeBounds(list);
        const [, height] = row.measure(
            Gtk.Orientation.VERTICAL,
            list.getWidth(),
        );

        offsets.push(row.getHeight() === 0 ? 0 : painted.getY() - top);
        top += height + list.getSpacing();
    }

    return offsets;
};

export const TaskList = ({ titles }: { titles: string[] }) => {
    const list = useRef<Gtk.Box | null>(null);
    const springs = useRef(new Map<string, SpringValue<number>>());

    useLayoutEffect(() => {
        if (list.current === null || list.current.getWidth() === 0) return;
        const offsets = paintedOffsets(list.current);

        for (const [index, title] of titles.entries()) {
            const spring = springs.current.get(title);
            void spring?.start({ from: offsets[index], to: 0 });
        }
    }, [titles]);

    return (
        <GtkBox
            ref={list}
            orientation={Gtk.Orientation.VERTICAL}
            spacing={6}
            hexpand
        >
            {titles.map((title) => (
                <Task
                    key={title}
                    ref={(spring) => {
                        if (spring) springs.current.set(title, spring);
                        else springs.current.delete(title);
                    }}
                    title={title}
                />
            ))}
        </GtkBox>
    );
};
