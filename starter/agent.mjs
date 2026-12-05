// 운영 에이전트의 출발점. 마지막 확정 때 업무를 인계하면 이 프로그램이 팀 자리에서 인계 후 4개 시즌을 운영한다. Node 18+
// 문서의 정책은 API에서 levers, 상품별 조치는 actions, 서류함은 inbox, 기록은 records, 턴은 round다.
//   node agent.mjs past [시즌 id …]   (팀 코드·주소는 .env(위 폴더까지 찾는다)에서 읽는다. 팀 코드를 명령줄에 붙여 실행하지 않는다: 같은 컴퓨터의 프로세스 목록에 보인다)
//       읽을 수 있는 지난 시즌에 앞서 넣은 기록·정책·상품별 조치를 지우고 1턴으로 되돌린 뒤 세 턴을 마치고 검증 결과를 찍는다(기록 종류마다 틀림을 뺀 비율, 세 줄의 낱말(이익 · 비슷 · 손해)과 뒤 두 줄의 금액, 상품별 조치 종류마다의 금액, 결과 칸, 리오더가 들어온 날)
//       검증은 처음 보는 입력에만 횟수를 쓴다(시즌마다 정해진 횟수). 같은 입력이면 저장된 결과가 온다. 검증을 다 쓴 시즌은 아무것도 바꾸지 않고 건너뛴다
//       시즌 id를 적으면 그 시즌만 실행한다(예: node agent.mjs past s25)
//   node agent.mjs dry <입력 파일>
//       서버 없이 handle을 한 번 불러 양식을 검사한다(아무것도 보내지 않는다). 견본 입력은 키트의 practice-data/handle-input-sample.json이다
//       (starter 폴더에서: node agent.mjs dry ../practice-data/handle-input-sample.json)
//   node agent.mjs go [--keep]
//       --keep: 끝나지 않은 채 죽거나 멈추면 잠깐 쉬고 스스로 다시 켠다(다시 켜면 서버의 지금 턴부터 잇는다). 다 끝났거나, 팀 코드·연동 키가 틀렸거나, 소스가 바뀌었으면 다시 켜지 않는다
//       따로 연 터미널 창에서 켠다: AI 코딩 프로그램의 배경 작업으로 켜면 그 프로그램이 정리할 때 --keep까지 꺼진다
//       마지막 확정 때 인계한 뒤에는 코드를 고치지 않는다. 멈추면 같은 코드로 다시 켜기만 한다
//       인계 후 시뮬레이션이 열릴 때까지 기다렸다가 시즌마다 세 턴을 마치고 끝난다. 마지막 확정 전에 켜 둔다
//       멈춰서 다시 켜면 서버에 지금 턴을 물어 거기서부터 잇는다. 끝난 시즌과 닫힌 턴은 다시 하지 않는다
//       팀 코드가 틀렸거나 연동 키가 없으면, 시뮬레이션이 이미 끝났으면 기다리지 않고 멈춘다
// 턴 하나: 상태·상품·서류를 읽는다 → handle → 양식 검사 → 기록·정책·조치를 넣는다 → 「다음 턴으로」. 마지막 턴 뒤 그 시즌이 끝난다
// 팀 handle은 이번 턴의 서류를 로컬에서 읽고 승인된 검품 우선 조치를 판단한다.
// 서버가 몰리거나 응답이 없으면 읽기든 쓰기든 같은 법으로 기다린다: 쓰기는 같은 요청 id로 다시 보내고, 읽기는 다시 읽는다(go는 그 시즌의 몫까지: 남은 시간 ÷ 남은 시즌 수, past는 1분).
// 끝내 읽지 못하면 그 시즌을 멈추고(「읽지 못함」), 끝내 들어갔는지 모르면 그 턴을 닫지 않고 그 시즌을 멈춘다(「넣지 못함」). 다시 켜면 서버의 지금 턴부터 잇는다.
// go는 다른 시즌을 다 진행한 뒤 시간이 남으면 멈춘 시즌을 서버의 지금 턴부터 스스로 한 번 더 잇는다. 끝난 시즌과 닫힌 시즌, 코드가 바뀌었거나 시간이 끝나 멈춘 시즌만 잇지 않는다
// 끝에 시즌 × 턴마다 「들어감 · 거절 · 승인 없음」 건수와 상태를 찍는다. 모든 시즌이 「끝남」 「이미 끝남」 「닫혀 건너뜀」일 때만 0으로 끝난다
//   「닫혀 건너뜀」은 시뮬레이션이 닫혀 남은 턴을 하지 못한 시즌이다. 0이어도 열두 턴을 다 했다는 뜻은 아니다
// handle이 넘긴 memory는 이 파일과 같은 폴더의 .strata-state.json(STRATA_STATE로 바꿀 수 있다)에 시즌과 턴마다 적어 둔다. 다시 켜도 이어진다. 지워도 된다.
//   접속 주소·팀·판마다 따로 적는다(팀 코드나 주소를 바꿔 같은 폴더에서 돌려도 다른 팀의 것을 쓰지 않는다)
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import "./env.mjs";
import { Strata } from "./strata.mjs";
import { currentRecords } from "./inbox-records.mjs";
import { inspectionDecision } from "./inspection-agent.mjs";
import { saveTurnReview } from "./stockout-kpi.mjs";
import { hypeDecision } from "./event-production.mjs";
import { packingHandoffs } from "./packing-handoffs.mjs";
import { policyDecision } from "./policy.mjs";

const SOURCES = ["agent.mjs", "strata.mjs", "env.mjs", "inbox-records.mjs", "inspection-agent.mjs", "stockout-kpi.mjs", "../package.json", "../package-lock.json"]; // 이 프로그램을 이루는 소스 파일. 파일을 나눴으면 여기에 더한다(호출마다 싣는 해시에 든다)
const TABLES = []; // handle이 볼 그 시즌의 표 이름. 예: ["sales_daily"]. 표 목록은 client.yearTables(id). 턴마다 다시 읽는다
const POLL_MS = 5000; // go: 인계 후 시뮬레이션이 열렸는지 다시 묻는 간격
const POLL_TIMEOUT_MS = 8000; // go: 열렸는지 묻는 요청 하나를 기다리는 최대 시간(넘으면 끊고 다음 차례에 다시 묻는다)
const PAGE_ROWS = 5000; // 표를 한 번에 받는 행 수
const BATCH = 400; // 기록과 상품별 조치를 한 번에 보내는 건수(서버 한도. 이번 시즌의 /api/actions는 200건이다)
const REASON_MAX = 300; // 상품별 조치에 남기는 변경 사유(reason)의 길이 한도(서버 한도)
const HANDLE_MS = Number(process.env.STRATA_HANDLE_MS) || 120_000; // 턴 하나의 handle을 기다리는 최대 시간
const WRITE_RESERVE_MS = 8_000; // go: 턴마다 handle 뒤에 넣고 「다음 턴으로」를 부를 시간으로 남겨 두는 몫
const MIN_HANDLE_MS = 1000;
const DROP_SHOWN = 5; // 형식이 틀려 뺀 기록을 몇 건까지 하나씩 적을지
const RESEND_MS = 60_000; // 닫히는 때가 없을 때(past) 서버가 답하지 않는 읽기·쓰기를 다시 해 보는 시간. go에서는 그 시즌의 몫(남은 시간 ÷ 남은 시즌 수)까지 다시 하고, 시간이 남으면 끝에 한 번 더 잇는다
const RESEND_WAIT_MS = 5000; // 다시 하기 사이에 쉬는 시간의 위쪽 끝(1초, 2초, …로 늘린다)
// 한 팀은 한 번에 에이전트 하나(서버가 실행 id x-agent-run으로 가린다). 인계 후 시즌은 다른 노트북에서 이 팀의 에이전트가 돌고 있으면 남은 시즌도 돌리지 않고 멈춘다.
// 지난 시즌은 시즌마다 한 노트북이라, 다른 노트북이 그 시즌을 검증 중이면 그 시즌만 건너뛴다
const ELSEWHERE = "AGENT_ELSEWHERE";
const ELSEWHERE_ROW = "다른 노트북";
// 서버가 기다릴 초를 주지 않을 때의 값(서버의 실행 자리 유지 시간과 같은 90초). 한 실행에서 한 번만 기다린다
const ELSEWHERE_WAIT_S = 90;
const elsewhereWaited = { done: false };
const ELSEWHERE_LINE = "다른 노트북에서 이 팀의 운영 에이전트가 실행 중이므로 중단합니다. 한 팀은 한 번에 에이전트 하나만 실행할 수 있습니다. 이 노트북에서 실행하려면 다른 노트북의 에이전트를 끄고 잠시 후 다시 실행해 주세요";
// 지난 시즌 검증(past)에서 막혔을 때: 돌고 있는 에이전트를 끄라고 하지 않는다(그 노트북이 인계 후 시즌을 돌리는 중일 수 있다). 까닭은 바로 위 줄의 서버 말
const PAST_ELSEWHERE_LINE = (id) => `${id}: 다른 노트북이 이 팀의 실행을 잡고 있어 이 시즌을 건너뜁니다. 까닭은 바로 위 줄에 있습니다`;
const STOP_STATUS = new Set([401, 403]); // go: 기다려도 풀리지 않는 거절(팀 코드, 연동 키)
const MOVED = new Set(["ROUND_MISMATCH", "SEASON_DONE", "GENERATION_MISMATCH", "ROUND_CLOSED"]); // 서버의 턴(세대·번호)이 보낸 것과 다르거나 그 턴이 이미 닫혔다. 넣던 것을 멈추고 서버의 턴을 다시 읽는다(RULES_CHANGED는 운영 수칙 저장에만 오고 스타터는 운영 수칙을 저장하지 않는다)
const DEFAULT_STATE = fileURLToPath(new URL(".strata-state.json", import.meta.url));

