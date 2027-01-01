import * as Gdk from "@gtkx/gi/gdk";
import * as GLib from "@gtkx/gi/glib";
import * as Graphene from "@gtkx/gi/graphene";
import * as Gsk from "@gtkx/gi/gsk";
import * as Gtk from "@gtkx/gi/gtk";
import * as Pango from "@gtkx/gi/pango";
import { future } from "virtual:gtkx-config";
import { describe, expect, it, onTestFinished } from "vitest";
import { collectCriticals } from "../../../testing/tests/criticals.js";

type Pixels = { bytes: Uint8Array; stride: number };

const RED = [255, 0, 0, 255];
const GREEN = [0, 255, 0, 255];

const SMALLER_BITMAP_FONT =
    "AAEAAAAMAIAAAwBARUJEVJ4KhgYAAAKkAAAAIUVCTEMsFRl/AAACyAAAAFBPUy8yRO9GPAAAAUgAAABgY21hcAAMAMsAAAGwAAAANGdseWYoEzOUAAAB7AAAABhoZWFkMNCwAAAAAMwAAAA2aGhlYQaBAwMAAAEEAAAAJGhtdHgDAAAAAAABqAAAAAhsb2NhAAwAAAAAAeQAAAAGbWF4cAAEAAYAAAEoAAAAIG5hbWUbpQr1AAACBAAAAHhwb3N0AF8AAAAAAnwAAAAmAAEAAAABAAD/6lShXw889QADBAAAAAAA5101xAAAAADnXTXEAAAAAAMAA4AAAAADAAIAAAAAAAAAAQAAA4AAAAAAAwAAAAAAAwAAAQAAAAAAAAAAAAAAAAAAAAIAAQAAAAIABAABAAAAAAACAAAAAAAAAAAAAAAAAAAAAAADAwABkAAFAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAA/Pz8/AAAAeAB4A4AAAAAAA4AAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAADAAAAAAAAAgAAAAMAAAAUAAMAAQAAABQABAAgAAAABAAEAAEAAAB4//8AAAB4////iQABAAAAAAAAAAAADAAAAAEAAAAAAwADgAADAAAxESERAwADgPyAAAAABAA2AAEAAAAAAAEADwAAAAEAAAAAAAIABwAPAAMAAQQJAAEAHgAWAAMAAQQJAAIADgA0RW1iZWRkZWQgQml0bWFwUmVndWxhcgBFAG0AYgBlAGQAZABlAGQAIABCAGkAdABtAGEAcABSAGUAZwB1AGwAYQByAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAFsAAAACAAAMCgAMDP/A/8D/wP/A/8D/wP/A/8D/wP/A/8D/wAAAAAACAAAAAAABAAAAOAAAABgAAAABAAAAAA4ADAAAAAAAAAAAAA4ADAAAAAAAAAAAAAABAAEQEAEBAAEAAQAAAAgAAQABAAAABAAAAAAAAAAd";

const LARGER_BITMAP_FONT =
    "AAEAAAAMAIAAAwBARUJEVLENlwcAAAKkAAAAJUVCTEMsFRmDAAACzAAAAFBPUy8yRO9GPAAAAUgAAABgY21hcAAMAMsAAAGwAAAANGdseWYjkimUAAAB7AAAABpoZWFkMlC5dAAAAMwAAAA2aGhlYQgCAoMAAAEEAAAAJGhtdHgDAAEAAAABqAAAAAhsb2NhAA0AAAAAAeQAAAAGbWF4cAAEAAYAAAEoAAAAIG5hbWXLWg0jAAACCAAAAHJwb3N0AF8AAAAAAnwAAAAmAAEAAAABAAB9eC5LXw889QADBAAAAAAA5106vgAAAADnXTq+AQAAAAOAAwAAAAADAAIAAAAAAAAAAQAAA4AAAAAAAwABAP+AA4AAAQAAAAAAAAAAAAAAAAAAAAIAAQAAAAIABAABAAAAAAACAAAAAAAAAAAAAAAAAAAAAAADAwABkAAFAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAA/Pz8/AAAAeAB4A4AAAAAAA4AAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAADAAEAAAAAAgAAAAMAAAAUAAMAAQAAABQABAAgAAAABAAEAAEAAAB4//8AAAB4////iQABAAAAAAAAAAAADQAAAAEBAAAAA4ADAAADAAAhESERAQACgAMA/QAAAAAAAAQANgABAAAAAAABAA0AAAABAAAAAAACAAcADQADAAEECQABABoAFAADAAEECQACAA4ALkxhcmdlciBCaXRtYXBSZWd1bGFyAEwAYQByAGcAZQByACAAQgBpAHQAbQBhAHAAUgBlAGcAdQBsAGEAcgAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAFsAAAACAAAODAAODP/w//D/8P/w//D/8P/w//D/8P/w//D/8P/w//AAAAAAAgAAAAAAAQAAADgAAAAYAAAAAQAAAAAOAAwAAAAAAAAAAAAOAAwAAAAAAAAAAAAAAQABEBABAQABAAEAAAAIAAEAAQAAAAQAAAAAAAAAIQ==";

