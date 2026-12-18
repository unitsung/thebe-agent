import { EventEmitter } from "node:events";
import { list } from "tar-v8";

function notifyEntry(input, onReadEntry, entry) {
  if (!input.readableEnded) return onReadEntry(entry);

  // DSH rejects an entry by calling input.destroy(error). Async gzip can
  // finish reading before this callback, when Node ignores that error.
  const destroy = input.destroy;
  const own = Object.hasOwn(input, "destroy");
  input.destroy = function (error) {
    const result = destroy.call(this, error);
    if (error) throw error;
    return result;
  };
  try {
    onReadEntry(entry);
  } finally {
    if (own) input.destroy = destroy;
    else delete input.destroy;
  }
}

// DSH pipes the download into t() and listens for data only on selected files.
export function t({ strict, onReadEntry }) {
  return async (input) =>
    list({
      input,
      strict,
      async onEntry({ path, type, size, body }) {
        const entry = Object.assign(new EventEmitter(), { path, type, size });
        notifyEntry(input, onReadEntry, entry);
        if (!entry.listenerCount("data")) return;
        for await (const chunk of body) entry.emit("data", chunk);
        entry.emit("end");
      },
    });
}