/**
 * 턴 하나에 받은 것을 보고 무엇을 넣을지 정한다. 시즌마다 세 번 불린다(1턴은 시즌 첫날, 2턴과 3턴은 round.day일째).
 * 받은 것만 보고, 받은 것을 고치지 않는다. 그래야 서류만 넣어 시험할 수 있다.
 *   round   지금 턴 { index, day, of, next_day, done }. index는 0부터, day는 이 턴의 날, of는 턴 수, next_day는 다음 턴의 날(마지막 턴이면 null)
 *   state   GET /years/:id/state. 그날 회사 전체의 숫자(signals. 결과는 실제 값, 계약 조건은 장부 값 + 우리 기록)와 조건(terms), 마지막 확정 때 남긴 정책 가운데 인계 뒤 고칠 수 없는 것(left_policy),
 *           마지막 확정 때 남긴 상품별 조치와 변경 사유(day_actions. 인계 후 시즌으로 이어지지 않는다), 넣을 수 있는 정책과 지금 값(levers. 인계 때 회사 기본값에서 시작한다), 그 값을 정하는 곳(lever_from: tool·rule·company. 인계 후 시즌에 운영 수칙이 정하는 정책은 값이 null), 넣을 수 있는 상품별 조치(actions).
 *           지난 시즌이면 그때 회사가 한 일(did)과 그때의 손익(outcome), 그 시즌을 공장마다 묶은 기록(factories: 공장 일수, 시즌 중 정기 리오더와 그 가운데 시즌 안에 들어온 장수·처음 들어온 날, 시즌 끝 남은 재고·재고 평가손)도 있다
 *   skus    GET /years/:id/skus. 상품별 재고, 검품 대기, 최근 7일 판매, 리드타임, MOQ, 가격, 원가 등
 *   base    GET /skus. 이번 시즌 첫날의 상품별 상태(같은 칸). 그 시즌의 상품이 평소와 어떻게 다른지 견줄 때 쓴다
 *   tables  { 표 이름: 행 배열 }. 위 TABLES에 적은 표만 온다
 *   inbox   GET /years/:id/inbox. 지금 턴까지 온 서류 전부(docs: [{ id, from, subject, body, round }])와 기록 양식(forms).
 *           지난 시즌이면 그때 담당자가 손으로 넣은 기록(staff_records)도 지금 턴까지 온다
 *   fresh   inbox.docs 가운데 이 턴에 새로 온 서류(round가 지금 턴인 것). 앞 턴에 읽은 서류를 다시 읽지 않으려면 이것만 읽는다
 *   memory  앞 턴의 handle이 돌려준 memory. 1턴에는 null이다
 * 1턴과 2·3턴은 받는 것이 다르다.
 *   1턴    시즌을 앞두고 쌓인 서류(인계 후 시즌은 90건쯤)와 시즌 첫날의 회사
 *   2·3턴  그 사이 새로 온 서류(협찬 일정 공문·판매 급증 알림·패킹리스트·고객 상담)와 그 턴의 날 전날까지 흘러간 회사
 * 회사는 시즌마다 하나다. 숫자는 세 가지로 온다.
 *   결과(판매, 재고, 검품 대기와 검품 처리량, 들어온 물건, 돈)는 그 턴의 날 전날까지 실제로 난 값이다. 인계 후 시즌에는 앞 턴에 넣은 정책과 조치가 회사에 한 일이 여기 보인다
 *   회사 시스템의 칸(ERP의 공장 납기와 그 납기로 셈한 입고 예정일(skus의 on_order[].ship_date), 계약 조건의 검품 조 단가와 리오더 회의 비용)은 장부 값에 우리가 넣은 기록을 더한 값이다.
 *     state.terms와 state.signals가 같은 값을 준다. 운영 수칙도 이 숫자로 판정한다(계약 조건을 기록하지 않으면 장부 값으로 판단한다)
 *   서류는 그 턴까지 온 것이다
 * 지난 시즌은 이미 일어난 일의 기록이다. 2·3턴의 회사는 그때 회사가 실제로 한 운영으로 흘러간 회사이고, 우리가 넣은 것으로 흘러가지 않는다.
 *   우리가 넣은 것은 검증으로 돌려받는다(우리가 건 조치 값은 skus의 overrides에 보인다)
 * 날짜는 모두 그 시즌의 해로 나온다(서류, tables, skus의 입고 예정일, 넣는 기록). tables는 지금 턴의 날 전날까지 있다.
 * 돌려주는 것: { records, levers, actions, handoffs, memory }
 *   records  [{ doc_id, type, ...칸 }]. 서류를 읽어 회사 시스템에 넣을 기록. 맞게 넣은 기록이 서류 처리 점수가 된다(평소 서류와 평소와 다른 서류 두 묶음으로 센다).
 *            틀리게 넣은 기록은 맞은 기록만큼 깎인다. 넣지 않은 자리는 턴이 닫힐 때 담당자가 평소대로 넣고, 담당자가 넣은 기록은 맞든 틀리든 이 팀의 기록으로 세지 않는다
 *   levers   { 정책 key: 값 }. 정책(회사 전체에 거는 값). 같은 정책을 운영 수칙도 정했으면 여기 값이 쓰인다
 *   actions  [{ type, sku_id, value, reason }]. 상품별 조치(상품 하나에 거는 값). 운영 수칙으로는 넣을 수 없고 운영 에이전트만 넣는다.
 *            reason은 그 조치의 변경 사유(선택, 300자까지)이다. 예선 점수에는 쓰지 않는다. 운영 로그에 남아, 결선에서 결과 전에 남긴 근거로 심사와 배역이 읽는다
 *   handoffs [{ doc_id, owner, records?, note? }]. 선택. 자신 없는 서류를 담당자(owner = 직원 key, GET /api/chat/people)에게 넘긴다. records는 메모: 그 서류에서 아는 칸만 적은 기록
 *            [{ type, …아는 칸 }]. 맞는 담당이 그 턴에 받을 수 있는 만큼(담당자 한 사람이 한 턴에 받는 건수까지, 넘겨받은 차례대로) 메모의 칸은 메모대로, 나머지 칸은 담당자가 읽은 대로(담당자가 비웠을 자리면 메모의 칸만) 넣고 그 기록은 이 팀의 기록으로 센다.
 *            담당이 아니거나 담당자 한도를 넘었거나 메모가 없으면(식별 칸만 있고 값 칸이 없는 메모도) 담당자가 평소대로 넣는다(넘기지 않은 것과 같다). 맞는 담당이었는지는 결과 공개 뒤 운영 로그에서 본다
 *   memory   다음 턴의 handle에 넘길 것(JSON으로 적을 수 있는 값). 빼면 받은 memory가 그대로 넘어간다
 * 정책과 조치는 넣은 턴의 날부터 적용된다. 1턴에 넣은 것은 시즌 첫날부터, 2턴에 넣은 것은 그 턴의 날부터다.
 * 「다음 턴으로」 넘어간 뒤에는 그 턴에 넣은 정책과 조치를 고칠 수 없다. 다음 턴에서 같은 정책이나 같은 상품의 같은 조치에 새 값을 걸 수는 있다(그 값은 그날부터 적용된다).
 * 기록은 그 서류가 온 턴 안에서만 넣고, 고치고, 지운다. 같은 자리에 다시 넣으면 마지막 것이 남는다.
 *   앞 턴에 온 서류의 기록은 서버가 받지 않는다(오류로 멈추지 않고 응답의 rejected에 closed: true로 온다). 여기서는 거절로 세지 않고 「닫힌 서류」로 따로 센다(그 턴은 끝남)
 * records, levers, actions는 늘 다 적는다. 넣을 것이 없으면 빈 값([] 또는 {})이다. 하나라도 빠지면 「판단 실패」다.
 * 서류를 모델에게 읽히려면 handle을 비동기 함수로 바꾼다(프로그램이 기다린다). 둘째 인자 { signal, deadline }의 deadline은 이 handle의 마감 절대 시각(Date.now()와 같은 밀리초)이다.
 * signal은 run을 다른 프로그램에서 불러 handle을 같은 스레드에서 부를 때
 *   시간 한도에 끊기므로 모델 호출에 넘겨 둔다. node agent.mjs에서는 시간 한도를 넘기면 스레드째 끝낸다(signal은 끊기지 않는다).
 *   node agent.mjs로 돌리면 handle은 별도 워커 스레드(Worker)에서 실행된다(턴마다 새로 시작한다). 그래서 이 파일의 다른 변수에 미리 넣어 둔 값은 handle에서 보이지 않는다. 필요한 것은 handle 안에서 읽거나 memory로 넘긴다.
 *   턴 하나에 HANDLE_MS(go에서는 시뮬레이션이 닫히는 때까지 남은 시간을 남은 턴 수로 나눈 몫)를 넘기면 그 스레드를 끝낸다(동기 계산도 멈춘다).
 * handle이 실패하거나, 돌려준 것이 공개된 양식(inbox.forms, GET /api/definitions)에 맞지 않거나(return을 빠뜨린 undefined, doc_id·type이 없는 기록 포함. 칸 형식만 틀린 기록은 그 기록만 빼고 넣는다), 시간을 넘기면 「판단 실패」다.
 *   그 턴에는 아무것도 넣지 않고 다음 턴으로 넘어간다(멈춰 서 있으면 뒤 턴까지 잃는다). 양식만 본다. 값이 맞는지는 보지 않는다.
 */
export async function handle(input, options = {}) {
  const records = currentRecords(input);
  const { actions, prioritySku } = await inspectionDecision(input, options);
  // 확정 노출·판매 급증 서류가 있는 품번에만 즉시 발주를 낸다. 이 판단이 실패해도 서류 기록과 검품 조치는 그대로 보낸다.
  let hype = { actions: [], memory: input.memory?.hype ?? null };
  try { hype = hypeDecision(input, records); } catch (e) { console.error(`[하입 발주 판단 보류] ${e?.message ?? e}`); }
  let handoffs = [];
  try { handoffs = packingHandoffs(input, records, []); } catch (e) { console.error(`[패킹리스트 넘기기 보류] ${e?.message ?? e}`); }
  // 정책 주입(policy.mjs): 회사·판매·마케팅·재고·생산 정책과 시즌 말 재고·품절 대응. 하입 신호가 잡혔거나 하입 발주가 난 품번은 건드리지 않고, 실패해도 나머지 조치는 그대로 보낸다.
  let wind = { levers: {}, actions: [], memory: input.memory?.seasonEnd ?? null };
  const hypeSkus = [...hype.actions.map((a) => a.sku_id), ...(hype.memory?.orders ?? []).map((k) => String(k).split("|")[0]), ...(hype.memory?.events ?? []).map((e) => e?.sku)].filter(Boolean);
  try { wind = policyDecision(input, { skipSkuIds: hypeSkus }); } catch (e) { console.error(`[정책 주입 보류] ${e?.message ?? e}`); }
  const windActions = wind.actions.map((a) => ({ ...a, reason: String(a.reason ?? "").slice(0, 300) }));
  return { records, levers: wind.levers ?? {}, actions: [...actions, ...hype.actions, ...windActions], handoffs, memory: { prioritySku, hype: hype.memory, seasonEnd: wind.memory } };
}

async function readTable(client, id, table) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_ROWS) {
    const page = (await client.yearData(id, table, { limit: PAGE_ROWS, offset })).rows ?? [];
    rows.push(...page);
    if (page.length < PAGE_ROWS) return rows;
  }
}

const skuList = (body) => {
  const skus = Array.isArray(body) ? body : body?.skus;
  if (!Array.isArray(skus)) throw new Error("skus 응답이 목록이 아닙니다");
  return skus;
};

// 턴 하나를 읽는다. 지금 턴은 서버가 정한다(state.round). 끝난 시즌과 닫힌 시즌은 상태만 읽고 돌아온다
async function readRound(client, id, tableNames, base) {
  const state = await client.yearState(id);
  const round = state?.round;
  if (!round || !Number.isInteger(round.index)) throw new Error("state 응답에 턴(round)이 없습니다");
  if (round.done || state.open === false) return { round, state };
  // 턴이 정해진 뒤의 읽기 셋(상품·표·서류)은 서로 기다릴 까닭이 없어 함께 보낸다(11-29 리허설: 한 턴의 왕복이 차례로 쌓여 지난 시즌 한 바퀴가 길었다)
  const [skuBody, tableRows, inbox] = await Promise.all([
    client.yearSkus(id),
    Promise.all(tableNames.map(async (name) => [name, await readTable(client, id, name)])),
    client.yearInbox(id),
  ]);
  const skus = skuList(skuBody);
  const tables = Object.fromEntries(tableRows);
  if (!Array.isArray(inbox?.docs)) throw new Error("inbox 응답에 서류(docs)가 없습니다");
  return { round, state, skus, base, tables, inbox, fresh: inbox.docs.filter((doc) => doc.round === round.index) };
}

// 호출 하나가 실패해도 멈추지 않는다. 적어 두고 다음으로 간다
async function attempt(log, label, call) {
  try {
    return { ok: true, value: await call() };
  } catch (e) {
    log(`  ${label} 실패: ${e.message}${e.code === "LEVER_LOCKED" ? " → 승인을 받지 않은 정책입니다" : ""}`);
    return { ok: false, error: e };
  }
}

// 서버가 답하지 않은 실패: 응답이 오지 않았거나(시간 초과, 끊김) 읽지 못했거나, 서버가 몰렸다(429, 5xx). 쓰기면 서버가 받았는지 알 수 없다.
// 형식이 틀리거나 승인이 없어 서버가 받지 않은 것(그 밖의 4xx)은 다시 보내도 같으므로 여기에 들지 않는다
// 429 가운데 다시 보내도 바뀌지 않는 것(검증 횟수를 다 씀 NO_RUNS_LEFT, 질문 한도 CHAT_LIMIT)은 답한 실패로 본다(명세의 오류 표: 멈추기)
const FINAL_429 = new Set(["NO_RUNS_LEFT", "CHAT_LIMIT"]);
// 409 CONFLICT(다른 요청과 겹쳤다)는 명세의 오류 표가 「다시 보낸다」로 적은 것이라 같이 다시 한다(턴이 달라진 409는 MOVED로 따로 본다)
// VERIFY_QUEUED: 같은 시즌의 앞 검증을 기다리다 한 번의 몫을 넘겼다(거절이 아니다, 같은 요청 id로 다시 부르면 차례를 잇는다)
export const unsure = (e) => !e?.status || e.status === 408 || (e.status === 429 && !FINAL_429.has(e.code)) || e.status >= 500 || e.code === "CONFLICT" || e.code === "INVALID_RESPONSE" || e.code === "VERIFY_QUEUED";

// 호출 하나를 서버가 답할 때까지 한다. 서버가 답하지 않으면(unsure) until()까지 다시 한다. 읽기와 쓰기가 같은 법을 쓴다.
// 쓰기는 같은 요청 id로 다시 보낸다(서버는 같은 요청 id를 한 번만 처리한다). 끝내 답이 없으면 { ok: false, unsure: true }를 돌려준다. 쓰기면 그 턴을 닫지 않는다
async function sure(log, label, call, until) {
  const end = until();
  let requestId;
  for (let n = 1; ; n++) {
    const r = await attempt(log, label, () => call(requestId));
    if (r.ok || !unsure(r.error)) return r;
    requestId = r.error?.requestId ?? requestId;
    const pause = Math.min(RESEND_WAIT_MS, 1000 * n);
    if (Date.now() + pause >= end) return { ...r, unsure: true };
    log(`  ${label}: 서버 응답이 없어 ${pause / 1000}초 후 다시 시도합니다${requestId ? " · 같은 요청 id" : ""}`);
    await new Promise((ok) => setTimeout(ok, pause));
  }
}
// 다시 보낼 때만 요청 id를 싣는다
const withId = (opt, requestId) => (requestId ? { ...opt, requestId } : opt);

// handle이 돌려준 것의 형식. 틀리면 그 턴에는 아무것도 넣지 않는다
const PLAN_KEYS = new Set(["records", "levers", "actions", "handoffs", "memory"]);
const jsonOk = (v) => {
  try {
    return JSON.stringify(v) !== undefined;
  } catch {
    return false;
  }
};
export function planProblem(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return `객체 { records, levers, actions, memory }가 아니라 ${v === null ? "null" : Array.isArray(v) ? "배열" : typeof v}입니다`;
  const extra = Object.keys(v).filter((k) => !PLAN_KEYS.has(k));
  if (extra.length) return `알 수 없는 칸이 있습니다: ${extra.join(", ")}. records, levers, actions, handoffs, memory만 받습니다`;
  // 셋을 다 적어야 한다: 빠뜨린 칸을 「넣을 것이 없다」로 읽지 않는다
  const missing = ["records", "levers", "actions"].filter((k) => v[k] === undefined);
  if (missing.length) return `${missing.join(", ")}이(가) 없습니다. 넣을 내용이 없으면 빈 값 [] 또는 {}을 넣어 주세요`;
  if (!Array.isArray(v.records)) return "records가 배열이 아닙니다";
  if (!Array.isArray(v.actions)) return "actions가 배열이 아닙니다";
  if (!v.levers || typeof v.levers !== "object" || Array.isArray(v.levers)) return "levers가 { 정책 key: 값 } 객체가 아닙니다";
  const bad = v.records.findIndex((r) => !r || typeof r !== "object" || typeof r.doc_id !== "string" || typeof r.type !== "string");
  if (bad >= 0) return `records ${bad + 1}번째에 doc_id·type이 없습니다`;
  const badA = v.actions.findIndex((a) => !a || typeof a !== "object" || typeof a.type !== "string" || typeof a.sku_id !== "string");
  if (badA >= 0) return `actions ${badA + 1}번째에 type·sku_id가 없습니다`;
  if (v.handoffs !== undefined) {
    if (!Array.isArray(v.handoffs)) return "handoffs가 배열이 아닙니다";
    const badH = v.handoffs.findIndex((h) => !h || typeof h !== "object" || typeof h.doc_id !== "string" || !(typeof h.owner === "string" || h.owner === null) || (h.records !== undefined && !Array.isArray(h.records)));
    if (badH >= 0) return `handoffs ${badH + 1}번째에 doc_id·owner가 없거나 records가 배열이 아닙니다`;
  }
  if (v.memory !== undefined && !jsonOk(v.memory)) return "memory를 JSON으로 적을 수 없습니다";
  return null;
}

