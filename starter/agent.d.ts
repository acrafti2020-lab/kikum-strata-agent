// 운영 에이전트 handle의 형식(starter/agent.mjs). 같은 내용의 JSON Schema가 agent.schema.json, 팀 API 전체는 ../openapi.json에 있다.
// 이 파일은 부르는 법과 칸의 뜻만 적는다. 예시 값은 꾸민 것이다. 정책의 이름·범위·선택지는 GET /api/definitions가 알려 준다.
// JS 파일에서 쓰려면 handle 위에 /** @type {import("./agent.d.ts").Handle} */ 를 붙인다.

/** 시즌의 지금 턴. 예: { index: 1, day: <일>, of: <턴 수>, next_day: <일>, done: false } */
export interface Round {
  /** 지금 턴의 번호. 0부터 센다(0 = 1턴). 쓰기의 expected_round에 이 값을 보낸다 */
  index: number;
  /** 이 턴의 날(시즌 첫날 = 0, 단위: 일). 이 턴에 넣은 정책과 상품별 조치는 이날부터 적용된다 */
  day: number;
  /** 이 시즌의 턴 수 */
  of: number;
  /** 다음 턴의 날(일). 마지막 턴이거나 시즌이 끝났으면 null */
  next_day: number | null;
  /** 이 시즌이 끝났나. true면 더 넣거나 지울 수 없다 */
  done: boolean;
}

/** 응답마다 붙는 시즌 표시. 예: { id: "y1", label: "27FW", practice: false, start: "2027-12-05" } */
export interface YearInfo {
  /** 시즌 id(경로의 :id) */
  id: string;
  /** 시즌 이름 */
  label: string;
  /** true = 지난 시즌, false = 인계 후 시즌 */
  practice: boolean;
  /** 그 시즌 첫날(YYYY-MM-DD, 그 시즌의 달력). 시즌 id에는 해가 없다(s25·y1은 이름표). 해가 빠진 서류 날짜(예: 12.24)는 이 날짜의 해에서 읽고, 시즌은 해를 넘긴다 */
  start: string;
}

/** 서류함의 서류 한 건. 예: { id: "D017", from: "<공장 이름>", subject: "<제목>", body: "<본문>", round: 0 } */
export interface Doc {
  /** 서류 번호. 기록의 doc_id에 이 값을 적는다. 인계 후 시즌의 번호와 순서는 팀마다 다르다 */
  id: string;
  /** 보낸 곳(공장, 부서, 채널 등 회사가 부르는 이름) */
  from: string;
  /** 제목 */
  subject: string;
  /** 본문. 회사의 말과 양식 그대로다 */
  body: string;
  /** 이 서류가 온 턴(Round.index와 같은 셈, 0부터). 기록은 이 턴 안에서만 넣고 고치고 지운다 */
  round: number;
}

/** 기록 양식의 칸 하나. 예: { key: "qty", kind: "int", unit: "장" } */
export interface FormField {
  /** 기록의 칸 이름 */
  key: string;
  /** 칸의 형식. sku = 품번, int = 0 이상의 정수, date = YYYY-MM-DD, month = YYYY-MM, channel = 채널 코드(options 가운데 하나, labels에 회사가 부르는 이름), enum = options 가운데 하나 */
  kind: "sku" | "int" | "date" | "month" | "channel" | "enum";
  /** 단위(장, 일, 원). 없을 수 있다 */
  unit?: string;
  /** enum·channel일 때 보낼 수 있는 값 */
  options?: string[];
  /** enum·channel일 때 값마다 회사 시스템에 적힌 이름 */
  labels?: Record<string, string>;
}

/** 회사 시스템의 기록 양식(inbox.forms). 예: { type: "cs", system: "CS 기록", key: ["sku_id"], fields: [...] } */
export interface RecordForm {
  /** 기록 종류. 기록의 type에 이 값을 적는다 */
  type: string;
  /** 이 기록이 들어가는 회사 시스템의 이름 */
  system: string;
  /** 한 서류 안에서 기록 하나를 가리는 칸. 같은 서류 · 같은 종류 · 같은 key 값이면 같은 자리라 뒤에 넣은 것이 남는다 */
  key: string[];
  /** doc_id·type 말고 이 종류가 받는 칸 */
  fields: FormField[];
}

