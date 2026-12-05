// 시즌 말 재고·품절 대응.
// 인계 후 27FW~30FW 실행(2026-12-05 16:17~16:27 KST)에서 매 시즌 3턴(58~117일)에 영업이익이 약 14~15억 원씩 줄었다.
// 그 58일째의 회사 숫자는 재고일수 83~124일(남은 59일보다 많다)이면서 품절 품번 20~40%였고, 에이전트가 보낸 조치는 0건이었다.
// 이 모듈은 품번마다 남은 시즌 수요와 공급을 견줘 세 가지만 한다.
//   1) 과잉이거나, 다음 정기 회의가 발주해도 입고가 시즌 끝 3주 안에 닿는 품번의 정기 리오더를 멈춘다(reorder_scale 0).
//      근거: 58일째에 '시즌 끝 21일 이내 또는 그 뒤 입고 예정'인 발주 잔량이 27FW 95,509장·28FW 161,312장·29FW 103,062장·30FW 140,430장이었고,
//      시즌 영업이익은 같은 순서로 10.2억·−3.9억·8.3억·1.7억 원이었다(4시즌 관측, 인과 검증은 아님).
//   2) 팔 재고가 없는 품번의 광고를 끄고, 그만큼만 과잉 품번 광고에 옮긴다(ad_budget, 총액은 늘리지 않는다).
//   3) 1·2턴에만, 남은 수요보다 공급이 모자란 품번을 한도 안에서 즉시 발주한다(reorder_now).
//   4) 남은 수요의 60%도 못 채우는 품번은 기획전에서 뺀다(promo 0). 할인해도 팔 재고가 모자라 회사 부담 할인만 나간다.
// 한계: 이 판단은 과거 시즌 공식 검증을 거치지 못했다(잔여 검증 0회, 인계 후 시즌은 다시 돌릴 수 없다).
const DAY = 86400000;
const REALISED_PRICE = 0.85; // event-production.mjs와 같은 실현 판매가 비율
const TRANSPORT_DAYS = 11; // event-production.mjs와 같은 입고 소요(90백분위)
const SELL_DAYS_MIN = 21; // 입고 뒤 이만큼은 팔 날이 남아야 발주·리오더가 뜻이 있다
const OVERSTOCK = 1.5; // 공급이 남은 수요의 이 배수 이상이면 과잉
const AD_BOOST = 1.3; // 과잉 품번 광고 상한(+30%). 26FW D020~D029와 같은 폭
const SCARCE = 0.6; // 공급이 남은 수요의 이 비율에 못 미치면 기획전에서 뺀다
const MAX_ORDERS = 8, MAX_OUTLAY = 500_000_000, MAX_OUTLAY_PER_SKU = 150_000_000, ORDER_SHARE = 0.8;
// 남은 시즌 수요 ÷ (최근 7일 판매 속도 × 남은 날). 26FW 확정 주간 순매출(GET /api/state pnl.weekly, 2026-12-05 16:19 KST)에서
// GD 공연 2주를 이웃 주 수준으로 바꿔 계산: 0일째 0.40, 27일째 0.46, 58일째 0.84. 낮은 쪽으로 내려 쓴다.
const DECAY = [[0, 0.4], [27, 0.45], [58, 0.8]];

const count = (n) => Number.isSafeInteger(n) && n >= 0;
const dayOf = (s) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + "T00:00:00Z");
  return Number.isFinite(t) ? t / DAY : null;
};
function decay(d) {
  if (d <= DECAY[0][0]) return DECAY[0][1];
  for (let i = 1; i < DECAY.length; i++) {
    const [d0, v0] = DECAY[i - 1], [d1, v1] = DECAY[i];
    if (d <= d1) return v0 + ((v1 - v0) * (d - d0)) / (d1 - d0);
  }
  return DECAY[DECAY.length - 1][1];
}
const won = (n) => Math.round(n).toLocaleString("ko-KR");

