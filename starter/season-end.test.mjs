import test from "node:test";
import assert from "node:assert/strict";
import { seasonEndDecision } from "./season-end.mjs";

const sku = (o) => ({ sku_id: "A", name: "가", category: "아우터", price: 100000, unit_cost: 40000, moq: 500, factory_leadtime_days: 30,
  launched: true, scheduled: true, recalled: false, on_hand: 1000, in_inspection: 0, reserved: 0, on_order: [], sold_7d: 70, stockout_days_7d: 0,
  ad_daily: 100000, ad_top: false, overrides: { ad_budget: null, reorder_scale: null }, ...o });
const input = (index, day, skus, memory = null, actions = ["reorder_now", "ad_budget", "reorder_scale", "promo"]) => ({
  round: { index, day, of: 3, next_day: index === 2 ? null : 58, done: false },
  state: { open: true, generation: 0, year: { id: "y1", label: "27FW", practice: false, start: "2027-12-05" }, round: { index, day }, actions,
    levers: {}, left_policy: [{ key: "approval_days", value: 2 }], signals: {}, terms: {} },
  skus, memory, defs: { actions: [{ key: "reorder_now", min: 1, max: 30000 }, { key: "ad_budget", min: 0, max: 3000000, nullable: true }] } });
const of = (out, type) => out.actions.filter((a) => a.type === type);

test("마지막 턴: 과잉 품번은 정기 리오더를 멈추고 즉시 발주는 내지 않는다", () => {
  const out = seasonEndDecision(input(2, 58, [sku({ on_hand: 5000 })]));
  assert.deepEqual(of(out, "reorder_scale").map((a) => [a.sku_id, a.value]), [["A", 0]]);
  assert.equal(of(out, "reorder_now").length, 0);
});
test("마지막 턴: 재고가 0이고 입고 예정도 없으면 광고를 끄고, 그 금액 안에서만 과잉 품번 광고를 올린다", () => {
  const out = seasonEndDecision(input(2, 58, [sku({ sku_id: "E", name: "나", on_hand: 0, sold_7d: 0, stockout_days_7d: 7, ad_daily: 50000 }), sku({ on_hand: 9000 })]));
  const ads = Object.fromEntries(of(out, "ad_budget").map((a) => [a.sku_id, a.value]));
  assert.equal(ads.E, 0);
  assert.equal(ads.A, 130000);
  assert.ok(ads.A - 100000 <= 50000);
});
test("끈 광고가 없으면 광고를 올리지 않는다", () => {
  const out = seasonEndDecision(input(2, 58, [sku({ on_hand: 9000 })]));
  assert.equal(of(out, "ad_budget").length, 0);
});
test("2턴: 남은 수요보다 공급이 모자라면 부족분의 80%를 한 번만 즉시 발주한다", () => {
  const s = sku({ on_hand: 200, sold_7d: 700 }); // 하루 100장, 남은 90일×0.45 = 4,050장
  const out = seasonEndDecision(input(1, 27, [s]));
  const [o] = of(out, "reorder_now");
  assert.ok(o && o.value >= 500 && o.value <= Math.floor((4050 - 200) * 0.8), String(o?.value));
  assert.equal(of(out, "reorder_scale").length, 0);
  const again = seasonEndDecision(input(1, 27, [s], { seasonEnd: out.memory }));
  assert.equal(of(again, "reorder_now").length, 0);
});
test("기존 발주로 충분하면 즉시 발주하지 않는다", () => {
  const out = seasonEndDecision(input(1, 27, [sku({ on_hand: 200, sold_7d: 700, on_order: [{ qty: 4000, ship_date: "2028-01-20", kind: "reorder" }] })]));
  assert.equal(of(out, "reorder_now").length, 0);
});
test("부족분이 MOQ보다 적거나 공헌마진이 없으면 발주하지 않는다", () => {
  assert.equal(of(seasonEndDecision(input(1, 27, [sku({ on_hand: 1100, sold_7d: 210 })])), "reorder_now").length, 0);
  assert.equal(of(seasonEndDecision(input(1, 27, [sku({ on_hand: 0, sold_7d: 700, unit_cost: 90000 })])), "reorder_now").length, 0);
});
test("승인받지 않은 조치는 내지 않고, 하입 발주가 난 품번은 건너뛴다", () => {
  assert.equal(seasonEndDecision(input(2, 58, [sku({ on_hand: 9000 })], null, ["preorder"])).actions.length, 0);
  assert.equal(seasonEndDecision(input(1, 27, [sku({ on_hand: 200, sold_7d: 700 })]), { skipSkuIds: ["A"] }).actions.length, 0);
});
test("닫힌 턴·어긋난 턴에는 아무것도 하지 않는다", () => {
  const i = input(2, 58, [sku({ on_hand: 9000 })]); i.round.done = true;
  assert.equal(seasonEndDecision(i).actions.length, 0);
});
test("사유는 300자를 넘지 않는다", () => {
  const out = seasonEndDecision(input(1, 27, [sku({ on_hand: 200, sold_7d: 700 }), sku({ sku_id: "B", name: "다", on_hand: 90000 })]));
  for (const a of out.actions) assert.ok(a.reason.length <= 300, a.reason.length + "");
});

