import { css, cx } from "@gtkx/css";
import * as Adw from "@gtkx/gi/adw";
import * as Gdk from "@gtkx/gi/gdk";
import * as Gio from "@gtkx/gi/gio";
import * as GObject from "@gtkx/gi/gobject";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import {
    GtkAdjustment,
    GtkBox,
    GtkButton,
    GtkDragSource,
    GtkDropTarget,
    GtkEntry,
    GtkFixed,
    GtkFixedLayoutChild,
    GtkGestureClick,
    GtkGestureLongPress,
    GtkGestureRotate,
    GtkImage,
    GtkLabel,
    GtkPopover,
    GtkScale,
    GtkScrolledWindow,
    GtkSeparator,
} from "@gtkx/jsx/gtk";
import { useEffect, useRef, useState } from "react";
import type { Demo } from "../types.js";
import trashSvgPath from "../../../data/demos/gestures/user-trash-opening.gpa?resource";
import { at } from "../../transform.js";
import { useImperativeDragVisibility } from "../../use-imperative-drag-visibility.js";
import sourceCode from "./dnd.tsx?raw";

type ItemStyle = { type: "default" } | { type: "rgba"; cssColor: string } | { type: "cssClass"; className: string };
type SetItems = React.Dispatch<React.SetStateAction<CanvasItem[]>>;
type DndState = ReturnType<typeof useDndState>;
type DndRefs = ReturnType<typeof useDndRefs>;

type CanvasItem = {
    id: string;
    label: string;
    style: ItemStyle;
    x: number;
    y: number;
    angle: number;
    angleDelta: number;
    width: number;
    height: number;
};

type ContextMenuState = {
    x: number;
    y: number;
    itemId: string | null;
};

type EditState = {
    itemId: string;
};

type DndHandlerArgs = {
    items: CanvasItem[];
    setItems: SetItems;
    contextMenu: ContextMenuState | null;
    setContextMenu: (m: ContextMenuState | null) => void;
    editState: EditState | null;
    setEditState: (e: EditState | null) => void;
    setIsTrashHovering: (isHovering: boolean) => void;
    refs: DndRefs;
};

type ContextMenuActionArgs = {
    setItems: SetItems;
    contextMenu: ContextMenuState | null;
    setContextMenu: (m: ContextMenuState | null) => void;
    refs: DndRefs;
};

type ContextMenuEditArgs = {
    contextMenu: ContextMenuState | null;
    setEditState: (e: EditState | null) => void;
    refs: DndRefs;
};

type CanvasDropArgs = {
    setItems: SetItems;
    refs: DndRefs;
    value: GObject.Value;
    x: number;
    y: number;
};

type DndCanvasControllersProps = {
    dnd: DndState;
    onContextMenu: (x: number, y: number) => void;
};

type DndTrashZoneProps = {
    boxRef: React.RefObject<Gtk.Box | null>;
    isTrashHovering: boolean;
    setIsTrashHovering: (isHovering: boolean) => void;
    onTrashDrop: (value: GObject.Value) => boolean;
};

const itemStyle = css`
    padding: 10px;
    margin: 1px;
`;

const swatchStyle = css`
    min-width: 48px;
    min-height: 32px;
    border-radius: 4px;
`;

const rainbow1Style = css`
    background: linear-gradient(140deg, red, orange, yellow, green, blue, purple);
`;

const rainbow2Style = css`
    animation: rainbow2 1s infinite linear;

    @keyframes rainbow2 {
        0% { background: linear-gradient(0deg, red, orange, yellow, green, blue, purple); }
        25% { background: linear-gradient(90deg, red, orange, yellow, green, blue, purple); }
        50% { background: linear-gradient(180deg, red, orange, yellow, green, blue, purple); }
        75% { background: linear-gradient(270deg, red, orange, yellow, green, blue, purple); }
        100% { background: linear-gradient(360deg, red, orange, yellow, green, blue, purple); }
    }
`;

const rainbow3Style = css`
    animation: rainbow3 1s infinite linear;

    @keyframes rainbow3 {
        0% { background: linear-gradient(140deg, red, orange, yellow, green, blue, purple); }
        16.6% { background: linear-gradient(140deg, purple, red, orange, yellow, green, blue); }
        33.2% { background: linear-gradient(140deg, blue, purple, red, orange, yellow, green); }
        50% { background: linear-gradient(140deg, green, blue, purple, red, orange, yellow); }
        66.6% { background: linear-gradient(140deg, yellow, green, blue, purple, red, orange); }
        83.2% { background: linear-gradient(140deg, orange, yellow, green, blue, purple, red); }
        100% { background: linear-gradient(140deg, red, orange, yellow, green, blue, purple); }
    }
`;

