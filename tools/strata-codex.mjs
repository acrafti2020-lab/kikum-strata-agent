// Start the installed Codex CLI with STRATA MCP for this process.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const teamDir = fileURLToPath(new URL("../", import.meta.url));
process.chdir(teamDir);
await import("../starter/env.mjs");
const base = process.env.STRATA_URL?.trim().replace(/\/+$/, "");
const token = process.env.STRATA_CODE?.trim();
if (!base?.startsWith("https://") || !token || token.includes("XXXX")) {
  console.error("팀 폴더의 .env에 STRATA_URL과 STRATA_CODE를 설정하세요.");
  process.exit(1);
}

const project = fileURLToPath(new URL("../../STRATA/", import.meta.url));
const args = [
  "-c", `mcp_servers.strata.url=${JSON.stringify(base + "/mcp")}`,
  "-c", 'mcp_servers.strata.bearer_token_env_var="STRATA_CODE"',
  ...process.argv.slice(2),
];
const result = spawnSync("codex", args, { cwd: project, stdio: "inherit" });
if (result.error) console.error(`Codex CLI를 시작하지 못했습니다 (${result.error.code}).`);
process.exitCode = result.status ?? 1;
