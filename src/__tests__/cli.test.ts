// src/__tests__/cli.test.ts
import { describe, it, expect, vi } from "vitest";
import { runCLI } from "../cli";
import * as path from "path";
import * as fs from "fs";

describe("CLI Tool Integration", () => {
  it("prints help when called with no args or --help", async () => {
    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    await runCLI(["--help"]);
    expect(consoleSpy).toHaveBeenCalled();
    const output = consoleSpy.mock.calls[0][0];
    expect(output).toContain("langgraph-zod CLI Tool");
    consoleSpy.mockRestore();
  });

  it("generates OpenAPI spec file via openapi command", async () => {
    const fixturePath = path.resolve(__dirname, "./fixtures/v1.js");
    const outPath = path.resolve(__dirname, "./fixtures/output-spec.json");

    if (fs.existsSync(outPath)) {
      fs.unlinkSync(outPath);
    }

    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    await runCLI(["openapi", fixturePath, "--out", outPath]);
    expect(consoleSpy).toHaveBeenCalledWith(`✅ OpenAPI spec saved to ${outPath}`);
    consoleSpy.mockRestore();

    expect(fs.existsSync(outPath)).toBe(true);
    const content = JSON.parse(fs.readFileSync(outPath, "utf-8"));
    expect(content.openapi).toBe("3.1.0");
    expect(content.paths).toHaveProperty("/invoke");

    // Clean up
    fs.unlinkSync(outPath);
  });

  it("detects breaking changes via diff command", async () => {
    const v1Path = path.resolve(__dirname, "./fixtures/v1.js");
    const v2Path = path.resolve(__dirname, "./fixtures/v2.js");

    const consoleSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, "exit").mockImplementation((code?: string | number | null | undefined): never => {
      throw new Error(`process.exit:${code}`);
    });

    try {
      await runCLI(["diff", v1Path, v2Path]);
    } catch (e) {
      expect((e as Error).message).toBe("process.exit:1");
    }

    const logs = consoleSpy.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(logs).toContain("Breaking Changes Detected");

    consoleSpy.mockRestore();
    exitSpy.mockRestore();
  });
});