const coloredItemStyle = css`
    &, &:hover, &:active {
        color: black;
    }
`;

const SWATCH_COLORS = [
    "red",
    "green",
    "blue",
    "magenta",
    "orange",
    "gray",
    "black",
    "yellow",
    "white",
    "brown",
    "pink",
    "cyan",
    "bisque",
    "gold",
    "maroon",
    "navy",
    "orchid",
    "olive",
    "peru",
    "salmon",
    "silver",
    "wheat",
];

const defaultItemStyle = "frame";
const ITEM_SIZE = 40;
const gdkRgbaType = Gdk.RGBA.prototype.__type__;
const INITIAL_ITEM_COUNT = 4;

const dndDemo: Demo = {
    id: "dnd",
    title: "Drag-and-Drop",
    description:
        "This demo shows dragging colors and widgets. The items in this demo can be moved, recolored and " +
        "rotated.\n\nThe demo also has an example for creating a menu-like popover without using a menu model.",
    keywords: ["dnd", "menu", "popover", "gesture"],
    component: DndDemo,
    sourceCode,
    defaultWidth: 640,
    defaultHeight: 480,
};

const buildRectangle = (x: number, y: number, width: number, height: number): Gdk.Rectangle => {
    const rectangle = new Gdk.Rectangle();
    rectangle.x = Math.round(x);
    rectangle.y = Math.round(y);
    rectangle.width = Math.round(width);
    rectangle.height = Math.round(height);

    return rectangle;
};

const updateItem = (items: CanvasItem[], itemId: string, patch: Partial<CanvasItem>): CanvasItem[] =>
    items.map((item) => (item.id === itemId ? { ...item, ...patch } : item));

const rotateItemToFinalAngle = (items: CanvasItem[], itemId: string): CanvasItem[] =>
    items.map((item) => (item.id === itemId ? { ...item, angle: item.angle + item.angleDelta, angleDelta: 0 } : item));

const moveItemToFront = (items: CanvasItem[], itemId: string): CanvasItem[] => {
    const idx = items.findIndex((i) => i.id === itemId);

    if (idx === -1 || idx === items.length - 1) {
        return items;
    }

    const item = items[idx];

    if (!item) {
        return items;
    }

    return [...items.slice(0, idx), ...items.slice(idx + 1), item];
};

const findItemAt = (items: CanvasItem[], refs: DndRefs, clickX: number, clickY: number): CanvasItem | undefined => {
    const picked = refs.canvasRef.current?.pick(clickX, clickY, Gtk.PickFlags.DEFAULT);

    return items.find((item) => refs.buttonRefs.current.get(item.id) === picked);
};

function createRotationTransform(item: CanvasItem): Gsk.Transform | undefined {
    const angle = item.angle + item.angleDelta;

    if (angle === 0) {
        return undefined;
    }

    const center = new Graphene.Point();
    center.init(item.width / 2, item.height / 2);
    const offset = new Graphene.Point();
    offset.init(-item.width / 2, -item.height / 2);
    let t: Gsk.Transform | undefined = Gsk.Transform.new();
    t = t.translate(center) ?? undefined;
    t = t?.rotate(angle) ?? undefined;
    t = t?.translate(offset) ?? undefined;

    return t;
}

const createContentProvider = (itemId: string) => Gdk.ContentProvider.newForValue(itemId);

const colorStyle = (color: string) => css`
    background-color: ${color};
`;

function ColorSwatch({ color }: { color: string }) {
    const dynamicStyle = colorStyle(color);

    const createColorProvider = () => {
        const rgba = new Gdk.RGBA();
        rgba.parse(color);

        return Gdk.ContentProvider.newForValue(rgba);
    };

    return (
        <GtkBox
            name={`swatch-${color}`}
            accessibleLabel={`${color} color`}
            cssClasses={[swatchStyle, dynamicStyle]}
            controllers={<GtkDragSource onPrepare={createColorProvider} actions={Gdk.DragAction.COPY} />}
        />
    );
}

