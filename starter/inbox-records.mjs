// Parse explicit fields and recognizable commercial documents in this round.
const clean = (s) => s.normalize("NFKC").trim().replace(/\s+/gu, " ");
function readFields(body) {
  const entries = [];
  for (const line of body.split(/\r?\n/u)) {
    const field = /^\s*[-*•]?\s*([^:：]{1,48})[:：]\s*(.*?)\s*$/u.exec(line);
    if (field) entries.push([clean(field[1]).toLowerCase(), clean(field[2])]);
  }
  return entries;
}

function value(entries, labels) {
  const matches = new Set(entries.filter(([name]) => labels.includes(name)).map(([, v]) => v));
  return matches.size === 1 ? matches.values().next().value : undefined;
}

function integer(raw, unit) {
  if (!raw) return;
  const match = new RegExp(`^([0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\\s*${unit})?$`, "u").exec(raw);
  if (!match) return;
  const n = Number(match[1].replaceAll(",", ""));
  return Number.isSafeInteger(n) ? n : undefined;
}

function dateInSeason(raw, state) {
  if (!raw) return;
  const match = /^(?:(\d{4})[./-])?(\d{1,2})[./-](\d{1,2})$/u.exec(raw)
    ?? /^(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일$/u.exec(raw);
  if (!match) return;
  const [, y, m, d] = match;
  const start = state?.year?.start;
  const startTime = Date.parse(start);
  if (!Number.isFinite(startTime)) return;
  const startYear = new Date(startTime).getUTCFullYear();
  const years = y ? [Number(y)] : [startYear, startYear + 1];
  const dates = [];
  for (const year of years) {
    const iso = `${year}-${m.padStart(2,"0")}-${d.padStart(2,"0")}`;
    const t = Date.parse(iso);
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0,10) !== iso) continue;
    const day = (t - startTime) / 86_400_000;
    if (day >= 0 && day < (state.season_days ?? 120)) dates.push(iso);
  }
  return dates.length === 1 ? dates[0] : undefined;
}

function option(form, key, raw, extra = {}) {
  if (!raw) return;
  const field = form?.fields?.find((f) => f.key === key);
  const matches = field?.options?.filter((id) =>
    [id, field.labels?.[id], ...(extra[id] ?? [])].some((v) => typeof v === "string" && clean(v).toLowerCase() === raw.toLowerCase()));
  return matches?.length === 1 ? matches[0] : undefined;
}

// Provider names printed on statements. Payment providers without a unique
// channel are deliberately omitted. Check both the envelope and the heading.
const settlementProviders = {
  own: ["카페24 PG 정산", "PG(자사몰)"],
  offline: ["카드사 매입(매장)", "매장 카드 입금"],
  wconcept: ["더블유컨셉", "W컨셉 정산팀"],
  musinsa: ["(주)무신사", "무신사 파트너센터"],
  kakao: ["카카오 선물하기 판매자센터"],
  "29cm": ["29CM 파트너"],
  smartstore: ["스마트스토어"],
};

function statement(doc, entries, form) {
  const header = /^\[([^\]]+)\]\s*(\d{4})(?:년\s*|\.)(\d{1,2})월?\s+정산 내역(?:\s*\([^\n]*\))?$/u.exec(doc.body.split(/\r?\n/u)[0]);
  const title = /^(\d{1,2})월 정산 내역(?:\s*\(.*\))?$/u.exec(doc.subject);
  if (!header || !title || header[1] !== doc.from || /마감 전|미마감/u.test(doc.subject + header[0])) return;
  const month = Number(header[3]);
  if (month !== Number(title[1]) || month < 1 || month > 12) return;
  const channel_id = option(form, "channel_id", header[1], settlementProviders);
  const amount = integer(value(entries, ["지급 기준 금액","정산 예정 금액","정산액","정산 금액","정산금액","amount"]), "원");
  const period = header[2] + "-" + String(month).padStart(2,"0");
  for (const [key, v] of entries) {
    if (["채널","channel_id"].includes(key) && option(form, "channel_id", v, { own: ["자사몰","카페24"] }) !== channel_id) return;
    if (["정산월","대상월","달","month"].includes(key) && v !== period) return;
  }
  if (channel_id && amount !== undefined) return { channel_id, month: period, amount };
}

