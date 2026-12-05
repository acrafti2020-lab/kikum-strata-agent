import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Codex } from "@openai/codex-sdk";

// This request is identical for every team, SKU and season. Mapping real stock,
// sales and pending inspections to the hypothetical cases happens locally.
const cases = ["empty_full", "empty_partial", "thin_full", "thin_partial"];
const prompt = [
  "Act as a retail operations planner allocating a single quality-inspection priority slot.",
  "Rank only the hypothetical cases for which expediting a pending inspection is justified.",
  "empty = no saleable units; thin = at most one day of observed demand available.",
  "full = pending inspections cover at least a full day of demand; partial = less than one day.",
  "The products are launched and not recalled. A priority slot moves a whole product's inspections ahead of others.",
  "Prefer material availability gains, minimize disruption, and omit cases you would defer. Use [] to abstain.",
  "Use only the listed case IDs, once each, strongest first: " + cases.join(", ") + ".",
  "Use no tools. Respond only to the supplied synthetic cases using the JSON schema.",
].join("\n");
const schema = {
  type: "object", additionalProperties: false, required: ["ranking"],
  properties: { ranking: { type: "array", items: { type: "string", enum: cases } } },
};

function clientEnvironment() {
  const allowed = new Set(["PATH","PATHEXT","SYSTEMROOT","WINDIR","HOME","USERPROFILE","APPDATA",
    "LOCALAPPDATA","PROGRAMDATA","TEMP","TMP","TMPDIR","CODEX_HOME"]);
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toUpperCase())));
}

async function rankCases({ deadline, signal }) {
  const budget = Math.min(25_000, (deadline ?? Date.now() + 28_000) - Date.now() - 2_500);
  if (budget < 1500 || signal?.aborted) return [];
  const ctl = new AbortController();
  const cancel = () => ctl.abort();
  const timeout = setTimeout(cancel, budget);
  signal?.addEventListener("abort", cancel, { once: true });
  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(), "strata-inspection-"));
    const codex = new Codex({
      env: clientEnvironment(),
      config: { features: { plugins: false, shell_tool: false, unified_exec: false }, project_doc_max_bytes: 0 },
      configOverrides: ["mcp_servers={}"],
    });
    const thread = codex.startThread({
      workingDirectory: dir, skipGitRepoCheck: true, sandboxMode: "read-only", approvalPolicy: "never",
      networkAccessEnabled: false, webSearchMode: "disabled", modelReasoningEffort: "low",
    });
    const reply = await thread.run(prompt, { outputSchema: schema, signal: ctl.signal });
    if (reply.items.some((item) => !["agent_message","reasoning"].includes(item.type))) return [];
    const { ranking } = JSON.parse(reply.finalResponse);
    if (!Array.isArray(ranking) || ranking.some((id) => !cases.includes(id)) || new Set(ranking).size !== ranking.length) return [];
    return ranking;
  } catch {
    console.error(ctl.signal.aborted ? "검품 우선 판단 시간 종료" : "Codex SDK 판단을 받지 못해 신규 검품 우선 조치를 보류했습니다.");
    return [];
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
    if (dir) await rmdir(dir).catch(() => {});
  }
}

function candidate(s) {
  if (!s || typeof s.sku_id !== "string" || !s.sku_id || s.launched !== true || s.recalled !== false) return;
  if (![s.on_hand, s.sold_7d, s.in_inspection, s.stockout_days_7d].every((n) => Number.isSafeInteger(n) && n >= 0)) return;
  if (s.stockout_days_7d >= 7 || s.sold_7d === 0 || s.in_inspection === 0) return;
  const daily = s.sold_7d / (7 - s.stockout_days_7d);
  if (s.on_hand > daily) return;
  const id = (s.on_hand === 0 ? "empty" : "thin") + (s.in_inspection >= daily ? "_full" : "_partial");
  return { sku: s, id, units: Math.min(s.in_inspection, daily) };
}

export async function inspectionDecision({ skus, state, defs, memory }, options = {}, choose = rankCases) {
  const previous = typeof memory?.prioritySku === "string" ? memory.prioritySku : null;
  const idle = { actions: [], prioritySku: previous };
  const def = defs?.actions?.find((d) => d.key === "inspect_first");
  if (!state?.open || !state.actions?.includes("inspect_first") || def?.kind !== "bool" || def.open === false) return idle;
  const active = (skus ?? []).filter((s) => s.overrides?.inspect_first === true);
  const ours = active.find((s) => s.sku_id === previous);
  if (ours && !candidate(ours)) {
    const known = [ours.in_inspection, ours.on_hand, ours.sold_7d, ours.stockout_days_7d].every((n) => Number.isSafeInteger(n) && n >= 0);
    if (!known && ours.recalled !== true) return idle;
    return { actions: [{ type: "inspect_first", sku_id: previous, value: false, reason: "팀이 지정한 상품의 검품 우선 조건이 해소되어 기본 순서로 복귀" }], prioritySku: null };
  }
  // A priority already set by the team or by another operator occupies the slot.
  if (active.length) return { actions: [], prioritySku: ours?.sku_id ?? null };
  const eligible = (skus ?? []).filter((s) => s.overrides?.inspect_first === false).map(candidate).filter(Boolean);
  if (!eligible.length) return { actions: [], prioritySku: null };
  const ranking = await choose(options);
  const ordered = eligible.filter((c) => ranking.includes(c.id)).sort((a,b) =>
    ranking.indexOf(a.id) - ranking.indexOf(b.id) || b.units - a.units || a.sku.sku_id.localeCompare(b.sku.sku_id));
  if (!ordered.length) return { actions: [], prioritySku: null };
  const s = ordered[0].sku;
  return {
    actions: [{ type: "inspect_first", sku_id: s.sku_id, value: true,
      reason: `최근 7일 판매 ${s.sold_7d}장, 품절 ${s.stockout_days_7d}일, 창고 ${s.on_hand}장, 검품 대기 ${s.in_inspection}장. Codex 검품 우선순위 적용` }],
    prioritySku: s.sku_id,
  };
}