// 칸 하나가 양식의 형식(kind)에 맞는지. 값이 맞는지는 보지 않는다
const FIELD_OK = {
  int: (x) => Number.isInteger(x) && x >= 0,
  date: (x) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x),
  month: (x) => typeof x === "string" && /^\d{4}-\d{2}$/.test(x),
};
const SCALAR = (x) => x === null || ["number", "string", "boolean"].includes(typeof x);
function fieldProblem(fd, x, skuIds) {
  if (x === undefined || x === null || x === "") return `${fd.key} 칸이 비어 있습니다`;
  if (FIELD_OK[fd.kind]) return FIELD_OK[fd.kind](x) ? null : `${fd.key}가 ${fd.kind} 형식이 아닙니다`;
  if (fd.kind === "enum" || (fd.kind === "channel" && fd.options)) return fd.options?.includes(x) ? null : `${fd.key}는 ${(fd.options ?? []).join(", ")} 가운데 하나여야 합니다`;
  if (fd.kind === "sku" && !skuIds.has(x)) return `${fd.key}: 그 시즌 상품 표에 없는 품번입니다(${x})`;
  return typeof x === "string" ? null : `${fd.key}는 문자열이어야 합니다`;
}
function actionProblem(def, a, skuIds, unscheduled = new Set()) {
  if (!def) return `없는 상품별 조치입니다: ${a.type}. 이름은 GET /api/definitions에서 확인할 수 있습니다`;
  if (!skuIds.has(a.sku_id)) return `그 시즌 상품 표에 없는 품번입니다(${a.sku_id})`;
  // 서버와 같은 양식: 값 없이(null) 보내도 되는 조치는 nullable인 것뿐이다. 판매 시작일이 없는 상품(scheduled false)에는 지금 리오더를 받지 않는다(409 NOT_SCHEDULED).
  // 서버는 받을 수 없는 줄만 rejected로 빼고 나머지를 넣는다. 이 스타터는 그 전에 여기서 걸러 그 턴을 판단 실패로 둔다
  if ((a.value === null || a.value === undefined) && def.kind !== "none" && !def.nullable) return `${a.type}에는 값이 필요합니다. null로 보낼 수 없습니다`;
  if (a.type === "reorder_now" && unscheduled.has(a.sku_id)) return `판매 시작일이 없는 상품입니다: ${a.sku_id}. skus의 scheduled가 true가 된 뒤 보내 주세요`;
  if (def.kind === "number" && a.value !== null && !(Number.isFinite(a.value) && (def.min ?? -Infinity) <= a.value && a.value <= (def.max ?? Infinity)))
    return `${a.type}의 value는 ${def.min ?? ""}~${def.max ?? ""} 사이의 숫자여야 합니다`;
  if (def.kind === "number" && def.step && a.value !== null && Math.abs((a.value - (def.min ?? 0)) / def.step - Math.round((a.value - (def.min ?? 0)) / def.step)) > 1e-6)
    return `${a.type}의 value는 ${def.step} 단위여야 합니다`;
  if (def.kind === "bool" && a.value !== null && typeof a.value !== "boolean") return `${a.type}의 value는 true 또는 false여야 합니다`;
  if (a.reason !== undefined && a.reason !== null && (typeof a.reason !== "string" || a.reason.trim().length > REASON_MAX)) return `변경 사유 reason은 ${REASON_MAX}자 이하의 문자열이어야 합니다`;
  return null;
}
function leverProblem(def, key, value) {
  if (!def) return `없는 정책입니다: ${key}. 이름은 GET /api/definitions의 levers에서 확인할 수 있습니다`;
  if (value === null) return null;
  if (Array.isArray(def.options) && def.options.length) return def.options.some((o) => o.value === value) ? null : `${def.options.map((o) => o.value).join(", ")} 가운데 하나여야 합니다`;
  if (def.kind === "number") {
    if (!Number.isFinite(value)) return "숫자여야 합니다";
    if ((def.min ?? -Infinity) > value || value > (def.max ?? Infinity)) return `${def.min ?? ""}~${def.max ?? ""} 사이여야 합니다`;
    if (def.step && Math.abs((value - (def.min ?? 0)) / def.step - Math.round((value - (def.min ?? 0)) / def.step)) > 1e-6) return `${def.step} 단위여야 합니다`;
  }
  if (def.kind === "bool" && typeof value !== "boolean") return "true 또는 false여야 합니다";
  return null;
}
// 넘기기 한 건의 형식(서버와 같은 기준): 서류 번호, owner(글자, null이면 거두기), 메모는 10개까지 · 메모마다 아는 칸 하나 이상 · 칸은 그 양식의 칸이고 기록과 같은 형식, note는 300자까지
const MEMO_MAX = 10;
const NOTE_MAX = 300;
function handoffProblem(h, docIds, forms, skuIds) {
  if (!docIds.has(h.doc_id)) return `그 시즌 서류함에 없는 서류 번호입니다(${h.doc_id})`;
  if (h.note !== undefined && h.note !== null && (typeof h.note !== "string" || h.note.trim().length > NOTE_MAX)) return `note는 ${NOTE_MAX}자 이하의 문자열이어야 합니다`;
  const memos = h.records ?? [];
  if (memos.length > MEMO_MAX) return `메모는 서류마다 최대 ${MEMO_MAX}개까지 넣을 수 있습니다`;
  for (const [j, m] of memos.entries()) {
    const form = m && typeof m === "object" ? forms.get(m.type) : undefined;
    if (!form) return `메모 ${j + 1}번째: 없는 기록 종류입니다(종류는 inbox.forms)`;
    const keys = Object.keys(m).filter((k) => k !== "type");
    if (!keys.length) return `메모 ${j + 1}번째: 확인한 칸을 하나 이상 넣어 주세요`;
    const extra = keys.filter((k) => !form.fields.some((fd) => fd.key === k));
    if (extra.length) return `메모 ${j + 1}번째: 양식에 없는 칸입니다(${extra.join(", ")})`;
    const bad = form.fields.filter((fd) => fd.key in m).map((fd) => fieldProblem(fd, m[fd.key], skuIds)).find(Boolean);
    if (bad) return `메모 ${j + 1}번째: ${bad}`;
  }
  return null;
}
/**
 * 돌려준 것이 공개된 양식에 맞는지: 기록은 그 시즌 서류함의 forms(종류마다 칸과 형식)와 서류 번호, 상품별 조치는 GET /api/definitions의 이름·형식·범위, 품번은 그 시즌 상품 표.
 * 맞지 않으면 넣기 전에 멈춘다. 기록·조치가 맞는 값인지는 보지 않는다
 */
/** 기록 하나의 형식 문제(없으면 null). 틀린 칸을 모두 알린다(한 칸씩 고치고 다시 돌리지 않게. 11-24 운영 독립 플레이) */
function recordProblem(r, forms, docIds, skuIds) {
  const form = forms.get(r?.type);
  return !form ? `없는 기록 종류입니다(${r?.type}). 종류는 inbox.forms`
    : !docIds.has(r.doc_id) ? `그 시즌 서류함에 없는 서류 번호입니다(${r.doc_id})`
    : form.fields.map((fd) => fieldProblem(fd, r[fd.key], skuIds)).filter(Boolean).join(" · ") || null;
}
/**
 * 형식이 틀린 기록만 빼고 나머지 판단은 그대로 둔다(처음 보는 서류 양식에서 기록 하나가 틀려도 그 턴의 나머지 기록은 들어가게).
 * 정책·조치·넘기기는 빼지 않는다(planFits가 지금처럼 멈춘다). dropped: 뺀 기록마다 「records N번째(서류 번호): 문제」
 */
export function dropBadRecords(plan, { inbox, skus }) {
  const forms = new Map((inbox?.forms ?? []).map((f) => [f.type, f]));
  const docIds = new Set((inbox?.docs ?? []).map((d) => d.id));
  const skuIds = new Set((skus ?? []).map((s) => s.sku_id));
  const dropped = [];
  const records = (plan.records ?? []).filter((r, i) => {
    const bad = recordProblem(r, forms, docIds, skuIds);
    if (bad) dropped.push(`records ${i + 1}번째(${r?.doc_id ?? "서류 번호 없음"}): ${bad}`);
    return !bad;
  });
  return { plan: dropped.length ? { ...plan, records } : plan, dropped };
}
export function planFits(plan, { inbox, skus }, defs) {
  const forms = new Map((inbox?.forms ?? []).map((f) => [f.type, f]));
  const docIds = new Set((inbox?.docs ?? []).map((d) => d.id));
  const skuIds = new Set((skus ?? []).map((s) => s.sku_id));
  const unscheduled = new Set((skus ?? []).filter((s) => s.scheduled === false).map((s) => s.sku_id));
  for (const [i, r] of plan.records.entries()) {
    const bad = recordProblem(r, forms, docIds, skuIds);
    if (bad) return `records ${i + 1}번째: ${bad}`;
  }
  for (const [i, h] of (plan.handoffs ?? []).entries()) {
    const bad = handoffProblem(h, docIds, forms, skuIds);
    if (bad) return `handoffs ${i + 1}번째: ${bad}`;
  }
  const badL = Object.entries(plan.levers).find(([, v]) => !SCALAR(v));
  if (badL) return `levers.${badL[0]}의 값은 숫자·글자·true·false·null 가운데 하나입니다`;
  // 정책의 이름·범위·선택지(defs.levers). null은 이 턴에 넣은 값을 놓는 것이라 늘 된다
  const leverDef = new Map((defs?.levers ?? []).map((d) => [d.key, d]));
  if (leverDef.size) for (const [key, value] of Object.entries(plan.levers)) {
    const bad = leverProblem(leverDef.get(key), key, value);
    if (bad) return `levers.${key}: ${bad}`;
  }
  const defOf = new Map((defs?.actions ?? []).map((d) => [d.key, d]));
  for (const [i, a] of plan.actions.entries()) {
    const bad = actionProblem(defOf.get(a.type), a, skuIds, unscheduled);
    if (bad) return `actions ${i + 1}번째: ${bad}`;
  }
  return null;
}

// handle을 따로 된 스레드에서 부른다(main이 쓴다). 시간 한도로 signal이 끊기면 스레드를 끝내므로 동기 계산(끝나지 않는 반복 포함)도 멈춘다.
// 같은 프로세스에서 부르면 타이머와 handle이 한 줄로 돌아, 오래 걸리는 동기 계산은 한도를 넘겨도 끝날 때까지 기다린다.
// 스레드는 부를 때마다 소스 파일을 새로 읽는다. hash(시작할 때 잰 소스의 해시)를 주면 스레드를 만들기 전에 다시 재서, 달라졌으면 돌리지 않는다:
// 도는 중에 고친 코드가 호출마다 싣는 옛 해시로 나가지 않게 한다. 오류의 code는 CODE_CHANGED이고 프로그램은 거기서 멈춘다
export const CODE_CHANGED = "CODE_CHANGED";
export function workerHandle(moduleUrl = import.meta.url, { hash = null } = {}) {
  return (input, { signal, deadline } = {}) =>
    new Promise((ok, no) => {
      if (hash && sourceHash() !== hash) return void no(Object.assign(new Error("실행 중에 소스 파일이 변경되었습니다"), { code: CODE_CHANGED }));
      const w = new Worker(new URL(import.meta.url), { workerData: { strataHandle: String(moduleUrl), input, deadline } });
      const stop = () => void w.terminate();
      signal?.addEventListener("abort", stop, { once: true });
      const end = (fn) => (x) => (signal?.removeEventListener("abort", stop), w.terminate(), fn(x));
      w.once("message", end((m) => (m.ok ? ok(m.value) : no(new Error(m.error)))));
      w.once("error", end(no));
      w.once("exit", (code) => no(new Error(`handle 스레드가 종료되었습니다. 종료 코드 ${code}`)));
    });
}
if (!isMainThread && workerData?.strataHandle) {
  try {
    const fn = workerData.strataHandle === import.meta.url ? handle : (await import(workerData.strataHandle)).handle;
    parentPort.postMessage({ ok: true, value: await fn(workerData.input, { signal: new AbortController().signal, deadline: workerData.deadline }) });
  } catch (e) {
    parentPort.postMessage({ ok: false, error: e?.message ?? String(e) });
  }
}

