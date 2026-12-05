const DAY = 86400000;
// Adapted from the team's validated hype-orders.mjs. Finance: realised margin is
// 85% of retail less cost; celebrity-response inventory is written down by 40% of cost.
const REALISED_PRICE = 0.85, EVENT_WRITEDOWN = 0.40;
const TRANSPORT_DAYS = 11; // PU210: 90th percentile of 29 historical dispatch-to-receipt observations.
const count = n => Number.isSafeInteger(n) && n >= 0;
const day = s => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0,10) === s ? t / DAY : null;
};
const iso = d => new Date(d * DAY).toISOString().slice(0,10);
export const hasProductionNotice = docs => (docs??[]).some(d=>
  d?.from==='마케팅·PR팀' && /^협찬 일정 공유/.test(d.subject) || d?.from==='온라인 운영팀' && d.subject==='판매 급증 알림');

function spendableCash(rows,today) {
  const recent=new Map();
  for(const row of rows??[]){
    const t=day(row.date);
    if(t===null||t>=today||t<today-7) continue;
    if(recent.has(t)||!Number.isSafeInteger(row.balance)||!count(row.outflow)) return 0;
    recent.set(t,row);
  }
  if(recent.size!==7) return 0;
  const commitments=[...recent.values()].reduce((total,r)=>total+r.outflow,0);
  return Math.max(0,recent.get(today-1).balance-commitments);
}

function sustainedSales(rows,sku,today,since){
  if(today-since<7) return null;
  const totals=new Map(), keys=new Set();
  for(const r of rows??[]){
    if(r.sku_id!==sku) continue;
    const t=day(r.date);
    if(t===null||t>=today||t<since-7) continue;
    const key=`${r.date}|${r.channel_id}`;
    if(typeof r.channel_id!=='string'||keys.has(key)||!count(r.units)) return null;
    keys.add(key);totals.set(t,(totals.get(t)??0)+r.units);
  }
  const week = begin => Array.from({length:7}, (_,i)=>totals.get(begin+i));
  const mean = values => values.reduce((total,value)=>total+value,0)/values.length;
  const before = week(since-7);
  if(before.some(value=>value===undefined)) return null;
  const base=mean(before);
  if(base<=0) return null;
  // Project no longer than consecutive observed high-sales weeks. Visits do not price an order.
  let duration=0, rate=Infinity;
  for(let t=today-7;t>=since;t-=7){
    const observed = week(t);
    if(observed.some(value=>value===undefined)) break;
    const measured=mean(observed);
    if(measured<2*base || observed.filter(units=>units>0).length<3) break;
    rate=Math.min(rate,measured);duration+=7;
  }
  return duration?{duration,rate}:null;
}

function materialHold(docs,s){
  return (docs??[]).some(d=>typeof d.body==='string' && /생산팀|생산·소싱|QC|공장|봉제|복장|편직|가먼트|니트웍스/.test(d.from??'') &&
    d.body.split(/\r?\n/).some(line=>(line.includes(s.sku_id)||line.includes(s.name)) &&
      /(?:원단|부자재|원자재|자재|BOM).{0,18}(?:미확보|부족|미확정|불가|보류)|(?:생산|검품|발주).{0,6}(?:중단|금지|보류)/i.test(line)));
}

