import { spawn } from "node:child_process";
import { once } from "node:events";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { QBittorrentDownloadProvider } from "../../src/plugins/storage/qbittorrent/downloads.ts";

/** Only run in a fresh network namespace with loopback enabled. */
export async function startIsolatedDownloads(
  binary: string,
  dir: string,
  run: (fixture: {
    provider: QBittorrentDownloadProvider;
    active: string;
    paused: string;
    writes: string[];
    setActive: (running: boolean) => Promise<void>;
    stop: () => Promise<void>;
  }) => Promise<void>
) {
  const addresses = Object.values(networkInterfaces()).flat();
  if (!addresses.length || addresses.some((address) => !address?.internal))
    throw new Error(
      "Run the download smoke test in a loopback-only network namespace"
    );
  const active = "ab".repeat(20);
  const paused = "cd".repeat(20);
  const name = `sample_${active}_${paused.toUpperCase()}_copy`;
  const server = spawn(
    binary,
    [
      "--confirm-legal-notice",
      `--profile=${dir}`,
      "--webui-port=19122",
      "--add-stopped=true",
      `--save-path=${join(dir, name)}`,
      `--category=${name}`,
      ...[active, paused].map((id) => `magnet:?xt=urn:btih:${id}&dn=${name}`),
    ],
    {
      cwd: dir,
      env: {
        HOME: dir,
        LC_ALL: "C.UTF-8",
        PATH: process.env.PATH,
        LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
      },
    }
  );
  const closed = once(server, "close");
  const stop = async () => {
    if (!server.killed) server.kill();
    await closed;
  };
  try {
    let output = "";
    server.stdout.on("data", (chunk) => {
      output += chunk;
    });
    const password = await vi.waitFor(
      () => {
        const match =
          /temporary password is provided for this session: (\S+)\s/.exec(
            output
          );
        if (!match)
          throw new Error("Expected qBittorrent 5.x temporary Web UI password");
        return match[1]!;
      },
      { timeout: 5000 }
    );
    const options = {
      baseUrl: "http://127.0.0.1:19122",
      username: "admin",
      password,
    };
    const setup = new QBittorrentDownloadProvider(options);
    await vi.waitFor(async () => {
      const items = await setup.list({});
      if (
        items.length !== 2 ||
        items.some(
          (item) =>
            item.name !== name ||
            item.category !== name ||
            !item.savePath?.includes(name) ||
            item.phase !== "paused"
        )
      )
        throw new Error(
          "Expected two stopped same-name torrents with embedded ids"
        );
    });
    async function setActive(running: boolean) {
      await (running ? setup.resume([active]) : setup.pause([active]));
      await vi.waitFor(
        async () => {
          const item = await setup.get(active);
          if (item?.phase !== (running ? "downloading" : "paused"))
            throw new Error(`Unexpected download phase ${item?.phase}`);
        },
        { timeout: 5000 }
      );
    }
    await setActive(true);
    const writes: string[] = [];
    const provider = new QBittorrentDownloadProvider({
      ...options,
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (init?.method === "POST" && path.includes("/torrents/"))
          writes.push(`${path}?${String(init.body)}`);
        return fetch(url, init);
      },
    });
    await run({ provider, active, paused, writes, setActive, stop });
  } finally {
    await stop();
  }
}
