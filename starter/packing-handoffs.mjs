// Official staff catalog: logistics (김은솔) owns 입고 예정 · 패킹리스트.
// A memo uses the public inbox form; box counts and product aliases are never quantities or SKU IDs.
const owner = "logistics";
const packingSubject = /^(?:PACKING LIST|패킹\s*리스트(?:\s*\(손글씨 사진\))?)$/iu;
const uncertain = /취소|잠정|미확정|미정|정정|변경|분납|분할|차수별|개별 입고|보류|revis(?:ed|ion)|cancel|tentative|split shipment/iu;
const readDate = /^(?:입고\s*예정일\s*[,：:]\s*|물류팀 메모\s*[:：]\s*3PL\s+입고\s*예정\s*[:：]?\s+|-\s*들어올 날\s*[:：]\s*)(.+)$/u;
const skuDeclaration = /^[-*]?\s*(?:품번|SKU(?:_ID)?|STYLE (?:NO\.?|CODE))\s*[:：]\s*(\S+)\s*$/iu;

function receiptDate(raw, state) {
  const match = /^(?:(\d{4})[./-])?(\d{1,2})[./-](\d{1,2})$/u.exec(raw)
    ?? /^(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일$/u.exec(raw);
  const start = state?.year?.start;
  if (!match || !/^\d{4}-\d{2}-\d{2}$/u.test(start ?? "")) return;
  const horizon = state.season_days ?? 117;
  if (!Number.isInteger(horizon) || horizon < 1) return;
  const first = Date.parse(start);
  const years = match[1] ? [Number(match[1])] : [Number(start.slice(0, 4)), Number(start.slice(0, 4)) + 1];
  const candidates = [];
  for (const year of years) {
    const date = [year, match[2].padStart(2,"0"), match[3].padStart(2,"0")].join("-");
    const time = Date.parse(date);
    if (Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === date
        && time >= first && time < first + horizon * 86400000) candidates.push(date);
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

// Return one item label only for a known single-item layout. A missing SKU is
// safe only when this document-wide date unambiguously covers its one item.
function singleItem(lines) {
  const header = lines.indexOf("번호,품명,색상,사이즈,박스,비고");
  if (header >= 0 && lines[0].startsWith("입고 예정일,")) {
    const names = new Set();
    let total = 0;
    for (const line of lines.slice(header+1)) {
      if (line.startsWith("물류팀 메모:")) continue;
      if (line.startsWith("합계,")) { total++; continue; }
      const cells = line.split(",");
      if (total || cells.length !== 6 || !/^\d+$/u.test(cells[0]) || !cells[1] || line.includes('"')) return;
      names.add(cells[1]);
    }
    if (total === 1 && names.size === 1) return [...names][0];
    return;
  }
  const declaration = lines.filter(line => /^(?:品名\s*[:：]|Style No\.?\s*[:：]|-\s*품명\(사진 그대로\)\s*[:：]|-?\s*(?:품번|SKU(?:_ID)?)\s*[:：])/iu.test(line));
  if (declaration.length !== 1) return;
  const slip = lines.filter(l => /^PACKING LIST(?:$| - )/iu.test(l));
  const cartonTables = lines.filter(l=>l === "CTN NO.,COLOR,SIZE,CTNS,REMARK,G.W(KG)" || l === "Carton,Colour,Size,Cartons,Note,Gross Weight");
  const english = slip.length === 1 && cartonTables.length === 1 && lines.some(l => /^consignee\s*:\s*STRATA$/iu.test(l));
  const handwritten = lines[0] === "손글씨 사진으로 받음. 물류팀에서 사진 보고 옮겨 적음.";
  if (!english && !handwritten) return;
  return declaration[0].split(/[:：]/u).slice(1).join(":").trim() || undefined;
}

function memo(doc, state, skuIds) {
  if (!packingSubject.test(doc.subject ?? "") || typeof doc.body !== "string" || uncertain.test(doc.body)) return;
  const lines = doc.body.normalize("NFKC").split(/\r?\n/u).map(s=>s.trim()).filter(Boolean);
  const dates = lines.filter(l=>readDate.test(l)).map(l=>receiptDate(l.match(readDate)[1],state));
  if (dates.length !== 1 || !dates[0]) return;
  // Any other delivery date statement may qualify the header for one row or batch.
  if (lines.some(l=>!readDate.test(l) && /입고\s*예정|입고일|들어올 날|도착\s*예정|\bETA\b/iu.test(l))) return;
  const product = singleItem(lines);
  if (!product) return;
  const declared = lines.map(l=>l.match(skuDeclaration)?.[1]).filter(Boolean);
  const fullIds = [...new Set(doc.body.match(/\bST\d{2}[FS][A-Z]{2}\d{3}\b/gu) ?? [])];
  if (fullIds.length > 1 || (fullIds.length && (!skuIds.has(fullIds[0]) || product !== fullIds[0]))) return;
  if (declared.length && declared.some(id=>/^ST\d{2}/u.test(id) && !skuIds.has(id))) return;
  return fullIds.length ? {type:"inbound", sku_id:fullIds[0], date:dates[0]} : {type:"inbound", date:dates[0]};
}

export function packingHandoffs(input, directRecords = [], existingHandoffs = []) {
  const forms = input.inbox?.forms ?? [];
  const inbound = forms.find(f=>f.type === "inbound");
  if (inbound?.key?.length !== 1 || inbound.key[0] !== "sku_id"
      || !inbound.fields?.some(f=>f.key === "date" && f.kind === "date")
      || !inbound.fields?.some(f=>f.key === "sku_id" && f.kind === "sku")) return [];
  if (!Number.isInteger(input.round?.index)) return [];
  const current = (input.fresh ?? []).filter(d=>d?.round === input.round.index && typeof d?.id === "string");
  const seen = new Set(), duplicate = new Set();
  for (const d of current) {
    if (seen.has(d.id)) duplicate.add(d.id);
    seen.add(d.id);
  }
  const occupied = new Set([...directRecords, ...existingHandoffs].map(r=>r.doc_id));
  const capacity = Math.max(0, 20 - new Set(existingHandoffs.filter(h=>h.owner === owner).map(h=>h.doc_id)).size);
  const ids = new Set((input.skus ?? []).map(s=>s.sku_id));
  const result = [];
  for (const d of current) {
    if (result.length >= capacity) break;
    if (duplicate.has(d.id) || occupied.has(d.id)) continue;
    const record = memo(d,input.state,ids);
    if (record) result.push({doc_id:d.id, owner, records:[record], note:"원문에 명시된 단일 품목의 창고 입고예정일입니다. 실제 수량과 공장 별칭은 원본에서 확인해 주세요."});
  }
  return result;
}
