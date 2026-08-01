// src/cli.ts
// CLI tool for langgraph-zod

import { generateOpenAPISpec } from "./openapi";
import { GraphSchemaRegistry } from "./registry";
import createJITI from "jiti";

const jiti = createJITI(__filename, { interopDefault: true });

function loadUserModule(filePath: string): any {
  const fullPath = require("path").resolve(process.cwd(), filePath);
  try {
    return jiti(fullPath);
  } catch {
    return require(fullPath);
  }
}

export async function runCLI(args: string[]) {
  const command = args[0];

  if (!command || command === "--help" || command === "-h" || command === "help") {
    console.log(`
  langgraph-zod CLI Tool v0.2.0

  Usage:
    $ npx langgraph-zod <command> [options]

  Commands:
    openapi <file> [--out spec.json]  Export OpenAPI 3.1 schema from exported graph schemas (.ts or .js)
    diff <fileA> <fileB>              Compare two schema definitions and highlight breaking changes
    help                              Show this help message

  Examples:
    $ npx langgraph-zod openapi ./src/schemas.ts --out openapi.json
    $ npx langgraph-zod diff ./schemas.v1.ts ./schemas.v2.ts
`);
    return;
  }

  if (command === "openapi") {
    const filePath = args[1];
    const outFlagIndex = args.indexOf("--out");
    const outFile = outFlagIndex !== -1 ? args[outFlagIndex + 1] : undefined;

    if (!filePath) {
      console.error("Error: Please specify a file path. Example: npx langgraph-zod openapi ./src/schemas.ts");
      process.exit(1);
    }

    try {
      const mod = loadUserModule(filePath);
      const schemas = mod.schemas || mod.default || mod;

      if (!schemas.inputSchema || !schemas.outputSchema) {
        console.error("Error: Specified module does not export { inputSchema, outputSchema }");
        process.exit(1);
      }

      const spec = generateOpenAPISpec(
        { inputSchema: schemas.inputSchema, outputSchema: schemas.outputSchema },
        { title: "LangGraph Agent API", version: "1.0.0" }
      );

      const jsonStr = JSON.stringify(spec, null, 2);
      if (outFile) {
        require("fs").writeFileSync(outFile, jsonStr, "utf-8");
        console.log(`✅ OpenAPI spec saved to ${outFile}`);
      } else {
        console.log(jsonStr);
      }
    } catch (err) {
      console.error(`❌ Failed to generate OpenAPI spec: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
    return;
  }

  if (command === "diff") {
    const fileA = args[1];
    const fileB = args[2];

    if (!fileA || !fileB) {
      console.error("Error: Please specify two file paths. Example: npx langgraph-zod diff ./v1.ts ./v2.ts");
      process.exit(1);
    }

    try {
      const modA = loadUserModule(fileA);
      const modB = loadUserModule(fileB);

      const schemasA = modA.schemas || modA.default || modA;
      const schemasB = modB.schemas || modB.default || modB;

      const registry = new GraphSchemaRegistry();
      registry.register("Graph", "1.0.0", schemasA);
      registry.register("Graph", "2.0.0", schemasB);

      const diffResult = registry.diff("Graph", "1.0.0", "2.0.0");

      console.log(`\n🔍 Schema Diff Analysis:`);
      console.log(`  Added Keys:   ${diffResult.addedKeys.length > 0 ? diffResult.addedKeys.join(", ") : "None"}`);
      console.log(`  Removed Keys: ${diffResult.removedKeys.length > 0 ? diffResult.removedKeys.join(", ") : "None"}`);
      console.log(`  Changed Keys: ${diffResult.changedKeys.length > 0 ? diffResult.changedKeys.join(", ") : "None"}`);
      console.log(`  Breaking:     ${diffResult.isBreaking ? "⚠️  YES (Breaking Changes Detected)" : "✅ NO"}`);
      console.log(`\nSummary:\n  ${diffResult.summary}\n`);

      if (diffResult.isBreaking) {
        process.exit(1);
      }
    } catch (err) {
      console.error(`❌ Diff failed: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
    return;
  }

  console.error(`Unknown command: ${command}. Run 'npx langgraph-zod help' for usage.`);
  process.exit(1);
}

if (require.main === module) {
  runCLI(process.argv.slice(2));
}
