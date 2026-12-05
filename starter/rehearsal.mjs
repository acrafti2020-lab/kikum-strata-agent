// SAMPLE 전용 로컬 연습. 실제 대회 계산기·API·점수·정답이 아니다. rehearsal-README.md를 먼저 읽는다.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { planProblem, planFits, workerHandle } from "./agent.mjs";

const worldText = readFileSync(new URL("./rehearsal-world.json", import.meta.url), "utf8");
const W = JSON.parse(worldText);
const WORLD_HASH = createHash("sha256").update(worldText).digest("hex");
const FORMAT = "sample-rehearsal-1";
const EMPTY = { records: [], levers: {}, actions: [] };
const DEFS = { levers: [], actions: [{ key: "reorder_scale", label: "리오더 배수", kind: "number", min: 0, max: 2, step: 0.1, nullable: true }] };
const copy = (v) => JSON.parse(JSON.stringify(v));
const year = { id: W.id, label: "SAMPLE 합성 연습", practice: false };
const initial = () => ({ stock: W.initial_stock, sold: 0, stockoutDays: 0, scale: null, memory: null, decisions: 0 });
const skuOf = (s) => ({
  sku_id: W.sku_id, name: "SAMPLE 연습 상품", category: "SAMPLE", price: 0, unit_cost: 0,
  moq: 1, factory_leadtime_days: W.days_per_round, is_bestseller: false, launched: true,
  scheduled: true, recalled: false, on_hand: s.stock, in_inspection: 0, reserved: 0,
  on_order: [], sold_7d: s.sold, stockout_days_7d: s.stockoutDays, ad_daily: 0, ad_top: false,
  overrides: { reorder_scale: s.scale },
});
function inputOf(s, index) {
  const round = { index, day: index * W.days_per_round, of: W.daily_demand.length,
    next_day: index + 1 < W.daily_demand.length ? (index + 1) * W.days_per_round : null, done: false };
  return copy({ round, state: { year, open: true, round, generation: 0, terms: {}, signals: {},
    signals_first: {}, left_policy: [], day_actions: [], levers: {}, lever_from: {}, actions: ["reorder_scale"], decisions: s.decisions },
  skus: [skuOf(s)], base: [skuOf(initial())], tables: {}, inbox: { year, docs: [], forms: [] },
  fresh: [], memory: s.memory, defs: DEFS });
}
function problem(plan, input) {
  const bad = planProblem(plan) ?? planFits(plan, input, DEFS);
  if (bad) return "invalid";
  // 지원하지 않는 실제 대회 출력을 성공처럼 버리지 않는다. 정책 null 의미도 흉내 내지 않는다.
  if (plan.records.length || Object.keys(plan.levers).length || plan.handoffs?.length) return "unsupported";
  return null;
}
function advance(before, plan, index) {
  const s = copy(before);
  // 같은 상품·같은 조치는 마지막 값. 생략은 유지, null은 회사 정책으로 돌아감.
  for (const action of plan.actions) s.scale = action.value;
  if (Object.hasOwn(plan, "memory")) s.memory = copy(plan.memory);
  s.decisions += plan.actions.length ? 1 : 0;
  s.sold = 0;
  s.stockoutDays = 0;
  for (let day = 0; day < W.days_per_round; day++) {
    const demand = W.daily_demand[index];
    const sold = Math.min(s.stock, demand);
    s.stock -= sold;
    s.sold += sold;
    if (sold < demand) s.stockoutDays++;
  }
  // 연습에서만: 이번 구간 첫날 정기 발주, 구간 끝에 전량 도착. 수요를 지난 뒤 재고에 더한다.
  const arrived = Math.round(W.regular_order_units * (s.scale ?? W.company_scale));
  s.stock += arrived;
  return { state: s, arrived };
}
function replay(entries) {
  if (!Array.isArray(entries) || entries.length > W.daily_demand.length) throw new Error("연습 체크포인트의 턴 목록이 잘못됐습니다");
  let state = initial();
  const trace = [];
  for (const [index, entry] of entries.entries()) {
    const input = inputOf(state, index);
    if (entry.index !== index || !["ok", "failed", "timeout", "invalid", "unsupported"].includes(entry.status))
      throw new Error("연습 체크포인트의 턴 순서·상태가 잘못됐습니다");
    if (entry.status === "ok" ? problem(entry.plan, input) : entry.plan !== null)
      throw new Error("연습 체크포인트의 판단 결과가 잘못됐습니다");
    const next = advance(state, entry.plan ?? EMPTY, index);
    trace.push({ index, status: entry.status, before: skuOf(state), plan: entry.plan,
      after: skuOf(next.state), arrived: next.arrived });
    state = next.state;
  }
  return { state, trace };
}
function fingerprint(moduleUrl, sources) {
  const files = [...new Set([import.meta.url, new URL("./agent.mjs", import.meta.url).href,
    new URL("./strata.mjs", import.meta.url).href, String(moduleUrl), ...sources.map((p) => pathToFileURL(resolve(p)).href)])];
  const h = createHash("sha256");
  for (const url of files) { const bytes = readFileSync(new URL(url)); h.update(String(bytes.length)).update(":").update(bytes); }
  return h.digest("hex");
}
function load(path, hash) {
  if (!existsSync(path)) return { format: FORMAT, world: WORLD_HASH, source: hash, turns: [] };
  const saved = JSON.parse(readFileSync(path, "utf8"));
  if (saved.format !== FORMAT || saved.world !== WORLD_HASH || saved.source !== hash)
    throw new Error("연습 코드·세계가 체크포인트와 다릅니다. 새 파일 이름으로 처음부터 연습하세요");
  replay(saved.turns); // 파손된 진행을 임의로 1턴으로 되돌리지 않는다.
  return saved;
}
function save(path, data) {
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(temp, path); // 판단·memory·닫힌 턴을 같은 파일로 교체한다.
  } finally { rmSync(temp, { force: true }); }
}
async function judge(fn, input, ms) {
  const ctl = new AbortController();
  const deadline = Date.now() + ms;
  let timer, timedOut = false;
  try {
    const raw = await Promise.race([
      Promise.resolve().then(() => fn(input, { signal: ctl.signal, deadline })),
      new Promise((_, reject) => { timer = setTimeout(() => {
        timedOut = true; ctl.abort(); reject(new Error("timeout"));
      }, ms); }),
    ]);
    const status = problem(raw, input);
    return status ? { status, plan: null } : { status: "ok", plan: copy(raw) };
  } catch { return { status: timedOut ? "timeout" : "failed", plan: null }; }
  finally { clearTimeout(timer); }
}