function CssPatternSwatch({ id, cssClass }: { id: string; cssClass: string }) {
    const createClassProvider = () => Gdk.ContentProvider.newForValue(cssClass);

    return (
        <GtkBox
            name={`pattern-${id}`}
            accessibleLabel={`${id} pattern`}
            cssClasses={[swatchStyle, cssClass]}
            controllers={<GtkDragSource onPrepare={createClassProvider} actions={Gdk.DragAction.COPY} />}
        />
    );
}

function getItemStyleClass(style: ItemStyle): string[] {
    if (style.type === "default") {
        return [defaultItemStyle];
    }

    if (style.type === "cssClass") {
        return [style.className, coloredItemStyle];
    }

    return [
        css`
            &, &:hover, &:active {
                background-color: ${style.cssColor};
                background-image: none;
                color: black;
            }
        `,
    ];
}

function initialItemStyle(): ItemStyle {
    return { type: "rgba", cssColor: Adw.StyleManager.getDefault().getDark() ? "blue" : "yellow" };
}

const createInitialItems = (): CanvasItem[] => {
    const style = initialItemStyle();
    const items: CanvasItem[] = [];
    let x = 40;
    let y = 40;

    for (let i = 1; i <= INITIAL_ITEM_COUNT; i++) {
        items.push({
            id: String(i),
            label: `Item ${String(i)}`,
            style,
            x,
            y,
            angle: 0,
            angleDelta: 0,
            width: ITEM_SIZE,
            height: ITEM_SIZE,
        });
        x += 150;
        y += 100;
    }

    return items;
};

function useDndRefs() {
    const canvasRef = useRef<Gtk.Fixed | null>(null);
    const contextMenuRef = useRef<Gtk.Popover | null>(null);
    const entryRef = useRef<Gtk.Entry | null>(null);
    const buttonRefs = useRef<Map<string, Gtk.Widget>>(new Map());
    const dragHotspotRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
    const nextItemNumber = useRef(INITIAL_ITEM_COUNT + 1);

    const setDragHotspot = (x: number, y: number) => {
        dragHotspotRef.current = { x, y };
    };

    const setCanvasNode = (node: Gtk.Fixed | null) => {
        canvasRef.current = node;
    };

    const setContextMenuNode = (node: Gtk.Popover | null) => {
        contextMenuRef.current = node;
    };

    const setEntryNode = (node: Gtk.Entry | null) => {
        entryRef.current = node;
    };

    const takeNextItemNumber = () => {
        const number = nextItemNumber.current;
        nextItemNumber.current++;

        return number;
    };

    return {
        canvasRef,
        contextMenuRef,
        entryRef,
        buttonRefs,
        dragHotspotRef,
        setDragHotspot,
        setCanvasNode,
        setContextMenuNode,
        setEntryNode,
        takeNextItemNumber,
    };
}

function useDndState() {
    const [items, setItems] = useState<CanvasItem[]>(createInitialItems);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [editState, setEditState] = useState<EditState | null>(null);
    const [isTrashHovering, setIsTrashHovering] = useState(false);
    const trashVisibility = useImperativeDragVisibility<Gtk.Box>();
    const refs = useDndRefs();

    const handlers = useDndHandlers({
        items,
        setItems,
        contextMenu,
        setContextMenu,
        editState,
        setEditState,
        setIsTrashHovering,
        refs,
    });

    const editingItem = editState ? items.find((i) => i.id === editState.itemId) : null;

    return {
        items,
        setItems,
        contextMenu,
        setContextMenu,
        editState,
        setEditState,
        isTrashHovering,
        setIsTrashHovering,
        trashVisibility,
        refs,
        handlers,
        editingItem,
    };
}

function useEntryFocusEffect(editState: EditState | null, entryRef: React.RefObject<Gtk.Entry | null>) {
    useEffect(() => {
        const entry = entryRef.current;

        if (entry && editState) {
            entry.grabFocusWithoutSelecting();
            entry.setPosition(-1);
        }
    }, [editState, entryRef]);
}

function useDndHandlers(args: DndHandlerArgs) {
    const itemHandlers = useItemHandlers(args);
    const contextMenuHandlers = useContextMenuHandlers(args);
    const dropHandlers = useDropHandlers(args);

    return { ...itemHandlers, ...contextMenuHandlers, ...dropHandlers };
}

