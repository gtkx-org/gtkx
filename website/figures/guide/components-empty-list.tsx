import { ListView } from "@gtkx/components";
import { AdwStatusPage } from "@gtkx/jsx/adw";
import { GtkLabel, GtkScrolledWindow } from "@gtkx/jsx/gtk";

type Task = { id: string; title: string };

export const Tasks = ({ tasks }: { tasks: Task[] }) =>
    tasks.length === 0 ? (
        <AdwStatusPage
            iconName="checkbox-checked-symbolic"
            title="No Tasks"
            description="Tasks you add appear here"
        />
    ) : (
        <GtkScrolledWindow vexpand>
            <ListView<Task>
                items={tasks.map((task) => ({ id: task.id, value: task }))}
                rowProps={({ item }) => ({ accessibleLabel: item.title })}
                renderItem={({ item }) => <GtkLabel>{item.title}</GtkLabel>}
            />
        </GtkScrolledWindow>
    );
