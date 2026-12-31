export const STORAGE_FAILED = "That could not be saved on this device. Try again or free up space.";

type Listener = () => void;
const dialogs: Listener[] = [];

/** An open dialog covers the app's messages, so it shows these failures itself while it is open. */
export function onStorageErrorInDialog(listener: Listener): () => void {
  dialogs.push(listener);
  return () => void dialogs.splice(dialogs.indexOf(listener), 1);
}

/** Tells the dialog opened last. False if none is open. */
export function reportInDialog(): boolean {
  const listener = dialogs.at(-1);
  listener?.();
  return listener !== undefined;
}
