import { describe, expect, it } from "vitest";
import { pickPreviewScript, previewUrl } from "@/project-setup/use-job-preview";

describe("pickPreviewScript", () => {
  const scripts = [
    { scriptName: "typecheck", type: "script" as const, port: null, lifecycle: "stopped" as const },
    { scriptName: "docs", type: "service" as const, port: 4100, lifecycle: "stopped" as const },
    { scriptName: "app", type: "service" as const, port: 4200, lifecycle: "running" as const },
  ];

  it("prefers the service Project setup names, else the first service", () => {
    expect(pickPreviewScript(scripts, "app")?.scriptName).toBe("app");
    expect(pickPreviewScript(scripts, "missing")?.scriptName).toBe("docs");
    expect(pickPreviewScript([scripts[0]!], "app")).toBeNull();
  });

  it("gives Preview the app's address only once it runs", () => {
    expect(previewUrl(scripts[2]!)).toBe("http://localhost:4200");
    expect(previewUrl(scripts[1]!)).toBeNull();
    expect(previewUrl(null)).toBeNull();
  });
});