/** 기록 한 건. doc_id·type과 그 종류의 양식(forms)이 정한 칸. 예: { doc_id: "D017", type: "leadtime", sku_id: "<품번>", leadtime_days: <날 수> } */
export interface FiledRecord {
  /** 어느 서류를 보고 넣었나(Doc.id) */
  doc_id: string;
  /** 기록 종류(RecordForm.type) */
  type: string;
  /** 그 종류의 칸. 값은 글자나 정수 */
  [field: string]: string | number;
}

/** 들어올 발주 한 줄. 예: { qty: <장>, ship_date: "<YYYY-MM-DD>", kind: "reorder" } */
export interface OnOrder {
  /** 발주 수량(장). ERP가 잡은 예정 수량이다 */
  qty: number;
  /** ERP 입고 예정(YYYY-MM-DD, 그 시즌의 달력). 회사 ERP가 결재일에 ERP 공장 납기를 더해 셈한 날이라 실제 입고와 다를 수 있다 */
  ship_date: string;
  /** initial = 초도, reorder = 정기 리오더, button = 지금 리오더 */
  kind: "initial" | "reorder" | "button";
}

/** 상품 하나의 그 턴의 날 시작 시점 상태(GET /api/years/:id/skus, GET /api/skus) */
export interface SkuView {
  /** 품번. 예: "<품번>" */
  sku_id: string;
  /** 상품 이름 */
  name: string;
  /** 카테고리 */
  category: string;
  /** 판매가(원) */
  price: number;
  /** 원가(원) */
  unit_cost: number;
  /** 최소 발주 수량(장) */
  moq: number;
  /** ERP에 적힌 공장 납기(일). 장부 값에 팀이 넣은 납기 기록을 더한 값 */
  factory_leadtime_days: number;
  /** 주력 상품인가 */
  is_bestseller: boolean;
  /** 판매를 시작했나 */
  launched: boolean;
  /** 판매 시작일이 정해졌나. false인 상품에는 지금 리오더가 들어가지 않는다(409 NOT_SCHEDULED) */
  scheduled: boolean;
  /** 회수 중인가 */
  recalled: boolean;
  /** 창고 재고(장, 실물) */
  on_hand: number;
  /** 검품을 기다리는 수량(장, 실물) */
  in_inspection: number;
  /** 예약으로 잡힌 수량(장) */
  reserved: number;
  /** 들어올 발주 */
  on_order: OnOrder[];
  /** 최근 7일 판매(장) */
  sold_7d: number;
  /** 최근 7일 가운데 품절이었던 날 수(일) */
  stockout_days_7d: number;
  /** 하루 광고비(원) */
  ad_daily: number;
  /** 광고 상위 상품인가 */
  ad_top: boolean;
  /** 이 상품에 걸린 상품별 조치의 지금 값. null이면 회사 정책대로 */
  overrides: Record<string, number | boolean | null>;
}

/** 그날 회사 전체의 숫자. 이름·뜻·단위는 GET /api/years/rules의 signals. 예: { stuck_units: <장>, cover_days: <일>, ... } */
export type Signals = Record<string, number>;
/** 계약 조건(장부 값 + 팀이 넣은 계약 조건 기록)과 늘린 검품 조 하나의 하루 처리량 */
export type Terms = Record<string, number | Record<string, number>>;
/** 정책 값: 숫자·글자·참거짓·null */
export type LeverValue = number | string | boolean | null;
/** 정책 값을 정하는 곳. tool = 이 시즌에 운영 에이전트가 넣은 값, rule = 운영 수칙, company = 회사 기본값(이 정책들은 인계 때 회사 기본값에서 시작한다) */
export type LeverFrom = "tool" | "rule" | "company";

