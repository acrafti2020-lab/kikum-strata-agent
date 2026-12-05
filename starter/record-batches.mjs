// 선택해서 쓰는 독립 기록 도우미(Node 18+). 서류의 뜻·맞는 값은 참가자가 구현한다.
// API 호출·정책·상품별 조치·넘기기·자동 재시도는 하지 않는다.
// 사용하면 agent.mjs의 SOURCES에 "record-batches.mjs"도 더한다.

const finite = (value, name, min = 0) => {
  if (!Number.isFinite(value) || value < min) throw new TypeError(`${name}는 ${min} 이상의 유한한 숫자입니다`);
  return value;
};
const copy = (value) => structuredClone(value);

// 취소를 무시한 Promise도 결과를 나중에 받아들이지 않는다. 동기 계산을 강제로 끊지는 못한다.
// 그 제한은 agent.mjs의 바깥 Worker가 맡는다. read는 모델 호출에도 signal을 전달해야 한다.
async function readWithin(read, docs, { signal, end }) {
  const ctl = new AbortController();
  let timer, stop, settled = false;
  return new Promise((resolve) => {
    const finish = (out) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      resolve(out);
      // 성공 뒤에도 참가자가 남긴 요청·이벤트를 정리할 수 있게 알린다.
      ctl.abort();
    };
    stop = () => finish({ status: "aborted" });
    if (signal?.aborted) return stop();
    signal?.addEventListener("abort", stop, { once: true });
    const remainingMs = () => Math.max(0, end - Date.now());
    if (!remainingMs()) return finish({ status: "timeout" });
    timer = setTimeout(() => finish({ status: "timeout" }), Math.min(remainingMs(), 2_147_483_647));
    Promise.resolve().then(() => {
      if (settled) return;
      return read(docs, { signal: ctl.signal, deadline: end, remainingMs });
    }).then((records) => {
      if (settled) return;
      if (signal?.aborted) return stop();
      // 동기 처리가 타이머를 막았거나 마감과 같은 순간에 끝나도 받지 않는다.
      if (!remainingMs()) return finish({ status: "timeout" });
      try { finish({ status: "read", records: copy(records) }); }
      catch { finish({ status: "invalid_output" }); }
    }, () => finish({ status: "failed" }));
  });
}

/**
 * collectIndependentRecords({ documents, read, validate, deadline?, budgetMs?, reserveMs?, batchMs?, batchSize?, signal? })
 * - documents: 이 턴에 새로 온 서류(fresh). id가 서로 달라야 한다.
 * - read(서류 묶음, { signal, deadline, remainingMs }): 독립 기록 배열을 돌려주는 참가자 함수.
 *   조회/판단만 한다. 쓰기는 여기서 하지 않고 기존 handle의 반환 뒤에 맡긴다.
 * - validate(기록): 기존 planProblem/planFits로 검사해 null(형식 맞음) 또는 오류 설명을 동기로 반환.
 *   반드시 지정한다. 의미·수량의 정답을 검사하지는 않는다.
 * - deadline: handle의 둘째 인자로 받은 절대 시각(Date.now()와 같은 밀리초).
 * - budgetMs: 호출 시점부터 쓸 기간(밀리초). 둘 다 있으면 먼저 오는 끝을 쓴다. 하나는 필수.
 * - reserveMs: handle 반환·전체 검사 등에 남길 기간(기본 1000ms). API 전송 여유와 별개다.
 * - batchMs: 묶음 하나를 기다릴 최대 기간(기본 5000ms). 전체 마감보다 길어지지 않는다.
 * - batchSize: 묶음의 서류 수(기본 1). 묶음 안에서도 기록은 서로 독립적이어야 한다.
 *
 * 반환: { records, diagnostics, stop, complete }.
 * stop은 null / budget / timeout / aborted. complete는 모든 서류가 형식 검사까지 끝났다는 뜻이며 정답이란 뜻이 아니다.
 * 실패·형식 오류는 진단하고 다음 묶음을 읽는다. timeout/취소는 새 묶음도 시작하지 않는다.
 * diagnostics에는 상태·서류 번호·묶음 내 기록 순번(0부터)만 담고, 모델 오류 본문은 담지 않는다.
 * 정책/조치/넘기기를 섞은 객체는 받지 않는다. 의존하는 판단은 참가자가 별도로 보류/재판단한다.
 * 호출마다 새로 축적한다. 앞 호출의 결과를 자동 합치거나 재시도하지 않는다.
 */