// handle을 시간 한도 안에서 부르고 돌려준 것의 형식을 본다. 시간을 넘기면 signal로 그만두라고 알리고 실패로 친다
// 돌려주는 것에 kind(턴 보고의 handle: ok · failed · timeout · invalid)와 ms(판단에 걸린 시간)를 붙인다
async function handleSafe(handleFn, input, ms, log, label, defs) {
  const ctl = new AbortController();
  let timer, late = false;
  const t0 = Date.now();
  const r = await attempt(log, label, () =>
    Promise.race([
      Promise.resolve().then(() => handleFn(input, { signal: ctl.signal, deadline: t0 + ms })),
      new Promise((_, no) => {
        timer = setTimeout(() => ((late = true), ctl.abort(), no(new Error(`${Math.round(ms / 1000)}초 안에 끝나지 않았습니다`))), ms);
      }),
    ]).finally(() => clearTimeout(timer)),
  );
  const took = Date.now() - t0;
  if (!r.ok) return { ...r, kind: late ? "timeout" : "failed", ms: took };
  const shape = planProblem(r.value);
  if (shape) {
    log(`  ${label}: 판단 결과 형식 오류. ${shape}`);
    return { ok: false, kind: "invalid", ms: took };
  }
  // 형식이 틀린 기록은 그 기록만 빼고 넣는다. 뺀 자리는 담당자가 평소대로 넣는다
  const { plan, dropped } = dropBadRecords(r.value, input);
  for (const d of dropped.slice(0, DROP_SHOWN)) log(`  ${label}: 형식이 맞지 않는 기록을 제외하고 넣습니다. ${d}`);
  if (dropped.length > DROP_SHOWN) log(`  ${label}: 그 밖에 형식이 맞지 않는 기록 ${dropped.length - DROP_SHOWN}건도 제외했습니다`);
  const bad = planFits(plan, input, defs);
  if (bad) {
    log(`  ${label}: 판단 결과 형식 오류. ${bad}`);
    return { ok: false, kind: "invalid", ms: took };
  }
  return { ...r, value: plan, kind: "ok", ms: took, dropped: dropped.length };
}

// handle 하나의 시간 한도. 닫히는 때(deadline)가 있으면 그때까지 남은 시간을 남은 턴 수로 나눈 몫에서 넣을 시간을 뺀 것이고, HANDLE_MS를 넘지 않는다
export const handleLimit = ({ deadline, roundsLeft, now = Date.now() }) =>
  deadline ? Math.max(MIN_HANDLE_MS, Math.min(HANDLE_MS, (deadline - now) / Math.max(1, roundsLeft) - WRITE_RESERVE_MS)) : HANDLE_MS;

// memory를 적어 두는 곳. main은 파일, 시험은 메모리
export function memoryStore(init = {}) {
  const data = { ...init };
  return { get: (k) => data[k], set: (k, v) => void (data[k] = v), data };
}
// ns: 접속 주소·팀·판. 그 묶음 안에서만 읽고 쓴다(팀 코드를 바꿔 같은 폴더에서 돌려도 앞 팀의 것을 쓰지 않는다)
export function fileStore(path, ns) {
  let data = {};
  try {
    if (existsSync(path)) data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    data = {}; // 깨진 파일이면 처음처럼 진행한다
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) data = {};
  const mine = () => (data[ns] && typeof data[ns] === "object" ? data[ns] : {});
  return { get: (k) => mine()[k], set: (k, v) => ((data = { ...data, [ns]: { ...mine(), [k]: v } }), writeFileSync(path, JSON.stringify(data))) };
}

// memory는 (시즌, 세대, 턴)마다 적는다. 세대는 지난 시즌을 1턴으로 되돌린 횟수(state.generation)이고, 세대가 바뀌면 앞 세대의 것은 쓰지 않는다.
// 턴 r의 handle이 받는 것은 r보다 앞선 턴 가운데 가장 늦게 적힌 memory다(같은 턴을 다시 해도 같은 것을 받는다)
function memoryBefore(store, id, generation, index) {
  const kept = store.get(`memory:${id}`);
  if (!kept || kept.generation !== generation) return null;
  const at = Object.keys(kept.rounds ?? {}).map(Number).filter((k) => k < index).sort((a, b) => b - a)[0];
  return at === undefined ? null : kept.rounds[at];
}
function keepMemory(store, id, generation, index, memory) {
  const kept = store.get(`memory:${id}`);
  const rounds = kept && kept.generation === generation ? kept.rounds : {};
  store.set(`memory:${id}`, { generation, rounds: { ...rounds, [index]: JSON.parse(JSON.stringify(memory)) } });
}

// 턴 하나를 읽는다. 서버가 답하지 않으면 쓰기와 같은 법으로 until()까지 다시 읽는다(읽기만 짧게 버티면 서버가 잠깐 몰릴 때 시즌을 통째로 버린다)
const readTries = (client, id, tables, base, log, until) => sure(log, `${id} 읽기`, () => readRound(client, id, tables, base), until);

// handle이 돌려준 것을 지금 턴(index)으로 보낸다. 호출마다 [보낸 건수, 이름, 부르기, 응답 → { added, rejected }]
// 서버의 턴이 다르면(409 ROUND_MISMATCH·SEASON_DONE) 남은 것을 보내지 않고 moved로 알린다.
// 들어갔는지 끝내 알 수 없는 쓰기가 있으면 남은 것을 보내지 않고 unsure로 알린다(그 턴을 닫지 않는다)
async function send(client, id, name, state, plan, index, log, until) {
  const { records = [], levers = {}, actions = [], handoffs = [] } = plan;
  const opt = { expectedRound: index, expectedGeneration: state.generation ?? 0 };
  const calls = [];
  // 기록은 400건씩 묶어 보낸다. 받을 수 있는 기록은 들어가고, 형식이 틀린 기록과 앞 턴에 온 서류의 기록(closed: true)만 응답의 rejected에 몇 번째가 왜 안 되는지와 함께 돌아온다.
  // 같은 자리에 둘 이상 보낸 기록은 마지막 하나만 남는다(거절이 아니다. 대체로 따로 센다)
  for (let i = 0; i < records.length; i += BATCH) {
    const part = records.slice(i, i + BATCH);
    calls.push([part.length, `기록 ${part.length}건`, async (rid) => {
      const res = await client.yearRecords(id, part, withId(opt, rid));
      for (const x of res?.rejected ?? []) log(`${name}: 거절된 기록 ${i + x.index}번째: ${x.error}`);
      return res;
    }, (res) => ({ added: Number(res?.added ?? 0), rejected: (res?.rejected ?? []).filter((x) => !x.closed).length, closed: (res?.rejected ?? []).filter((x) => x.closed).length })]);
  }
  // 넘기기는 기록 다음에(같은 서류에 넣은 기록이 있으면 그 자리는 팀의 기록이 남는다). 맞는 담당인지는 지금 알려 주지 않는다
  for (let i = 0; i < handoffs.length; i += BATCH) {
    const part = handoffs.slice(i, i + BATCH);
    calls.push([part.length, `넘기기 ${part.length}건`, async (rid) => {
      const res = await client.yearHandoffs(id, part, withId(opt, rid));
      for (const x of res?.rejected ?? []) log(`${name}: 거절된 넘기기 ${i + x.index}번째: ${x.error}`);
      return res;
    }, (res) => ({ added: Number(res?.added ?? 0), rejected: (res?.rejected ?? []).filter((x) => !x.closed).length, closed: (res?.rejected ?? []).filter((x) => x.closed).length })]);
  }
  for (const [key, value] of Object.entries(levers)) calls.push([1, `정책 ${key}=${value}`, (rid) => client.yearLever(id, key, value, withId(opt, rid)), () => ({ added: 1, rejected: 0 })]);
  // 상품별 조치는 400건씩 묶어 보낸다. 승인 받지 않은 종류(state.actions에 없는 것)도 보낸다: 서버가 그것만 빼고 나머지를 넣고,
  // 뺀 것은 rejected에 locked: true로 돌려주며 건수를 남긴다(팀 화면 「인계 후 운영」과 검증 결과의 「승인 없음」)
  for (let i = 0; i < actions.length; i += BATCH) {
    const part = actions.slice(i, i + BATCH);
    calls.push([part.length, `상품별 조치 ${part.length}건`, async (rid) => {
      const res = await client.yearActions(id, part, withId(opt, rid));
      for (const x of res?.rejected ?? []) log(`${name}: ${x.locked ? "승인 없음" : "거절"} 상품별 조치 ${i + x.index}번째: ${x.error}`);
      return res;
    }, (res) => ({ added: Number(res?.added ?? part.length), rejected: (res?.rejected ?? []).filter((x) => !x.locked).length, locked: (res?.rejected ?? []).filter((x) => x.locked).length })]);
  }
  let accepted = 0, rejected = 0, replaced = 0, closed = 0, locked = 0;
  for (const [count, label, call, took] of calls) {
    const r = await sure(log, `${name} ${label}`, call, until);
    if (!r.ok && MOVED.has(r.error?.code)) return { accepted, rejected, replaced, locked, moved: true };
    if (r.unsure) return { accepted, rejected, replaced, locked, moved: false, unsure: true };
    // 서버가 받지 않았다. 승인 없음(LEVER_LOCKED)은 따로, 그 밖(형식)은 거절로 세고 다음 것으로 간다
    if (!r.ok) {
      if (r.error?.code === "LEVER_LOCKED") locked += count;
      else rejected += count;
      continue;
    }
    const t = took(r.value);
    const n = Math.min(count, t.added);
    accepted += n;
    rejected += Math.min(count - n, t.rejected);
    locked += Math.min(count - n, t.locked ?? 0);
    closed += t.closed ?? 0;
    replaced += Math.max(0, count - n - t.rejected - (t.locked ?? 0) - (t.closed ?? 0));
  }
  if (replaced) log(`${name}: 같은 항목에 중복으로 보낸 기록 ${replaced}건은 마지막 값으로 대체되었습니다`);
  // 앞 턴에 온 서류의 기록: 그 턴이 닫혀 들어가지 않는다. 실패가 아니다(기록은 서류가 온 턴 안에서만)
  if (closed) log(`${name}: 앞 턴에 온 서류의 기록 ${closed}건은 그 턴이 닫혀 넣지 않았습니다`);
  // 승인 없음: 승인 받지 않은 정책·상품별 조치. 서버가 받지 않아 회사에 적용되지 않았다
  if (locked) log(`${name}: 승인 없음 ${locked}건 · 승인 받지 않은 정책·상품별 조치라 서버가 받지 않았습니다. 넣을 수 있는 것은 state.levers와 state.actions에 있습니다`);
  return { accepted, rejected, replaced, locked, moved: false };
}

// 지난 시즌을 1턴으로 되돌린다(넣은 것도 지워진다). 응답을 못 받았으면 1턴으로 돌아갔는지 서버에 다시 묻는다.
// 돌려주는 것: "wiped" 되돌렸다 · "closed" 닫혀 있다 · "kept" 되돌리지 못한 것을 확인했다 · "unknown" 돌아갔는지 모른다
async function wipeYear(client, id, log) {
  const w = await attempt(log, `${id} 1턴으로 되돌리기`, () => client.yearReset(id));
  if (w.ok) return "wiped";
  if (w.error?.code === "YEARS_CLOSED") return "closed";
  if (w.error?.code === ELSEWHERE) return "elsewhere";
  const c = await attempt(log, `${id} 되돌렸는지 확인`, () => client.years());
  const y = c.ok ? (c.value?.years ?? []).find((x) => x.id === id) : null;
  if (!y || typeof y.decisions !== "number" || typeof y.records !== "number" || !y.round) return "unknown";
  if (y.decisions + y.records > 0 || y.round.index !== 0 || y.round.done) return "kept";
  log(`${id}: 되돌리기 응답은 받지 못했지만 1턴으로 돌아간 것을 확인해 계속 진행합니다`);
  return "wiped";
}

