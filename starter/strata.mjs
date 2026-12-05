// STRATA 팀 API 작은 클라이언트 (Node 18+ · 브라우저 공통, 의존성 없음)
// 쓰는 법:
//   import { Strata } from "./strata.mjs";
//   const s = new Strata({ url: process.env.STRATA_URL, code: process.env.STRATA_CODE });
//   await s.state();
//   await s.lever("preorder", "bestsellers", { reason: "…" });
//
// 문서의 정책은 여기서 lever, 상품별 조치는 action, 서류함은 inbox, 기록은 records, 턴은 round다.
// 팀 코드로 부르려면 연동 키가 있어야 한다 (없으면 403 TOOL_LOCKED). 바꾸기(lever·action)는 보내는 대로 변경 이력에 남는다.
// 응답이 늦거나 끊기면, 429(Retry-After 있음)·502·503·504면 같은 요청 id로 retries번까지 다시 보낸다. 받은 본문을 읽지 못하면 INVALID_RESPONSE로 던진다.

export class StrataError extends Error {
  constructor(status, code, message, retryAfter, data = {}, requestId = null) {
    super(`[${code}] ${message}`);
    this.status = status;
    this.code = code; // 예: REASON_REQUIRED, INVALID_VALUE, LEVER_LOCKED, WRITE_LOCKED, CHAT_BUSY, INVALID_RESPONSE, ROUND_MISMATCH, SEASON_DONE, ROUND_CLOSED, DEADLINE
    this.retryAfter = retryAfter; // 초 (429·503에 Retry-After가 오면)
    this.data = data; // 오류 응답 본문. 409 ROUND_MISMATCH면 data.round가 서버의 지금 턴이다
    this.requestId = requestId; // 쓰기의 요청 id. 같은 쓰기를 다시 보낼 때 { requestId }로 넘기면 서버가 처음 결과를 돌려준다
  }
}

// 기다렸다가 같은 요청 id로 다시 보내면 되는 응답: 몰림(503 BUSY)과 게이트웨이 오류, 서버 작업자가 자원 한도로 내려간 546. 429는 Retry-After가 있을 때만(없으면 횟수를 다 쓴 것)
const RETRY_STATUS = new Set([502, 503, 504, 546]);
// 응답을 잃은 시도(서버가 기록하지 못한 것: 503 BUSY가 아닌 5xx와 응답 없음)는 다시 보낼 때 x-lost-status로 알린다. 운영진 화면이 그 수를 센다(점수와 상관없다)
const lostOf = (status, code) => (status === 0 || status === 502 || status === 504 || status === 546 || (status === 503 && code !== "BUSY") ? String(status) : null);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// 쓰기의 요청 id(영문·숫자·하이픈 8~64자). Node 18에는 전역 crypto가 없어 그때는 시각과 난수로 만든다
const part = () => Math.random().toString(36).slice(2, 12);
const newId = () => globalThis.crypto?.randomUUID?.() ?? `r-${Date.now().toString(36)}-${part()}-${part()}`;

// 지난 시즌·인계 후 시즌의 쓰기에 턴을 싣는다. opt.expectedRound를 주면 서버의 지금 턴과 다를 때 409 ROUND_MISMATCH로 거절된다. 안 주면 서버가 지금 턴으로 받는다.
// opt.expectedGeneration(state.generation)을 주면 그 사이 시즌을 되돌렸을 때 409 GENERATION_MISMATCH로 거절된다(되돌리면 턴 번호가 다시 0이라 번호만으로는 가리지 못한다)
const withRound = (body, opt) => ({
  ...body,
  ...(opt?.expectedRound === undefined ? {} : { expected_round: opt.expectedRound }),
  ...(opt?.expectedGeneration === undefined ? {} : { expected_generation: opt.expectedGeneration }),
});

const query = (params) => {
  // URLSearchParams.size는 Node 18 초기 판에 없다: 글자로 만든 뒤 비었는지 본다
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "")).toString();
  return q ? `?${q}` : "";
};