export async function collectIndependentRecords({ documents, read, validate, deadline, budgetMs, reserveMs = 1000, batchMs = 5000, batchSize = 1, signal } = {}) {
  if (!Array.isArray(documents) || documents.some((d) => !d || typeof d.id !== "string" || !d.id)) throw new TypeError("documents에는 id가 있는 서류 배열을 줍니다");
  if (new Set(documents.map((d) => d.id)).size !== documents.length) throw new TypeError("서류 id가 겹칩니다");
  if (typeof read !== "function" || typeof validate !== "function") throw new TypeError("read와 validate 함수를 모두 지정합니다");
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new TypeError("batchSize는 1 이상의 정수입니다");
  finite(reserveMs, "reserveMs");
  finite(batchMs, "batchMs", 1);
  if (deadline === undefined && budgetMs === undefined) throw new TypeError("deadline(절대 시각) 또는 budgetMs(기간)를 지정합니다");
  const start = Date.now();
  const end = Math.min(deadline === undefined ? Infinity : finite(deadline, "deadline"), budgetMs === undefined ? Infinity : start + finite(budgetMs, "budgetMs")) - reserveMs;
  const source = copy(documents);
  const records = [], diagnostics = [];
  let stop = null, visited = 0;
  for (let i = 0; i < source.length; i += batchSize) {
    if (signal?.aborted || Date.now() >= end) {
      stop = signal?.aborted ? "aborted" : "budget";
      break;
    }
    const batch = source.slice(i, i + batchSize);
    const ids = batch.map((d) => d.id);
    const allowed = new Set(ids);
    const batchEnd = Math.min(end, Date.now() + batchMs);
    const result = await readWithin(read, copy(batch), { signal, end: batchEnd });
    visited = i + batch.length;
    if (result.status !== "read") {
      diagnostics.push({ doc_ids: ids, status: result.status });
      if (result.status === "timeout" || result.status === "aborted") { stop = result.status; break; }
      continue;
    }
    if (!Array.isArray(result.records)) {
      diagnostics.push({ doc_ids: ids, status: "invalid_output" });
      continue;
    }
    // 기록 검사도 같은 예산을 쓴다. 검사 중에 마감을 넘긴 값은 받지 않는다.
    for (const [index, record] of result.records.entries()) {
      if (signal?.aborted || Date.now() >= end) { stop = signal?.aborted ? "aborted" : "budget"; break; }
      let status = "accepted";
      try {
        if (!record || typeof record !== "object" || Array.isArray(record) || !allowed.has(record.doc_id)) status = "wrong_document";
        else {
          const verdict = validate(copy(record));
          // 검사는 동기 함수다. 잘못 넘긴 비동기 검사도 뒤늦게 기록을 승인하지 않는다.
          if (verdict && typeof verdict.then === "function") Promise.resolve(verdict).catch(() => {});
          if (verdict !== null) status = "invalid_record";
        }
      } catch { status = "invalid_record"; }
      if (signal?.aborted || Date.now() >= end) { stop = signal?.aborted ? "aborted" : "budget"; break; }
      // readWithin에서 이미 복사했고 검사 함수에는 별도 복사본을 줬으므로 이 값은 참가자 함수와 공유하지 않는다.
      diagnostics.push({ doc_ids: ids, record_index: index, status });
      if (status === "accepted") records.push(record);
    }
    if (stop) {
      diagnostics.push({ doc_ids: ids, status: stop });
      break;
    }
    if (!result.records.length) diagnostics.push({ doc_ids: ids, status: "empty" });
  }
  if (visited < source.length) diagnostics.push({ doc_ids: source.slice(visited).map((d) => d.id), status: "not_started" });
  // 외부 취소는 앞서 모은 값도 제출하지 않는 신호다. 호출자는 다음 상태를 읽고 새로 시작한다.
  if (stop === "aborted") {
    records.length = 0;
    // 형식 검사를 통과했더라도 반환하지 않은 기록을 accepted로 남기지 않는다.
    for (const item of diagnostics) if (item.status === "accepted") item.status = "discarded_aborted";
  }
  return { records, diagnostics, stop, complete: !stop && diagnostics.every((d) => d.status === "accepted" || d.status === "empty") };
}
