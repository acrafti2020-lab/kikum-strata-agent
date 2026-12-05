// 스타터 킷 명령줄 예시. Node 18+
// 읽기: 아무것도 바꾸지 않는다(연동 키는 있어야 한다). 연결 확인은 이 둘로 한다
//   node try.mjs state   (팀 코드·주소는 .env(위 폴더까지 찾는다)에서 읽는다. 팀 코드를 명령줄에 붙여 실행하지 않는다: 같은 컴퓨터의 프로세스 목록에 보인다)
//       상태 전체를 JSON 그대로 찍는다(자르지 않는다). 접속 주소 줄은 오류 출력으로 따로 나가 표준 출력은 JSON만이다. 파일로 남기려면 node try.mjs state > state.json
//   node try.mjs defs
// 바꾸기: 이번 시즌의 변경으로 변경 이력에 남는다. lever(정책)·action(상품별 조치) 모두 앞에 STRATA_LIVE=1을 붙였을 때만 보낸다
//   STRATA_LIVE=1 node try.mjs lever preorder bestsellers "변경 사유"
//   STRATA_LIVE=1 node try.mjs action reorder_now ST26FKN002 1200 "재고 일수 9일, 공장 납기 40일"   (형식만 보이는 예. 값은 지어낸 것이다)
//   STRATA_LIVE=1 node try.mjs action ad_budget ST26FKN002 null "회사 정책대로 되돌림"   (null은 값을 비워 회사 정책대로 돌린다)
import "./env.mjs";
import { Strata, StrataError } from "./strata.mjs";

const s = new Strata({ url: process.env.STRATA_URL, code: process.env.STRATA_CODE });
const live = process.env.STRATA_LIVE === "1";
const [cmd, ...args] = process.argv.slice(2);
const parse = (v) => (v === "null" ? null : v === "true" ? true : v === "false" ? false : v !== "" && !Number.isNaN(Number(v)) ? Number(v) : v);

try {
  // 접속 주소는 오류 출력으로: 표준 출력을 JSON으로 그대로 읽게(12-03 리허설 R32-90: 앞줄과 2000자에서 자른 JSON이 섞여 읽지 못했다)
  console.error(`→ ${s.url}`);
  if ((cmd === "lever" || cmd === "action") && !live) {
    console.error("바꾼 것은 변경 이력에 남고 심사 화면에 보입니다. 보내려면 STRATA_LIVE=1을 붙이세요");
    process.exit(1);
  }
  if (cmd === "state" || !cmd) {
    const st = await s.state();
    console.log(JSON.stringify(st, null, 2));
  } else if (cmd === "defs") {
    const d = await s.definitions();
    for (const l of d.levers) console.log(`정책 ${l.key.padEnd(24)} ${l.label}  ${l.options ? l.options.map((o) => o.value).join("/") : `${l.min ?? ""}~${l.max ?? ""}`}`);
    for (const a of d.actions) console.log(`상품별 조치 ${a.key.padEnd(24)} ${a.label}`);
  } else if (cmd === "lever") {
    const [key, v, reason] = args;
    const r = await s.lever(key, parse(v), { reason });
    console.log(r.duplicate ? `이미 보낸 변경입니다: ${r.decision?.no}` : `변경 ${r.decision?.no ?? r.no} 저장됨`);
  } else if (cmd === "action") {
    const [type, sku, v, reason] = args;
    const r = await s.action(type, sku, parse(v), { reason });
    console.log(r.duplicate ? `이미 보낸 변경입니다: ${r.decision?.no}` : `변경 ${r.decision?.no ?? r.no} 저장됨`);
  } else {
    console.log("명령: state | defs | lever key value 변경사유 | action type sku value 변경사유");
  }
} catch (e) {
  if (e instanceof StrataError) {
    console.error(`${e.status} ${e.message}`);
    if (e.code === "LEVER_LOCKED") console.error("→ 승인이 없습니다. 메신저에서 그 정책의 담당자에게 승인을 받으세요");
    if (e.code === "REASON_REQUIRED") console.error("→ 변경 사유를 4자 이상으로 붙여 주세요");
    if (e.code === "UNKNOWN_LEVER") console.error("→ 없는 이름입니다. node try.mjs defs로 이름을 확인하세요");
    if (e.code === "TOOL_LOCKED") console.error("→ 연동 키가 없습니다. 「사내 메신저」에서 IT·데이터 팀장에게 요청하세요");
    process.exit(1);
  }
  throw e;
}