/** 실제 대회 서버와 별개인 한 프로세스의 로컬 연습. 같은 체크포인트를 동시에 열지 않는다. */
export async function runRehearsal({ checkpoint, moduleUrl = new URL("./agent.mjs", import.meta.url),
  sources = [], handleMs = 5000, crashAfterCommit = null, log = console.log } = {}) {
  if (!checkpoint) throw new Error("연습 체크포인트 파일 이름이 필요합니다");
  if (!Number.isFinite(handleMs) || handleMs <= 0 || handleMs > 2_147_483_647)
    throw new Error("handleMs는 0보다 크고 2147483647 이하인 유한한 밀리초여야 합니다");
  if (crashAfterCommit !== null && (!Number.isInteger(crashAfterCommit) || crashAfterCommit < 1 || crashAfterCommit > W.daily_demand.length))
    throw new Error("중단할 턴은 1~3입니다");
  const path = resolve(checkpoint);
  const hash = fingerprint(moduleUrl, sources);
  const saved = load(path, hash);
  const resumedFrom = saved.turns.length;
  const fn = workerHandle(String(moduleUrl));
  for (let index = resumedFrom; index < W.daily_demand.length; index++) {
    if (fingerprint(moduleUrl, sources) !== hash) throw new Error("연습 중 코드가 바뀌었습니다. 새 체크포인트로 다시 연습하세요");
    const { state } = replay(saved.turns);
    const result = await judge(fn, inputOf(state, index), handleMs);
    if (fingerprint(moduleUrl, sources) !== hash) throw new Error("연습 중 코드가 바뀌어 이번 판단은 저장하지 않았습니다");
    saved.turns.push({ index, ...result });
    save(path, saved);
    // 저장은 됐지만 완료 메시지를 못 본 상황. 재시작은 닫힌 턴을 다시 호출하지 않는다.
    if (index + 1 === crashAfterCommit) throw new Error(`SAMPLE 실패 주입: ${index + 1}턴 저장 뒤 중단했습니다. 같은 명령에서 --crash-after만 빼고 다시 켜세요`);
    const row = replay(saved.turns).trace.at(-1);
    log(`SAMPLE ${index + 1}턴 ${row.status}: 재고 ${row.before.on_hand} → ${row.after.on_hand}, 판매 ${row.after.sold_7d}, 구간 끝 도착 ${row.arrived}`);
  }
  const { trace } = replay(saved.turns);
  return { scope: "SAMPLE_ONLY", resumedFrom, completed: trace.length, trace,
    judgmentFailures: trace.filter((r) => r.status !== "ok").length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const opt = { checkpoint: ".sample-rehearsal.json", sources: [] };
  try {
    while (args.length) {
      const key = args.shift(), value = args.shift();
      if (!value) throw new Error("옵션마다 값이 필요합니다. rehearsal-README.md를 보세요");
      if (key === "--checkpoint") opt.checkpoint = value;
      else if (key === "--handler") opt.moduleUrl = pathToFileURL(resolve(value));
      else if (key === "--source") opt.sources.push(value);
      else if (key === "--ms") opt.handleMs = Number(value);
      else if (key === "--crash-after") opt.crashAfterCommit = Number(value);
      else throw new Error(`모르는 연습 옵션: ${key}`);
    }
    const result = await runRehearsal(opt);
    console.log(`SAMPLE 연습 ${result.completed}턴 종료, 재시작 때 이미 닫힌 턴 ${result.resumedFrom}, 판단 실패 ${result.judgmentFailures}. 정답·손익·당일 통과 판정이 아닙니다.`);
    process.exitCode = result.judgmentFailures ? 1 : 0;
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
