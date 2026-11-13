import { log } from "@clack/prompts";
import { Command } from "commander";
import chalk from "chalk";
import { generateLocalPairingOffer } from "@ganger/server/pairing";
import { readDaemonInstance } from "@ganger/server/daemon-control";
import {
  readPersistedConfig,
  editPersistedConfig,
  resolveConfigFromPersisted,
} from "@ganger/server/configuration";
import { connectToDaemon } from "../../utils/client.js";
import type { DaemonTarget } from "../../utils/daemon-target.js";
import { addJsonAndDaemonHostOptions, withGlobalOptions } from "../../utils/command-options.js";
import { formatPairingInstructions } from "../../output/pairing.js";

interface PairOptions {
  daemonTarget: DaemonTarget;
  home?: string;
  json?: boolean;
  homeNetwork?: boolean;
}

export interface PairCommandOutput {
  columns: number | undefined;
  writeStdout(message: string): void;
  writeStderr(message: string): void;
  setExitCode(code: number): void;
  success(message: string): void;
}

export interface PairingOffer {
  /** False while only this PC can reach the daemon. */
  available: boolean;
  url: string | null;
  qr: string | null;
}

const PAIRING_DAEMON_RPC_TIMEOUT_MS = 1500;
const DEFAULT_DAEMON_PORT = 6767;

function createProcessOutput(): PairCommandOutput {
  return {
    columns: process.stdout.columns,
    writeStdout(message) {
      process.stdout.write(message);
    },
    writeStderr(message) {
      process.stderr.write(message);
    },
    setExitCode(code) {
      process.exitCode = code;
    },
    success(message) {
      log.success(message);
    },
  };
}

export function pairCommand(): Command {
  return addJsonAndDaemonHostOptions(
    new Command("pair").description("Print the daemon pairing QR code and link"),
  )
    .option(
      "--home-network",
      "Let devices on this home network reach this PC over the encrypted channel (restart the daemon to apply)",
    )
    .action(
      withGlobalOptions((options: PairOptions, _command: Command) => runPairCommand(options)),
    );
}

export async function resolveLocalPairingOffer(options: {
  gangerHome: string;
}): Promise<PairingOffer> {
  const instance = await readDaemonInstance(options.gangerHome);
  if (instance) return resolveDaemonPairingOffer({ kind: "instance", home: options.gangerHome });
  const config = resolveConfigFromPersisted(
    options.gangerHome,
    readPersistedConfig(options.gangerHome, { defaultsIfMissing: true }),
    { env: {} },
  );
  return generateLocalPairingOffer({
    gangerHome: options.gangerHome,
    listen: config.listen,
    includeQr: true,
  });
}

async function resolveDaemonPairingOffer(target: DaemonTarget): Promise<PairingOffer> {
  const client = await connectToDaemon({
    target,
    timeout: PAIRING_DAEMON_RPC_TIMEOUT_MS,
  });

  try {
    const serverInfo = client.getLastServerInfoMessage();
    if (serverInfo?.features?.daemonStatusRpc !== true) {
      throw new Error("Update the daemon before pairing from this command.");
    }
    const offer = await client.getDaemonPairingOffer({ timeout: PAIRING_DAEMON_RPC_TIMEOUT_MS });
    return {
      available: offer.available,
      url: offer.url || null,
      qr: offer.qr ?? null,
    };
  } finally {
    await client.close().catch(() => undefined);
  }
}

/**
 * Listens on every interface of this PC, keeping the port. Only the encrypted
 * channel answers other devices; the daemon refuses everything else from them.
 */
export function openToHomeNetwork(gangerHome: string): string {
  const persisted = readPersistedConfig(gangerHome, { defaultsIfMissing: true });
  const current = persisted.daemon?.listen ?? `127.0.0.1:${DEFAULT_DAEMON_PORT}`;
  const port = /:(\d+)$/.exec(current)?.[1] ?? String(DEFAULT_DAEMON_PORT);
  const listen = `0.0.0.0:${port}`;
  editPersistedConfig(gangerHome, "daemon.listen", { value: listen });
  return listen;
}

export function printThisPcOnlyGuidance(): void {
  console.log("Only this PC can reach the daemon, so there is nothing to pair with yet.");
  console.log(
    "To pair a phone on this network, run: ganger daemon pair --home-network, then restart the daemon.",
  );
  console.log("Over your own VPN (Tailscale or WireGuard), set daemon.listen to the VPN address.");
}

export async function runPairCommand(options: PairOptions): Promise<void> {
  const output = createProcessOutput();
  const target = options.daemonTarget;

  if (options.homeNetwork) {
    if (target.kind !== "instance") {
      output.writeStderr(`${chalk.red("--home-network only changes a daemon on this PC.")}\n`);
      output.setExitCode(1);
      return;
    }
    const listen = openToHomeNetwork(target.home);
    output.writeStderr(
      `Daemon will listen on ${listen}. Restart it to apply: ganger daemon restart\n`,
    );
  }

  const offline = target.kind === "instance" && !(await readDaemonInstance(target.home));
  const pairing =
    target.kind === "instance"
      ? await resolveLocalPairingOffer({ gangerHome: target.home })
      : await resolveDaemonPairingOffer(target);

  if (offline)
    output.writeStderr(
      `Offline pairing offer. Start with: ganger daemon start --home ${JSON.stringify(target.kind === "instance" ? target.home : "")}\n`,
    );

  outputPairingResult(pairing, options, output);
}

function outputPairingResult(
  pairing: PairingOffer,
  options: PairOptions,
  output: PairCommandOutput,
): void {
  if (!pairing.available || !pairing.url) {
    const message = "Only this PC can reach the daemon, so there is nothing to pair with.";
    const action = "Run ganger daemon pair --home-network, then restart the daemon.";
    if (options.json) {
      output.writeStderr(`${JSON.stringify({ code: "THIS_PC_ONLY", message, action })}\n`);
    } else {
      output.writeStderr(`${chalk.red(message)}\n`);
      output.writeStderr(`${chalk.yellow(action)}\n`);
    }
    output.setExitCode(1);
    return;
  }

  if (options.json) {
    output.writeStdout(
      `${JSON.stringify({ available: pairing.available, url: pairing.url, qr: pairing.qr }, null, 2)}\n`,
    );
    return;
  }

  output.writeStdout(
    formatPairingInstructions({
      url: pairing.url,
      qr: pairing.qr,
      columns: output.columns,
    }),
  );
}