function useItemHandlers(args: DndHandlerArgs) {
    const editHandlers = useItemEditHandlers(args);
    const rotateHandlers = useItemRotateHandlers(args);
    const dragHandlers = useItemDragHandlers(args);

    return { ...editHandlers, ...rotateHandlers, ...dragHandlers };
}

function useItemEditHandlers(args: DndHandlerArgs) {
    const { setItems } = args;

    const toggleEditing = (itemId: string) => {
        args.setEditState(args.editState?.itemId === itemId ? null : { itemId });
    };

    const updateItemLabel = (itemId: string, label: string) => {
        setItems((prev) => updateItem(prev, itemId, { label }));
    };

    const updateItemAngle = (itemId: string, angle: number) => {
        setItems((prev) => updateItem(prev, itemId, { angle }));
    };

    return { createContentProvider, toggleEditing, updateItemLabel, updateItemAngle };
}

function useItemRotateHandlers(args: DndHandlerArgs) {
    const { setItems } = args;

    const updateItemAngleDelta = (itemId: string, angleDeltaDeg: number) => {
        setItems((prev) => updateItem(prev, itemId, { angleDelta: angleDeltaDeg }));
    };

    const handleRotateAngleChanged = (itemId: string) => (_angle: number, angleDelta: number) => {
        updateItemAngleDelta(itemId, (angleDelta * 180) / Math.PI);
    };

    const handleRotateEnd = (itemId: string) => {
        setItems((prev) => rotateItemToFinalAngle(prev, itemId));
    };

    return { handleRotateAngleChanged, handleRotateEnd };
}

const applyDragIcon = (button: Gtk.Widget | undefined, hotspot: { x: number; y: number }, source: Gtk.DragSource) => {
    if (!button) {
        return;
    }

    const paintable = Gtk.WidgetPaintable.new(button);
    source.setIcon(paintable, Math.round(hotspot.x), Math.round(hotspot.y));
};

function useItemDragHandlers(args: DndHandlerArgs) {
    const { setItems, refs } = args;

    const bringToFront = (itemId: string) => {
        setItems((prev) => moveItemToFront(prev, itemId));
    };

    const setDragIcon = (itemId: string, source: Gtk.DragSource) => {
        applyDragIcon(refs.buttonRefs.current.get(itemId), refs.dragHotspotRef.current, source);
    };

    return { bringToFront, setDragIcon };
}

const addItemAtContextMenu = ({ setItems, contextMenu, setContextMenu, refs }: ContextMenuActionArgs) => {
    if (!contextMenu) {
        return;
    }

    const number = refs.takeNextItemNumber();
    const id = String(number);
    const label = `Item ${String(number)}`;

    setItems((prev) => [
        ...prev,
        {
            id,
            label,
            style: initialItemStyle(),
            x: contextMenu.x,
            y: contextMenu.y,
            angle: 0,
            angleDelta: 0,
            width: ITEM_SIZE,
            height: ITEM_SIZE,
        },
    ]);

    refs.contextMenuRef.current?.popdown();
    setContextMenu(null);
};

const editItemAtContextMenu = ({ contextMenu, setEditState, refs }: ContextMenuEditArgs) => {
    if (!contextMenu?.itemId) {
        return;
    }

    setEditState({ itemId: contextMenu.itemId });
    refs.contextMenuRef.current?.popdown();
};

const deleteItemAtContextMenu = ({ setItems, contextMenu, setContextMenu, refs }: ContextMenuActionArgs) => {
    const itemId = contextMenu?.itemId;

    if (!itemId) {
        return;
    }

    setItems((prev) => prev.filter((item) => item.id !== itemId));
    refs.contextMenuRef.current?.popdown();
    setContextMenu(null);
};

function useContextMenuHandlers(args: DndHandlerArgs) {
    const { items, setItems, contextMenu, setContextMenu, setEditState, refs } = args;

    const handleContextMenu = (clickX: number, clickY: number) => {
        const hitItem = findItemAt(items, refs, clickX, clickY);
        setContextMenu({ x: clickX, y: clickY, itemId: hitItem?.id ?? null });
        setTimeout(() => refs.contextMenuRef.current?.popup(), 0);
    };

    const handleAddItem = () => {
        addItemAtContextMenu({ setItems, contextMenu, setContextMenu, refs });
    };

    const handleEditItem = () => {
        editItemAtContextMenu({ contextMenu, setEditState, refs });
    };

    const handleDeleteItem = () => {
        deleteItemAtContextMenu({ setItems, contextMenu, setContextMenu, refs });
    };

    return { handleContextMenu, handleAddItem, handleEditItem, handleDeleteItem };
}