function signals(input, records, today) {
  const docs = (input.fresh ?? []).filter(d => d.round === input.round.index);
  const out = [];
  for (const d of docs) {
    if (docs.filter(x => x.id === d.id).length !== 1) continue;
    const r = records.filter(x => x.type === "exposure" && x.doc_id === d.id);
    if (d.from === "마케팅·PR팀" && /^협찬 일정 공유/.test(d.subject) && r.length === 1 && day(r[0].date) !== null) {
      const note=(d.body??'').split(/\r?\n/).find(line=>/^비고\s*[:：]/.test(line))??'';
      if(/잠깐|짧[게은]|작게|조연|스쳐|미확정|취소|확인 중/.test(note)) continue;
      const strongStage=r[0].kind==='stage' && /내내|전s*구간/.test(note) && /로고.{0,8}(보이|노출)|정면.{0,5}노출/.test(note);
      out.push({sku:r[0].sku_id, when:r[0].date, doc:d.id, type:"confirmed-exposure",strongStage});
      continue;
    }
    if (d.from !== "온라인 운영팀" || d.subject !== "판매 급증 알림" || typeof d.body !== "string") continue;
    const [first] = d.body.split(/\r?\n/);
    if (!/유입/.test(first) || !/주문도 같이 늘고 있습니다/.test(first)) continue;
    const matched = input.skus.filter(s => [s.name,s.sku_id].some(k=>typeof k==="string" && k && (first.startsWith(k+" ") || first.startsWith(k+"의 "))));
    const date = first.match(/(\d{4})\.(\d{1,2})\.(\d{1,2})부터/);
    if (matched.length !== 1 || !date || /취소|오류|테스트|미확정/.test(first)) continue;
    const when = [date[1],date[2].padStart(2,"0"),date[3].padStart(2,"0")].join("-");
    if (day(when) === null || day(when)>today) continue;
    out.push({sku:matched[0].sku_id,when,doc:d.id,type:"observed-surge"});
  }
  return out;
}

