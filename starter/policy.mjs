// 정책 주입: 회사·판매·마케팅·재고·생산 정책을 턴마다 에이전트가 직접 건다.
// 인계 후 시즌은 정책이 회사 기본값에서 다시 시작하고(26FW에 남긴 값 가운데 이어지는 것은 state.left_policy뿐),
// 2026-12-05 인계 실행에서 이 에이전트가 보낸 정책·상품별 조치는 12턴 내내 0건이었다. 이 파일이 그 빈 곳을 메운다.
//
// 원칙
//  - 운영 수칙이 정한 정책(lever_from === "rule")은 덮어쓰지 않는다. 수칙에 줄이 없을 때만 같은 값을 에이전트가 건다.
//  - 승인받아 열린 정책(state.levers)과 조치(state.actions)만, 정의(defs)의 범위·단위 안에서만 건다.
//  - 값마다 근거와 검증 여부를 POLICY_BOOK에 적는다. "검증"은 지난 시즌 공식 검증 번호나 확정 실적이 있는 것, "미검증"은 계산 근거만 있는 것.
import { seasonEndDecision } from "./season-end.mjs";

export const POLICY_BOOK = [
  { domain: "회사", key: "approval_days", how: "읽기만", value: "state.left_policy", status: "확정 실적",
    basis: "26FW 마지막 확정에서 남긴 리오더 결재 기간(2일). 인계 뒤에는 고칠 수 없어 입고 예상 계산에만 쓴다." },
  { domain: "회사", key: "운영 수칙", how: "존중", value: "lever_from === 'rule'이면 건드리지 않음", status: "검증",
    basis: "19FW·20FW 공식 검증으로 고른 수칙(검품조 3·2·1, 위험 표본 검품, 리오더 배수 0.8, 예약 배송 끔). 두 시즌 합계 +1,566,869,544원." },
  { domain: "판매", key: "promo_participation", how: "정책", value: 1, status: "검증",
    basis: "19FW·20FW 공식 검증에서 참여율 1.0이 0.8보다 +142,366,986원·+103,630,568원." },
  { domain: "판매", key: "promo", how: "상품별", value: "공급 < 남은 수요의 60% → 0", status: "미검증",
    basis: "모자란 품번은 할인 없이도 다 팔린다는 계산. season-end.mjs 4)." },
  { domain: "마케팅", key: "ad_budget_multiplier", how: "정책", value: 1, status: "검증",
    basis: "19FW 공식 검증에서 광고 예산 0.8배는 1.0배보다 영업이익이 3억 원 넘게 낮았다(20FW는 실행하지 못함)." },
  { domain: "마케팅", key: "ad_budget", how: "상품별", value: "재고 0·입고 없음 → 0, 그 금액 안에서 과잉 품번 +30%까지", status: "미검증",
    basis: "팔 재고가 없는 품번의 광고는 판매로 이어지지 않는다. 총 광고비는 늘리지 않는다. season-end.mjs 2)." },
  { domain: "재고", key: "inspectors", how: "정책(수칙이 없을 때)", value: "첫날 검품 대기 > 60,000장 → 3, > 0 → 2, 그 밖 1", status: "검증",
    basis: "운영 수칙과 같은 값. 대기가 없는 시즌에 조를 늘리면 하루 130만 원이 비용으로만 남았다." },
  { domain: "재고", key: "inspection_priority", how: "정책(수칙이 없을 때)", value: "risk_sampling", status: "검증", basis: "운영 수칙과 같은 값." },
  { domain: "재고", key: "reorder_scale", how: "상품별", value: "공급 ≥ 남은 수요의 1.5배, 또는 정기 발주 입고 뒤 팔 날 < 21일 → 0", status: "미검증",
    basis: "인계 4시즌 58일째에 시즌 끝 3주 안이나 그 뒤에 들어올 발주 잔량이 95,509~161,312장이었다. season-end.mjs 1)." },
  { domain: "생산", key: "reorder_qty_multiplier", how: "정책(수칙이 없을 때)", value: 0.8, status: "검증", basis: "운영 수칙과 같은 값. 20FW 공식 검증에서 1.0·1.2·0.6배보다 높았다." },
  { domain: "생산", key: "preorder", how: "정책(수칙이 없을 때)", value: "off", status: "검증", basis: "운영 수칙과 같은 값." },
  { domain: "생산", key: "reorder_now", how: "상품별", value: "1·2턴 부족분의 80%, 턴마다 8건·5억 원(품번당 1.5억 원)까지 / 확정 노출 품번은 event-production.mjs", status: "일부 검증",
    basis: "25FW 공식 검증 #4310: 즉시 발주 3,168장 +48,804,939원, #4321: 6,336장은 이익이 같고 재고만 늘었다. 부족분 일반 발주는 미검증. season-end.mjs 3)." },
];

const sameStep = (v, d) => d.step == null || d.min == null || Math.abs((v - d.min) / d.step - Math.round((v - d.min) / d.step)) < 1e-9;
function allowed(def, value) {
  if (!def || def.open === false) return false;
  if (def.kind === "number") return typeof value === "number" && (def.min == null || value >= def.min) && (def.max == null || value <= def.max) && sameStep(value, def);
  if (def.kind === "enum") return (def.options ?? []).some((o) => o.value === value);
  if (def.kind === "bool") return typeof value === "boolean";
  return false;
}

/** 회사 전체 정책(levers). 수칙이 정한 것은 빼고, 지금 값이 정책 책의 값과 다를 때만 건다. */
export function leverPolicy(input) {
  const { state, round } = input ?? {};
  const levers = {}, evidence = [];
  if (state?.open !== true || round?.done || !state.levers || typeof state.levers !== "object") return { levers, evidence };
  const stuck = state.signals_first?.stuck_units;
  const want = {
    promo_participation: 1,
    ad_budget_multiplier: 1,
    inspectors: Number.isFinite(stuck) ? (stuck > 60000 ? 3 : stuck > 0 ? 2 : 1) : undefined,
    inspection_priority: "risk_sampling",
    reorder_qty_multiplier: 0.8,
    preorder: "off",
  };
  for (const [key, value] of Object.entries(want)) {
    if (value === undefined || !(key in state.levers)) continue;
    const from = state.lever_from?.[key];
    if (from === "rule") { evidence.push({ key, kept: "운영 수칙" }); continue; }
    const def = input.defs?.levers?.find((d) => d.key === key);
    if (!allowed(def, value)) { evidence.push({ key, skipped: "정의 범위 밖 또는 정의 없음" }); continue; }
    if (state.levers[key] === value) { evidence.push({ key, same: value, from }); continue; }
    levers[key] = value;
    evidence.push({ key, value, was: state.levers[key], from });
  }
  return { levers, evidence };
}

export function policyDecision(input, { skipSkuIds = [] } = {}) {
  const lever = leverPolicy(input);
  const sku = seasonEndDecision(input, { skipSkuIds });
  return { levers: lever.levers, actions: sku.actions, evidence: { levers: lever.evidence, skus: sku.evidence }, memory: sku.memory };
}