const didApplyCanvasDrop = ({ setItems, refs, value, x, y }: CanvasDropArgs): boolean => {
    const itemId = value.getString();
    const button = itemId ? refs.buttonRefs.current.get(itemId) : undefined;
    const canvas = refs.canvasRef.current;

    if (!button || !canvas) {
        return false;
    }

    const [, point] = button.computePoint(canvas, new Graphene.Point(refs.dragHotspotRef.current));

    setItems((prev) =>
        prev.map((item) => (item.id === itemId ? { ...item, x: item.x + x - point.x, y: item.y + y - point.y } : item)),
    );

    return true;
};

const didApplyTrashDrop = (
    setItems: SetItems,
    setIsTrashHovering: (isHovering: boolean) => void,
    value: GObject.Value,
): boolean => {
    const itemId = value.getString();

    if (itemId) {
        setItems((prev) => prev.filter((item) => item.id !== itemId));
    }

    setIsTrashHovering(false);

    return true;
};

const itemStyleFromValue = (value: GObject.Value): ItemStyle | null => {
    const rgba = value.getBoxed<Gdk.RGBA>();

    if (rgba instanceof Gdk.RGBA) {
        return { type: "rgba", cssColor: rgba.toString() };
    }

    const className = value.getString();

    if (className) {
        return { type: "cssClass", className };
    }

    return null;
};

const didApplyItemColorDrop = (setItems: SetItems, itemId: string, value: GObject.Value): boolean => {
    const style = itemStyleFromValue(value);

    if (style) {
        setItems((prev) => updateItem(prev, itemId, { style }));
    }

    return true;
};

function useDropHandlers(args: DndHandlerArgs) {
    const { setItems, setIsTrashHovering, refs } = args;

    const didHandleCanvasDrop = (value: GObject.Value, x: number, y: number) =>
        didApplyCanvasDrop({ setItems, refs, value, x, y });

    const didHandleTrashDrop = (value: GObject.Value) => didApplyTrashDrop(setItems, setIsTrashHovering, value);

    const didHandleItemColorDrop = (itemId: string, value: GObject.Value) =>
        didApplyItemColorDrop(setItems, itemId, value);

    return { didHandleCanvasDrop, didHandleTrashDrop, didHandleItemColorDrop };
}

const DndItemControllers = ({ item, dnd }: { item: CanvasItem; dnd: DndState }) => {
    const { refs, handlers, trashVisibility } = dnd;

    return (
        <>
            <GtkGestureClick
                onReleased={() => {
                    handlers.bringToFront(item.id);
                    handlers.toggleEditing(item.id);
                }}
            />
            <GtkDragSource
                onPrepare={(x: number, y: number) => {
                    refs.setDragHotspot(x, y);

                    return handlers.createContentProvider(item.id);
                }}
                onDragBegin={(_drag, source) => {
                    handlers.setDragIcon(item.id, source);
                    handlers.bringToFront(item.id);
                    refs.buttonRefs.current.get(item.id)?.setOpacity(0.3);
                    trashVisibility.show();
                }}
                onDragEnd={() => {
                    refs.buttonRefs.current.get(item.id)?.setOpacity(1);
                    trashVisibility.hide();
                }}
                actions={Gdk.DragAction.MOVE}
            />
            <GtkDropTarget
                types={[gdkRgbaType, GObject.TYPE_STRING]}
                actions={Gdk.DragAction.COPY}
                onMotion={() => Gdk.DragAction.COPY}
                onDrop={(value: GObject.Value) => handlers.didHandleItemColorDrop(item.id, value)}
            />
            <GtkGestureRotate
                onAngleChanged={handlers.handleRotateAngleChanged(item.id)}
                onEnd={() => {
                    handlers.handleRotateEnd(item.id);
                }}
            />
        </>
    );
};