// Forecast one window the length of the actual sales observation. No multiplier
// for celebrity rank, page views, loan quantity, colour, or store allocation.
// Receipts and inspection release are estimates. All existing inbound is
// credited when sizing a new order to avoid double buying against uncertain ETA.
function evaluate(s, e, state, previous, today, end, def, planning, input, leads) {
  const row = {sku:s.sku_id,name:s.name,signal:e,asOf:iso(today),order:0};
  const skip = reason => ({...row,reason});
  if (!s.scheduled || s.recalled || !s.launched) return skip("미출시·미예정 또는 회수");
  if (![s.on_hand,s.in_inspection,s.reserved,s.sold_7d,s.stockout_days_7d,s.factory_leadtime_days,s.moq,s.price,s.unit_cost].every(count) ||
      s.stockout_days_7d>7 || s.moq<=0 || !s.factory_leadtime_days || !s.unit_cost || s.price*REALISED_PRICE<=s.unit_cost || !Array.isArray(s.on_order) ||
      s.on_order.some(o=>!o||!count(o.qty)||day(o.ship_date)===null)) return skip("수량·원가·입고일 미확인 또는 공헌마진 부족");
  if(s.on_order.some(o=>o.kind==='button')) return skip('기존 즉시 발주가 아직 입고 전');
  if(materialHold(input.inbox?.docs,s)) return skip('자재·생산 보류 원문 확인');
  const capacity=state.terms?.inspection_units_per_team_day;
  const crews=planning.crews;
  const backlog=state.signals?.stuck_units;
  if (!count(capacity)||!capacity||!count(crews)||!crews||!count(backlog)) return skip("검품 대기 또는 처리능력 미확인");
  // On-demand orders bypass the regular review meeting. The approval lead
  // is supplied by the operating company rather than presumed to be zero.
  const approval=planning.approval;
  if (!count(approval)) return skip("결재 소요 일수 미확인");
  const observed=s.stockout_days_7d<7?s.sold_7d/(7-s.stockout_days_7d):null;
  const previousRate=previous && count(previous.sold) && count(previous.stockout) && previous.stockout<7 ? previous.sold/(7-previous.stockout) : null;
  const baseRate=observed??previousRate;
  const event=day(e.when);
  let daily=baseRate, horizon=Math.min(end,event+6);
  if(e.type==='observed-surge'){
    const trend=sustainedSales(input.tables?.sales_daily,s.sku_id,today,event);
    if(!trend) return skip('최근 실판매가 기준의 두 배 이상인 연속 주간을 확인하지 못함');
    daily=Math.min(trend.rate,observed??trend.rate);horizon=Math.min(end,today+trend.duration-1);
  }
  const confirmedLeads=new Set(leads.filter(r=>r.sku_id===s.sku_id).map(r=>r.leadtime_days));
  if(confirmedLeads.size>1) return skip('동일 턴의 공장 납기 기록 충돌');
  const factoryDays=confirmedLeads.size?[...confirmedLeads][0]:s.factory_leadtime_days;
  if(!count(factoryDays)||!factoryDays) return skip('확정 공장 납기 미확인');
  const routes=(state.factories??[]).filter(f=>f.sku_ids?.includes(s.sku_id));
  // PU210: all 17 completed domestic reorders reached receiving within five days.
  const transport=routes.length===1 && routes[0].origin==='KR'?5:TRANSPORT_DAYS;
  const arrival=today+approval+factoryDays+transport;
  const first=arrival+Math.ceil((backlog+s.moq)/(capacity*crews));
  const existing=s.on_order.filter(o=>day(o.ship_date)<=horizon);
  const onOrder=existing.reduce((n,o)=>n+o.qty,0);
  Object.assign(row,{onHand:s.on_hand,reserved:s.reserved,inspection:s.in_inspection,existingInbound:existing,
    observed7d:s.sold_7d,prior7d:previous?.sold??null,daily,moq:s.moq,approvalDays:approval,factoryDays,transportDays:transport,
    inspectionCrewsForEstimate:crews,inspectionCrewSource:planning.crewSource,
    minReleaseEstimate:iso(first),windowEnd:iso(horizon),minimumOutlayWon:s.moq*s.unit_cost});
  if (first>horizon || (e.type==='confirmed-exposure' && first>event)) return skip("MOQ의 예상 판매 가능일이 노출·판매 구간 또는 시즌 종료를 지남");
  if (!daily) return skip("수요 수량을 뒷받침할 관측 판매 없음");
  // Official sizing guide: project ordinary sales before the event and over
  // the next replenishment lead. One conspicuous stage appearance earns one
  // additional high-sale day (two independent stage samples: 93/6 and 105/7).
  // Only 14 *incremental* days of normal sales enter the strong-stage case.
  const promoDays=e.strongStage?14:0;
  const isBooked=e.type==='confirmed-exposure';
  const coverEnd=isBooked?Math.min(end,event+factoryDays-1):horizon;
  const before=isBooked?Math.max(0,event-today):0;
  const projectedStock=Math.max(0,s.on_hand+s.in_inspection+onOrder-s.reserved-daily*before);
  const coverageDays=Math.max(0,coverEnd-Math.max(today,event)+1);
  const throughWindow=Math.floor(daily*(coverageDays+promoDays));
  const unmet=Math.max(0,Math.floor(throughWindow-projectedStock));
  const afterArrival=Math.floor(daily*(Math.max(0,coverEnd-Math.max(first,event,today)+1)+promoDays));
  const qty=Math.min(unmet,afterArrival,def.max??30000,30000);
  Object.assign(row,{demandThroughWindow:throughWindow,projectedStockAtEvent:projectedStock,promoDays,coverageEnd:iso(coverEnd),shortageAfterExisting:unmet,sellableAfterRelease:afterArrival});
  if (qty<Math.max(s.moq,def.min??1)) return skip("기존 재고·발주 차감 후 판매 가능한 부족량이 MOQ 미만");
  const release=arrival+Math.ceil((backlog+qty)/(capacity*crews));
  if(e.type==='confirmed-exposure' && release>event) return skip('전량 검품 시 확정 노출일을 넘음');
  const safeQty=Math.min(qty,Math.floor(daily*(Math.max(0,coverEnd-Math.max(release,event,today)+1)+promoDays)));
  if (safeQty<Math.max(s.moq,def.min??1)) return skip("주문 전량 검품을 감안하면 MOQ 미달");
  return {...row,order:safeQty,releaseEstimate:iso(release),cashOutlayWon:safeQty*s.unit_cost,
    expectedMarginPerUnit:s.price*REALISED_PRICE-s.unit_cost,writedownPerUnsold:s.unit_cost*EVENT_WRITEDOWN,
    reason:"관측 판매율과 잔여 판매구간을 모두 충족"};
}

