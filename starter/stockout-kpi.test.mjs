import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { run } from "./agent.mjs";
import { confirmedStockouts, turnStockoutReview } from "./stockout-kpi.mjs";

const sampleDirectory = fileURLToPath(new URL("../../STRATA/data/", import.meta.url));
const json = file => JSON.parse(readFileSync(file, "utf8"));
const sample = name => json(join(sampleDirectory, name + ".json"));
const archiveAvailable = existsSync(join(sampleDirectory, "seasons/s25/state.json"));

test("26FW 확정 일별 원장 재현", {
  skip: !existsSync(join(sampleDirectory, "validation/26FW-KPI-1턴.json")),
}, () => {
  const {ledger} = sample("validation/26FW-KPI-1턴");
  const result = confirmedStockouts(ledger);
  assert.equal(result.days, 27);
  assert.equal(result.skuCount, 50);
  assert.equal(result.observedSkuDays, 1350);
  assert.equal(result.stockoutSkuDays, 158);
  assert.deepEqual(confirmedStockouts({...ledger, rows:[...ledger.rows, ledger.rows[0]]}), result);
  const conflict = {...ledger.rows[0], stockout: !ledger.rows[0].stockout};
  assert.throws(() => confirmedStockouts({...ledger, rows:[...ledger.rows, conflict]}));
});

test("25FW 기록 보관본을 정상 dry 프로그램에서 재현", {skip: !archiveAvailable}, () => {
  const dir = mkdtempSync(join(tmpdir(), "strata-dry-"));
  const state = sample("seasons/s25/state");
  const inbox = sample("seasons/s25/inbox");
  const input = {
    state, round: state.round, inbox, skus: sample("seasons/s25/skus"),
    base: sample("api/skus"), defs: sample("api/definitions"), tables: {},
    fresh: inbox.docs.filter(doc => doc.round === state.round.index), memory: null,
  };
  const file = join(dir, "input.json");
  writeFileSync(file, JSON.stringify(input));
  const cli = fileURLToPath(new URL("./agent.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "dry", file], {
    env: {...process.env, STRATA_KPI_DIR: dir}, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /기록 39건/);
  assert.match(result.stdout, /정책 0개 · 상품별 조치 0건/);
  const snapshot = json(join(dir, "dry/s25/2025-12-05-g0-t1.json"));
  assert.equal(snapshot.products.length, 50);
  assert.equal(snapshot.snapshot.stockoutSkuDays7d, 3);
  assert.equal(snapshot.confirmedStockoutSkuDays, null);
  assert.equal(snapshot.seasonEnd, "2026-03-31");
});

test("공개 전 결과에 무관하고 부분 재고와 지연 주문을 구분", () => {
  const state = {year:{id:"sample", start:"2026-12-05", practice:true}, season_days:30, generation:0};
  const input = {state, round:{index:1, day:27, next_day:null}, skus:[
    {sku_id:"A", launched:true, scheduled:true, recalled:false, on_hand:8, reserved:10,
      in_inspection:20, stockout_days_7d:2, sold_7d:4, factory_leadtime_days:3,
      on_order:[{kind:"initial", qty:80, ship_date:"2027-01-03"}, {kind:"reorder", qty:50, ship_date:"2027-01-04"}]},
    {sku_id:"B", launched:false, scheduled:true, recalled:false},
  ]};
  const output = turnStockoutReview(input);
  assert.equal(output.snapshot.stockoutSkuDays7d, null);
  assert.equal(output.snapshot.reportedSkus, 1);
  assert.equal(output.products[1].status, "출시 예정");
  assert.equal(output.products[0].warehouseLessReservationsEstimate, 0);
  assert.equal(output.products[0].confirmedSellableUnits, null);
  assert.equal(output.products[0].pendingInspectionUnits, 20);
  assert.deepEqual(output.products[0].outstanding.map(o => o.afterSeasonEnd), [false,true]);
  assert.equal(output.products[0].factoryDateAloneAfterSeason, true);
  const secret = () => { throw Error("사후 자료를 읽었습니다"); };
  for (const field of ["outcome", "factories", "replays", "did"]) {
    Object.defineProperty(state, field, {get:secret});
  }
  assert.deepEqual(turnStockoutReview(input), output);
  delete state.season_days;
  assert.equal(turnStockoutReview(input).products[0].outstanding[0].afterSeasonEnd, null);
});

test("인계 3턴 정상 run 경로에서 원격 호출을 늘리지 않고 출시·회수 추적", async t => {
  const dir = mkdtempSync(join(tmpdir(), "strata-three-turns-"));
  const key = "STRATA_KPI_DIR";
  const previous = process.env[key];
  process.env[key] = dir;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  const year = {id:"sample", label:"sample", practice:false, start:"2027-12-05"};
  const days = [0,27,58];
  const rounds = days.map((day, index) => ({index, day, next_day:days[index+1]??null, of:3, done:false}));
  let current = 0;
  const advanced = [];
  const client = {
    skus: () => [], definitions: () => ({actions:[], levers:[]}),
    yearState: () => ({year, round:rounds[current], open:true, generation:1, levers:[], actions:[]}),
    yearSkus: () => [{sku_id:"A", stockout_days_7d:current, scheduled:true, launched:current>0, recalled:current===2}],
    yearInbox: () => ({docs:[]}),
    yearAdvance: (id, index, {report}) => {
      assert.equal(id, year.id);
      assert.equal(index, current++);
      advanced.push(report.sent);
      return {round:{done:current===days.length}};
    },
  };
  const [result] = await run(client, {seasons:[{...year, round:rounds[0]}], log:()=>{},
    handle: () => ({records:[], actions:[], levers:{}})});
  assert.equal(result.status, "끝남");
  assert.deepEqual(advanced, days.map(()=>({records:0, levers:0, actions:0})));
  const files = [1,2,3].map(turn => json(join(dir, "go/sample/2027-12-05-g1-t"+turn+".json")));
  assert.deepEqual(files.map(f=>f.seasonEnd), [null,null,null]);
  assert.deepEqual(files.map(f=>f.confirmedStockoutSkuDays), [null,null,null]);
  assert.deepEqual(files.map(f=>f.snapshot.stockoutSkuDays7d), [0,1,2]);
  assert.deepEqual(files.map(f=>f.changesSincePreviousTurn), [null,
    [{sku:"A",before:"출시 예정",now:"판매 중"}], [{sku:"A",before:"판매 중",now:"회수 중"}]]);
});