// JSON으로 읽혔다는 것만으로 쓰기가 확인된 것은 아니다. 스타터가 다음 턴을
// 닫는 데 쓰는 결과 칸은 실제 API 계약대로 있어야 한다. 빠진 값을 0건/빈 표로
// 보충하지 않고 INVALID_RESPONSE로 남겨 같은 요청 id로 확인한다.
const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const count = (x) => Number.isSafeInteger(x) && x >= 0;
const decision = (x) => object(x) && object(x.decision) && typeof x.decision.key === "string" && "value" in x.decision;
function confirmedResponse(method, path, data, body) {
  const route = path.split("?")[0];
  if (method === "GET" && /^\/(?:years\/[^/]+\/)?data\/[^/]+$/.test(route)) return object(data) && Array.isArray(data.rows);
  if (method !== "POST" || !/^\/years\/[^/]+\//.test(route)) return true;
  const operation = route.split("/").at(-1);
  if (operation === "actions" && !Array.isArray(body?.items)) return decision(data);
  if (["records", "handoffs", "actions"].includes(operation)) {
    const sent = operation === "records" ? body?.records : body?.items;
    if (!object(data) || !count(data.added) || !Array.isArray(sent) || data.added > sent.length) return false;
    if (operation === "actions") return true;
    if (!Array.isArray(data.rejected)) return false;
    const indexes = data.rejected.map((r) => r?.index);
    return new Set(indexes).size === indexes.length && data.added + indexes.length <= sent.length
      && data.rejected.every((r) => object(r) && Number.isSafeInteger(r.index) && r.index >= 1 && r.index <= sent.length
        && typeof r.error === "string" && (r.closed === undefined || typeof r.closed === "boolean"));
  }
  if (operation === "levers") return object(data) && (decision(data)
    || object(data.cleared) && typeof data.cleared.key === "string" && count(data.cleared.removed));
  if (operation === "advance") return object(data) && object(data.round) && count(data.round.index) && typeof data.round.done === "boolean";
  return true;
}

// 검증의 차례를 기다린다(yearResult가 202 VERIFY_QUEUED를 받았을 때): retry_after초 쉬고 같은 요청 id로 다시
async function waitTurn(client, id, queued, opt) {
  const started = opt.started ?? Date.now();
  const end = Math.min(started + (opt.maxWaitMs ?? 10 * 60_000), client.deadline ?? Infinity);
  const ms = (Number(queued.retry_after) || 1) * 1000;
  if (Date.now() + ms >= end) throw new StrataError(202, "VERIFY_QUEUED", queued.error ?? "앞 검증을 기다리다 시간을 넘겼습니다", queued.retry_after ?? null, queued, opt.requestId);
  opt.onQueued?.(queued);
  await wait(ms);
  return client.yearResult(id, { ...opt, started });
}

export class Strata {
  // timeoutMs: 요청 하나를 기다리는 최대 시간. 넘으면 끊고 다시 보낸다(인계 후 시뮬레이션 시간을 한 요청에서 다 쓰지 않게)
  // headers: 모든 요청에 더 싣는 머리. 운영 에이전트는 제 소스의 해시를 x-agent-hash로 싣는다(agent.mjs)
  // deadline: 마감 시각(밀리초). 이 시각이 지나면 보내지 않고, 응답도 다시 보내기도 이 시각까지만 기다린다
  constructor({ url, code, retries = 2, timeoutMs = 30_000, headers = {}, deadline = null }) {
    if (!url || !code) throw new Error("API 주소(STRATA_URL)와 팀 코드(STRATA_CODE)가 없습니다. 사전 준비 폴더의 .env에 적어 주세요(명령줄에 붙이면 같은 컴퓨터의 프로세스 목록에 보입니다)");
    this.url = url.replace(/\/+$/, "");
    this.code = code.trim();
    this.retries = retries;
    this.timeoutMs = timeoutMs;
    this.headers = headers;
    this.deadline = deadline;
  }

  // 같은 설정에 마감 시각만 건 클라이언트(agent.mjs의 go: 인계 후 시뮬레이션이 닫히는 때)
  until(deadline) {
    return new Strata({ url: this.url, code: this.code, retries: this.retries, timeoutMs: this.timeoutMs, headers: this.headers, deadline });
  }
  // 같은 설정에 요청 하나를 짧게 기다리고 안에서 다시 보내지 않는 클라이언트(agent.mjs의 go: 시뮬레이션이 열렸는지 묻는 대기).
  // 묻는 고리가 곧 다시 묻으므로 한 요청을 오래 붙들지 않는다(12-03 리허설 R32-105: 30초 × 세 번을 붙든 동안 열림을 2분 늦게 알았다)
  polling(timeoutMs) {
    return new Strata({ url: this.url, code: this.code, retries: 0, timeoutMs, headers: this.headers, deadline: this.deadline });
  }

  base() {
    return `${this.url}/api`;
  }

  // requestId: 쓰기의 요청 id. 빼면 새로 만든다. 실패한 쓰기를 나중에 다시 보낼 때는 오류의 requestId를 그대로 넘긴다(두 번 들어가지 않는다)
  async request(method, path, body, { requestId, readId } = {}) {
    const url = `${this.base()}${path}`;
    // 쓰기에는 요청 id를 붙이고 다시 보낼 때도 같은 id를 쓴다. 서버는 같은 id를 한 번만 처리한다. 읽기는 readId를 준 때만 싣는다(검증의 차례를 잇는 id)
    const rid = method === "GET" ? readId ?? null : requestId ?? newId();
    const fail = (status, code, message, retryAfter = null, data = {}) => new StrataError(status, code, message, retryAfter, data, rid);
    const left = () => (this.deadline ? this.deadline - Date.now() : Infinity);
    // 다시 보낼 차례가 남았으면 쉬었다가 true. 쉬는 사이 마감 시각이 지나면 쉬지 않고 false
    const again = async (attempt, ms) => attempt < this.retries && ms < left() && (await wait(ms), true);
    let lost = null;
    for (let attempt = 0; ; attempt++) {
      if (left() <= 0) throw fail(0, "DEADLINE", "마감 시각이 지나 요청을 보내지 않았습니다");
      let res;
      try {
        res = await fetch(url, {
          method,
          headers: { Authorization: `Bearer ${this.code}`, "Content-Type": "application/json", ...this.headers, ...(rid ? { "x-request-id": rid } : {}), ...(lost ? { "x-lost-status": lost } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(Math.ceil(Math.min(this.timeoutMs, left()))),
        });
      } catch (e) {
        // 응답이 늦거나 연결이 끊겼다: 잠깐 쉬고 같은 요청을 다시
        lost = "0";
        if (await again(attempt, 1000 * (attempt + 1))) continue;
        throw fail(0, e?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK", e?.message ?? String(e));
      }
      const text = await res.text().catch(() => "");
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        data = undefined;
      }
      if (res.ok) {
        // 받은 응답을 읽지 못했다: 빈 성공으로 넘기지 않는다. 쓰기면 같은 요청 id로 다시 물어 처음 결과를 받는다
        if (data === undefined || data === null || typeof data !== "object" || !confirmedResponse(method, path, data, body)) {
          if (await again(attempt, 1000 * (attempt + 1))) continue;
          throw fail(res.status, "INVALID_RESPONSE", "응답 본문 또는 필수 결과를 확인하지 못했습니다. 쓰기 요청이라면 같은 requestId와 본문으로 다시 보내 확인해 주세요");
        }
        // 다른 요청이 새 숫자를 계산하는 중이라 바로 앞 값을 받았다(GET /api/skus의 X-Stale). 잠시 뒤 다시 읽으면 새 값이다
        if (res.headers.get("x-stale") === "true") data.stale = true;
        return data;
      }
      const err = data && typeof data === "object" ? data : {};
      const retryAfter = Number(res.headers.get("retry-after")) || null;
      // 잠깐 기다리라는 429(Retry-After 있음)와 몰림·게이트웨이 오류(502·503·504)는 기다렸다가 같은 요청 id로 다시. 횟수 소진처럼 Retry-After가 없는 429는 그대로 던진다
      lost = lostOf(res.status, err.code);
      if (((res.status === 429 && retryAfter) || RETRY_STATUS.has(res.status)) && (await again(attempt, (retryAfter ?? attempt + 1) * 1000))) continue;
      throw fail(res.status, err.code ?? "ERROR", err.error ?? res.statusText, retryAfter, err);
    }
  }

  // ── 읽기 ──
  state() { return this.request("GET", "/state"); }
  definitions() { return this.request("GET", "/definitions"); }
  skus() { return this.request("GET", "/skus"); }
  daily() { return this.request("GET", "/daily"); }
  decisions() { return this.request("GET", "/decisions"); }

  // ── 바꾸기 (변경 사유 필수, 4자 이상 500자까지). 같은 변경을 60초 안에 다시 보내면 새로 쌓지 않고 앞 번호가 온다(duplicate: true) ──
  lever(key, value, { reason, requestId } = {}) {
    return this.request("POST", "/levers", { key, value, reason }, { requestId });
  }
  // 지금 리오더(reorder_now)는 낼 때마다 주문이 더해지고 취소되지 않는다. 실패한 것을 다시 보낼 때는 오류의 requestId를 넘긴다
  action(type, sku_id, value, { reason, requestId } = {}) {
    return this.request("POST", "/actions", { type, sku_id, value, reason }, { requestId });
  }

  // ── 승인: 지금 어느 승인 항목의 정책과 상품별 조치를 바꿀 수 있는지. 메신저에서 그 항목 담당자의 승인을 받으면 열린다 ──
  signoffs() { return this.request("GET", "/signoffs"); }
  // 직원 목록(key·이름·직함·부서·소개·맡은 자료). 서류를 넘길 때 owner에 key를 적는다. 연동 키가 있어야 읽는다
  staff() { return this.request("GET", "/chat/people"); }

  // ── 지난 시즌과 인계 후 4개 시즌. id는 years()의 목록에서 (practice: true가 지난 시즌, readable: true면 읽을 수 있다) ──
  years() { return this.request("GET", "/years"); }
  yearState(id) { return this.request("GET", `/years/${id}/state`); }
  yearSkus(id) { return this.request("GET", `/years/${id}/skus`); }
  yearTables(id) { return this.request("GET", `/years/${id}/tables`); }
  yearData(id, table, { limit, offset } = {}) {
    return this.request("GET", `/years/${id}/data/${table}${query({ limit, offset })}`);
  }
  // 여기서 넣는 정책과 조치에는 변경 사유가 필요 없다. 정책(회사 전체에 거는 값)은 하나씩, 상품별 조치는 한 번에 400건까지 묶어 보낸다
  // 시즌마다 턴이 셋이다(yearState의 round). 정책과 조치는 넣은 턴의 날부터 적용되고, 「다음 턴으로」(yearAdvance) 넘어가면 그 턴에 넣은 것은 고칠 수 없다
  // 쓰기는 마지막 칸에 { requestId, expectedRound, expectedGeneration }을 받는다. requestId는 다시 보낼 때 같은 id, expectedRound는 넣으려는 턴(state.round.index. 서버의 지금 턴과 다르면 409 ROUND_MISMATCH, 끝난 시즌이면 409 SEASON_DONE),
  // expectedGeneration은 state.generation이다. expectedRound를 주면 expectedGeneration도 꼭 함께 준다(빠지면 400 INVALID_VALUE)
  // 정책의 value에 null을 보내면 그 정책에 넣은 값을 지운다
  yearLever(id, key, value, opt) { return this.request("POST", `/years/${id}/levers`, withRound({ key, value }, opt), opt); }
  // items: [{ type, sku_id, value }]. 승인 받지 않은 조치는 그것만 빼고 넣고 응답 rejected에 locked: true로 알린다(승인 없음). 그 밖에 받을 수 없는 줄도 그 줄만 빼고 rejected에 code와 까닭으로 알린다. 한 턴에 같은 상품의 같은 조치는 마지막 값만 남는다
  yearActions(id, items, opt) { return this.request("POST", `/years/${id}/actions`, withRound({ items }, opt), opt); }
  // 턴을 닫고 다음 턴으로 넘어간다. expectedRound(지금 닫으려는 턴)와 opt.expectedGeneration(state.generation)은 둘 다 꼭 준다.
  //   예: yearAdvance(id, state.round.index, { expectedGeneration: state.generation }) 응답 { round }는 넘어간 뒤의 턴이고, 마지막 턴에서 부르면 round.done이 true다
  // 이미 넘어가 있으면 409 ROUND_MISMATCH와 지금 턴(오류의 data.round)이 온다. 응답을 못 받아 다시 보내도 두 칸이 넘어가지 않는다
  // opt.report: 그 턴의 보고(선택) { handle: ok|failed|timeout|invalid, handle_ms, sent: { records, levers, actions }, rejected, note }. 팀 화면·운영진 화면에 보이고 점수에는 쓰지 않는다
  yearAdvance(id, expectedRound, opt) { return this.request("POST", `/years/${id}/advance`, withRound({ expected_round: expectedRound, ...(opt?.report ? { report: opt.report } : {}) }, { expectedGeneration: opt?.expectedGeneration }), opt); }
  // 그 시즌에 넣은 정책·조치와 기록을 모두 지우고 1턴으로 되돌린다. 운영 수칙은 남는다. 지난 시즌은 인계 후 시뮬레이션 동안(423 YEARS_CLOSED)과 결과 공개 뒤 말고는 되고, 인계 후 시즌은 1턴을 닫은 뒤에는 409 ROUND_CLOSED다
  yearReset(id, opt) { return this.request("POST", `/years/${id}/reset`, {}, opt); }
  // 서류함: 지금 턴까지 회사로 들어온 서류(docs. 서류마다 온 턴 round)와 기록 양식(forms). 지난 시즌이면 그때 담당자가 넣은 기록(staff_records)도 지금 턴까지 온다
  yearInbox(id) { return this.request("GET", `/years/${id}/inbox`); }
  // records: [{ doc_id, type, ...칸 }]. 한 번에 400건까지. 받을 수 있는 기록은 넣고 { added, rejected: [{ index, error, closed? }] }를 돌려준다.
  // 형식이 틀린 기록(없는 종류, 빈 칸, 없는 날짜, 음수, 없는 상품, 없는 서류 번호)과 앞 턴에 온 서류의 기록만 rejected에 담긴다.
  // 기록은 그 서류가 온 턴 안에서만 넣는다. 앞 턴에 온 서류의 기록은 오류로 멈추지 않고 rejected에 closed: true로 온다. 형식이 틀린 기록만 있어 하나도 받을 수 없으면 400 INVALID_RECORD
  // 같은 자리(같은 서류, 같은 종류, 같은 식별 칸)에 둘 이상 보내면 마지막 하나만 남는다. 그래서 added가 보낸 수 − rejected 수보다 적을 수 있다
  yearRecords(id, records, opt) { return this.request("POST", `/years/${id}/records`, withRound({ records }, opt), opt); }
  // 자신 없는 서류를 담당자에게 넘긴다: items = [{ doc_id, owner, records?, note? }]. opt의 expectedRound·expectedGeneration은 기록과 같다
  yearHandoffs(id, items, opt) { return this.request("POST", `/years/${id}/handoffs`, withRound({ items }, opt), opt); }
  // 넣은 기록을 넣은 순서대로 다시 본다({ records }). 맞았는지는 주지 않는다. 지울 자리 칸이 그대로 있다
  yearRecordsList(id) { return this.request("GET", `/years/${id}/records`); }
  // 넣은 기록 지우기. spots: [{ doc_id, type, 그 종류의 식별 칸 }]이면 그 기록만, "all"이면 지금 턴에 온 서류의 기록 전부. 정책과 조치는 그대로 둔다.
  // 기록은 그 서류가 온 턴 안에서만 지운다. 앞 턴에 온 서류의 기록은 지우지 않고 응답의 closed에 그 건수를 싣는다
  yearRecordsRemove(id, spots, opt) { return this.request("POST", `/years/${id}/records/remove`, withRound(spots === "all" ? { all: true } : { records: spots }, opt), opt); }
  // 검증. 지난 시즌만, 시즌마다 정해진 횟수. 처음 보는 입력에만 횟수를 쓰고, 앞서 검증한 것과 같은 입력이면 저장된 결과가 온다. 기록 대조, 운영 수칙이 고른 값, 운영 에이전트가 넣은 정책과 조치, 그것들이 움직인 금액(차이. 영업이익 자체는 없다)
  // 팀원이 같은 시즌을 먼저 검증하고 있으면 서버는 거절하지 않고 차례를 세운다: 202 VERIFY_QUEUED(ahead = 앞에 몇 건)를 받으면 retry_after초 뒤 같은 요청 id로 다시 불러 차례를 잇는다.
  // opt.onQueued(응답): 기다릴 때마다 부른다(로그용). opt.requestId: 다시 부를 때 앞 오류의 requestId를 넘기면 그 차례를 잇는다. opt.maxWaitMs(기본 10분)나 마감 시각을 넘기면 StrataError VERIFY_QUEUED. 기다리는 동안 검증 횟수는 쓰지 않는다
  yearResult(id, opt = {}) { return this.request("GET", `/years/${id}/result`, undefined, { readId: (opt.requestId ??= newId()) }).then((r) => (r?.queued === true ? waitTurn(this, id, r, opt) : r)); }
  // 운영 수칙: 「운영 수칙」 화면에서 쓰는 조건표. 마지막 확정과 함께 굳어 저장할 수 없다(423 RULES_FROZEN)
  yearRules() { return this.request("GET", "/years/rules"); }
  saveYearRules(book, opt) { return this.request("PUT", "/years/rules", { book }, opt); }
}
