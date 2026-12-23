interface Event {
  runId: string;
}
interface Failed extends Event {
  code: string;
}

// region code
interface Source<out T> {
  next: () => T;
}
interface Handler<in T> {
  handle: (event: T) => void;
}

declare const failures: Source<Failed>;
declare const logger: Handler<Event>;

const events: Source<Event> = failures; // out：协变
const onFailed: Handler<Failed> = logger; // in：逆变
// endregion code
export { events, onFailed };
