import { createRequire } from "node:module";
import * as pluginSharedRuntime from "@ganger/plugin";
import * as pluginProviderRuntime from "@ganger/plugin/server/provider";
import * as pluginAcpRuntime from "@ganger/plugin/server/acp";
import * as pluginUsageRuntime from "@ganger/plugin/server/usage";
import * as pluginServerRuntime from "@ganger/plugin/server";
import type { PluginServerContribution } from "@ganger/plugin/server";
import * as zod from "zod";
import { isPluginClientOnlySdkSpecifier } from "./plugin-sdk-specifiers.js";

const nodeRequire = createRequire(import.meta.url);

function runtimeRequire(name: string): unknown {
  if (isPluginClientOnlySdkSpecifier(name)) {
    throw new Error(`${name} is available only in plugin client code`);
  }
  if (name === "@ganger/plugin") return pluginSharedRuntime;
  if (name === "@ganger/plugin/server") return pluginServerRuntime;
  if (name === "@ganger/plugin/server/provider") return pluginProviderRuntime;
  if (name === "@ganger/plugin/server/acp") return pluginAcpRuntime;
  if (name === "@ganger/plugin/server/usage") return pluginUsageRuntime;
  if (name === "zod") return zod;
  if (name === "@ganger/plugin/client/host")
    throw new Error(`${name} is private to the app host`);
  return nodeRequire(name);
}

export function evaluateBundle(bundle: string): PluginServerContribution {
  const evaluate: (source: string) => unknown = globalThis.eval;
  const factory = evaluate(bundle);
  if (typeof factory !== "function") throw new Error("Plugin server bundle is not executable");
  const exports = factory(runtimeRequire);
  const setup =
    exports !== null && typeof exports === "object" ? Reflect.get(exports, "default") : undefined;
  if (typeof setup !== "function") {
    throw new Error("Plugin server bundle must default export a function");
  }
  return setup as PluginServerContribution;
}