import { leverPolicy, policyDecision, POLICY_BOOK } from "./policy.mjs";
const LDEFS = [{ key: "promo_participation", kind: "number", min: 0, max: 1, step: 0.1, open: true }, { key: "ad_budget_multiplier", kind: "number", min: 0, max: 3, step: 0.1, open: true },
  { key: "inspectors", kind: "number", min: 1, max: 4, step: 1, open: true }, { key: "inspection_priority", kind: "enum", options: [{ value: "fifo" }, { value: "risk_sampling" }], open: true },
  { key: "reorder_qty_multiplier", kind: "number", min: 0, max: 2, step: 0.1, open: true }, { key: "preorder", kind: "enum", options: [{ value: "off" }, { value: "all" }], open: true }];
const withLevers = (index, levers, lever_from, first = { stuck_units: 0 }) => {
  const i = input(index, [0, 27, 58][index], [sku({})]);
  Object.assign(i.state, { levers, lever_from, signals_first: first }); i.defs.levers = LDEFS; return i;
};
test("정책: 운영 수칙이 정한 정책은 덮어쓰지 않고, 이미 같은 값이면 다시 걸지 않는다", () => {
  const i = withLevers(0, { inspectors: null, inspection_priority: null, reorder_qty_multiplier: null, preorder: null, promo_participation: 1, ad_budget_multiplier: 1 },
    { inspectors: "rule", inspection_priority: "rule", reorder_qty_multiplier: "rule", preorder: "rule", promo_participation: "company", ad_budget_multiplier: "company" });
  assert.deepEqual(leverPolicy(i).levers, {});
  const later = withLevers(1, { ...i.state.levers }, { ...i.state.lever_from, promo_participation: "tool", ad_budget_multiplier: "tool" });
  assert.deepEqual(leverPolicy(later).levers, {});
});
test("정책: 회사 기본값이 검증한 값과 다르면 바로잡는다", () => {
  const i = withLevers(1, { promo_participation: 0.8, ad_budget_multiplier: 1 }, { promo_participation: "company", ad_budget_multiplier: "company" });
  assert.deepEqual(leverPolicy(i).levers, { promo_participation: 1 });
});
test("정책: 수칙에 줄이 없으면 검품조·검품 순서·리오더 배수·예약 배송을 에이전트가 건다", () => {
  const from = { inspectors: "company", inspection_priority: "company", reorder_qty_multiplier: "company", preorder: "company" };
  const i = withLevers(1, { inspectors: 1, inspection_priority: "fifo", reorder_qty_multiplier: 1, preorder: "off" }, from, { stuck_units: 47380 });
  assert.deepEqual(leverPolicy(i).levers, { inspectors: 2, inspection_priority: "risk_sampling", reorder_qty_multiplier: 0.8 });
  const big = withLevers(1, { inspectors: 1 }, { inspectors: "company" }, { stuck_units: 119380 });
  assert.deepEqual(leverPolicy(big).levers, { inspectors: 3 });
});
test("정책: 열리지 않은 정책·정의 없는 정책은 걸지 않는다", () => {
  const i = withLevers(0, { tf_reorder: "S1" }, { tf_reorder: "company" });
  assert.deepEqual(leverPolicy(i).levers, {});
  const noDef = withLevers(0, { promo_participation: 0.8 }, { promo_participation: "company" }); noDef.defs.levers = [];
  assert.deepEqual(leverPolicy(noDef).levers, {});
});
test("판매: 공급이 남은 수요의 60%에 못 미치는 품번은 기획전에서 뺀다", () => {
  const out = seasonEndDecision(input(2, 58, [sku({ on_hand: 300, sold_7d: 700 }), sku({ sku_id: "B", name: "다", on_hand: 9000 })]));
  assert.deepEqual(of(out, "promo").map((a) => [a.sku_id, a.value]), [["A", 0]]);
});
test("정책 묶음: 다섯 영역이 모두 정책 책에 있고 policyDecision이 levers와 actions를 함께 돌려준다", () => {
  for (const d of ["회사", "판매", "마케팅", "재고", "생산"]) assert.ok(POLICY_BOOK.some((p) => p.domain === d), d);
  const i = withLevers(2, { promo_participation: 0.8 }, { promo_participation: "company" }); i.skus = [sku({ on_hand: 9000 })];
  const out = policyDecision(i);
  assert.deepEqual(out.levers, { promo_participation: 1 });
  assert.ok(out.actions.some((a) => a.type === "reorder_scale"));
});
