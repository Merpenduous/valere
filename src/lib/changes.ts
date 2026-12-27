// Says when something the reminders are worked out from was just saved: the
// plan, the training days, a workout, or a day skipped. The stores say it
// once the save went through, so every screen that saves is covered.
/** `data` is the plan, the answers or a workout; `choices` are kept on this phone (a skipped day, a reminder's time), so nothing has to be read again for them. */
export type ChangeKind = 'data' | 'choices';
type Listener = (kind: ChangeKind) => void;
const listeners = new Set<Listener>();

/** Hear about every save. Returns the way to stop. */
export function onStoreChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function storeChanged(kind: ChangeKind = 'data'): void {
  for (const listener of [...listeners]) {
    try {
      listener(kind);
    } catch {
      // Whoever is listening never gets in the way of a save.
    }
  }
}