const createRect = (x: number, y: number, width: number, height: number): Graphene.Rect =>
    new Graphene.Rect().init(x, y, width, height);

const realize = <T extends Gsk.Renderer>(renderer: T): T => {
    renderer.realizeForDisplay(new Gtk.Label().getDisplay());

    onTestFinished(() => {
        renderer.unrealize();
    });

    return renderer;
};

const draw = (renderer: Gsk.Renderer, node: Gsk.RenderNode, viewport: Graphene.Rect): Pixels => {
    const downloader = Gdk.TextureDownloader.new(renderer.renderTexture(node, viewport));
    downloader.setFormat(Gdk.MemoryFormat.R8G8B8A8);
    const [bytes, stride] = downloader.downloadBytes();

    return { bytes: bytes.getData() ?? new Uint8Array(), stride };
};

const createTexture = (pixels: number[]): Gdk.Texture =>
    Gdk.MemoryTexture.new(
        pixels.length / 4,
        1,
        Gdk.MemoryFormat.R8G8B8A8,
        GLib.Bytes.new(new Uint8Array(pixels)),
        pixels.length,
    );

const requireNode = (node: Gsk.RenderNode | null | undefined): Gsk.RenderNode => {
    if (!node) {
        throw new Error("There is nothing to draw");
    }

    return node;
};

const parseNode = (source: string): Gsk.RenderNode =>
    requireNode(Gsk.RenderNode.deserialize(new TextEncoder().encode(source), null));

const measureInk = ({ bytes, stride }: Pixels): { width: number; height: number } => {
    const columns = new Set<number>();
    const rows = new Set<number>();

    for (const [index, value] of bytes.entries()) {
        if (index % 4 === 3 && value > 0) {
            columns.add(index % stride);
            rows.add(Math.floor(index / stride));
        }
    }

    return { width: columns.size, height: rows.size };
};

const createCircle = (radius: number): Gsk.Path | null => {
    const control = radius * 0.5522847;

    return Gsk.Path.parse(
        `M ${String(radius)} 0 C ${[radius, control, control, radius, 0, radius].join(" ")} ` +
            `C ${[-control, radius, -radius, control, -radius, 0].join(" ")} ` +
            `C ${[-radius, -control, -control, -radius, 0, -radius].join(" ")} ` +
            `C ${[control, -radius, radius, -control, radius, 0].join(" ")} Z`,
    );
};

describe.runIf(future.v3UseGlitter)("the crossings of two paths", () => {
    it.each([5, 9])("include those where two curves of a circle of radius %i join", (radius) => {
        const found: number[] = [];

        createCircle(radius)?.foreachIntersection(Gsk.Path.parse("M -200 0 L 200 0"), (path, point) => {
            found.push(Math.round(point.getPosition(path).x));

            return true;
        });

        expect(found.toSorted((a, b) => a - b)).toEqual([-radius, radius]);
    });
});

describe.runIf(future.v3UseGlitter)("a component transfer node", () => {
    const identity = Gsk.ComponentTransfer.newIdentity();

    it("uses every value of its tables in the GL renderer", () => {
        const bounds = createRect(0, 0, 4, 1);
        const invert = Gsk.ComponentTransfer.newTable(Array.from({ length: 256 }, (_, index) => 1 - index / 255));
        const grays = createTexture([0, 64, 128, 255].flatMap((value) => [value, value, value, 255]));
        const child = Gsk.TextureNode.new(grays, bounds);
        const node = Gsk.ComponentTransferNode.new(child, invert, invert, invert, identity);
        const { bytes } = draw(realize(Gsk.GLRenderer.new()), node, bounds);
        expect([0, 4, 8, 12].map((offset) => bytes[offset])).toEqual([255, 191, 127, 0]);
    });

    it.each([-1, 1])("draws all of its child in the Cairo renderer when it starts at %i", (x) => {
        const bounds = createRect(x, 0, 2, 1);
        const child = Gsk.TextureNode.new(createTexture([...RED, ...GREEN]), bounds);
        const node = Gsk.ComponentTransferNode.new(child, identity, identity, identity, identity);
        const { bytes } = draw(realize(Gsk.CairoRenderer.new()), node, bounds);
        expect([...bytes.subarray(0, 8)]).toEqual([...RED, ...GREEN]);
    });
});

