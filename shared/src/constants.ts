/** Native messaging host name. Must match the host manifest `name` and chrome.runtime.connectNative(). */
export const HOST_NAME = 'com.tubeflow.helper';

/** Stable extension ID, derived from the public `key` in extension/manifest.json. */
export const EXTENSION_ID = 'ofmjpjneiaiolchghmakjdemfnkkeooc';

/** Bump on any breaking change to the message schemas. Both sides refuse a mismatch. */
export const PROTOCOL_VERSION = 3;

/** Chrome caps host→extension messages at 1 MB. We stay well below it. */
export const MAX_HOST_MESSAGE_BYTES = 1024 * 1024;

/** Upper bound we accept for extension→host messages (Chrome allows 64 MB; we need far less). */
export const MAX_INBOUND_MESSAGE_BYTES = 256 * 1024;
