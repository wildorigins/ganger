import type { z } from "zod";
import type { ProviderGangerToolsPolicy } from "@ganger/protocol/provider-config";

export class GangerToolInputError extends Error {
  readonly status = 400;

  constructor(
    message: string,
    readonly issues?: z.ZodError["issues"],
  ) {
    super(message);
    this.name = "GangerToolInputError";
  }
}

export interface GangerToolExecutionContext {
  signal?: AbortSignal;
  sendUpdate?: (update: GangerToolResult) => void;
}

export interface GangerToolResult {
  content: Array<{ type: string; text?: string; [key: string]: unknown }>;
  structuredContent?: unknown;
  isError?: boolean;
}

export interface GangerToolConfig {
  title?: string;
  description?: string;
  inputSchema?: z.ZodRawShape | z.ZodType;
  outputSchema?: z.ZodRawShape;
}

export interface GangerToolDefinition extends GangerToolConfig {
  name: string;
  description: string;
  handler: (input: unknown, context: GangerToolExecutionContext) => Promise<GangerToolResult>;
}

export interface GangerToolCatalog {
  tools: ReadonlyMap<string, GangerToolDefinition>;
  getTool(name: string): GangerToolDefinition | undefined;
  executeTool(
    name: string,
    input: unknown,
    context?: GangerToolExecutionContext,
  ): Promise<GangerToolResult>;
}

export interface GangerToolRuntimeContext {
  callerAgentId?: string;
  gangerToolPolicy?: ProviderGangerToolsPolicy;
  enableVoiceTools?: boolean;
  voiceOnly?: boolean;
}

export type GangerToolCatalogFactory = (
  context: GangerToolRuntimeContext,
) => GangerToolCatalog | Promise<GangerToolCatalog>;