describe.runIf(future.v3UseGlitter)("a node with a perspective transform", () => {
    it("is drawn up to the edge of the window", () => {
        const source = `rounded-clip {
                clip: 0 0 600 400 / 15;
                child: transform {
                    transform: translate(400, 200) perspective(900) rotate3d(0, 1, 0, 298) translate3d(-120, -120, -160);
                    child: rounded-clip {
                        clip: 0 0 240 240 / 12;
                        child: container {
                            color { bounds: 0 0 240 120; color: red; }
                            color { bounds: 0 120 240 120; color: red; }
                        }
                    }
                }
            }`;

        const node = parseNode(source);
        const { bytes, stride } = draw(realize(Gsk.GLRenderer.new()), node, createRect(0, 0, 600, 400));
        const row = bytes.subarray(200 * stride, 201 * stride);
        const reds = row.filter((value, index) => index % 4 === 0 && value > 200);
        expect(reds.length).toBeGreaterThan(120);
    });
});

describe.runIf(future.v3UseGlitter)("a gradient node", () => {
    it("keeps its color in the Cairo renderer where it fades to transparent", () => {
        const node = parseNode(
            `linear-gradient {
                bounds: 0 0 200 1;
                start: 0 0;
                end: 200 0;
                stops: 0 rgb(40,110,200), 1 transparent;
            }`,
        );

        const { bytes } = draw(realize(Gsk.CairoRenderer.new()), node, createRect(0, 0, 200, 1));
        const [red, green, blue] = bytes.subarray(400);
        expect(red).toBeCloseTo(40, -1);
        expect(green).toBeCloseTo(110, -1);
        expect(blue).toBeCloseTo(200, -1);
    });
});

describe.runIf(future.v3UseGlitter)("an outset shadow node", () => {
    it("is blurred as much at its corners as at its sides in the Cairo renderer", () => {
        const node = parseNode("outset-shadow { outline: 10 10 80 60; color: black; dx: 0; dy: 0; blur: 3; }");
        const { bytes, stride } = draw(realize(Gsk.CairoRenderer.new()), node, createRect(0, 0, 100, 80));
        const [corner, side] = [13, 50].map((x) => bytes[9 * stride + x * 4 + 3]);
        expect(side).toBeCloseTo(94, -1);
        expect(corner).toBeCloseTo(94, -1);
    });

    it("is drawn in the Cairo renderer where a clip leaves out its box", () => {
        const node = parseNode(
            `clip {
                clip: 0 0 50 10;
                child: outset-shadow { outline: 10 20 30 20; color: black; blur: 20; }
            }`,
        );

        const { bytes } = draw(realize(Gsk.CairoRenderer.new()), node, createRect(0, 0, 50, 10));
        expect(bytes.some((value) => value > 0)).toBe(true);
    });
});

describe.runIf(future.v3UseGlitter)("a displacement node", () => {
    it("keeps its bounds when it is saved as text", () => {
        const errors: unknown[] = [];

        const parse = (text: GLib.Bytes | Uint8Array): Gsk.RenderNode | null =>
            Gsk.RenderNode.deserialize(text, (_start, _end, error) => {
                errors.push(error);
            });

        const saved = parse(
            new TextEncoder().encode(`displacement {
                bounds: 10 20 30 40;
                child: color { bounds: 0 0 100 100; color: red; }
                displacement: color { bounds: 0 0 100 100; color: blue; }
            }`),
        )?.serialize();

        const bounds = saved && parse(saved)?.getBounds();
        expect(bounds?.equal(createRect(10, 20, 30, 40))).toBe(true);
        expect(errors).toEqual([]);
    });
});