/** 그 시즌의 지금 턴에 팀이 보는 회사(GET /api/years/:id/state) */
export interface YearState {
  year: YearInfo;
  /** 지금 넣을 수 있나 */
  open: boolean;
  round: Round;
  /** 이 시즌을 1턴으로 되돌린 횟수(세대). 쓰기의 expected_generation에 이 값을 보낸다 */
  generation: number;
  terms: Terms;
  /** 그 턴의 날의 숫자 */
  signals: Signals;
  /** 그 시즌 첫날의 숫자. 운영 수칙의 조건이 읽는 값이고 턴이 넘어가도 그대로다 */
  signals_first: Signals;
  /** 이번 시즌 마지막 확정 때 남긴 정책 가운데 인계 뒤에는 고칠 수 없는 것(회사 기본값과 다른 것만). levers의 정책은 여기 없고 회사 기본값에서 시작한다. 예: [{ key: "<정책 key>", value: <값> }] */
  left_policy: { key: string; value: LeverValue }[];
  /** 이번 시즌에 마지막으로 남긴 상품별 조치와 그 변경 사유(상품·조치마다 마지막 값). 인계 후 시즌의 계획에는 들지 않는다. 그 시즌에 다시 걸려면 에이전트가 넣는다 */
  day_actions: { type: string; sku_id: string; value: unknown; reason: string }[];
  /** 이 시즌에 고칠 수 있는 정책(승인을 받은 것만)과 지금 값. 인계 후 시즌에 운영 수칙이 정하는 정책은 null */
  levers: Record<string, LeverValue>;
  /** levers의 정책마다 값을 정하는 곳 */
  lever_from: Record<string, LeverFrom>;
  /** 운영 수칙에 줄이 있는데 이 시즌에 에이전트가 값을 넣어 수칙 대신 에이전트의 값이 쓰이는 정책 */
  rule_overridden?: string[];
  /** 이 시즌에 넣을 수 있는 상품별 조치의 이름(승인을 받은 것만) */
  actions: string[];
  /** 이 시즌에 넣은 정책·상품별 조치의 수 */
  decisions: number;
  /** 지난 시즌만: 그때 회사가 한 운영(회사 기본값과 다른 정책만) */
  did?: Record<string, LeverValue>;
  /** 지난 시즌만: 그때 시즌 중에 회사가 건 상품별 조치. day는 건 날(일) */
  did_actions?: { type: string; sku_id: string; value: LeverValue; day: number; note?: string }[];
  /** 지난 시즌만: 그 시즌에 있었던 셀럽 착용을 다시 놓은 상품. day는 셀럽이 입고 나온 날(시즌 첫날 0부터) */
  replays?: { sku_id: string; name: string; of: string; day?: number }[];
  /** 지난 시즌만: 그때 한 운영으로 흘러간 시즌의 손익(원) */
  outcome?: Record<string, number>;
  /** 지난 시즌만: 그때 한 운영으로 흘러간 시즌을 공장마다 묶은 기록. 공장마다 더하면 outcome의 ending_inventory_units·writedown과 같다 */
  factories?: PastFactory[];
  /** 지난 시즌만: 그 시즌의 날 수(시즌 첫날 0일째부터 season_days − 1일째까지) */
  season_days?: number;
  /** 지난 시즌만: 팀의 운영 수칙이 그 시즌 첫날의 숫자로 고른 값 */
  rule_picks?: Record<string, unknown>;
}

