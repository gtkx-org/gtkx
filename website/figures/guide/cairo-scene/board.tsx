import { createContext, use } from "react";
import { SceneCanvas } from "./scene-canvas.js";

type Color = [red: number, green: number, blue: number];

const Accent = createContext<Color>([0.21, 0.52, 0.89]);

const Cell = ({ index }: { index: number }) => {
    const color = use(Accent);

    return (
        <scene-rect
            x={(index % 100) * 6}
            y={Math.floor(index / 100) * 6}
            width={5}
            height={5}
            color={color}
        />
    );
};

export const Board = ({ count, accent }: { count: number; accent: Color }) => (
    <Accent value={accent}>
        <SceneCanvas hexpand vexpand>
            {Array.from({ length: count }, (_, index) => (
                <Cell key={index} index={index} />
            ))}
        </SceneCanvas>
    </Accent>
);