function seasonEnd(state, start) {
  if (start===null) return null;
  if (count(state.season_days) && state.season_days>0) return start+state.season_days-1;
  // Handover omits season_days. The official calendar is Dec 5 through Mar 31.
  if (state.year.practice!==false || !state.year.start.endsWith("-12-05")) return null;
  return day((Number(state.year.start.slice(0,4))+1)+"-03-31");
}

export function hypeDecision(input, records, {heldSkuIds=[]}={}) {
  const {state,round}=input;
  const previous=input.memory?.hype;
  const actions=[],evidence=[];
  const key=state?.year?.id+"|"+state?.generation;
  const validPrior=previous?.season===key ? previous : null;
  const start=day(state?.year?.start);
  const end=seasonEnd(state,start);
  const canEvaluate=state?.open===true && !round?.done && round?.index===state.round?.index &&
    round.day===state.round.day && count(round.day) && end!==null && start+round.day<=end;
  if (!canEvaluate) return {actions,evidence:[{reason:"시즌·턴·기간 일치 미확인"}],memory:validPrior};
  const today=start+round.day;
  const fresh=signals(input,records,today);
  const latest=new Map((validPrior?.events??[]).map(e=>[e.sku+"|"+e.when,e]));
  for(const e of fresh) if(day(e.when)>=start && day(e.when)<=end)latest.set(e.sku+"|"+e.when,e);
  const events=[...latest.values()].filter(e=>day(e.when)+6>=today || fresh.some(x=>x.doc===e.doc));
  const already=new Set(validPrior?.orders??[]);
  const def=input.defs?.actions?.find(x=>x.key==="reorder_now");
  const policy=input.defs?.levers?.find(x=>x.key==="approval_days");
  const crewDefinition=input.defs?.levers?.find(x=>x.key==="inspectors");
  // A rule-controlled value is hidden in handover. Use the permitted minimum
  // for the capacity estimate, and keep its provenance in the decision record.
  const displayedCrews=state.levers?.inspectors;
  const crewFloor=crewDefinition?.min;
  const planning={
    crews:displayedCrews??crewFloor,
    crewSource:displayedCrews==null?"definition_minimum":"current_policy",
    approval:state.levers?.approval_days??state.left_policy?.find(x=>x.key==="approval_days")?.value??policy?.base??policy?.default??policy?.default_value
  };
  const considered=new Set();
  for (const e of events.slice().sort((a,b)=>a.when.localeCompare(b.when))) {
    const s=input.skus.find(x=>x.sku_id===e.sku);
    const eventKey=e.sku+"|"+e.when;
    if (!s) continue;
    const leads=records.filter(r=>r.type==="leadtime");
    const row=evaluate(s,e,state,validPrior?.rates?.[e.sku],today,end,def??{},planning,input,leads);
    if (heldSkuIds.includes(e.sku) || already.has(eventKey) || considered.has(e.sku) ||
        !state.actions?.includes("reorder_now") || !def?.open || def.kind!=="number") {
      row.reason=heldSkuIds.includes(e.sku)?"추가생산 보류 품번":already.has(eventKey)||considered.has(e.sku)?"이미 처리한 신호·품번":"지금 리오더 승인 또는 규격 미확인";
      row.order=0;
    }
    evidence.push(row);
    if(row.order>0){
      const reason="서류 "+e.doc+" "+e.when+" / 최근 7일 판매 "+s.sold_7d+"장, 기존 물량 차감 후 "+row.order+"장. 예상 판매 가능 "+row.releaseEstimate+", 판매구간 끝 "+row.windowEnd;
      actions.push({type:"reorder_now",sku_id:s.sku_id,value:row.order,reason});
      considered.add(s.sku_id);already.add(eventKey);
    }
  }
  const rates=Object.fromEntries(input.skus.filter(s=>count(s.sold_7d)).map(s=>[s.sku_id,{sold:s.sold_7d}]));
  return {actions,evidence,memory:{season:key,events:events.filter(e=>day(e.when)+6>=today),orders:[...already],rates}};
}