function ledgerRate(body) {
  const [head, ...lines] = body.trim().split(/\r?\n/u);
  const columns = head.split(",");
  const cash = ["일자","구분","계정과목","세부분류","거래처·적요","출금","작성","비고"];
  const expenses = ["품의번호","기안일","요청부서","기안자","제목","금액","근거","결재상태"];
  const crew = head === cash.join(",");
  if ((!crew && head !== expenses.join(",")) || lines.length < 2) return;
  const rates = new Set();
  for (const line of lines) {
    // Both recognized ledger exports use unquoted fields. A changed or
    // multiline CSV format needs its own parser before these rows can be filed.
    const cells = line.split(",");
    if (cells.length !== columns.length || line.includes('"')) return;
    const [, transaction,, category, description, raw,, approval] = cells;
    const units = crew ? /^검품 인원 일당(?:\s+(\d+)조분)?$/u.exec(description)
      : /^정기 리오더 회의\s+(\d+)회분 경비(?:\([^)]*\))?$/u.exec(description);
    if (!units || (crew ? transaction !== "출금" || category !== "검품 인건비" || approval !== "통장 대조 OK" : approval !== "결재")) return;
    const money = /^(\d+)(만)?(?:원)?$/u.exec(raw);
    if (!money) return;
    const rate = Number(money[1]) * (money[2] ? 10_000 : 1) / Number(units[1] ?? 1);
    if (!Number.isSafeInteger(rate) || rate <= 0) return;
    rates.add(rate);
  }
  if (rates.size === 1) return { item: crew ? "inspection_crew_day" : "reorder_meeting", value: [...rates][0] };
}

function skuMatches(s, raw, ticket) {
  if (s.sku_id === raw || (typeof s.name === "string" && clean(s.name) === raw)) return true;
  if (!ticket || typeof s.name !== "string" || !raw.startsWith(clean(s.name) + " ")) return false;
  const variant = raw.slice(clean(s.name).length + 1);
  if (/^(?:블랙|검정|화이트|흰색|아이보리|네이비|그레이|멜란지 그레이|차콜|베이지|브라운|크림|오트밀|올리브|카키|버건디|세이지|스카이블루)$/u.test(variant)) return true;
  return /^(?:(?:[가-힣A-Za-z]+\s+){0,3})(?:XXXL|XXL|XL|L|M|S|XS|FREE|\d{2,3})$/iu.test(variant);
}