/** 지난 시즌 state의 factories 한 줄: 공장 하나가 맡은 상품의 그 시즌 기록 */
export interface PastFactory {
  /** 공장 이름 */
  name: string;
  /** 공장이 있는 나라(KR · CN · VN) */
  origin: string;
  /** 그 시즌 상품들의 공장 일수 범위 */
  lead_days: { min: number; max: number };
  /** 이 공장이 맡은 상품 */
  sku_ids: string[];
  /** 시즌 중에 결정한 정기 리오더(장) */
  reorder_units: number;
  /** 그 가운데 시즌 마지막 날까지 창고에 들어온 것(장) */
  reorder_in_units: number;
  /** 정기 리오더가 처음 창고에 들어온 날(시즌 첫날 0부터). 들어온 것이 없으면 null */
  reorder_first_in_day: number | null;
  /** 시즌 끝 남은 재고(장). 검품 대기와 시즌 안에 들어오지 못한 발주를 함께 센다 */
  ending_inventory_units: number;
  /** 그 남은 재고의 재고 평가손(원) */
  writedown: number;
}

/** 서류함(GET /api/years/:id/inbox) */
export interface Inbox {
  year: YearInfo;
  /** 지금 턴까지 온 서류 전부 */
  docs: Doc[];
  /** 기록 양식 */
  forms: RecordForm[];
  /** 지난 시즌만: 그때 담당자가 손으로 넣은 기록(지금 턴까지 온 서류의 것) */
  staff_records?: FiledRecord[];
}

/** handle이 턴 하나에 받는 것 */
export interface HandleInput {
  /** 지금 턴 */
  round: Round;
  /** GET /api/years/:id/state */
  state: YearState;
  /** GET /api/years/:id/skus. 그 턴의 날 시작 시점의 상품별 상태 */
  skus: SkuView[];
  /** GET /api/skus. 이번 시즌 첫날의 상품별 상태(같은 칸). 그 시즌이 평소와 어떻게 다른지 견줄 때 쓴다 */
  base: SkuView[];
  /** { 표 이름: 행 배열 }. 스타터의 TABLES에 적은 표만 온다. 그 턴의 날 앞날까지 */
  tables: Record<string, Record<string, unknown>[]>;
  /** GET /api/years/:id/inbox */
  inbox: Inbox;
  /** inbox.docs 가운데 이 턴에 새로 온 서류(round가 지금 턴인 것) */
  fresh: Doc[];
  /** 앞 턴의 handle이 돌려준 memory. 1턴에는 null */
  memory: unknown;
  /** GET /api/definitions(시작할 때 한 번 읽은 것). 정책과 상품별 조치의 key·형식·범위·선택지. 범위 밖 값을 돌려주면 그 턴은 판단 실패다 */
  defs: Definitions;
}

/** 정책이나 상품별 조치 하나의 정의(GET /api/definitions). 예: { key: "<이름>", kind: "number", min: 0, max: 2, step: 0.1, nullable: true } */
export interface Definition {
  /** 이름. 정책은 levers의 key, 상품별 조치는 actions의 type에 적는다 */
  key: string;
  /** 화면의 이름 */
  label: string;
  /** 값의 형식. number, bool, enum(선택지), none(값이 없는 조치) 등 */
  kind: string;
  unit?: string;
  /** 범위가 없으면 null */
  min?: number | null;
  max?: number | null;
  /** 값의 단위 간격(min에서 센다). 없으면 null */
  step?: number | null;
  /** 선택지(kind가 enum일 때). 아니면 null */
  options?: { value: string | number | boolean; label?: string }[] | null;
  /** 값 없이(null) 보내 회사 정책대로 되돌릴 수 있나 */
  nullable?: boolean;
  help?: string;
}

/** GET /api/definitions */
export interface Definitions {
  levers?: Definition[];
  actions: Definition[];
  /** 상품 목록 */
  skus?: { sku_id: string; name: string; category: string }[];
  /** 특별 과제가 공개된 뒤에만 채워진다. 그 전에는 null */
  stage?: Record<string, unknown> | null;
  [k: string]: unknown;
}

