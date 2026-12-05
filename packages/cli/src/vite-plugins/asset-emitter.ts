type AssetEmitter = {
    emitFile: (file: { type: "asset"; fileName: string; source: Buffer | string }) => string;
};

export { type AssetEmitter };