// 턴 하나: handle → 넣기 → 「다음 턴으로」. 돌려주는 것은 그 턴의 줄(건수와 상태)과 시즌이 어디에 있는지
// (next: "done" 끝남 · "read" 다시 읽는다 · "stuck" 넘어가지 못했다 · "unsent" 넣었는지 알 수 없는 것이 있어 닫지 않았다)
async function runRound(client, id, name, input, { handleFn, defs, log, store, limit, until }) {
  const { round, state } = input;
  const label = `${name} ${round.index + 1}턴`;
  const generation = state.generation ?? 0;
  const memory = memoryBefore(store, id, generation, round.index);
  log(`${label}(${round.day}일째): 서류 ${input.inbox.docs.length}건, 그 가운데 새 서류 ${input.fresh.length}건`);
  const judged = await handleSafe(handleFn, { ...input, memory, defs }, limit, log, `${label} handle`, defs);
  // 도는 중에 소스 파일이 바뀌었다: 바뀐 코드를 옛 해시로 돌리지 않는다. 이 턴을 닫지 않고 프로그램을 멈춘다
  if (judged.error?.code === CODE_CHANGED) return { row: { index: round.index, day: round.day, docs: input.inbox.docs.length, fresh: input.fresh.length, accepted: 0, rejected: 0, replaced: 0, locked: 0, status: "코드 바뀜" }, next: "changed" };
  if (!judged.ok) log(`${label}: 판단에 실패해 이 턴에는 아무것도 넣지 않고 다음 턴으로 넘어갑니다. handle의 오류는 바로 위 줄에 있습니다`);
  const sent = judged.ok ? await send(client, id, label, state, judged.value, round.index, log, until) : { accepted: 0, rejected: 0, replaced: 0, locked: 0, moved: false };
  const row = (status, next) => ({ row: { index: round.index, day: round.day, docs: input.inbox.docs.length, fresh: input.fresh.length, accepted: sent.accepted, rejected: sent.rejected, replaced: sent.replaced, locked: sent.locked, status }, next });
  if (sent.moved) {
    log(`${label}: 서버의 턴이 이미 넘어가 있어 이 턴의 입력을 중단하고 서버의 턴에 맞춥니다`);
    return row("턴 어긋남", "read");
  }
  // 넣었는지 알 수 없는 것이 남았으면 이 턴을 닫지 않는다. 닫으면 이 턴의 날에 넣을 기회가 없어진다. memory도 적지 않는다(다시 켜면 이 턴의 handle이 앞 턴의 memory로 다시 돈다)
  if (sent.unsure) {
    log(`${label}: 입력 여부를 확인하지 못한 항목이 있어 이 턴을 닫지 않습니다`);
    return row("넣지 못함", "unsent");
  }
  // memory는 넣기가 다 끝난 뒤, 넘어가기 전에 적는다. 넘어가다 죽어도 다음 턴이 받는다
  if (judged.ok && judged.value.memory !== undefined) keepMemory(store, id, generation, round.index, judged.value.memory);
  // 턴 보고: 이 턴의 판단과 보낸 수를 「다음 턴으로」에 실어 보낸다. 팀 화면의 실행 기록과 운영진 화면에 보이고 점수에는 쓰지 않는다
  const plan = judged.ok ? judged.value : null;
  const report = { handle: judged.kind ?? (judged.ok ? "ok" : "failed"), ...(Number.isFinite(judged.ms) ? { handle_ms: judged.ms } : {}), fresh: input.fresh.length,
    ...(plan ? { sent: { records: plan.records.length, levers: Object.keys(plan.levers).length, actions: plan.actions.length, ...(plan.handoffs?.length ? { handoffs: plan.handoffs.length } : {}) } } : {}), rejected: sent.rejected };
  const moved = await sure(log, `${label} 다음 턴으로`, (rid) => client.yearAdvance(id, round.index, { ...(rid ? { requestId: rid } : {}), expectedGeneration: generation, report }), until);
  const status = !judged.ok ? "판단 실패" : sent.rejected || sent.locked ? "일부만 들어감" : "끝남";
  // 이미 넘어가 있다는 답(응답을 잃고 다시 보낸 것)은 넘어간 것이다. 서버의 턴을 다시 읽어 잇는다
  // 넘어갔는지 모르는 턴은 넣은 결과(would)를 같이 남긴다. 다시 이을 때 서버가 이미 넘어가 있었으면 그 결과로 되살린다
  if (!moved.ok) {
    if (moved.error?.code === ELSEWHERE) return row(status, "elsewhere");
    // 지난 시즌에서 이 턴을 닫기 전에 서버의 턴이 넘어가 있었다: 같은 시즌을 다른 실행(팀원)이 함께 진행했을 수 있다(runSeason이 검증 결과를 우리 것으로 내지 않는다)
    if (MOVED.has(moved.error?.code)) return { ...row(status, "read"), row: { ...row(status, "read").row, moved: true } };
    if (moved.error?.code === "YEARS_CLOSED" || moved.error?.code === "DEADLINE") return row(status, "closed");
    const stuck = row("넘어가지 못함", "stuck");
    return { ...stuck, row: { ...stuck.row, would: status } };
  }
  return row(status, moved.value?.round?.done ? "done" : "read");
}

const roundsLeftOf = (round, of) => (!round ? of : round.done ? 0 : round.of - round.index);
const lineOf = (r) => `${r.index + 1}턴(${r.day}일째): 들어감 ${r.accepted} · 거절 ${r.rejected} · 승인 없음 ${r.locked} → ${r.status}`;

// 시즌 하나. 지난 시즌은 1턴으로 되돌린 뒤 진행하고 끝에 검증을 받는다. 인계 후 시즌은 서버의 지금 턴에서 잇고 되돌리지 않는다
async function runSeason(client, season, { later, deadline, log, tables, base, until, ...rest }) {
  const { id } = season;
  const past = season.practice === true;
  const end = (status, rounds = [], more = {}) => ({ id, name: id, status, rounds, result: null, ...more });
  if (!past && season.round?.done) return end("이미 끝남");
  if (past && season.runs_left === 0) {
    log(`${id}: 이 시즌의 검증 횟수를 모두 사용해 아무것도 변경하지 않았습니다. 앞서 넣은 내용과 그 검증 결과는 그대로 유지됩니다`);
    return end("검증 다 씀");
  }
  if (past) {
    const w = await wipeYear(client, id, log);
    if (w === "closed") return (log(`${id}: 지금은 검증을 받지 않아 건너뜁니다. 까닭은 바로 위 줄에 있습니다`), end("닫혀 건너뜀"));
    if (w === "elsewhere") return (log(PAST_ELSEWHERE_LINE(id)), end(ELSEWHERE_ROW));
    if (w === "kept") return (log(`${id}: 1턴으로 되돌리지 못해 이 시즌을 중단했습니다. 서버에서 확인한 결과 앞서 넣은 내용은 그대로입니다`), end("지우기 실패"));
    if (w === "unknown") return (log(`${id}: 1턴으로 돌아갔는지 확인하지 못해 이 시즌을 중단했습니다. GET /api/years의 round·decisions·records를 확인한 뒤 다시 실행해 주세요`), end("지우기 확인 못함"));
  }
  const rounds = [];
  let name = id;
  // 앞으로 갔는지는 (세대, 턴)으로 본다: 다른 작업자가 되돌리면 세대가 오르고 턴은 다시 0이다. 턴만 견주면 새 세대의 1턴을 멈춘 것으로 잘못 안다
  for (let last = { gen: -1, index: -1 }; ; ) {
    if (deadline && Date.now() >= deadline) return (log(`${name}: 인계 후 시뮬레이션 종료 시각이 지나 중단합니다`), end("시간 끝", rounds, { name }));
    const read = await readTries(client, id, tables, base, log, until);
    // 창이 닫혔다(YEARS_CLOSED)거나 닫히는 때가 지나 보내지 않았다(DEADLINE)면 읽지 못한 것이 아니라 끝난 것이다(「읽지 못함」으로 적지 않고 정상으로 끝낸다)
    // 노트북을 바꿔 켠 때: 앞 노트북이 남긴 실행 자리는 서버가 알려 준 초(Retry-After, 없으면 90초)가 지나면 풀린다. 이 실행에서 한 번만 기다렸다가 다시 묻는다.
    // 앞 실행이 아직 살아 있으면 다시 거절되므로 두 노트북이 같이 돌지는 않는다
    if (!read.ok && read.error?.code === ELSEWHERE && !elsewhereWaited.done) {
      elsewhereWaited.done = true;
      const wait = (Number(read.error.retryAfter) || ELSEWHERE_WAIT_S) + 5;
      if (!deadline || Date.now() + wait * 1000 < deadline) {
        log(`${name}: 다른 노트북이 아직 이 팀의 실행을 잡고 있습니다. 그 노트북의 에이전트를 껐다면 ${wait}초 뒤 이 노트북이 넘겨받습니다. 기다렸다가 한 번 다시 묻습니다`);
        await new Promise((ok) => setTimeout(ok, wait * 1000));
        continue;
      }
    }
    // 지난 시즌(past)은 시즌마다 한 노트북이다: 다른 노트북이 이 시즌을 검증 중이면 이 시즌만 건너뛰고 다음 시즌으로 간다(서버의 말을 그대로 적는다)
    if (!read.ok && read.error?.code === ELSEWHERE) return (log(deadline ? ELSEWHERE_LINE : `${name}: ${read.error.message ?? ELSEWHERE_LINE}`), end(ELSEWHERE_ROW, rounds, { name }));
    if (!read.ok && read.error?.code === "YEARS_CLOSED") return (log(`${name}: 인계 후 시뮬레이션이 종료되어 건너뜁니다`), end("닫혀 건너뜀", rounds, { name }));
    if (!read.ok && read.error?.code === "DEADLINE") return (log(`${name}: 인계 후 시뮬레이션 종료 시각이 지나 중단합니다`), end("시간 끝", rounds, { name }));
    if (!read.ok) return (log(`${name}: 서버 자료를 읽지 못해 이 시즌을 중단했습니다. 넣은 내용은 그대로입니다. 다시 실행하면 서버의 현재 턴부터 이어서 진행합니다`), end("읽지 못함", rounds, { name }));
    const { round, state } = read.value;
    name = state.year?.label ?? id;
    if (round.done) {
      if (!rounds.length) return end("이미 끝남", rounds, { name });
      break;
    }
    if (state.open === false) return (log(`${name}: 닫혀 있어 건너뜁니다`), end("닫혀 건너뜀", rounds, { name }));
    // 서버의 턴이 앞으로 가지 않았으면 같은 턴을 되풀이하지 않고 멈춘다
    const gen = state.generation ?? 0;
    if (gen === last.gen && round.index <= last.index) return (log(`${name}: 서버의 턴이 ${round.index + 1}턴에서 넘어가지 않아 이 시즌을 중단했습니다`), end("넘어가지 못함", rounds, { name }));
    // 되돌린 세대의 턴은 서버에서 지워졌다: 결과 줄도 새 세대부터 다시 센다(앞 세대의 실패가 새 세대의 검증을 막지 않게)
    if (gen !== last.gen && last.gen >= 0) {
      log(`${name}: 그사이 이 시즌이 1턴으로 되돌아갔습니다. 현재 세대는 ${gen}입니다. 이전 세대의 턴 ${rounds.length}개는 삭제되었으며 서버의 ${round.index + 1}턴부터 이어서 진행합니다`);
      rounds.splice(0);
    }
    last = { gen, index: round.index };
    const limit = handleLimit({ deadline, roundsLeft: roundsLeftOf(round) + later.reduce((n, r) => n + roundsLeftOf(r, round.of), 0) });
    const { row, next } = await runRound(client, id, name, read.value, { ...rest, log, limit, until });
    saveTurnReview(read.value, past ? "past" : "go", log);
    rounds.push(row);
    log(`${name} ${lineOf(row)}`);
    if (next === "elsewhere") return (log(deadline ? ELSEWHERE_LINE : PAST_ELSEWHERE_LINE(name)), end(ELSEWHERE_ROW, rounds, { name }));
    if (next === "stuck") return (log(`${name}: 다음 턴으로 넘어가지 못해 이 시즌을 중단했습니다. 다시 실행하면 이 턴부터 이어서 진행합니다`), end("넘어가지 못함", rounds, { name }));
    if (next === "changed") return (log(`${name}: 실행 중에 소스 파일이 변경되어 중단합니다. 이 턴은 닫지 않았습니다. 다시 실행하면 변경된 코드의 새 해시로 호출합니다`), end("코드 바뀜", rounds, { name }));
    if (next === "unsent") return (log(`${name}: 입력 여부를 확인하지 못한 항목이 있어 이 시즌을 중단했습니다. 턴은 닫지 않았습니다. 다시 실행하면 이 턴부터 이어서 진행합니다`), end("넣지 못함", rounds, { name }));
    if (next === "closed") return (log(`${name}: 인계 후 시뮬레이션이 종료되어 다음 턴으로 넘기지 못했습니다. 넣은 내용은 그대로 채점됩니다`), end("닫혀 건너뜀", rounds, { name }));
    if (next === "done") break;
  }
  // 지난 시즌인데 우리가 닫지 않은 턴이 넘어가 있었다: 같은 시즌을 팀원의 다른 실행이 함께 진행해 두 입력이 섞였을 수 있다. 검증 결과를 우리 것으로 내지 않는다
  if (past && rounds.some((r) => r.moved || r.status === "턴 어긋남")) {
    log(`${name}: 이 시즌을 진행하는 동안 다른 실행이 턴을 넘겼습니다. 팀원이 같은 시즌을 함께 실행했다면 두 입력이 섞였으므로 검증 결과를 받지 않았습니다. 한 사람만 다시 실행해 주세요`);
    return end("다른 실행과 겹침", rounds, { name, ended: true });
  }
  const bad = rounds.find((r) => r.status !== "끝남");
  // 검증은 지난 시즌에서만 된다. 판단에 실패한 턴이 있으면 검증 횟수를 쓰지 않는다. 인계 후 4개 시즌의 결과는 운영진이 공개할 때까지 보이지 않는다
  if (!past || rounds.some((r) => r.status === "판단 실패")) return end(bad?.status ?? "끝남", rounds, { name, ended: true });
  // 팀원이 같은 시즌을 먼저 검증하고 있으면 차례를 기다린다(서버 202 VERIFY_QUEUED, strata.mjs yearResult가 같은 요청 id로 다시 부른다)
  let told = -1;
  const onQueued = (q) => q.ahead !== told && (told = q.ahead, log(`${name}: 같은 시즌의 앞 검증을 기다리는 중입니다 · 앞에 ${q.ahead}건(횟수는 쓰지 않습니다)`));
  const checked = await sure(log, `${name} 검증`, (requestId) => client.yearResult(id, { onQueued, requestId }), until);
  if (!checked.ok) return end("검증 실패", rounds, { name, ended: true });
  const result = checked.value;
  // 검증은 기록 종류마다 틀림을 뺀 비율(net_pct: 맞은 수 − 틀린 수를 넣어야 할 수로 나눈 것, 10% 단위)을 그때 사람이 넣은 기록의 같은 비율과 나란히 준다.
  // 맞은 비율(right_pct)만 보면 후보를 넓게 넣을수록 좋아 보이지만 서류 처리 점수는 내려간다
  const staff = new Map((result.staff ?? []).map((x) => [x.type, x.net_pct ?? x.right_pct]));
  // 틀림은 우리가 넣은 기록의 틀림이다. 우리가 비운 자리에 담당자가 넣은 기록은 맞든 틀리든 우리 기록으로 세지 않는다
  log(`${name}: 서류 처리 틀림을 뺀 비율 ${(result.filing ?? []).map((x) => `${x.system} ${x.net_pct ?? x.right_pct}%(맞음 ${x.right_pct}% · 틀림 ${x.wrong_pct ?? 0}% · 당시 담당자 ${staff.get(x.type) ?? 0}%)`).join(" · ")}, 남은 검증 ${result.runs_left}회`);
  if (result.filing_bundles) log(`${name}: 묶음별 틀림을 뺀 비율 ${result.filing_bundles.map((x) => `${x.label} ${x.net_pct}%`).join(" · ")}`);
  // 묶음이 무엇인지(평가표 「서류 처리」와 같은 말, 12-03 리허설 판 31 R31-13: 「평소와 다른 서류」가 무엇인지 출력에 없었다)
  if (result.filing_bundles) log(`  ${BUNDLE_NOTE}`);
  // 세 줄의 낱말(결과 공개 뒤 인계 후 운영에 나오는 같은 세 줄)과 뒤 두 줄의 금액, 상품별 조치 종류마다의 금액(그 종류만 뺐을 때와 견준 차이), 결과 칸(이번 검증 · 그때 실제)
  const SAY = { gain: "이익", same: "비슷", loss: "손해" };
  const eok = (x) => (typeof x === "number" ? `${x > 0 ? "+" : x < 0 ? "−" : ""}${(Math.abs(x) / 1e8).toFixed(2)}억` : "—");
  // 남긴 정책으로의 금액은 오지 않는다(있으면 세 줄을 더해 그 시즌의 그대로 둔 회사와 견준 차이가 나온다). 빈칸으로 두지 않고 까닭과 견줄 곳을 적는다
  const said = (k) => `${SAY[result.effect[k]]}${typeof result.won?.[k] === "number" ? ` ${eok(result.won[k])}` : k === "left" ? "(금액은 주지 않음. 남긴 정책 값끼리의 크기는 이번 시즌 확정 결과에서 견준다)" : ""}`;
  if (result.effect) log(`${name}: 남긴 정책으로 ${said("left")} · 운영 수칙과 에이전트의 정책으로 ${said("rules")} · 에이전트의 상품별 조치로 ${said("actions")}`);
  // 세 줄이 저마다 무엇과 견준 것인지(R31-13: 「남긴 정책으로 비슷」이 무엇과 비슷한지 몰랐다)
  if (result.effect) log(`  ${EFFECT_NOTE}`);
  const kinds = (result.tool?.actions ?? []).filter((a) => a.won !== undefined);
  // 달라진 상품이 0개인 종류에 서버가 확인한 까닭(idle)
  const IDLE = { size_curve: "재배분은 상품당 한 번, 사이즈 커브 「정상가 판매일」로 시즌 첫날 이미 재배분", rebalanced: "재배분은 상품당 한 번, 이미 재배분됨", no_reorder: "넣은 날부터 정기 리오더가 나가지 않음" };
  if (kinds.length) log(`${name}: 상품별 조치 종류마다 ${kinds.map((a) => `${a.key} 상품 ${a.skus}개${typeof a.touched === "number" ? ` · 달라진 상품 ${a.touched}개${a.touched === 0 && IDLE[a.idle] ? `(${IDLE[a.idle]})` : ""}` : ""} ${a.won === null ? "계산하지 않음" : eok(a.won)}`).join(" · ")}`);
  const cells = (c) => `남은 재고 ${c.ending_inventory_units.toLocaleString()}장 · 품절 상품·날 ${c.stockout_sku_days.toLocaleString()} · 검품 대기 최대 ${c.stuck_max.toLocaleString()}장`;
  if (result.outcome) log(`${name}: 이번 검증 ${cells(result.outcome)}${result.actual ? ` / 그때 실제 ${cells(result.actual)}` : " / 당시 기록 없음"}`);
  // 조치를 하나도 넣지 않아도 두 칸이 다른 까닭(12-03 리허설 R30-17: 품절 1,077 ↔ 716을 보고 까닭을 몰랐다)
  if (result.outcome && result.actual) log(`  ${OUTCOME_NOTE}`);
  // 시즌 중에 낸 리오더가 들어온 날과 그 상품의 시즌 끝 남은 재고(수량과 날만). 시즌 막바지에 들어오거나 시즌 안에 못 들어온 물량은 팔리지 못하고 남는다
  const late = (result.reorder_arrivals ?? []).slice(0, 5);
  const KIND = { reorder: "정기 리오더", reorder_now: "지금 리오더" };
  if (late.length) log(`${name}: 리오더가 들어온 날(시즌 ${result.season_days}일) ${late.map((a) => `${a.name}(${a.factory ?? a.sku_id}, 공장 ${a.lead_days}일) ${a.reorders.map((o) => `${KIND[o.kind]} ${o.qty.toLocaleString()}장 ${o.in_day >= result.season_days ? "시즌 안에 못 들어옴" : `${o.in_day}일째`}`).join(", ")} · 시즌 끝 남은 재고 ${a.ending_units.toLocaleString()}장`).join(" / ")}`);
  return end(bad?.status ?? "끝남", rounds, { name, result, ended: true });
}