export function seasonEndDecision(input, { skipSkuIds = [] } = {}) {
  const { state, round } = input ?? {};
  const key = state?.year?.id + "|" + state?.generation;
  const prior = input?.memory?.seasonEnd?.season === key ? input.memory.seasonEnd : null;
  const memory = { season: key, ordered: [...(prior?.ordered ?? [])], adOff: [...(prior?.adOff ?? [])] };
  const actions = [], evidence = [];
  const start = dayOf(state?.year?.start);
  const seasonDays = count(state?.season_days) && state.season_days > 0 ? state.season_days : 117; // 12월 5일~3월 31일
  if (state?.open !== true || round?.done || !count(round?.day) || start === null || round.index !== state.round?.index || !Array.isArray(input.skus)) {
    return { actions, evidence: [{ reason: "시즌·턴 일치 미확인" }], memory: prior ?? memory };
  }
  const remaining = seasonDays - round.day;
  if (remaining <= 0) return { actions, evidence, memory };
  const last = round.index === round.of - 1;
  const today = start + round.day, end = start + seasonDays - 1;
  const can = (type) => state.actions?.includes(type) === true;
  const def = (type) => input.defs?.actions?.find((x) => x.key === type) ?? {};
  const approval = state.levers?.approval_days ?? state.left_policy?.find((x) => x.key === "approval_days")?.value;
  const skip = new Set(skipSkuIds), k = decay(round.day);
  const rows = [];
  for (const s of input.skus) {
    if (!s || !s.launched || s.recalled || skip.has(s.sku_id)) continue;
    if (![s.on_hand, s.in_inspection, s.reserved, s.sold_7d, s.stockout_days_7d, s.price, s.unit_cost].every(count) || !Array.isArray(s.on_order)) continue;
    if (s.on_order.some((o) => !o || !count(o.qty) || dayOf(o.ship_date) === null)) continue;
    const rate = s.stockout_days_7d < 7 ? s.sold_7d / (7 - s.stockout_days_7d) : null;
    const stock = Math.max(0, s.on_hand + s.in_inspection - s.reserved);
    const inbound = s.on_order.filter((o) => dayOf(o.ship_date) <= end - SELL_DAYS_MIN).reduce((n, o) => n + o.qty, 0);
    const need = rate === null ? null : rate * remaining * k;
    const lead = count(s.factory_leadtime_days) && s.factory_leadtime_days > 0 ? s.factory_leadtime_days : null;
    const arrival = lead === null || !count(approval) ? null : today + approval + lead + TRANSPORT_DAYS;
    // 정기 회의는 이 턴과 다음 턴 사이에 발주한다. 그 가운데 날에 발주한다고 보고 입고 뒤 팔 날을 센다(마지막 턴은 오늘 기준).
    const meeting = last || !count(round.next_day) ? today : today + Math.ceil((round.next_day - round.day) / 2);
    const regularSellDays = arrival === null ? null : end - (arrival - today + meeting);
    rows.push({ s, rate, stock, inbound, supply: stock + inbound, need, arrival, sellDays: arrival === null ? null : end - arrival, regularSellDays });
  }

  // 1) 정기 리오더 중단: 과잉이거나, 다음 정기 회의가 내도 입고 뒤 팔 날이 SELL_DAYS_MIN보다 적은 품번
  if (can("reorder_scale")) {
    for (const r of rows) {
      const over = r.need !== null && r.rate > 0 && r.supply >= OVERSTOCK * r.need;
      const late = r.regularSellDays !== null && r.regularSellDays < SELL_DAYS_MIN;
      if ((!over && !late) || r.s.overrides?.reorder_scale === 0) continue;
      const why = over
        ? `공급 ${won(r.supply)}장이 남은 ${remaining}일 수요 ${won(r.need)}장(최근 7일 하루 ${r.rate.toFixed(1)}장×${k.toFixed(2)})의 ${OVERSTOCK}배 이상`
        : `정기 회의가 발주해도 입고 뒤 팔 날이 ${Math.max(0, r.regularSellDays)}일(기준 ${SELL_DAYS_MIN}일, 공장 납기 ${r.s.factory_leadtime_days}일)`;
      actions.push({ type: "reorder_scale", sku_id: r.s.sku_id, value: 0, reason: `${round.day}일째 ${r.s.name}: ${why}. 기말 재고·평가손을 줄이려 정기 리오더를 멈춘다.` });
      evidence.push({ sku: r.s.sku_id, act: "reorder_scale 0", over, late, supply: r.supply, need: r.need });
    }
  }

  // 2) 광고 재배치: 팔 재고가 없는 품번은 끄고, 줄인 금액 안에서만 과잉 품번에 +30%까지
  if (can("ad_budget")) {
    let saved = 0;
    for (const r of rows) {
      const empty = r.stock === 0 && r.inbound === 0;
      const was = memory.adOff.includes(r.s.sku_id);
      if (empty && count(r.s.ad_daily) && r.s.ad_daily > 0 && r.s.overrides?.ad_budget == null) {
        actions.push({ type: "ad_budget", sku_id: r.s.sku_id, value: 0, reason: `${round.day}일째 ${r.s.name}: 창고·검품·입고 예정이 0장이라 광고해도 팔 재고가 없다. 하루 ${won(r.s.ad_daily)}원을 끈다.` });
        saved += r.s.ad_daily; if (!was) memory.adOff.push(r.s.sku_id);
        evidence.push({ sku: r.s.sku_id, act: "ad 0", ad: r.s.ad_daily });
      } else if (!empty && was && r.s.overrides?.ad_budget === 0) {
        if (def("ad_budget").nullable !== false) actions.push({ type: "ad_budget", sku_id: r.s.sku_id, value: null, reason: `${round.day}일째 ${r.s.name}: 재고가 다시 생겨 광고를 회사 정책대로 되돌린다.` });
        memory.adOff = memory.adOff.filter((x) => x !== r.s.sku_id);
      }
    }
    const max = def("ad_budget").max ?? 3000000;
    const over = rows.filter((r) => r.need !== null && r.rate > 0 && r.supply >= OVERSTOCK * r.need && count(r.s.ad_daily) && r.s.ad_daily > 0 && r.s.overrides?.ad_budget == null && r.s.price * REALISED_PRICE > r.s.unit_cost)
      .sort((a, b) => (b.supply - b.need) * b.s.unit_cost - (a.supply - a.need) * a.s.unit_cost);
    for (const r of over) {
      const next = Math.min(max, Math.floor((r.s.ad_daily * AD_BOOST) / 10000) * 10000), add = next - r.s.ad_daily;
      if (add <= 0 || add > saved) continue;
      saved -= add;
      actions.push({ type: "ad_budget", sku_id: r.s.sku_id, value: next, reason: `${round.day}일째 ${r.s.name}: 공급 ${won(r.supply)}장, 남은 수요 ${won(r.need)}장으로 약 ${won(r.supply - r.need)}장이 남는다. 품절 품번에서 끈 광고비 안에서 하루 ${won(r.s.ad_daily)}원 → ${won(next)}원.` });
      evidence.push({ sku: r.s.sku_id, act: "ad up", from: r.s.ad_daily, to: next });
    }
  }

  // 3) 부족 품번 즉시 발주: 마지막 턴에는 하지 않는다(입고가 시즌 끝에 닿는다)
  if (can("reorder_now") && !last) {
    const d = def("reorder_now");
    const cands = [];
    for (const r of rows) {
      const s = r.s;
      if (r.need === null || !r.rate || r.sellDays === null || r.sellDays < SELL_DAYS_MIN || !s.scheduled || !count(s.moq) || s.moq <= 0) continue;
      if (memory.ordered.includes(s.sku_id) || s.on_order.some((o) => o.kind === "button")) continue;
      const margin = s.price * REALISED_PRICE - s.unit_cost;
      if (margin <= 0 || margin < s.price * 0.1) continue;
      const allInbound = s.on_order.reduce((n, o) => n + o.qty, 0); // 입고일이 불확실하므로 기존 발주는 전부 뺀다
      const short = r.need - (r.stock + allInbound);
      const afterArrival = r.rate * decay(r.arrival - start) * r.sellDays; // 입고 뒤에 팔 수 있는 양
      const qty = Math.floor(Math.min(short * ORDER_SHARE, afterArrival, d.max ?? 30000, MAX_OUTLAY_PER_SKU / s.unit_cost));
      if (qty < Math.max(s.moq, d.min ?? 1)) continue;
      cands.push({ r, qty, margin, value: qty * margin });
    }
    cands.sort((a, b) => b.value - a.value);
    let outlay = 0, n = 0;
    for (const c of cands) {
      const s = c.r.s, cost = c.qty * s.unit_cost;
      if (n >= MAX_ORDERS || outlay + cost > MAX_OUTLAY) continue;
      outlay += cost; n++;
      actions.push({ type: "reorder_now", sku_id: s.sku_id, value: c.qty, reason: `${round.day}일째 ${s.name}: 창고·검품 ${won(c.r.stock)}장+기존 발주 ${won(s.on_order.reduce((m, o) => m + o.qty, 0))}장, 남은 ${remaining}일 수요 ${won(c.r.need)}장(하루 ${c.r.rate.toFixed(1)}장×${k.toFixed(2)}). 부족분의 ${ORDER_SHARE * 100}%인 ${won(c.qty)}장, 입고 뒤 팔 날 ${c.r.sellDays}일. 장당 공헌 ${won(c.margin)}원.` });
      memory.ordered.push(s.sku_id);
      evidence.push({ sku: s.sku_id, act: "reorder_now", qty: c.qty, cost });
    }
  }

  // 4) 판매: 공급이 크게 모자란 품번은 기획전에서 뺀다. 즉시 발주를 낸 품번도 입고 전까지는 같다.
  if (can("promo")) {
    for (const r of rows) {
      if (r.need === null || !r.rate || r.stock === 0 || r.s.overrides?.promo != null) continue;
      const all = r.stock + r.s.on_order.reduce((n, o) => n + o.qty, 0);
      if (all >= SCARCE * r.need) continue;
      actions.push({ type: "promo", sku_id: r.s.sku_id, value: 0, reason: `${round.day}일째 ${r.s.name}: 창고·검품·발주 잔량 ${won(all)}장이 남은 ${remaining}일 수요 ${won(r.need)}장의 ${SCARCE * 100}%에 못 미친다. 할인 없이도 다 팔릴 물량이라 기획전에서 뺀다.` });
      evidence.push({ sku: r.s.sku_id, act: "promo 0", supply: all, need: r.need });
    }
  }
  return { actions, evidence, memory };
}
