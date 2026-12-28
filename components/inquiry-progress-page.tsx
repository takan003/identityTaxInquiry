"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import RevealListCard from "@/components/RevealListCard";
import Toast, { type ToastMessage } from "@/components/Toast";
import { useDataSaver } from "@/lib/data-saver";
import {
  CONFIRMATION_STATUS_LABELS,
  IDENTITY_WINDOW_LABELS,
  INQUIRY_BATCH_STATUS_LABELS,
  TAX_INQUIRY_STATUS_LABELS,
  filledTaxIds,
  formatDateTime,
  summarizeSelections,
  windowStateOf,
  type IdentityTaxInquiryBatch,
  type InquiryRow,
  type InquiryStats,
  type InquiryTargetConfig,
  type InquiryTargetOptions,
} from "../types/identity-tax-inquiry";

const PAGE_SIZE = 20;

const EMPTY_STATS: InquiryStats = {
  total: 0,
  confirmed: 0,
  draft: 0,
  missing: 0,
  taxPending: 0,
  taxDone: 0,
  taxExempt: 0,
};

interface ProgressResponse {
  success?: boolean;
  message?: string;
  batch?: IdentityTaxInquiryBatch;
  period?: string;
  scope?: string;
  rows?: InquiryRow[];
  stats?: InquiryStats;
  permissions?: string[];
}

interface CountResponse {
  success?: boolean;
  message?: string;
  batch?: IdentityTaxInquiryBatch;
  period?: string;
  scope?: string;
  count?: number;
  permissions?: string[];
}

function targetsSummary(targets: InquiryTargetConfig | undefined): string {
  if (!targets || targets.allSchool !== false) return "全校";
  const parts: string[] = [];
  if (targets.grades.length > 0) parts.push(`年級 ${targets.grades.join("、")}`);
  if (targets.classes.length > 0) parts.push(`班級 ${targets.classes.join("、")}`);
  if (targets.students.length > 0) parts.push(`個別學生 ${targets.students.length} 人`);
  return parts.length > 0 ? parts.join("、") : "全校";
}

function scopeLabel(scope: string, options: InquiryTargetOptions | null): string {
  if (scope === "all") return "全校";
  if (scope.startsWith("grade:")) {
    const value = scope.slice("grade:".length);
    return options?.grades.find((item) => item.value === value)?.label ?? `年級 ${value}`;
  }
  if (scope.startsWith("class:")) {
    const value = scope.slice("class:".length);
    const item = options?.classes.find((option) => option.code === value);
    return item ? (item.name === item.code ? item.code : `${item.name}（${item.code}）`) : value;
  }
  return scope;
}

