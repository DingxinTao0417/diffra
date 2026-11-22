// IPC channel names, kept apart from the contract so the sandboxed preload imports no libraries.

export const CHANNEL_REQUEST = "diffra:request";
export const CHANNEL_SUBSCRIBE = "diffra:subscribe";
export const CHANNEL_UNSUBSCRIBE = "diffra:unsubscribe";
export const CHANNEL_EVENT = "diffra:event";