// 이번 시즌 첫날의 상품 상태(base). 다른 요청이 계산 중이라 바로 앞 값(stale)이면 서버가 답하지 않은 것과 같이 잠시 뒤 다시 읽는다
const readBase = (client, log, until) =>
  sure(log, "이번 시즌 상품 읽기", async () => {
    const body = await client.skus();
    if (body?.stale === true) throw new Error("다른 요청이 계산 중이어서 직전 값 stale을 받았습니다");
    return { skus: skuList(body) };
  }, until);

/**
 * 시즌마다 턴을 진행한다: 읽고, handle을 부르고, 나온 기록과 정책·조치를 그 턴으로 넣고, 「다음 턴으로」를 부른다. 지난 시즌이면 끝에 검증 결과도 받는다.
 *   seasons  GET /api/years의 시즌 줄 [{ id, practice, round, runs_left }]. practice가 true면 지난 시즌이다(1턴으로 되돌린 뒤 돈다)
 *   store    memory를 적는 곳(기본은 메모리)
 *   deadline 이 시각(밀리초)까지 끝내야 한다(go: 시뮬레이션이 닫히는 때). handle 하나의 시간 한도를 남은 턴 수로 나눠 정한다
 * 돌려주는 것: [{ id, name, status, rounds: [{ index, day, docs, fresh, accepted, rejected, replaced, locked, status }], result }]
 *   resendMs 닫히는 때가 없을 때(past) 들어갔는지 모르는 쓰기를 같은 요청 id로 다시 보내 보는 시간. deadline이 있으면 그때까지 다시 보낸다
 *   accepted 서버가 받은 기록·정책·조치 건수, rejected 서버가 받지 않은 건수(형식이 틀린 기록), replaced 같은 자리에 겹쳐 보내 마지막 것으로 대체된 기록,
 *   locked   승인 받지 않은 정책·상품별 조치라 서버가 받지 않은 수(승인 없음)
 *   턴의 status 「끝남」 「일부만 들어감」 「판단 실패」(handle이 실패했거나 형식이 틀리거나 시간을 넘겨 그 턴에는 넣지 않고 넘어갔다)
 *          「턴 어긋남」(서버의 턴이 이미 넘어가 있어 넣던 것을 멈췄다) 「넘어가지 못함」(「다음 턴으로」가 실패했다)
 *          「넣지 못함」(서버가 몰리거나 응답이 없어 들어갔는지 끝내 알 수 없는 것이 있다. 그 턴을 닫지 않고 그 시즌을 멈췄다. 다시 켜면 그 턴부터 잇는다)
 *          「코드 바뀜」(도는 중에 소스 파일이 바뀌었다. 그 턴을 닫지 않고 남은 시즌도 돌리지 않는다. 다시 켜면 새 해시로 나간다)
 *   시즌의 status 턴이 모두 「끝남」이면 「끝남」, 아니면 처음 어긋난 턴의 상태. 그 밖에 「이미 끝남」(서버에서 이미 끝난 시즌) 「닫혀 건너뜀」 「읽지 못함」(서버가 그 시즌의 몫 동안 답하지 않았다) 「시간 끝」
 *          지난 시즌에는 「검증 다 씀」 「검증 실패」(넣었지만 검증을 받지 못했다) 「지우기 실패」 「지우기 확인 못함」(1턴으로 되돌리지 못해 멈췄다)
 * handle은 (입력, { signal, deadline })로 불린다. deadline은 남은 기간이 아니라 이 컴퓨터의 마감 절대 시각(밀리초)이다. 시간 한도를 넘기면 signal이 abort된다
 */
export async function run(client, { seasons, handle: handleFn = handle, tables = TABLES, log = console.log, store = memoryStore(), deadline = null, resendMs = RESEND_MS }) {
  // 들어갔는지 모르는 쓰기를 다시 보내 보는 끝: 닫히는 때가 없으면 처음 보낸 때에서 resendMs 뒤.
  // 닫히는 때가 있으면 시즌마다 제 몫(시즌을 시작할 때 남은 시간 ÷ 남은 시즌 수)까지다: 쓰기 하나가 끝까지 막혀도 뒤 시즌이 돌 시간을 잃지 않는다
  const untilOf = (left) => {
    if (!deadline) return () => Date.now() + resendMs;
    const end = Date.now() + (deadline - Date.now()) / Math.max(1, left);
    return () => end;
  };
  // 이번 시즌 첫날의 상품 상태와 상품별 조치의 양식(GET /api/definitions)은 한 번만 읽는다. 이것 없이는 어느 시즌도 돌 수 없으니
  // 서버가 답하지 않으면 닫히는 때까지(past는 resendMs) 기다린다. 끝내 못 읽으면 아무것도 바꾸지 않고 멈춘다
  const first = deadline ? () => deadline : () => Date.now() + resendMs;
  const b = await readBase(client, log, first);
  const d = b.ok ? await sure(log, "정책·조치 양식 읽기", () => client.definitions(), first) : { ok: false };
  if (!b.ok || !d.ok) {
    log(`${b.ok ? "정책·조치 양식" : "이번 시즌 상품 상태"}를 읽지 못해 어느 시즌도 변경하지 않았습니다. 다시 실행해 주세요`);
    return seasons.map(({ id }) => ({ id, name: id, status: "읽지 못함", rounds: [], result: null }));
  }
  const out = [];
  for (const [i, season] of seasons.entries()) {
    // 소스 파일이 바뀌어 멈췄으면 남은 시즌도 돌리지 않는다
    // 다른 노트북은 인계 후 시즌(go)에서만 남은 시즌을 멈춘다. 지난 시즌은 시즌마다 한 노트북이라 다른 시즌은 그대로 검증한다
    if (out.at(-1)?.status === "코드 바뀜" || (deadline && out.at(-1)?.status === ELSEWHERE_ROW)) out.push({ id: season.id, name: season.id, status: out.at(-1).status, rounds: [], result: null });
    else out.push(await runSeason(client, season, { handleFn, tables, base: b.value.skus, defs: d.value, log, store, deadline, until: untilOf(seasons.length - i), later: seasons.slice(i + 1).map((s) => s.round) }));
  }
  // 멈춘 시즌은 까닭이 무엇이든(읽지 못함, 넣지 못함, 넘어가지 못함 …) 시간이 남았으면 서버의 지금 턴부터 한 번 더 잇는다. 닫지 않은 턴이면 그 턴의 날에 그대로 넣고,
  // 「다음 턴으로」의 응답만 잃어 서버는 넘어가 있었으면 그 다음 턴부터 한다. 잇지 않는 것은 끝난 시즌과 STAY_STOPPED뿐이다
  // (이을 까닭을 하나하나 늘어놓지 않는다: 넘어가지 못함·읽지 못함처럼 새 까닭이 생겨도 빠지지 않게)
  const stopped = out.flatMap((y, i) => (!deadline || y.ended || STAY_STOPPED.has(y.status) ? [] : [i]));
  for (const [k, i] of stopped.entries()) {
    if (Date.now() + RESEND_WAIT_MS >= deadline) break; // 다시 하기 한 번 쉴 시간도 안 남았으면 잇지 않는다
    log(`${out[i].name}: 시간이 남아 중단된 턴부터 다시 진행합니다`);
    const again = await runSeason(client, seasons[i], { handleFn, tables, base: b.value.skus, defs: d.value, log, store, deadline, until: untilOf(stopped.length - k), later: [] });
    out[i] = resumed(out[i], again);
  }
  // would와 ended는 다시 이을 때만 쓰는 칸이다. 돌려주는 결과에는 싣지 않는다
  const result = out.map(({ ended, ...y }) => ({ ...y, rounds: y.rounds.map(({ would, ...r }) => r) }));
  if (result.length) log(["끝:", ...result.flatMap((y) => [`${y.name} ${y.status}`, ...y.rounds.map((r) => `  ${lineOf(r)}`)])].join("\n"));
  // 시뮬레이션이 닫혀 멈춘 시즌이 있으면 다시 켜는 법을 한 줄로(11-29 사고 연습: 운영진이 일찍 끝냈다가 다시 열었을 때 --keep까지 모두 끝나 있어 팀이 다시 켜야 하는 줄 몰랐다)
  if (deadline && result.some((y) => y.status === "닫혀 건너뜀")) log(CLOSED_AGAIN_LINE);
  return result;
}

