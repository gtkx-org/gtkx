import { ListView } from "@gtkx/components";
import * as Gdk from "@gtkx/gi/gdk";
import * as GObject from "@gtkx/gi/gobject";
import { GtkDragSource, GtkDropTarget, GtkLabel } from "@gtkx/jsx/gtk";
import { registerClass } from "@gtkx/runtime";
import { useState } from "react";

type Task = { id: string; title: string };

class DraggedTaskBase extends GObject.Object {
    declare taskId: string;
}

const DraggedTask = registerClass(DraggedTaskBase, {
    typeName: "ExampleDraggedTask",
    properties: {
        taskId: GObject.paramSpecString(
            "task-id",
            null,
            null,
            "",
            GObject.ParamFlags.READWRITE,
        ),
    },
});

type MoveTask = (id: string, targetId: string, after: boolean) => void;

const TaskRow = ({ task, onMove }: { task: Task; onMove: MoveTask }) => (
    <GtkLabel
        xalign={0}
        marginStart={12}
        marginTop={12}
        marginBottom={12}
        controllers={
            <>
                <GtkDragSource
                    actions={Gdk.DragAction.MOVE}
                    onPrepare={() =>
                        Gdk.ContentProvider.newForValue(
                            new DraggedTask({ taskId: task.id }),
                        )
                    }
                />
                <GtkDropTarget
                    types={[DraggedTask]}
                    actions={Gdk.DragAction.MOVE}
                    onDrop={(value, _x, y, target) => {
                        const dragged = value.getObject();
                        if (!(dragged instanceof DraggedTask)) return false;
                        const height = target.getWidget()?.getHeight() ?? 0;
                        onMove(dragged.taskId, task.id, y > height / 2);
                        return true;
                    }}
                />
            </>
        }
    >
        {task.title}
    </GtkLabel>
);

const move = (tasks: Task[], id: string, targetId: string, after: boolean) => {
    const moved = tasks.find((task) => task.id === id);
    if (moved === undefined || id === targetId) return tasks;
    const rest = tasks.filter((task) => task !== moved);
    const index = rest.findIndex((task) => task.id === targetId);
    return rest.toSpliced(after ? index + 1 : index, 0, moved);
};

export function SortableTasks({ initialTasks }: { initialTasks: Task[] }) {
    const [tasks, setTasks] = useState(initialTasks);
    const moveTask: MoveTask = (id, targetId, after) =>
        setTasks((current) => move(current, id, targetId, after));

    return (
        <ListView<Task>
            items={tasks.map((task) => ({ id: task.id, value: task }))}
            rowProps={({ item }) => ({ accessibleLabel: item.title })}
            renderItem={({ item }) => <TaskRow task={item} onMove={moveTask} />}
        />
    );
}