describe.runIf(future.v3UseGlitter)("a text node", () => {
    it("draws nothing above its bounds", () => {
        const renderer = realize(Gsk.CairoRenderer.new());
        const sizes = Array.from({ length: 50 }, (_, index) => index + 10);

        const clipped = sizes.filter((size) => {
            const layout = new Gtk.Label().createPangoLayout("1 × Espresso €2.20");
            layout.setFontDescription(Pango.FontDescription.fromString(`Sans ${String(size)}px`));
            const snapshot = Gtk.Snapshot.new();
            snapshot.appendLayout(layout, new Gdk.RGBA({ red: 0, green: 0, blue: 0, alpha: 1 }));
            const node = requireNode(snapshot.toNode());
            const { bytes, stride } = draw(renderer, node, createRect(0, 0, 900, 90));
            const ink = bytes.findIndex((value, index) => index % 4 === 3 && value > 0);

            return Math.floor(ink / stride) < Math.floor(node.getBounds().getY());
        });

        expect(clipped).toEqual([]);
    });

    it.each([1, 2])("has all of its rows of pixels with GL at scale %i", (scale) => {
        const gl = realize(Gsk.GLRenderer.new());
        const cairo = realize(Gsk.CairoRenderer.new());
        const viewport = createRect(0, -80, 200, 100);
        const sizes = Array.from({ length: 33 }, (_, index) => index + 8);

        const clipped = sizes.filter((size) => {
            const node = parseNode(
                `transform {
                    transform: scale(${String(scale)});
                    child: text { font: "Sans ${String(size)}px"; glyphs: "Here"; }
                }`,
            );

            return measureInk(draw(gl, node, viewport)).height < measureInk(draw(cairo, node, viewport)).height;
        });

        expect(clipped).toEqual([]);
    });

    it("has all of its rows of pixels with Cairo", () => {
        const renderer = realize(Gsk.CairoRenderer.new());
        const sizes = Array.from({ length: 33 }, (_, index) => index + 8);

        const countRows = (text: string, size: number): number => {
            const node = parseNode(`text { font: "Monospace ${String(size)}px"; glyphs: "${text}"; }`);

            return measureInk(draw(renderer, node, createRect(0, -40, 200, 60))).height;
        };

        expect(sizes.filter((size) => countRows("Here", size) < countRows("H", size))).toEqual([]);
    });

    it("is drawn up to the edges of an embedded bitmap that is larger than the outline", () => {
        const node = parseNode(
            `text { font: "Larger Bitmap 16px" url("data:font/ttf;base64,${LARGER_BITMAP_FONT}"); glyphs: "x"; }`,
        );

        const pixels = draw(realize(Gsk.GLRenderer.new()), node, createRect(-4, -20, 24, 24));
        expect(measureInk(pixels)).toEqual({ width: 12, height: 14 });
    });

    it("is drawn up to the edges of an embedded bitmap that is as wide as the clip", () => {
        const node = parseNode(
            `clip {
                clip: 0 -20 12 24;
                child: text {
                    font: "Larger Bitmap 16px" url("data:font/ttf;base64,${LARGER_BITMAP_FONT}");
                    glyphs: "x";
                }
            }`,
        );

        const pixels = draw(realize(Gsk.CairoRenderer.new()), node, createRect(-4, -20, 24, 24));
        expect(measureInk(pixels)).toEqual({ width: 12, height: 14 });
    });

    it("has bounds that cover an outline larger than the embedded bitmap at scale 2", () => {
        const node = parseNode(
            `transform {
                transform: scale(2);
                child: text {
                    font: "Embedded Bitmap 16px" url("data:font/ttf;base64,${SMALLER_BITMAP_FONT}");
                    glyphs: "x";
                    hint-metrics: on;
                }
            }`,
        );

        const pixels = draw(realize(Gsk.CairoRenderer.new()), node, node.getBounds());
        expect(measureInk(pixels)).toEqual({ width: 24, height: 28 });
    });
});

describe("a gradient without color stops", () => {
    const bounds = createRect(0, 0, 20, 20);
    const start = new Graphene.Point().init(0, 0);
    const end = new Graphene.Point().init(20, 20);

    const appendGradient: Record<string, (snapshot: Gtk.Snapshot, stops: Gsk.ColorStop[]) => void> = {
        linear: (snapshot, stops) => {
            snapshot.appendLinearGradient(bounds, start, end, stops);
        },
        "repeating linear": (snapshot, stops) => {
            snapshot.appendRepeatingLinearGradient(bounds, start, end, stops);
        },
        radial: (snapshot, stops) => {
            snapshot.appendRadialGradient(bounds, start, 20, 20, 0, 1, stops);
        },
        "repeating radial": (snapshot, stops) => {
            snapshot.appendRepeatingRadialGradient(bounds, start, 20, 20, 0, 1, stops);
        },
        conic: (snapshot, stops) => {
            snapshot.appendConicGradient(bounds, start, 0, stops);
        },
    };

    it.each(Object.entries(appendGradient))("adds nothing to a snapshot when it is %s", async (_kind, append) => {
        const snapshot = Gtk.Snapshot.new();
        snapshot.appendColor(new Gdk.RGBA({ red: 1, green: 0, blue: 0, alpha: 1 }), bounds);

        const criticals = await collectCriticals(() => {
            append(snapshot, []);
        });

        expect(snapshot.toNode()).toBeInstanceOf(Gsk.ColorNode);
        expect(criticals).toHaveLength(1);
    });
});