// This receipt notice gives units per option and a confirmed expected 3PL receipt date.
function inboundNotice(doc, entries, skus, state) {
  const lines = doc.body.trim().split(/\r?\n/u).map((line) => line.trim());
  if (!/^핏풀(?:\s*\(|$)/u.test(doc.from) || lines[0] !== "[핏풀] 입고예정 확정 안내") return;
  if (value(entries, ["화주사"]) !== "STRATA" || !value(entries, ["입고예정번호"])) return;
  const date = dateInSeason(value(entries, ["입고예정일"]), state);
  const header = lines.indexOf("상품번호,상품명,옵션명,입고예정수량");
  if (!date || header < 0) return;
  const rows = lines.slice(header + 1);
  if (rows.at(-1)?.startsWith("물류팀 메모:")) rows.pop();
  const options = new Set();
  const numberByColor = new Map();
  let name, qty = 0;
  for (const row of rows) {
    const cells = row.split(",").map(clean);
    if (cells.length !== 4 || row.includes('"')) return;
    const [number, title, optionName, units] = cells;
    const product = title.replace(/^\[STRATA\]\s*/u, "");
    const optionPair = optionName.split(/\s*\/\s*/u);
    const count = integer(units, "장");
    if (!/^\d+$/u.test(number) || !product || !count || optionPair.length !== 2 || optionPair.some((v) => !v)) return;
    if (name !== undefined && product !== name) return;
    const [color] = optionPair;
    if (numberByColor.has(color) && numberByColor.get(color) !== number) return;
    numberByColor.set(color,number);
    const key = optionPair.join("/");
    if (options.has(key)) return;
    options.add(key);
    name = product;
    qty += count;
    if (!Number.isSafeInteger(qty)) return;
  }
  const matches = skus.filter((s) => typeof s.name === "string" && clean(s.name) === name);
  if (matches.length === 1 && qty > 0) return { sku_id: matches[0].sku_id, qty, date };
}

function readDoc(doc, skus, forms, state) {
  if (typeof doc.body !== "string") return [];
  const status = doc.body.replaceAll("취소·환불 조정 등 기타 차감 후 금액입니다", "");
  if (/취소|미확정|잠정|가안|확인 중|예시 데이터/u.test(status)) return [];
  const entries = readFields(doc.body);
  const get = (...keys) => value(entries, keys);
  const named = entries.filter(([k]) => ["품번","상품","상품명","sku","sku_id"].includes(k));
  const ticket = /상담|티켓|고객 문의/iu.test([doc.subject,doc.from].join(" "));
  const matched = named.map(([, name]) => skus.filter((s) => skuMatches(s, name, ticket)));
  const ids = new Set(matched.flat().map((s) => s.sku_id));
  const sku_id = ids.size === 1 && matched.every((m) => m.length === 1) ? [...ids][0] : undefined;
  // Multiple products or conflicting fields make row-to-product attribution ambiguous.
  if (named.length > 0 && !sku_id) return [];
  const records = [];
  function add(type, fields) {
    const form = forms.get(type);
    if (!form || !form.fields?.length || !form.fields.every((f) => fields[f.key] !== undefined)) return;
    if (Object.keys(fields).some((key) => !form.fields.some((f) => f.key === key))) return;
    records.push({ doc_id: doc.id, type, ...fields });
  }
  if (doc.subject === "[핏풀] 입고예정 확정" && /^상품번호,상품명,옵션명,입고예정수량\s*$/mu.test(doc.body)) {
    const notice = inboundNotice(doc, entries, skus, state);
    if (notice) add("inbound", notice);
    return records;
  }
  const inboundQty = integer(get("입고 수량","입고수량","수량","qty"), "장");
  if (inboundQty > 0) add("inbound", { sku_id, qty: inboundQty, date: dateInSeason(get("입고 예정일","입고예정일","들어올 날","입고일"), state) });
  const days = integer(get("공장 납기","생산 소요일","납기","leadtime_days"), "일");
  if (days > 0) add("leadtime", { sku_id, leadtime_days: days });
  const issue = get("issue","상담 유형","문의 유형","내용","문의 내용","사유코드");
  if (ticket) {
    add("cs", { sku_id, issue: option(forms.get("cs"), "issue", issue, { size: ["사이즈 문의"], defect: ["불량 문의"], delivery: ["배송 문의"] }) });
  }
  const exposureDate = dateInSeason(get("노출일","방영일","방송일","노출 예정일"), state);
  const exposureKeys = ["노출 종류","노출 유형","협찬 유형","kind"];
  if (doc.from === "마케팅·PR팀" && /^협찬 일정 공유(?:\s*\([^()]+\))?$/u.test(doc.subject)
      && entries.some(([key]) => key === "협찬 상품")) {
    const booked = get("협찬 상품");
    const color = / (?:블랙|검정|아이보리|네이비|그레이|멜란지 그레이|차콜|베이지|브라운|크림|오트밀|올리브|카키|버건디|세이지|스카이블루|화이트)$/u;
    const products = skus.filter((s) => typeof s.name === "string" &&
      (booked === s.sku_id || booked === clean(s.name) || booked?.replace(color, "") === clean(s.name)));
    const bookedOn = dateInSeason(get("섭외 확정일"), state);
    if (get("형태") === "협찬" && bookedOn && exposureDate && bookedOn <= exposureDate
        && products.length === 1 && (!sku_id || sku_id === products[0].sku_id)) {
      add("exposure", { sku_id: products[0].sku_id, date: exposureDate,
        kind: option(forms.get("exposure"), "kind", get("노출처", ...exposureKeys)) });
    }
  } else {
    add("exposure", { sku_id, date: exposureDate, kind: option(forms.get("exposure"), "kind", get(...exposureKeys)) });
  }
  add("rate", { item: option(forms.get("rate"), "item", get("계약 항목","요율 항목","item")), value: integer(get("계약 단가","계약 금액","단가","value"), "원") });
  const rate = ledgerRate(doc.body);
  if (rate && option(forms.get("rate"), "item", rate.item)) add("rate", rate);
  const month = get("정산월","대상월","달","month");
  const statementHeader = doc.body.startsWith("[") && /정산 내역/u.test(doc.body.split(/\r?\n/u)[0]);
  if (statementHeader) {
    const settlement = statement(doc, entries, forms.get("settlement"));
    if (settlement) add("settlement", settlement);
  } else if (/^\d{4}-(?:0[1-9]|1[012])$/u.test(month ?? "")) {
    add("settlement", { channel_id: option(forms.get("settlement"), "channel_id", get("채널","channel_id"), { own: ["자사몰","카페24"] }), month, amount: integer(get("정산액","정산 금액","정산금액","amount"), "원") });
  }
  return records;
}

export function currentRecords({ fresh, inbox, round, state, skus }) {
  const forms = new Map((inbox?.forms ?? []).map((f) => [f.type, f]));
  const docs = (fresh ?? []).filter((d) => d && typeof d.id === "string" && d.round === round?.index);
  const counts = new Map();
  for (const d of docs) counts.set(d.id, (counts.get(d.id) ?? 0) + 1);
  return docs.filter((d) => counts.get(d.id) === 1).flatMap((d) => readDoc(d, skus ?? [], forms, state));
}
