declare class SDPMedia {
    formatsLen(): number;
}

declare class SDPMessage {
    addMedia(media: SDPMedia): number;
}

export { SDPMedia, SDPMessage };
