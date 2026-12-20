#!/usr/bin/env node
import { Readable, Writable } from "node:stream";
import { TransformStream } from "node:stream/web";
import { ndJsonStream } from "@agentclientprotocol/sdk";
import { bootstrapThebe } from "../../app/bootstrap.ts";
import { connectAcp } from "./agent.ts";

const app = await bootstrapThebe({ fromDir: import.meta.dirname });
let bytes = 0;
const input = Readable.toWeb(process.stdin).pipeThrough(
  new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      for (const byte of chunk) {
        bytes = byte === 10 ? 0 : bytes + 1;
        if (bytes > 10 * 1024 * 1024)
          throw new Error("ACP message exceeds 10 MB");
      }
      controller.enqueue(chunk);
    },
  })
);
const connection = connectAcp(
  app.agent,
  app.version,
  ndJsonStream(Writable.toWeb(process.stdout), input)
);
function stop() {
  connection.close();
  process.stdin.destroy();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  await connection.closed;
} finally {
  const force = setTimeout(() => process.exit(1), 8_000);
  force.unref();
  try {
    await app.quiesce();
  } finally {
    await app.disposeSandboxVms();
    clearTimeout(force);
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}
