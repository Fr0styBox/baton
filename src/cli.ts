#!/usr/bin/env node
/** Entry point. The hook runs after many tool calls, so it loads as little as it can. */
const args = process.argv.slice(2);

if (args[0] === "hook") {
  const { hook } = await import("./hook.ts");
  await hook();
} else {
  const { main } = await import("./main.ts");
  const { UsageError } = await import("./usage.ts");
  try {
    process.exitCode = await main(args);
  } catch (error) {
    console.error(error instanceof UsageError ? `baton: ${error.message}` : error);
    process.exitCode = 2;
  }
}
