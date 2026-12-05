// 팀 코드와 API 주소를 .env에서 읽는다(Node 전용. 브라우저 화면 index.html은 쓰지 않는다).
// 이미 환경 변수로 넣었으면 그 값이 이긴다. .env는 지금 폴더에서 위로 세 단계까지, 그다음 이 파일의 폴더에서 위로 세 단계까지 찾는다.
// 그래서 사전 준비 폴더 안에 키트를 풀었으면 그 폴더의 .env를 그대로 쓴다.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function find(start) {
  let dir = start;
  for (let i = 0; i < 4; i++) {
    const f = join(dir, ".env");
    if (existsSync(f)) return f;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

export const envFile = (!process.env.STRATA_URL || !process.env.STRATA_CODE) ? (find(process.cwd()) ?? find(dirname(fileURLToPath(import.meta.url)))) : null;
if (envFile) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
}