// 다시 이은 결과를 앞 결과에 잇는다. 멈췄던 턴(다시 돈 턴)만 빼고 앞 턴의 줄은 실패한 것까지 남기고, 시즌의 상태도 앞 턴의 실패를 지우지 않는다
// (「끝남」인 줄만 남기면 앞 턴의 판단 실패·일부만 들어감이 사라지고 시즌이 「끝남」으로 보고된다)
function resumed(before, again) {
  // 「다음 턴으로」의 응답만 잃고 서버는 넘어가 있었으면(다시 읽은 첫 턴이 그 뒤이거나 시즌이 끝났으면) 그 턴은 넣은 대로 끝난 것이다
  const from = again.rounds[0]?.index ?? (again.status === "이미 끝남" ? Infinity : -1);
  // 멈춘 턴이라도 서버가 그 뒤로 넘어가 있으면 그 턴은 그때 넣은 대로 닫혔다: 넘어가지 못함은 넣은 결과(would)로, 넣지 못함은 그대로(확인 못 한 것이 있다) 남긴다
  const kept = before.rounds.flatMap((r) => (!STOP_ROW.has(r.status) ? [r] : from > r.index ? [r.would ? { ...r, status: r.would } : r] : []));
  const rounds = [...kept, ...again.rounds];
  const done = again.status === "끝남" || again.status === "이미 끝남";
  const bad = rounds.find((r) => r.status !== "끝남");
  return { ...again, rounds, status: done ? (bad?.status ?? "끝남") : again.status };
}
// 시뮬레이션이 닫혀 남은 턴을 하지 못하고 끝냈을 때의 안내. 닫힌 뒤에는 --keep도 다시 켜지 않는다(종료 코드 0)
export const CLOSED_AGAIN_LINE = "인계 후 시뮬레이션이 닫혀 남은 턴을 하지 못한 시즌이 있습니다. 운영진이 시뮬레이션을 다시 열면 같은 명령(node agent.mjs go)으로 다시 실행해 주세요. --keep도 스스로 다시 켜지 않습니다. 다시 실행하면 끝난 턴은 건너뛰고 멈춘 턴부터 이어서 진행합니다";
// 그 턴에서 시즌이 멈춘 줄(턴을 닫지 못했다). 다시 이으면 서버의 턴에 따라 다시 돈 줄로 바뀐다
const STOP_ROW = new Set(["넣지 못함", "넘어가지 못함"]);
// 멈췄어도 다시 잇지 않는 시즌: 끝남·이미 끝남(끝났다), 닫혀 건너뜀(서버가 닫았다), 코드 바뀜(바뀐 코드를 옛 해시로 돌리지 않는다), 시간 끝(닫히는 때가 지났다).
// 끝까지 돈 시즌(ended)은 앞 턴에 판단 실패·일부만 들어감이 있어도 잇지 않는다. 그 밖의 상태는 무슨 까닭이든 시간이 남으면 잇는다
const STAY_STOPPED = new Set(["끝남", "이미 끝남", "닫혀 건너뜀", "코드 바뀜", "시간 끝", ELSEWHERE_ROW]);

// 읽을 수 있는 지난 시즌. 어느 시즌을 읽을 수 있는지는 서버가 정하므로 목록에서 고른다
// (구 ERP에 남은 시즌은 구 ERP 조회를 연 뒤에 readable이 된다. 남은 것이 없는 시즌은 읽을 수 없다)
export const readablePast = (list) => list.years.filter((y) => y.practice && y.readable);
// past 출력의 풀이 줄(12-03 리허설 판 31 R31-13, R30-17). 평가표·API 안내와 같은 뜻
export const BUNDLE_NOTE = "평소와 다른 서류는 늦어진 납기, 발주보다 더 실리거나 덜 실린 입고, 달라진 계약 조건, 협찬 대장에 넣는 셀럽 착용처럼 평소 값과 다른 내용이 적힌 서류입니다. 나머지는 평소 서류입니다. 어느 서류가 어느 묶음인지는 알려 주지 않습니다";
export const EFFECT_NOTE = "세 줄은 차례로 견준 차이입니다. 남긴 정책으로 = 아무것도 바꾸지 않았을 때와, 운영 수칙과 에이전트의 정책으로 = 남긴 정책만 둔 시즌과, 에이전트의 상품별 조치로 = 정책까지만 넣은 시즌과 견줍니다. 「비슷」은 그 차이가 그 시즌 순매출에 견주어 아주 작다는 뜻입니다";
export const OUTCOME_NOTE = "두 칸 모두 올해 상품 목록으로 다시 계산한 값입니다. 「그때 실제」에는 그 시즌 회사가 한 정책과 조치(state의 did, did_actions)가 들어 있고, 「이번 검증」은 운영 정책을 회사 기본값에서 시작합니다. 그래서 아무것도 넣지 않아도 두 칸은 다릅니다. 검품 대기 최대는 시즌 중 대기가 가장 많았던 하루의 장수입니다";
// 목록에는 있지만 past로 돌리지 않는 지난 시즌과 그 까닭(R31-13: s19·s20이 readable false인데 남은 검증 20회라 무슨 뜻인지 몰랐다)
export const closedPastLine = (y) =>
  y.source === "memory"
    ? `${y.id}: 당시 서류가 남아 있지 않아 past로 돌리지 않습니다(readable false). 남은 ${y.runs_left ?? "?"}회는 저장한 운영 수칙만 검증할 때 씁니다(「검증」 화면의 수칙 시험표, client.yearResult)`
    : `${y.id}: 아직 읽을 수 없습니다(readable false). 구 ERP 조회가 열리면 past로 돌릴 수 있습니다`;

// 서버 시각과 이 컴퓨터 시계의 차(밀리초, 서버 − 이 컴퓨터). 서버가 window.server_now를 주면 요청이 오간 가운데쯤의 시각으로 본다.
// 닫히는 때(until)는 서버 시각이라, 이 차를 빼서 이 컴퓨터 시계의 시각으로 바꿔 쓴다(노트북 시계가 틀려도 같은 시간을 쓴다)
export const clockSkew = (serverNow, t0, t1) => {
  const at = typeof serverNow === "string" ? Date.parse(serverNow) : NaN;
  return Number.isFinite(at) ? at - (t0 + t1) / 2 : 0;
};

// go: 인계 후 시뮬레이션이 열리기를 기다린다. 열리면 { years, until(이 컴퓨터 시계로 바꾼 닫히는 때) }, 기다려도 소용없으면 null
// 묻는 요청은 짧게(POLL_TIMEOUT_MS) 기다리고 그 안에서 다시 보내지 않는다: 늦거나 끊긴 요청 하나가 열린 때를 지나 붙들지 않게, 고리가 pollMs 뒤에 다시 묻는다.
// 서버가 몰려 Retry-After를 주면(429·503) 그 초만큼 쉰다(pollMs보다 짧게 쉬지는 않는다)
// (12-03 리허설 R32-105: 30초씩 세 번 붙드는 요청에 걸려 열린 뒤 2분 동안 「기다립니다」에 머물렀다. 다시 켜자 바로 1턴을 받았다)
export async function waitForWindow(client, log, pollMs = POLL_MS, timeoutMs = POLL_TIMEOUT_MS) {
  log("인계 후 시뮬레이션이 열리기를 기다립니다");
  const poll = typeof client.polling === "function" ? client.polling(timeoutMs) : client;
  let told = false;
  for (;;) {
    const t0 = Date.now();
    const r = await attempt(log, "시즌 목록 읽기", () => poll.years());
    const t1 = Date.now();
    if (r.ok) {
      const { window: w = {}, reveal } = r.value;
      const skew = clockSkew(w.server_now, t0, t1);
      if (!told && Math.abs(skew) >= 2000) {
        told = true;
        log(`이 컴퓨터의 시계가 서버보다 ${Math.round(Math.abs(skew) / 1000)}초 ${skew < 0 ? "빠릅니다" : "늦습니다"}. 종료 시각은 서버 시각 기준으로 계산합니다`);
      }
      const until = w.until ? Date.parse(w.until) - skew : null;
      if (w.open) return { years: r.value.years.filter((y) => !y.practice), until };
      if (reveal || (until && until <= Date.now())) {
        log("인계 후 시뮬레이션이 이미 종료되었습니다. 대기하지 않고 종료합니다");
        return null;
      }
    } else if (STOP_STATUS.has(r.error?.status)) {
      log(r.error.code === "TOOL_LOCKED" ? "연동 키가 없습니다. IT·데이터 팀장에게 연동 키를 받은 뒤 다시 실행해 주세요" : "팀 코드 STRATA_CODE를 확인해 주세요. 대기해도 해결되지 않는 오류이므로 종료합니다");
      return null;
    }
    const later = !r.ok && r.error?.retryAfter ? r.error.retryAfter * 1000 : 0;
    await new Promise((ok) => setTimeout(ok, Math.max(pollMs, later)));
  }
}

// 이 노트북의 실행 id(x-agent-run). memory 파일 곁에 적어 두어 다시 켜거나 --keep이 다시 켜도 같은 값이라, 내 노트북의 에이전트는 바로 잇는다.
// 파일에는 id와 이 노트북의 이름, 이 폴더의 표식을 같이 적는다. 팀원이 폴더를 저장소로 주고받아 다른 노트북의 파일이 딸려 오거나
// 같은 노트북에서 폴더를 복사해 둘을 켜도 이름이나 폴더가 다르면 새 id를 정한다
// (12-01 팀 플레이 점검: 같은 id를 가진 두 실행은 서버가 한 실행으로 보아, 둘이 같이 go를 켜면 둘 다 받았다)
export function runIdOf(statePath, host = hostname()) {
  const path = `${statePath}.run`;
  const folder = createHash("sha256").update(resolve(path)).digest("hex").slice(0, 12);
  try {
    const [was, at = "", dir = ""] = existsSync(path) ? readFileSync(path, "utf8").trim().split(/\s+/) : [];
    if (/^[A-Za-z0-9_-]{8,64}$/.test(was ?? "") && at === host && (!dir || dir === folder)) return was;
  } catch {
    // 읽지 못하면 새로 정한다
  }
  const id = randomUUID();
  try {
    writeFileSync(path, `${id} ${host} ${folder}`);
  } catch {
    // 적지 못하는 곳이면(STRATA_STATE=/dev/null 등) 이번 실행 동안만 쓴다. 다시 켜면 잠시 뒤에 잇는다
  }
  return id;
}

// 이 프로그램 소스의 sha256. 모든 호출의 x-agent-hash 머리에 실린다. 인계 후 시뮬레이션 동안 코드가 바뀌었는지 운영진이 이 값으로 본다.
// 시작할 때 한 번 재서 싣고, handle을 부를 때마다 다시 재서 견준다(workerHandle). 달라졌으면 멈춘다
export function sourceHash(files = SOURCES) {
  return files.reduce((h, f) => h.update(readFileSync(new URL(f, import.meta.url))), createHash("sha256")).digest("hex");
}

const OK = new Set(["끝남", "이미 끝남", "닫혀 건너뜀"]);

// 서버 없이 handle을 한 번 돌려 본다: 입력 파일(handle이 받는 것과 같은 형식 + defs = GET /api/definitions)을 읽어 go와 같은 스레드·시간 한도·양식 검사를 지난다.
// 아무것도 보내지 않는다. 견본은 practice-data/handle-input-sample.json(형식은 실제와 같고 값은 지어낸 것). 지난 시즌의 실제 입력으로 시험하려면 past를 쓴다
export async function dry(file, { handleFn = workerHandle(import.meta.url), log = console.log } = {}) {
  let input;
  try {
    input = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    log(`입력 파일을 읽지 못했습니다(${file}): ${e.message}`);
    return 1;
  }
  const { defs = null, _about, ...rest } = input ?? {};
  if (!rest.inbox || !Array.isArray(rest.inbox.docs) || !rest.round) {
    log("입력에 round와 inbox.docs가 있어야 합니다. 견본: practice-data/handle-input-sample.json");
    return 1;
  }
  if (!defs) log("입력에 defs(GET /api/definitions)가 없어 상품별 조치의 이름·범위는 보지 않습니다");
  const r = await handleSafe(handleFn, { ...rest, memory: rest.memory ?? null, defs }, HANDLE_MS, log, "dry handle", defs);
  saveTurnReview(rest, "dry", log);
  if (!r.ok) {
    log(`판단 실패 · ${r.kind}, ${r.ms}ms: 실제 턴이라면 이 턴에는 아무것도 넣지 않고 다음 턴으로 넘어갑니다`);
    return 1;
  }
  const { records, levers, actions, handoffs = [], memory } = r.value;
  const byType = Object.entries(records.reduce((m, x) => ((m[x.type] = (m[x.type] ?? 0) + 1), m), {})).map(([k, n]) => `${k} ${n}`).join(" · ");
  log(`양식 검사 통과 · ${r.ms}ms${r.dropped ? ` · 형식이 맞지 않는 기록 ${r.dropped}건 제외` : ""}. 보낼 내용: 기록 ${records.length}건${byType ? `(${byType})` : ""} · 정책 ${Object.keys(levers).length}개 · 상품별 조치 ${actions.length}건${handoffs.length ? ` · 넘기기 ${handoffs.length}건` : ""} · memory ${memory === undefined ? "없음" : `${JSON.stringify(memory).length}자`}`);
  return 0;
}

