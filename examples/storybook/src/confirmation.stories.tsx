import { action, type Meta, type StoryObj } from "@gtkx/storybook";
import { Confirmation } from "./confirmation.js";

type Story = StoryObj<typeof meta>;

const meta = {
    title: "Patterns/Confirmation",
    component: Confirmation,
    args: { onDiscard: action("draft-discarded") },
    argTypes: { onDiscard: { control: false } },
} satisfies Meta<typeof Confirmation>;

const Default = {} satisfies Story;

export default meta;
export { Default };
