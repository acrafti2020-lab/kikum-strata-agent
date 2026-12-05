// FDE톤 #1 준비 확인. 대회가 시작할 때 막히지 않을 만큼 이 노트북과 이 폴더가 준비됐는지 하나씩 봅니다.
// 서버에는 읽기 요청만 보내며 아무것도 바꾸지 않습니다. 의존성 없이 Node만으로 돕니다.
//
// 쓰는 법(이 폴더에서):
//   node ready.mjs            한 번 확인(1분 안에 끝납니다)
//   node ready.mjs --long     12분 동안 30초마다 서버에 닿는지 봅니다(절전·와이파이 끊김 확인)
//   node ready.mjs --long 20  분을 바꿀 때
//
// API 주소와 팀 코드는 이 폴더의 .env(STRATA_URL, STRATA_CODE)나 같은 이름의 환경 변수에서 읽습니다.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const MIN_NODE = 18;
const GOOD_NODE = [20, 6]; // 권하는 판의 아래 끝
const TIMEOUT_MS = 15000;

const rows = [];
const ok = (what, note = "") => rows.push(["ok", what, note]);
const warn = (what, note) => rows.push(["warn", what, note]);
const fail = (what, note) => rows.push(["fail", what, note]);
const MARK = { ok: "[됨]", warn: "[주의]", fail: "[안 됨]" };
function print() {
  for (const [k, what, note] of rows) console.log(`${MARK[k]} ${what}${note ? `\n       ${note}` : ""}`);
  const bad = rows.filter((r) => r[0] === "fail").length;
  const care = rows.filter((r) => r[0] === "warn").length;
  console.log("");
  console.log(bad ? `준비가 덜 됐습니다: 안 됨 ${bad}개${care ? `, 주의 ${care}개` : ""}. 위의 안내대로 고친 뒤 다시 실행해 주세요.`
    : `준비 완료입니다. 대회 날 이 폴더에서 바로 시작할 수 있습니다.${care ? ` [주의] ${care}개는 당일 전에 정리해 두면 더 좋습니다(참가에는 지장 없음).` : ""}`);
  return bad ? 1 : 0;
}

// ── .env 읽기(이미 환경 변수가 있으면 그것이 먼저) ──
function loadEnv() {
  const file = join(HERE, ".env");
  if (!existsSync(file)) return false;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    const v = m[2].replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
  return true;
}

// 1. Node
const [maj, min] = process.versions.node.split(".").map(Number);
if (maj < MIN_NODE) fail(`Node ${process.versions.node}`, `${MIN_NODE} 이상이 필요합니다. nodejs.org에서 LTS(22 이상)를 설치하고 터미널을 새로 연 뒤 다시 실행해 주세요.`);
else if (maj < GOOD_NODE[0] || (maj === GOOD_NODE[0] && min < GOOD_NODE[1])) warn(`Node ${process.versions.node}`, "돌아가지만 오래된 판입니다. LTS(22 이상)를 권합니다.");
else ok(`Node ${process.versions.node}`);