// dump <시즌 id>: 그 시즌 서류함의 서류와 그때 담당자가 넣은 기록(staff_records)을 서류마다 나란히 적은 파일을 만든다.
// 서버에는 아무것도 쓰지 않는다. 서류함은 그 시즌의 지금 턴까지 온 것이다(past를 한 번 돌린 뒤면 세 턴 모두).
// dump가 스스로 되돌리고 턴을 넘겨 세 턴을 모으지 않는다: 같은 팀의 다른 사람이 그 시즌을 past로 돌리는 중이면 그 진행을 지우게 된다.
// 대신 지금 몇 턴까지 적었는지와 나머지를 보는 길을 파일 머리와 출력에 적는다(11-27 플레이 엔지니어 #3: 1턴 서류만 적힌 줄 모르고 2턴의 협찬 서류를 놓쳤다)
// round: GET /years/:id/state의 round({ index, of, done }). 모르면 서류의 턴으로 짐작한다
export function dumpCoverage(id, inbox, round) {
  const docs = inbox?.docs ?? [];
  const of = round?.of ?? 3;
  const upTo = round?.done ? of : round ? round.index + 1 : Math.max(1, ...docs.map((d) => d.round + 1));
  const all = upTo >= of;
  return {
    all,
    line: all
      ? `세 턴의 서류를 모두 적었습니다(${of}턴까지).`
      : `지금 ${upTo}턴이라 ${upTo}턴까지 온 서류만 적었습니다. ${upTo + 1}턴부터의 서류는 아직 서류함에 오지 않았습니다. 세 턴을 모두 보려면 node agent.mjs past ${id}로 이 시즌을 끝까지 실행한 뒤 다시 dump하세요(past는 이 시즌에 넣은 것을 지우고 1턴부터 다시 넣습니다).`,
  };
}
export function dumpText(id, inbox, round) {
  const recs = new Map();
  for (const r of inbox?.staff_records ?? []) recs.set(r.doc_id, [...(recs.get(r.doc_id) ?? []), r]);
  const lines = [`# ${id} 서류함 · 서류 ${(inbox?.docs ?? []).length}건 · 담당자 기록 ${(inbox?.staff_records ?? []).length}건`, "", dumpCoverage(id, inbox, round).line, ""];
  for (const d of inbox?.docs ?? []) {
    lines.push(`## ${d.id} · ${d.round + 1}턴 · ${d.from} · ${d.subject}`, "", "```", d.body, "```", "");
    const rs = recs.get(d.id) ?? [];
    lines.push(rs.length ? "당시 담당자가 넣은 기록:" : "당시 담당자가 넣은 기록: 없음", ...rs.map(({ doc_id, ...r }) => `- ${JSON.stringify(r)}`), "");
  }
  return lines.join("\n");
}
async function dump(id) {
  const client = new Strata({ url: process.env.STRATA_URL, code: process.env.STRATA_CODE });
  const [inbox, state] = await Promise.all([client.yearInbox(id), client.yearState(id)]);
  const out = `dump-${id}.md`;
  writeFileSync(out, dumpText(id, inbox, state?.round));
  console.log(`${out}에 저장했습니다. 서류 ${(inbox?.docs ?? []).length}건 · 담당자 기록 ${(inbox?.staff_records ?? []).length}건`);
  console.log(dumpCoverage(id, inbox, state?.round).line);
  // 지금 턴에 handle이 받는 입력을 그대로 적는다. dry에 넣으면 실제 서류로 양식을 검사한다(memory는 비운다)
  if (state?.round && !state.round.done && state.open !== false) {
    const [skuBody, defs] = await Promise.all([client.skus(), client.definitions()]);
    const input = await readRound(client, id, TABLES, skuList(skuBody));
    const file = `input-${id}.json`;
    writeFileSync(file, JSON.stringify({ ...input, memory: null, defs }, null, 1));
    console.log(`${file}에 지금 턴(${state.round.index + 1}턴)의 handle 입력을 저장했습니다. 실제 서류로 양식을 검사하려면: node agent.mjs dry ${file}`);
  }
  return 0;
}

async function main([mode, ...args]) {
  if (mode === "dump") {
    if (args.length !== 1) {
      console.log("명령: dump <지난 시즌 id>");
      return 1;
    }
    return dump(args[0]);
  }
  if (mode === "dry") {
    if (args.length !== 1) {
      console.log("명령: dry <입력 파일>");
      return 1;
    }
    return dry(args[0]);
  }
  const past = mode === "past";
  if (mode === "go" && args.length === 1 && args[0] === "--keep") return keep();
  if ((!past && mode !== "go") || args.some((a) => a.startsWith("--"))) {
    console.log("명령: past [시즌 id …] | go [--keep] | dry <입력 파일> | dump <지난 시즌 id>");
    return 1;
  }
  if (!process.env.STRATA_URL || !process.env.STRATA_CODE) {
    // 주소나 팀 코드가 없으면 기다려도 풀리지 않는다: --keep도 다시 켜지 않는다(전에는 종료 코드 1이라 --keep이 같은 오류로 끝없이 다시 켰다)
    console.log(`API 주소(STRATA_URL)와 팀 코드(STRATA_CODE)를 찾지 못했습니다. 사전 준비 폴더 안에 키트를 풀었으면 그 폴더의 .env를 읽습니다. 아니면 「연동」 화면에서 복사해 .env에 적어 주세요. 팀 코드는 .env로만 넣습니다(명령줄에 붙이면 같은 컴퓨터의 프로세스 목록에 보입니다)`);
    return EXIT.STOP;
  }
  const hash = sourceHash();
  const statePath = process.env.STRATA_STATE ?? DEFAULT_STATE;
  const client = new Strata({ url: process.env.STRATA_URL, code: process.env.STRATA_CODE, headers: { "x-agent-hash": hash, "x-agent-run": runIdOf(statePath) } });
  console.log(`memory 저장 파일: ${statePath}`);
  // 적어 두는 묶음: 접속 주소 · 팀 · 판(운영진이 판을 새로 열면 바뀐다)
  const me = await firstState(client, past ? RESEND_MS : null);
  const store = fileStore(statePath, JSON.stringify([client.base(), me.team?.id ?? null, me.game?.run ?? null]));
  let seasons, deadline = null, all = null;
  if (past) seasons = readablePast((all = await client.years()));
  else {
    const w = await waitForWindow(client, console.log);
    if (!w) return EXIT.STOP;
    seasons = w.years;
    deadline = w.until;
  }
  if (args.length) {
    // 고른 시즌이 왜 빠졌는지 하나씩 알린다
    if (past) for (const id of args.filter((a) => !seasons.some((y) => y.id === a))) {
      const y = all?.years?.find((x) => x.id === id);
      console.log(!y ? `${id}: 없는 시즌 id입니다. 시즌 id는 ${seasons.map((x) => x.id).join(" · ") || "GET /api/years"} 가운데에서 선택해 주세요`
        : !y.practice ? `${id}: 인계 후 시즌은 검증 past로 실행할 수 없습니다. 인계 후 시뮬레이션이 열리면 go가 그 시즌을 운영합니다`
        : y.source === "memory" ? `${id}: 당시 서류가 남아 있지 않아 에이전트를 돌릴 수 없습니다. 저장한 수칙은 client.yearResult(id)로 검증해 주세요`
        : `${id}: 아직 읽을 수 없는 지난 시즌입니다. 구 ERP 조회가 열려야 읽을 수 있습니다. IT·데이터 팀장에게 용도를 밝히고 요청해 주세요`);
    }
    seasons = seasons.filter((y) => args.includes(y.id));
  }
  if (past) console.log(`남은 검증: ${seasons.map((y) => `${y.id} ${y.runs_left ?? "?"}회`).join(" · ") || "이번에 실행할 지난 시즌이 없습니다"}`);
  if (past && !args.length) for (const y of (all?.years ?? []).filter((x) => x.practice && !x.readable)) console.log(closedPastLine(y));
  // 읽기·다시 보내기·쓰기는 시뮬레이션이 닫히는 때까지만 한다(handle의 시간 한도도 같은 때에서 센다)
  const out = await run(deadline ? client.until(deadline) : client, { seasons, store, deadline, handle: workerHandle(import.meta.url, { hash }) });
  // 모든 시즌이 「끝남」 「이미 끝남」 「닫혀 건너뜀」일 때만 0. 하나라도 다른 상태면 1이다(끝 줄에서 어느 시즌의 어느 턴인지 본다).
  // 코드가 바뀌어 멈췄으면 3(--keep이 다시 켜지 않는다)
  if (out.some((y) => y.status === "코드 바뀜")) return EXIT.CHANGED;
  if (out.some((y) => y.status === ELSEWHERE_ROW)) return EXIT.STOP;
  return out.length && out.every((y) => OK.has(y.status)) ? 0 : 1;
}

// 맨 처음 읽기(누구인지·판): 서버가 답하지 않거나 몰리면(unsure) 쉬었다가 다시 읽는다. go는 시뮬레이션이 열리기를 기다리는 몫이라 끝없이, past는 1분까지.
// 팀 코드·연동 키 거절(401·403)과 그 밖에 답한 거절은 바로 멈춘다. 켜는 순간 와이파이가 한 번 끊겨도 프로그램이 끝나지 않게
async function firstState(client, limitMs) {
  const end = limitMs ? Date.now() + limitMs : Infinity;
  for (let n = 1; ; n++) {
    try {
      return await client.state();
    } catch (e) {
      if (STOP_STATUS.has(e?.status) || !unsure(e) || Date.now() >= end) throw e;
      const pause = Math.min(RESEND_WAIT_MS, 1000 * n);
      console.log(`팀 상태를 읽지 못했습니다: ${e.message}. ${pause / 1000}초 후 다시 읽습니다`);
      await new Promise((ok) => setTimeout(ok, pause));
    }
  }
}

// 종료 코드: 0 모든 시즌 끝 · 1 끝나지 않은 시즌이 있다(다시 켜면 잇는다) · 2 기다려도 풀리지 않는다(팀 코드·연동 키, 시뮬레이션이 이미 끝남) · 3 도는 중에 소스가 바뀌었다
const EXIT = { STOP: 2, CHANGED: 3 };
const KEEP_WAIT_MS = [2_000, 5_000, 10_000, 20_000, 30_000];
// go --keep: go를 따로 된 프로세스로 켜고, 끝나지 않은 채 죽거나(1, 오류로 꺼짐) 멈추면 잠깐 쉬고 다시 켠다. 다시 켜면 서버의 지금 턴부터 잇는다.
// 0(다 끝남)·2(풀리지 않는 거절이나 이미 끝남)·3(코드 바뀜)이면 다시 켜지 않는다. 노트북을 덮거나 절전하면 이 감시도 같이 멈춘다
async function keep() {
  // --keep 자신이 신호로 꺼질 때 까닭을 한 줄 남긴다(12-03 리허설 R32-55: AI 코딩 프로그램의 배경 작업으로 켠 --keep이 로그 없이 종료 코드 144로 꺼졌다).
  // 끄는 신호는 따른다(Ctrl+C·정리). 다시 켤 것이 없으니 따로 연 터미널 창에서 켜 달라고 적는다
  // 지금 돌리는 go도 함께 끈다: 남겨 두면 다시 켠 --keep의 go와 둘이 같은 팀으로 돈다
  let child = null;
  for (const sig of ["SIGTERM", "SIGHUP", "SIGINT"]) {
    process.once(sig, () => {
      try {
        child?.kill(sig);
      } catch {}
      console.log(`--keep: ${sig} 신호를 받아 멈춥니다. 다시 켜려면 따로 연 터미널 창에서 node agent.mjs go --keep을 실행해 주세요(AI 코딩 프로그램의 배경 작업으로 켜면 함께 꺼질 수 있습니다)`);
      process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 })[sig]);
    });
  }
  for (let n = 0; ; n++) {
    const code = await new Promise((ok) => {
      child = spawn(process.execPath, [fileURLToPath(import.meta.url), "go"], { stdio: "inherit", env: process.env });
      child.on("exit", (c, sig) => ok(sig ? 1 : (c ?? 1)));
      child.on("error", () => ok(1));
    });
    if (code === 0 || code === EXIT.STOP || code === EXIT.CHANGED) {
      if (code === EXIT.CHANGED) console.log("--keep: 소스가 변경되어 다시 실행하지 않습니다. 수정한 코드로 실행하려면 직접 다시 실행해 주세요");
      return code;
    }
    const wait = KEEP_WAIT_MS[Math.min(n, KEEP_WAIT_MS.length - 1)];
    console.log(`--keep: go가 끝나지 않은 채 중단되었습니다. 종료 코드 ${code}. ${wait / 1000}초 후 다시 실행합니다 · ${n + 1}번째`);
    await new Promise((ok) => setTimeout(ok, wait));
  }
}
// 직접 실행했을 때만 실행된다 (import해서 handle·run만 쓸 수도 있다).
// 실행한 경로가 심볼릭 링크를 지나도(예: macOS의 /tmp) 같은 파일로 알아본다: 경로 글자만 견주면 아무것도 하지 않고 0으로 끝났다
const ranDirectly = () => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
};
if (isMainThread && process.argv[1] && ranDirectly()) {
  // 팀 코드가 틀렸거나 연동 키가 없으면(401·403) 기다려도 풀리지 않는다: 2
  process.exit(await main(process.argv.slice(2)).catch((e) => (console.error(e.message), STOP_STATUS.has(e?.status) ? EXIT.STOP : 1)));
}