const DndItem = ({ item, dnd }: { item: CanvasItem; dnd: DndState }) => {
    const { refs } = dnd;
    const measureItem = (label: Gtk.Label) => {
        const [, size] = label.getPreferredSize();
        dnd.setItems((previous) => updateItem(previous, item.id, { width: size.width, height: size.height }));
    };

    return (
        <GtkFixedLayoutChild transform={at(item.x, item.y, createRotationTransform(item))}>
            <GtkLabel
                ref={(node) => {
                    if (node) {
                        refs.buttonRefs.current.set(item.id, node);
                    } else {
                        refs.buttonRefs.current.delete(item.id);
                    }
                }}
                name={`item${item.id}`}
                onMap={measureItem}
                onNotifyLabel={(_text, label) => {
                    measureItem(label);
                }}
                cssClasses={cx(itemStyle, ...getItemStyleClass(item.style))}
                controllers={<DndItemControllers item={item} dnd={dnd} />}
            >
                {item.label}
            </GtkLabel>
        </GtkFixedLayoutChild>
    );
};

const DndContextMenu = ({ dnd }: { dnd: DndState }) => {
    const { refs, contextMenu, setContextMenu, handlers } = dnd;

    return (
        <GtkPopover
            name="context-menu"
            ref={(node) => {
                refs.setContextMenuNode(node);
            }}
            hasArrow={false}
            pointingTo={contextMenu ? buildRectangle(contextMenu.x, contextMenu.y, 1, 1) : undefined}
            autohide
            onClosed={() => {
                setContextMenu(null);
            }}
        >
            <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={4}>
                <GtkButton label="New" cssClasses={["flat"]} onClicked={handlers.handleAddItem} />
                <GtkSeparator />
                <GtkButton
                    label="Edit"
                    cssClasses={["flat"]}
                    sensitive={contextMenu?.itemId !== null}
                    onClicked={handlers.handleEditItem}
                />
                <GtkSeparator />
                <GtkButton
                    label="Delete"
                    cssClasses={["flat"]}
                    sensitive={contextMenu?.itemId !== null}
                    onClicked={handlers.handleDeleteItem}
                />
            </GtkBox>
        </GtkPopover>
    );
};

const DndItemEditor = ({ dnd, editingItem }: { dnd: DndState; editingItem: CanvasItem }) => {
    const { refs, handlers, setEditState } = dnd;
    const rectangle = new Graphene.Rect();
    rectangle.init(0, 0, editingItem.width, editingItem.height);
    const bounds = createRotationTransform(editingItem)?.transformBounds(rectangle) ?? rectangle;

    return (
        <GtkFixedLayoutChild
            transform={at(editingItem.x + bounds.getX(), editingItem.y + bounds.getY() + bounds.getHeight())}
        >
            <GtkBox orientation={Gtk.Orientation.VERTICAL} spacing={12}>
                <GtkEntry
                    ref={(node) => {
                        refs.setEntryNode(node);
                    }}
                    text={editingItem.label}
                    accessibleLabel="Item label"
                    onChanged={(entry) => {
                        handlers.updateItemLabel(editingItem.id, entry.getText());
                    }}
                    widthChars={12}
                    onActivate={() => {
                        setEditState(null);
                    }}
                />
                <GtkScale
                    orientation={Gtk.Orientation.HORIZONTAL}
                    adjustment={
                        <GtkAdjustment
                            value={(((editingItem.angle + editingItem.angleDelta) % 360) + 360) % 360}
                            lower={0}
                            upper={360}
                        />
                    }
                    accessibleLabel="Rotation"
                    onValueChanged={(scale) => {
                        handlers.updateItemAngle(editingItem.id, scale.getValue());
                    }}
                    drawValue={false}
                />
            </GtkBox>
        </GtkFixedLayoutChild>
    );
};

const loadTrashPaintable = (): Gtk.Svg => {
    const bytes = Gio.resourcesLookupData(trashSvgPath, Gio.ResourceLookupFlags.NONE);

    return Gtk.Svg.newFromBytes(bytes);
};

const playTrashAnimation = (svg: Gtk.Svg, image: Gtk.Widget) => {
    const frameClock = image.getFrameClock();

    if (frameClock) {
        svg.setFrameClock(frameClock);
    }

    svg.setState(0);
    svg.play();
};