/**
 * 서류 넘기기 한 건. 예: { doc_id: "D012", owner: "<직원 key>", records: [{ type: "<기록 종류>", "<아는 칸>": <값> }] }
 * 맞는 담당이 그 턴에 받을 수 있는 만큼(담당자 한 사람이 한 턴에 넘겨받은 차례대로 받는 건수에 한도가 있다. 수는 api-guide.md 10장 「넘기기」) 메모의 칸은 메모대로, 나머지 칸은 담당자가 읽은 대로(담당자가 비웠을 자리면 메모의 칸만) 넣고 그 기록은 이 팀의 기록으로 센다.
 * 담당이 아니거나 한도를 넘었거나 메모가 없으면 담당자가 평소대로 넣는다(넘기지 않은 것과 같다). 맞는 담당이었는지는 결과 공개 뒤 운영 로그에서 본다
 */
export interface Handoff {
  /** 넘길 서류(Doc.id). 그 서류가 온 턴 안에서만 */
  doc_id: string;
  /** 넘겨받을 직원의 key(GET /api/chat/people). null이면 그 서류의 넘기기를 거둔다 */
  owner: string | null;
  /** 메모: 그 서류에서 아는 칸만 적은 기록 조각(서류마다 10조각까지). type과 그 양식(inbox.forms)의 칸 일부. 식별 칸만 있고 값 칸이 없는 조각은 메모가 아니다 */
  records?: ({ type: string } & Record<string, string | number>)[];
  /** 담당자에게 남기는 글(300자까지). 점수에 쓰지 않는다 */
  note?: string;
}

/** 상품별 조치 한 건. 예: { type: "<상품별 조치 이름>", sku_id: "<품번>", value: <값> } */
export interface ActionInput {
  /** 상품별 조치 이름(GET /api/definitions의 actions의 key, 그 시즌에 넣을 수 있는 것은 state.actions) */
  type: string;
  /** 품번 */
  sku_id: string;
  /** 값. 형식과 범위는 GET /api/definitions */
  value?: LeverValue;
  /** 그 조치의 변경 사유(선택, 300자까지). 예선 점수에는 쓰지 않는다. 운영 로그의 닥친 일 줄에 남아, 결선에서 결과 전에 남긴 근거로 심사와 배역이 읽는다 */
  reason?: string;
}

/** handle이 돌려주는 것. records, levers, actions는 늘 다 적는다(넣을 것이 없으면 [] 또는 {}) */
export interface HandleOutput {
  /** 서류를 읽어 회사 시스템에 넣을 기록 */
  records: FiledRecord[];
  /** { 정책 key: 값 }. state.levers에 있는 정책만. 값이 null이면 이 턴에 넣은 값을 놓는다 */
  levers: Record<string, LeverValue>;
  /** 상품별 조치. state.actions에 있는 것만 */
  actions: ActionInput[];
  /** 선택. 담당자에게 넘길 서류(이 턴에 온 서류만). 빼면 넘기지 않는다 */
  handoffs?: Handoff[];
  /** 다음 턴의 handle에 넘길 것(JSON으로 적을 수 있는 값). 빼면 받은 memory가 그대로 넘어간다 */
  memory?: unknown;
}

/** handle 함수. 비동기여도 된다. node agent.mjs로 돌리면 handle은 워커 스레드에서 실행되고, 시간 한도를 넘기면 스레드째 끝난다(signal은 끊기지 않는다).
 *  run을 다른 프로그램에서 불러 handle을 같은 스레드에서 부르면 둘째 인자의 signal이 시간 한도에 끊긴다(모델 호출에 넘겨 둔다).
 *  deadline은 dry·past·go가 주는 이 handle의 마감 절대 시각(Date.now()와 같은 밀리초)이며 남은 기간이 아니다. 직접 handle을 부를 때는 생략할 수 있다. */
export type Handle = (input: HandleInput, opt?: { signal: AbortSignal; deadline?: number }) => HandleOutput | Promise<HandleOutput>;

/** 오류 응답의 본문. 턴이 어긋난 쓰기(409)에는 서버의 round와 generation이 같이 온다 */
export interface ApiError {
  /** 사람이 읽는 설명 */
  error: string;
  /** 오류 코드(예: "ROUND_MISMATCH"). 프로그램은 이것으로 가른다. 목록은 openapi.json의 ErrorCode */
  code: string;
  round?: Round;
  generation?: number;
}