// 2. API 주소와 팀 코드
// 팀 코드가 .env를 읽기 전부터 환경 변수에 있었으면 명령줄에 붙여 실행했을 수 있다(그러면 같은 컴퓨터의 프로세스 목록에 보인다. 12-03 리허설 R32-104)
const codeFromShell = (process.env.STRATA_CODE ?? "").trim() !== "";
const hasEnvFile = loadEnv();
const url = (process.env.STRATA_URL ?? "").trim().replace(/\/+$/, "");
const code = (process.env.STRATA_CODE ?? "").trim();
let keysOk = false;
if (!hasEnvFile && !url && !code) fail("API 주소와 팀 코드", ".env.example을 복사해 .env를 만들고 팀 코드를 넣어 주세요. 맥: cp .env.example .env 뒤 open -e .env · 윈도우: copy .env.example .env 뒤 notepad .env");
else if (!/^https:\/\//.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(url)) fail("API 주소(STRATA_URL)", url ? `https://로 시작해야 합니다: ${url}` : ".env에 STRATA_URL이 비어 있습니다.");
else if (!code || code.includes("XXXX")) fail("팀 코드(STRATA_CODE)", ".env의 STRATA_CODE=T-XXXX-XXXX에서 T-XXXX-XXXX만 받은 팀 코드로 바꾸고 저장해 주세요.");
else if (/[<>〈〉"'“”‘’\s]/.test(code)) fail("팀 코드(STRATA_CODE)", "꺾쇠(< >)나 따옴표, 빈칸이 들어 있습니다. 팀 코드만 그대로 넣어 주세요.");
else { keysOk = true; ok("API 주소와 팀 코드가 있습니다", hasEnvFile && !codeFromShell ? ".env에서 읽었습니다" : "환경 변수에서 읽었습니다"); }
if (keysOk && codeFromShell) warn("팀 코드를 환경 변수로 넘겼습니다", "팀 코드는 .env로만 넣어 주세요. 명령줄에 붙여 실행하면(STRATA_CODE=… node …) 같은 컴퓨터의 프로세스 목록에 그대로 보입니다.");

// 3. 팀 코드가 저장소에 올라가지 않게
if (hasEnvFile) {
  const ignore = existsSync(join(HERE, ".gitignore")) ? readFileSync(join(HERE, ".gitignore"), "utf8") : "";
  if (/^\s*\.env\s*$/m.test(ignore)) ok(".env는 git에 올라가지 않습니다(.gitignore)");
  else fail(".env가 .gitignore에 없습니다", "팀 코드가 저장소에 올라갈 수 있습니다. .gitignore에 .env 한 줄을 넣어 주세요.");
}

// 4. 이 폴더에 파일을 쓸 수 있나(대회 날 프로그램이 이 폴더에 파일을 남깁니다)
try {
  const probe = join(HERE, ".ready-write-test");
  writeFileSync(probe, "ok");
  unlinkSync(probe);
  ok("이 폴더에 파일을 쓸 수 있습니다");
} catch (err) {
  fail("이 폴더에 파일을 쓸 수 없습니다", `${err?.code ?? err}. 홈 폴더 바로 아래처럼 쓰기 권한이 있는 곳으로 옮겨 주세요. iCloud·OneDrive 같은 동기화 폴더는 피합니다.`);
}

// 5. git과 원격 저장소(노트북이 멈춰도 다른 노트북에서 같은 코드를 다시 실행하려고)
const git = (args) => execFileSync("git", args, { cwd: HERE, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
// 맥에서 개발자 도구 없이 git을 부르면 설치 창이 뜬다. 먼저 xcode-select로 조용히 본다
const macNoTools = process.platform === "darwin" && (() => { try { execFileSync("xcode-select", ["-p"], { stdio: "ignore" }); return false; } catch { return true; } })();
try {
  if (macNoTools) throw new Error("no command line tools");
  git(["--version"]);
  let inRepo = false;
  try { inRepo = git(["rev-parse", "--is-inside-work-tree"]) === "true"; } catch { /* 저장소 아님 */ }
  if (!inRepo) warn("이 폴더가 git 저장소가 아닙니다", "git init 뒤 팀의 원격 저장소를 붙여 두면 당일 다른 노트북에서 바로 이어 받을 수 있습니다.");
  else {
    const remote = (() => { try { return git(["remote"]); } catch { return ""; } })();
    if (!remote) warn("원격 저장소가 붙어 있지 않습니다", "git remote add origin <팀 저장소 주소>로 붙이고 한 번 push해 봅니다.");
    else ok("git 저장소와 원격 저장소가 있습니다");
    try {
      if (hasEnvFile && git(["ls-files", ".env"])) fail(".env가 이미 git에 올라가 있습니다", "git rm --cached .env 뒤 커밋해 주세요. 팀 코드는 저장소에 올리지 않습니다.");
    } catch { /* 넘어감 */ }
  }
} catch {
  warn("git이 없습니다", macNoTools ? "터미널에서 xcode-select --install로 설치해 두면 코드를 팀원과 나누고 다른 노트북에서 다시 실행하기 쉽습니다." : "git-scm.com에서 설치해 두면 코드를 팀원과 나누고 다른 노트북에서 다시 실행하기 쉽습니다.");
}

// 6. 대회 서버
async function ping() {
  const t0 = Date.now();
  try {
    const res = await fetch(`${url}/api/state`, { headers: { Authorization: `Bearer ${code}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    let body = {};
    try { body = await res.json(); } catch { /* 본문 없음 */ }
    return { status: res.status, code: body.code, team: body.team?.name, ms: Date.now() - t0, retry: Number(res.headers.get("retry-after")) || 0 };
  } catch (err) {
    const cause = err?.cause?.code ?? err?.cause?.message;
    return { error: err?.name === "TimeoutError" ? `${TIMEOUT_MS / 1000}초 동안 응답 없음` : [err?.message ?? String(err), cause].filter(Boolean).join(" · "), ms: Date.now() - t0 };
  }
}
const reached = (r) => r.status === 200 || (r.status === 423 && r.code === "NOT_STARTED") || (r.status === 403 && r.code === "TOOL_LOCKED");

if (keysOk) {
  const r = await ping();
  if (reached(r)) ok(`대회 서버에 닿고 팀 코드가 맞습니다(${r.ms}ms)`, r.status === 423 ? "연결됨(행사 시작 전)" : r.team ? `팀 「${r.team}」` : "");
  else if (r.error) fail("대회 서버에 닿지 않습니다", `${r.error}. 회사 보안 프로그램이나 프록시가 막고 있을 수 있습니다. 휴대폰 테더링으로 한 번 더 해 보고, 그래도 안 되면 이 출력 전체를 안내 메일의 문의처로 보내 주세요.`);
  else if (r.status === 401) fail("서버에는 닿았지만 팀 코드가 맞지 않습니다", "받은 팀 코드를 다시 확인해 주세요.");
  else if (r.status === 429) warn("서버가 잠깐 요청을 받지 않습니다(429)", `${r.retry || 10}초 뒤 다시 실행해 주세요.`);
  else fail(`서버에는 닿았지만 예상하지 못한 응답입니다: ${r.status} ${r.code ?? ""}`.trim(), "이 출력 전체를 안내 메일의 문의처로 보내 주세요.");
}

let exit = print();

// --long: 오래 켜 둬도 끊기지 않는지(절전, 화면 잠금, 와이파이 바뀜)
const li = process.argv.indexOf("--long");
if (li >= 0 && keysOk && exit === 0) {
  const minutes = Math.max(1, Number(process.argv[li + 1]) || 12);
  const STEP = 30_000;
  console.log(`\n${minutes}분 동안 30초마다 서버에 닿는지 봅니다. 대회 날처럼 노트북을 그대로 두세요(덮개를 닫거나 잠그면 무엇이 끊기는지도 여기서 보입니다). 멈추려면 Ctrl+C.`);
  const end = Date.now() + minutes * 60_000;
  let last = Date.now();
  let misses = 0, sleeps = 0, n = 0;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, STEP));
    const now = Date.now();
    if (now - last > STEP * 3) { sleeps++; console.log(`  ${new Date(now).toLocaleTimeString("ko-KR", { hour12: false })}  [안 됨] ${Math.round((now - last) / 1000)}초 동안 이 프로그램이 멈춰 있었습니다(절전·잠자기)`); }
    last = now;
    const r = await ping();
    n++;
    if (reached(r)) console.log(`  ${new Date(now).toLocaleTimeString("ko-KR", { hour12: false })}  [됨] ${r.ms}ms`);
    else { misses++; console.log(`  ${new Date(now).toLocaleTimeString("ko-KR", { hour12: false })}  [안 됨] ${r.error ?? `${r.status} ${r.code ?? ""}`}`); }
  }
  console.log("");
  if (!sleeps && !misses) console.log(`${minutes}분 동안 끊기지 않았습니다(${n}번 모두 닿음). 대회 날도 이 설정 그대로 두면 됩니다.`);
  else {
    if (sleeps) console.log(`노트북이 ${sleeps}번 잠들었습니다. 전원에 꽂은 채로 절전·잠자기를 꺼 주세요(맥: 터미널에서 caffeinate -dims node ready.mjs --long 로도 확인할 수 있습니다. 윈도우: 설정 > 전원 > 화면과 절전 「안 함」).`);
    if (misses) console.log(`${n}번 가운데 ${misses}번 닿지 않았습니다. 와이파이가 바뀌거나 끊기는지 보고, 휴대폰 테더링으로도 한 번 해 보세요.`);
    exit = 1;
  }
}
process.exit(exit);
