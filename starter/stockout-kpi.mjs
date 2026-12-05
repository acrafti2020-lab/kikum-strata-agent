import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DAY_MS = 86400000;
const defaultDirectory = fileURLToPath(new URL(".strata-kpi/", import.meta.url));
const units = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

function dayNumber(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(date+"T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === date ? time / DAY_MS : null;
}
function iso(day) {
  return day === null ? null : new Date(day * DAY_MS).toISOString().slice(0,10);
}

// Current-season /ledger is a confirmed SKU-day table. A partial or SKU-filtered
// export measures only the supplied rows. Repeated identical rows count once.
export function confirmedStockouts(ledger) {
  if (!Array.isArray(ledger?.rows) || units(ledger.locked_day) === null) throw Error("확정 원장 rows·locked_day가 필요합니다.");
  const seen = new Map(), dates = new Map(), bySku = new Map();
  for (const row of ledger.rows) {
    if (typeof row.sku_id !== "string" || !row.sku_id || dayNumber(row.date) === null ||
        units(row.day) === null || row.day >= ledger.locked_day || typeof row.stockout !== "boolean") {
      throw Error("확정 범위·날짜·품번·품절 표시를 확인할 수 없는 행입니다.");
    }
    if (dates.has(row.day) && dates.get(row.day) !== row.date) throw Error("동일 시즌 일자에 날짜가 다릅니다.");
    dates.set(row.day,row.date);
    const key = JSON.stringify([row.sku_id,row.date]);
    if (seen.has(key)) {
      if (seen.get(key) !== row.stockout) throw Error("동일 상품·일의 품절 표시가 다릅니다.");
      continue;
    }
    seen.set(key,row.stockout);
    bySku.set(row.sku_id,(bySku.get(row.sku_id) ?? 0) + Number(row.stockout));
  }
  const calendar = [...dates].sort((a,b)=>a[0]-b[0]);
  if (calendar.length !== ledger.locked_day || calendar.some(([d,date])=>dayNumber(date)!==dayNumber(calendar[0][1])+d)) {
    throw Error("확정된 기간의 일자에 누락·불일치가 있습니다.");
  }
  return {metric:"상품별 품절 일수 합",unit:"상품·일",source:"GET /api/ledger · rows.stockout",
    scope:"제공된 원장 품번·기간",from:calendar[0]?.[1]??null,to:calendar.at(-1)?.[1]??null,
    days:ledger.locked_day,skuCount:bySku.size,observedSkuDays:seen.size,
    stockoutSkuDays:[...bySku.values()].reduce((a,b)=>a+b,0),bySku:Object.fromEntries(bySku)};
}

function outstanding(order, asOf, end) {
  const expected=dayNumber(order?.ship_date);
  return {kind:order?.kind??null,units:units(order?.qty),erpExpectedDate:iso(expected),
    expectedDaysFromTurn:expected===null?null:expected-asOf,
    afterSeasonEnd:expected===null||end===null?null:expected>end};
}

export function turnStockoutReview({state,round,skus}) {
  const start=dayNumber(state?.year?.start), elapsed=units(round?.day);
  if (start===null || elapsed===null || !Array.isArray(skus)) throw Error("시즌 시작일·턴 일자·상품 목록이 필요합니다.");
  const asOf=start+elapsed, duration=units(state.season_days);
  const end=duration>0?start+duration-1:null;
  const next=units(round.next_day);
  const seen=new Set(), products=[];
  let validDays=0, recentTotal=0;
  for (const s of skus) {
    if(typeof s.sku_id!=="string"||!s.sku_id||seen.has(s.sku_id)) throw Error("중복되거나 비어 있는 상품 코드입니다.");
    seen.add(s.sku_id);
    const rawDays=units(s.stockout_days_7d), recent=rawDays!==null && rawDays<=7?rawDays:null;
    if(recent!==null){validDays++;recentTotal+=recent;}
    const warehouse=units(s.on_hand),reserved=units(s.reserved),pending=units(s.in_inspection);
    const lead=units(s.factory_leadtime_days);
    const status=s.recalled===true?"회수 중":s.launched===true && s.recalled===false?"판매 중":
      s.launched===false && s.scheduled===true?"출시 예정":s.launched===false && s.scheduled===false?"출시 미정":"상태 미확인";
    products.push({sku:s.sku_id,name:s.name??null,status,launched:s.launched??null,
      scheduled:s.scheduled??null,recalled:s.recalled??null,
      stockoutDays7d:recent,sold7d:units(s.sold_7d),minimumOrderUnits:units(s.moq),
      warehouseUnits:warehouse,pendingInspectionUnits:pending,unshippedReservationUnits:reserved,
      confirmedSellableUnits:null,
      warehouseLessReservationsEstimate:warehouse===null||reserved===null?null:Math.max(0,warehouse-reserved),
      erpFactoryLeadDays:lead,earliestFactoryDateIfOrderedToday:lead===null?null:iso(asOf+lead),
      factoryDateAloneAfterSeason:lead===null||end===null?null:asOf+lead>end,
      outstanding:Array.isArray(s.on_order)?s.on_order.map(o=>outstanding(o,asOf,end)):null});
  }
  return {metric:"상품별 품절 일수 합",unit:"상품·일",season:state.year.id,seasonStart:state.year.start,
    generation:state.generation,roundIndex:round.index,asOf:iso(asOf),nextTurn:next===null?null:iso(start+next),
    seasonEnd:iso(end),seasonEndSource:end===null?"턴 입력에 종료일 미제공":"state.year.start + state.season_days − 1",
    confirmedStockoutSkuDays:null,confirmedSource:"26FW는 확정 원장의 SKU·일별 stockout=true를 집계. 인계 턴 입력에는 일별 원장 없음.",
    observationBasis:state.year.practice===true?"과거 시즌 당시 담당자가 운영한 턴의 현황":
      state.year.practice===false?"인계 후 시즌에 공개된 현재 턴의 현황":"시즌 종류 미확인",
    snapshot:{source:"GET /api/years/:id/skus · stockout_days_7d",unit:"상품·일",
      windowStart:iso(asOf-7),windowEnd:iso(asOf-1),skuCount:products.length,reportedSkus:validDays,
      stockoutSkuDays7d:products.length>0 && validDays===products.length?recentTotal:null,
      scope:"매 턴 수신한 전체 품번. 출시 예정·미정·회수 품번도 보존. 목록 밖 이월 상품은 관측 불가. 최근 7일은 시즌 첫날 전을 포함할 수 있고 세 턴을 더해 시즌 KPI를 만들 수 없음."},
    handoff:{cadence:"시즌 0·27·58일의 실제 턴마다 다시 조회. 다음 턴의 출시·회수 여부는 그때 관측.",
      proposedReview:"기획MD 주간 제안과 4주 정기 MD 회의에서 품절·입고 예외를 대조. 경영기획의 보고 자료에는 관측일·원본·품번 범위를 함께 기록.",
      mdReference:"박준혁의 리오더 계산 시트는 ERP 현재고 70%를 판매가능재고로 추정하고 예상판매율 70% 이상에서 수량을 제안. 개인 시트 기준과 실제 발주 수량은 별도.",
      interviewReferences:["8172 임소율","8174 박준혁","8179 박준혁"]},
    inventoryBasis:"스타일 합계 창고 실물과 미출고 예약, 검품 대기를 별도로 관측. 창고−예약은 같은 스타일 전체 예약을 우선 배정한다는 가정의 추정치. 채널·사이즈별 즉시 판매 가능 수량은 미제공.",
    orderBasis:"on_order.ship_date는 ERP 예정일. 실제 입고·판매 개시와 기존 주문의 결정일은 턴 입력에서 미확인. 신규 가정일은 오늘+ERP 공장 납기이며 운송·검품 기간은 포함되지 않음.",
    products};
}

// Local only. Never attach review fields to the handle output or its memory.
// A retry replaces the same season/generation/round snapshot atomically.
export function saveTurnReview(input,mode,log=console.log) {
  try {
    const review=turnStockoutReview(input);
    const id=review.season;
    if(typeof id!=="string" || !/^[A-Za-z0-9_-]+$/.test(id) || units(review.roundIndex)===null ||
       units(review.generation)===null || !["dry","past","go"].includes(mode)) throw Error("관측 파일의 시즌·턴 식별자를 확인할 수 없습니다.");
    const dir=join(resolve(process.env.STRATA_KPI_DIR || defaultDirectory),mode,id);
    mkdirSync(dir,{recursive:true});
    const prefix=join(dir,`${review.seasonStart}-g${review.generation}-t`);
    const file=`${prefix}${review.roundIndex+1}.json`;
    review.changesSincePreviousTurn=null;
    if(review.roundIndex>0){
      let previous;
      try {previous=JSON.parse(readFileSync(`${prefix}${review.roundIndex}.json`,"utf8"));}
      catch(e){if(e.code!=="ENOENT") log("[품절 관측] 이전 턴 파일 판독 실패 · 현재 턴만 기록합니다.");}
      if(Array.isArray(previous?.products) && previous.nextTurn===review.asOf){
        const prior=new Map(previous.products.map(p=>[p.sku,p.status]));
        const changes=[];
        for(const p of review.products){
          const before=prior.get(p.sku)??"이전 목록에 없음";
          if(before!==p.status) changes.push({sku:p.sku,before,now:p.status});
          prior.delete(p.sku);
        }
        for(const [sku,before] of prior) changes.push({sku,before,now:"현재 목록에 없음"});
        review.changesSincePreviousTurn=changes;
      }
    }
    const temp=file+"."+randomUUID()+".tmp";
    writeFileSync(temp,JSON.stringify(review,null,2)+"\n","utf8");
    renameSync(temp,file);
    log(`[품절 관측] ${id} ${review.asOf} · 최근 7일 ${review.snapshot.stockoutSkuDays7d??"미확인"}상품·일 · ${file}`);
  } catch(e) {log(`[품절 관측] 저장하지 못했습니다 · ${e.message}`);}
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  if(process.argv[2]!=="ledger" || !process.argv[3]) throw Error("node stockout-kpi.mjs ledger <확정 원장 JSON>");
  const input=JSON.parse(readFileSync(process.argv[3],"utf8"));
  console.log(JSON.stringify(confirmedStockouts(input.ledger??input),null,2));
}