export default function InquiryProgressPage({
  apiBase = "/api/admin/identity-tax-inquiry",
  backHref = "/admin/identity-tax-inquiry",
  backLabel = "返回查調列表",
}: {
  apiBase?: string;
  backHref?: string;
  backLabel?: string;
} = {}) {
  const searchParams = useSearchParams();
  const batchId = searchParams.get("batch")?.trim() ?? "";
  const { ready: saverReady, saverOn } = useDataSaver();

  const [options, setOptions] = useState<InquiryTargetOptions | null>(null);
  const [optionsError, setOptionsError] = useState("");
  const [scope, setScope] = useState("all");
  const [batch, setBatch] = useState<IdentityTaxInquiryBatch | null>(null);
  const [period, setPeriod] = useState("");
  const [count, setCount] = useState<number | null>(null);
  const [countLoading, setCountLoading] = useState(false);
  const [countError, setCountError] = useState("");
  /** 目前登入者實際具備的管理子權限（由 API 依身分回傳；管理員為全部） */
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const [countNonce, setCountNonce] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [loadNonce, setLoadNonce] = useState(0);
  const [progress, setProgress] = useState<{
    scope: string;
    rows: InquiryRow[];
    stats: InquiryStats;
  } | null>(null);
  const [page, setPage] = useState(1);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [clearTarget, setClearTarget] = useState<InquiryRow | null>(null);
  const [clearing, setClearing] = useState(false);

  /** 年級／班級清單（只讀學校設定，不讀學生名冊） */
  useEffect(() => {
    let cancelled = false;
    fetch(`${apiBase}?mode=target-options`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(data.message || "讀取年級／班級清單失敗");
        }
        if (!cancelled) setOptions(data.options as InquiryTargetOptions);
      })
      .catch((error) => {
        if (!cancelled) {
          setOptionsError(error instanceof Error ? error.message : "讀取年級／班級清單失敗");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [apiBase]);

  /** 省流摘要：以 count 聚合取得所選範圍的學生總數，不讀名冊文件 */
  useEffect(() => {
    if (!batchId) {
      setCountError("缺少查調條目編號");
      return;
    }
    let cancelled = false;
    setCount(null);
    setCountError("");
    setCountLoading(true);
    const query = new URLSearchParams({
      mode: "progress-count",
      batch: batchId,
      scope,
    });
    fetch(`${apiBase}?${query.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as CountResponse | null;
        if (!response.ok || !data?.success || typeof data.count !== "number") {
          throw new Error(data?.message || "讀取人數統計失敗");
        }
        if (cancelled) return;
        setBatch(data.batch ?? null);
        setPeriod(data.period ?? "");
        setCount(data.count);
        if (Array.isArray(data.permissions)) setPermissions(data.permissions);
      })
      .catch((error) => {
        if (!cancelled) {
          setCountError(error instanceof Error ? error.message : "讀取人數統計失敗");
        }
      })
      .finally(() => {
        if (!cancelled) setCountLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBase, batchId, scope, countNonce]);

  /** 完整名冊：省流模式預設不載入，按下顯示列表後才讀取 */
  useEffect(() => {
    if (!batchId || !saverReady) return;
    if (saverOn && !revealed) return;
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    const query = new URLSearchParams({ mode: "progress", batch: batchId, scope });
    fetch(`${apiBase}?${query.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => null)) as ProgressResponse | null;
        if (!response.ok || !data?.success || !Array.isArray(data.rows)) {
          throw new Error(data?.message || "讀取查調進度名冊失敗");
        }
        if (cancelled) return;
        setBatch(data.batch ?? null);
        setPeriod(data.period ?? "");
        setProgress({
          scope: data.scope ?? scope,
          rows: data.rows,
          stats: data.stats ?? EMPTY_STATS,
        });
        setPage(1);
        if (Array.isArray(data.permissions)) setPermissions(data.permissions);
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : "讀取查調進度名冊失敗");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBase, batchId, scope, saverReady, saverOn, revealed, loadNonce]);

  const gating = saverReady && saverOn && !revealed;

  const currentProgress = progress && progress.scope === scope ? progress : null;
  const rows = currentProgress?.rows ?? [];
  const stats = currentProgress?.stats ?? EMPTY_STATS;

  const pageCount = useMemo(() => Math.max(1, Math.ceil(rows.length / PAGE_SIZE)), [rows.length]);
  const pageRows = useMemo(
    () => rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [page, rows]
  );

  const canExport = permissions?.includes("export") ?? false;
  const canConfigure = permissions?.includes("configure") ?? false;

  const csvHref = batchId
    ? `${apiBase}?${new URLSearchParams({
        format: "csv",
        batch: batchId,
        scope,
      }).toString()}`
    : "#";

  const changeScope = (next: string) => {
    setScope(next);
    setProgress(null);
    setPage(1);
  };

  const clearStudentRecord = async () => {
    if (!clearTarget || clearing) return;
    setClearing(true);
    try {
      const response = await fetch(apiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record:clear",
          batchId,
          studentUid: clearTarget.studentUid,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        setToast({ kind: "error", text: data?.message || "清空學生紀錄失敗" });
        return;
      }
      setClearTarget(null);
      setProgress(null);
      setPage(1);
      setCountNonce((value) => value + 1);
      setLoadNonce((value) => value + 1);
      setToast({ kind: "success", text: data.message || "已清空學生紀錄" });
    } catch {
      setToast({ kind: "error", text: "清空學生紀錄失敗" });
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="content-width mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href={backHref} className="btn-theme rounded px-3 py-1.5 text-sm">
          {backLabel}
        </a>
        <span className="text-t3 text-xs">{period ? `${period} 學期` : ""}</span>
      </div>

      {!batchId ? (
        <section className="border-themed bg-card rounded-lg border p-4">
          <p className="text-danger text-sm" role="alert">
            缺少查調條目編號，請從查調列表進入。
          </p>
        </section>
      ) : (
        <>
          <section className="border-themed bg-card space-y-3 rounded-lg border p-4">
            {batch ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-t1 text-base font-bold break-words">{batch.name}</h2>
                      <span
                        className={`rounded px-2 py-0.5 text-xs ${
                          batch.status === "archived" ? "text-t3" : "text-success"
                        }`}
                      >
                        {INQUIRY_BATCH_STATUS_LABELS[batch.status]}
                      </span>
                    </div>
                    <p className="text-t3 mt-1 text-xs">
                      {batch.period ? `${batch.period} 學期 · ` : ""}
                      查調對象：{targetsSummary(batch.inquiryTargets)}
                    </p>
                    <p className="text-t3 mt-1 text-xs">
                      開放 {formatDateTime(batch.openAt)} · 截止 {formatDateTime(batch.closeAt)} ·{" "}
                      {IDENTITY_WINDOW_LABELS[windowStateOf(batch)]}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-sm">
                    <span className="text-t2 mb-1 block text-xs">檢視範圍</span>
                    <select
                      className="input-theme rounded px-3 py-2 text-sm"
                      value={scope}
                      onChange={(event) => changeScope(event.target.value)}
                      aria-label="選擇查調進度檢視範圍"
                    >
                      <option value="all">全校</option>
                      {options && options.grades.length > 0 && (
                        <optgroup label="年級">
                          {options.grades.map((grade) => (
                            <option key={`grade:${grade.value}`} value={`grade:${grade.value}`}>
                              {grade.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {options && options.classes.length > 0 && (
                        <optgroup label="班級">
                          {options.classes.map((item) => (
                            <option key={`class:${item.code}`} value={`class:${item.code}`}>
                              {item.name === item.code ? item.code : `${item.name}（${item.code}）`}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                  <span className="text-t3 text-xs">
                    {scopeLabel(scope, options)}
                    {count !== null ? `：共 ${count} 位學生` : ""}
                  </span>
                </div>
                {optionsError && <p className="text-danger text-xs">{optionsError}</p>}
              </>
            ) : countError ? (
              <p className="text-danger text-sm" role="alert">
                {countError}
              </p>
            ) : (
              <p className="text-t3 text-sm" role="status">
                載入查調條目中…
              </p>
            )}
          </section>

          {batch && (
            <>
              {!gating && currentProgress && (
                <section className="border-themed bg-card rounded-lg border p-4">
                  <h2 className="text-t1 mb-3 text-base font-bold">確認進度</h2>
                  <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    {[
                      ["應確認", stats.total],
                      ["已確認", stats.confirmed],
                      ["草稿", stats.draft],
                      ["未填寫", stats.missing],
                      ["待查調", stats.taxPending],
                      ["已查調", stats.taxDone],
                      ["免查調", stats.taxExempt],
                    ].map(([label, value]) => (
                      <div
                        key={String(label)}
                        className="border-themed bg-surface rounded-md border px-3 py-2"
                      >
                        <p className="text-t3 text-xs">{label}</p>
                        <p className="text-t1 text-lg font-semibold">{value}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="border-themed bg-card rounded-lg border p-4">
                <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="text-t1 text-base font-bold">確認名冊</h2>
                    <p className="text-t3 mt-1 text-xs">{scopeLabel(scope, options)}</p>
                  </div>
                  {!gating && currentProgress && canExport && (
                    <a className="btn-primary rounded px-3 py-2 text-sm" href={csvHref}>
                      匯出查調名冊
                    </a>
                  )}
                </div>

                {countError ? (
                  <div className="space-y-3">
                    <p className="text-danger text-sm" role="alert">
                      {countError}
                    </p>
                    <button
                      type="button"
                      className="btn-theme rounded px-4 py-2 text-sm"
                      onClick={() => setCountNonce((value) => value + 1)}
                    >
                      重試
                    </button>
                  </div>
                ) : !saverReady || (count === null && countLoading) ? (
                  <p className="text-t3 text-sm" role="status">
                    讀取人數統計中…
                  </p>
                ) : gating ? (
                  <RevealListCard
                    label="查調進度明細"
                    onReveal={() => setRevealed(true)}
                    summary={
                      count !== null
                        ? `目前範圍內共 ${count} 位學生`
                        : "目前人數統計讀取失敗"
                    }
                  />
                ) : loading ? (
                  <p className="text-t3 text-sm" role="status">
                    讀取查調進度名冊中…
                  </p>
                ) : loadError ? (
                  <div className="space-y-3">
                    <p className="text-danger text-sm" role="alert">
                      {loadError}
                    </p>
                    <button
                      type="button"
                      className="btn-theme rounded px-4 py-2 text-sm"
                      onClick={() => setLoadNonce((value) => value + 1)}
                    >
                      重新載入
                    </button>
                  </div>
                ) : !currentProgress ? (
                  <p className="text-t3 text-sm">尚未載入名冊。</p>
                ) : rows.length === 0 ? (
                  <p className="text-t3 text-sm">此範圍內目前沒有學生名冊資料。</p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="border-themed w-full min-w-[820px] border-collapse text-sm">
                        <thead>
                          <tr className="bg-surface text-t2">
                            <th className="border border-themed px-2 py-2 text-left">班級</th>
                            <th className="border border-themed px-2 py-2 text-left">座號</th>
                            <th className="border border-themed px-2 py-2 text-left">姓名</th>
                            <th className="border border-themed px-2 py-2 text-left">註冊身分</th>
                            <th className="border border-themed px-2 py-2 text-left">確認</th>
                            <th className="border border-themed px-2 py-2 text-left">財稅查調</th>
                            <th className="border border-themed px-2 py-2 text-left">更新</th>
                            <th className="border border-themed px-2 py-2 text-left">操作</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pageRows.map((row) => (
                            <tr key={row.studentUid}>
                              <td className="border border-themed px-2 py-2">
                                {row.className || row.classCode}
                              </td>
                              <td className="border border-themed px-2 py-2">
                                {row.seatNo || "—"}
                              </td>
                              <td className="border border-themed text-t1 px-2 py-2">
                                {row.studentName || "—"}
                              </td>
                              <td className="border border-themed px-2 py-2">
                                <span className="block">
                                  {summarizeSelections(row.identitySelections) ||
                                    row.identities.join("、") ||
                                    "—"}
                                </span>
                                {filledTaxIds(row).map((entry) => (
                                  <span key={entry.label} className="text-t2 block text-xs">
                                    {entry.label}：{entry.idNumber}
                                  </span>
                                ))}
                              </td>
                              <td className="border border-themed px-2 py-2">
                                {row.status === "missing"
                                  ? "未填寫"
                                  : CONFIRMATION_STATUS_LABELS[row.status]}
                              </td>
                              <td className="border border-themed px-2 py-2">
                                {TAX_INQUIRY_STATUS_LABELS[row.taxInquiry.status]}
                              </td>
                              <td className="border border-themed px-2 py-2 text-xs">
                                {formatDateTime(row.updatedAt || null)}
                              </td>
                              <td className="border border-themed px-2 py-2">
                                {row.status !== "missing" && canConfigure ? (
                                  <button
                                    type="button"
                                    className="btn-danger rounded px-2 py-1 text-xs disabled:opacity-50"
                                    disabled={clearing}
                                    onClick={() => setClearTarget(row)}
                                  >
                                    清空紀錄
                                  </button>
                                ) : (
                                  <span className="text-t3">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="text-t3">
                        共 {rows.length} 筆，第 {page} / {pageCount} 頁
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="btn-theme rounded px-3 py-1 text-xs disabled:opacity-50"
                          disabled={page <= 1}
                          onClick={() => setPage((value) => Math.max(1, value - 1))}
                        >
                          上一頁
                        </button>
                        <button
                          type="button"
                          className="btn-theme rounded px-3 py-1 text-xs disabled:opacity-50"
                          disabled={page >= pageCount}
                          onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                        >
                          下一頁
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>
            </>
          )}
        </>
      )}
      <Toast message={toast} onClose={() => setToast(null)} />
      {clearTarget && (
        <ClearRecordDialog
          row={clearTarget}
          clearing={clearing}
          onCancel={() => {
            if (!clearing) setClearTarget(null);
          }}
          onConfirm={() => void clearStudentRecord()}
        />
      )}
    </div>
  );
}

function ClearRecordDialog({
  row,
  clearing,
  onCancel,
  onConfirm,
}: {
  row: InquiryRow;
  clearing: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const studentLabel =
    [row.className || row.classCode, row.seatNo ? `${row.seatNo} 號` : "", row.studentName]
      .filter(Boolean)
      .join(" ") || row.studentUid;

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="clear-record-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!clearing) onCancel();
      }}
      className="border-themed bg-card text-t1 max-w-md overflow-y-auto rounded-lg border p-4 shadow-lg"
      style={{ margin: "auto", width: "calc(100% - 2rem)" }}
    >
      <h2 id="clear-record-dialog-title" className="text-base font-bold">
        清空學生紀錄
      </h2>
      <p className="text-t2 mt-2 text-sm">
        確定要清空「{studentLabel}」的確認紀錄嗎？
      </p>
      <p className="text-t3 mt-1 text-xs">
        清空後學生在此查調項目的註冊身分、財稅查調資料與確認狀態都會清除，需重新填寫；其他查調項目的紀錄不受影響。此動作無法復原。
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className="btn-theme rounded px-4 py-2 text-sm disabled:opacity-50"
          onClick={onCancel}
          disabled={clearing}
        >
          取消
        </button>
        <button
          type="button"
          className="btn-danger rounded px-4 py-2 text-sm disabled:opacity-50"
          onClick={onConfirm}
          disabled={clearing}
        >
          {clearing ? "處理中…" : "清空紀錄"}
        </button>
      </div>
    </dialog>
  );
}