const DndTrashZone = ({ boxRef, isTrashHovering, setIsTrashHovering, onTrashDrop }: DndTrashZoneProps) => {
    const [svg] = useState(loadTrashPaintable);

    return (
        <GtkFixedLayoutChild transform={at(20, 20)}>
            <GtkBox
                name="trash-zone"
                accessibleLabel="Trash"
                ref={(node) => {
                    boxRef.current = node;
                }}
                visible={false}
                cssClasses={[
                    css`padding: 12px;`,
                    isTrashHovering ? css`background-color: alpha(@error_color, 0.2); border-radius: 12px;` : "",
                ]}
                controllers={
                    <GtkDropTarget
                        types={[GObject.TYPE_STRING]}
                        actions={Gdk.DragAction.MOVE}
                        onEnter={() => {
                            setIsTrashHovering(true);
                            svg.setState(1);
                            svg.play();

                            return Gdk.DragAction.MOVE;
                        }}
                        onLeave={() => {
                            setIsTrashHovering(false);
                            svg.setState(0);
                            svg.play();
                        }}
                        onDrop={(value: GObject.Value) => {
                            svg.setState(0);
                            svg.play();

                            return onTrashDrop(value);
                        }}
                    />
                }
            >
                <GtkImage
                    paintable={svg}
                    pixelSize={64}
                    cssClasses={["error"]}
                    accessibleRole={Gtk.AccessibleRole.PRESENTATION}
                    onRealize={playTrashAnimation.bind(null, svg)}
                />
            </GtkBox>
        </GtkFixedLayoutChild>
    );
};

const DndSwatchPalette = () => (
    <GtkScrolledWindow
        hscrollbarPolicy={Gtk.PolicyType.AUTOMATIC}
        vscrollbarPolicy={Gtk.PolicyType.NEVER}
        minContentHeight={48}
    >
        <GtkBox orientation={Gtk.Orientation.HORIZONTAL} spacing={4} cssClasses={["linked"]}>
            {SWATCH_COLORS.map((color) => (
                <ColorSwatch key={color} color={color} />
            ))}
            <CssPatternSwatch id="rainbow1" cssClass={rainbow1Style} />
            <CssPatternSwatch id="rainbow2" cssClass={rainbow2Style} />
            <CssPatternSwatch id="rainbow3" cssClass={rainbow3Style} />
        </GtkBox>
    </GtkScrolledWindow>
);

const DndCanvasControllers = ({ dnd, onContextMenu }: DndCanvasControllersProps) => {
    const handleClick = (_nPress: number, x: number, y: number) => {
        onContextMenu(x, y);
    };
    const handleLongPress = (x: number, y: number, self: Gtk.GestureLongPress) => {
        self.setState(Gtk.EventSequenceState.CLAIMED);
        onContextMenu(x, y);
    };

    return (
        <>
            <GtkDropTarget
                types={[GObject.TYPE_STRING]}
                actions={Gdk.DragAction.MOVE}
                onMotion={() => Gdk.DragAction.MOVE}
                onDrop={(value: GObject.Value, dropX: number, dropY: number) =>
                    dnd.handlers.didHandleCanvasDrop(value, dropX, dropY)
                }
            />
            <GtkGestureClick button={Gdk.BUTTON_SECONDARY} onPressed={handleClick} />
            <GtkGestureLongPress touchOnly onPressed={handleLongPress} />
        </>
    );
};

function DndDemo() {
    const dnd = useDndState();
    useEntryFocusEffect(dnd.editState, dnd.refs.entryRef);

    return (
        <GtkBox orientation={Gtk.Orientation.VERTICAL}>
            <GtkFixed
                ref={(node) => {
                    dnd.refs.setCanvasNode(node);
                }}
                name="canvas"
                accessibleLabel="Drag-and-drop canvas"
                hexpand
                vexpand
                cssClasses={[css`min-height: 400px;`]}
                controllers={<DndCanvasControllers dnd={dnd} onContextMenu={dnd.handlers.handleContextMenu} />}
            >
                {dnd.items.map((item) => (
                    <DndItem key={item.id} item={item} dnd={dnd} />
                ))}

                <DndContextMenu dnd={dnd} />
                {dnd.editingItem && <DndItemEditor dnd={dnd} editingItem={dnd.editingItem} />}
                <DndTrashZone
                    boxRef={dnd.trashVisibility.ref}
                    isTrashHovering={dnd.isTrashHovering}
                    setIsTrashHovering={dnd.setIsTrashHovering}
                    onTrashDrop={dnd.handlers.didHandleTrashDrop}
                />
            </GtkFixed>

            <GtkSeparator orientation={Gtk.Orientation.HORIZONTAL} />

            <DndSwatchPalette />
        </GtkBox>
    );
}

export { dndDemo };
