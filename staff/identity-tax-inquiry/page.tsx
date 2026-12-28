"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdSense from "@/components/AdSense";
import Copyright from "@/components/Copyright";
import RevealListCard from "@/components/RevealListCard";
import Toast, { type ToastMessage } from "@/components/Toast";
import { useDataSaver } from "@/lib/data-saver";
import { logout } from "@/lib/session";
import { fetchSettings } from "@/lib/settings-client";
import { defaultSettings, type Settings } from "@/types/settings";
import { RichTextContent } from "../../components/rich-text-editor";
import IdentityTaxInquiryManagerPanel from "../../components/manager-panel";
import { stripHtmlToText } from "../../lib/rich-text";
import {
  CONFIRMATION_STATUS_LABELS,
  IDENTITY_WINDOW_LABELS,
  INQUIRY_BATCH_STATUS_LABELS,
  TAX_INQUIRY_STATUS_LABELS,
  formatDateTime,
  summarizeSelections,
  type IdentityTaxInquiryBatch,
  type IdentityWindowState,
  type InquiryRow,
  type InquiryStats,
  type StaffRoles,
  type TaxInquiryStatus,
} from "../../types/identity-tax-inquiry";

const EMPTY_STATS: InquiryStats = {
  total: 0,
  confirmed: 0,
  draft: 0,
  missing: 0,
  taxPending: 0,
  taxDone: 0,
  taxExempt: 0,
};

const TAX_STATUS_OPTIONS: Array<Exclude<TaxInquiryStatus, "none">> = ["pending", "done", "exempt"];

export default function IdentityTaxInquiryStaffPage() {
  const router = useRouter();
  const [systemSettings, setSystemSettings] = useState<Settings>(defaultSettings);
  const { ready: saverReady, saverOn } = useDataSaver();
  /** null＝省流模式尚未按下「顯示班級列表」（不載入名冊） */
  const [rows, setRows] = useState<InquiryRow[] | null>(null);
  const [stats, setStats] = useState<InquiryStats>(EMPTY_STATS);
  const [roles, setRoles] = useState<StaffRoles | null>(null);
  const [windowState, setWindowState] = useState<IdentityWindowState>("unset");
  const [period, setPeriod] = useState("");
  const [classCode, setClassCode] = useState("");
  /** 本次查調名稱（所選查調條目） */
  const [batchName, setBatchName] = useState("");
  /** 當期查調條目清單與目前選取的條目 */
  const [batches, setBatches] = useState<IdentityTaxInquiryBatch[]>([]);
  const [batch, setBatch] = useState<IdentityTaxInquiryBatch | null>(null);
  const [batchId, setBatchId] = useState("");
  const [filter, setFilter] = useState("");
  const [appliedFilter, setAppliedFilter] = useState("");
  /** 省流閘門：是否已按下「顯示班級列表」 */
  const [revealed, setRevealed] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  /** 被指派為本模組承辦人員（具管理子權限）時，只顯示上方管理卡片，不顯示一般教職員區塊 */
  const [managerAllowed, setManagerAllowed] = useState(false);
  const [managerChecked, setManagerChecked] = useState(false);
  const handleManagerAvailability = useCallback((allowed: boolean) => {
    setManagerAllowed(allowed);
    setManagerChecked(true);
  }, []);
  const [denied, setDenied] = useState("");
  const [target, setTarget] = useState<InquiryRow | null>(null);
  const [taxStatus, setTaxStatus] = useState<Exclude<TaxInquiryStatus, "none">>("done");
  const [taxNote, setTaxNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const load = useCallback(
    async (mode: "summary" | "full") => {
      if (mode === "full") setListLoading(true);
      try {
        const params = new URLSearchParams();
        if (appliedFilter) params.set("classCode", appliedFilter);
        if (batchId) params.set("batch", batchId);
        if (mode === "summary") params.set("summary", "count");
        const qs = params.toString();
        const response = await fetch(`/api/staff/identity-tax-inquiry${qs ? `?${qs}` : ""}`, {
          cache: "no-store",
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
          if (data?.roles) setRoles(data.roles as StaffRoles);
          setDenied(data.message || "讀取名冊失敗");
          setRows(mode === "full" ? [] : null);
          return;
        }
        setDenied("");
        setRows(
          mode === "full" ? (Array.isArray(data.rows) ? (data.rows as InquiryRow[]) : []) : null
        );
        setStats((data.stats as InquiryStats) ?? EMPTY_STATS);
        setRoles((data.roles as StaffRoles) ?? null);
        setWindowState((data.windowState as IdentityWindowState) ?? "unset");
        setPeriod(typeof data.period === "string" ? data.period : "");
        setClassCode(typeof data.classCode === "string" ? data.classCode : "");
        setBatchName(typeof data.batchName === "string" ? data.batchName : "");
        setBatches(Array.isArray(data.batches) ? (data.batches as IdentityTaxInquiryBatch[]) : []);
        setBatch((data.batch as IdentityTaxInquiryBatch | null) ?? null);
      } catch {
        setToast({ kind: "error", text: "讀取名冊失敗" });
      } finally {
        if (mode === "full") setListLoading(false);
        setLoading(false);
      }
    },
    [appliedFilter, batchId]
  );

  // 省流模式：先只取統計摘要與人數（不載入名冊列表），按下「顯示班級列表」才載入完整名冊
  useEffect(() => {
    if (!saverReady) return;
    void load(saverOn && !revealed ? "summary" : "full");
  }, [load, saverReady, saverOn, revealed]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await fetchSettings();
        if (!cancelled && data?.success && data.settings) {
          setSystemSettings({ ...defaultSettings, ...data.settings });
        }
      } catch {
        // 設定讀取失敗時沿用預設值顯示
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openTaxModal = (row: InquiryRow) => {
    setTarget(row);
    setTaxStatus(row.taxInquiry.status === "none" ? "pending" : row.taxInquiry.status);
    setTaxNote(row.taxInquiry.note);
  };

  const saveTax = async () => {
    if (!target || !batch || saving) return;
    setSaving(true);
    try {
      const response = await fetch("/api/staff/identity-tax-inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId: batch.id,
          studentUid: target.studentUid,
          status: taxStatus,
          note: taxNote,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setToast({ kind: "error", text: data.message || "更新失敗" });
        return;
      }
      setToast({ kind: "success", text: data.message || "已更新財稅查調狀態" });
      setTarget(null);
      await load("full");
    } catch {
      setToast({ kind: "error", text: "更新失敗" });
    } finally {
      setSaving(false);
    }
  };

  const actionButtons = (
    <>
      <button
        type="button"
        onClick={() => router.push("/staff")}
        className="btn-theme rounded-lg px-4 py-2 text-sm cursor-pointer"
      >
        返回功能首頁
      </button>
      <button
        type="button"
        onClick={() => {
          void logout();
          router.push("/");
        }}
        className="btn-theme rounded-lg px-4 py-2 text-sm cursor-pointer"
      >
        登出
      </button>
    </>
  );

  const roleSummary = [
    period ? `${period} 學期` : "",
    roles?.isTutor && classCode ? `本班 ${classCode}` : "",
    roles?.permissions.includes("taxInquiry")
      ? "具財稅查調權限"
      : roles?.permissions.includes("viewRecords")
        ? "具查看名冊權限"
        : "",
  ]
    .filter(Boolean)
    .join("・");
  /** 「更新查調」操作僅開放給具 taxInquiry 子權限的教職員；兼導師僅唯讀查看本班 */
  const canUpdateTax = Boolean(roles?.permissions.includes("taxInquiry"));
  const hasRosterPermission = Boolean(
    roles?.permissions.includes("viewRecords") || roles?.permissions.includes("taxInquiry")
  );
  /** 完成率＝已確認 ÷ 應確認 × 100%，小數點第 3 位四捨五入（顯示 2 位小數） */
  const completionRate =
    stats.total > 0 ? `${((stats.confirmed / stats.total) * 100).toFixed(2)}%` : "0.00%";
  /** 純兼導師（未具查看名冊／財稅查調權限）只需知道「應確認」「已確認」與完成率 */
  const tutorSimpleStats = Boolean(roles?.isTutor) && !hasRosterPermission;
  const statItems: Array<[string, number | string]> = tutorSimpleStats
    ? [
        ["應確認", stats.total],
        ["已確認", stats.confirmed],
        ["完成率", completionRate],
      ]
    : [
        ["應確認", stats.total],
        ["已確認", stats.confirmed],
        ["草稿", stats.draft],
        ["未填寫", stats.missing],
        ["待查調", stats.taxPending],
        ["已查調", stats.taxDone],
        ["免查調", stats.taxExempt],
        ["完成率", completionRate],
      ];

  if (loading || !managerChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-t3">載入中...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center bg-page px-4 pt-[20px]">
      <Toast message={toast} onClose={() => setToast(null)} />

      <div className="text-center mb-2">
        <h1 className="text-4xl font-bold mb-2">
          {systemSettings.systemName || "數位校園工具箱"}
        </h1>
        <p className="text-xl text-t2">{systemSettings.schoolFullName || "學校名稱"}</p>
        <p className="text-lg text-t3">
          {systemSettings.academicYear} 學年度 第{systemSettings.semester}學期
        </p>
      </div>

      <div className="content-width mt-4 mb-6 text-center">
        <h2 className="text-2xl font-bold text-t1">註冊身分與財稅查調</h2>
        {roleSummary && <p className="text-sm text-t2 mt-2">{roleSummary}</p>}
        <p className="text-t3 mt-1 text-xs">{IDENTITY_WINDOW_LABELS[windowState]}</p>
      </div>

      <div className="content-width flex justify-end gap-3 mb-4">{actionButtons}</div>

      <hr className="content-width border-themed mb-4" />

      <IdentityTaxInquiryManagerPanel onAvailabilityChange={handleManagerAvailability} />

      {!managerAllowed && (
      <div className="content-width space-y-4 mb-8">
        {denied ? (
          <div className="alert-danger rounded-lg p-4 text-sm">{denied}</div>
        ) : (
          <>
          {batches.length > 0 && (
            <section className="border-themed bg-card rounded-lg p-3">
              <label className="text-sm">
                <span className="text-t2 mb-1 block text-xs">查調條目</span>
                <select
                  className="input-theme w-full max-w-full rounded px-3 py-2 text-sm sm:w-96"
                  value={batchId || batch?.id || ""}
                  onChange={(event) => setBatchId(event.target.value)}
                  aria-label="選擇查調條目"
                >
                  {batches.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}（{INQUIRY_BATCH_STATUS_LABELS[item.status]}）
                    </option>
                  ))}
                </select>
              </label>
            </section>
          )}

          <section
            className={`grid gap-2 text-sm ${
              tutorSimpleStats ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-4"
            }`}
          >
            {statItems.map(([label, value]) => (
              <div key={String(label)} className="border-themed bg-card rounded-md border px-3 py-2">
                <p className="text-t3 text-xs">{label}</p>
                <p className="text-t1 text-lg font-semibold">{value}</p>
              </div>
            ))}
          </section>

          {hasRosterPermission && (
            <section className="border-themed bg-card rounded-lg p-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-sm">
                  <span className="text-t2 mb-1 block text-xs">班級代碼（留空＝全部）</span>
                  <input
                    className="input-theme w-40 rounded px-3 py-2 text-sm"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    placeholder="例：301"
                  />
                </label>
                <button
                  type="button"
                  className="btn-theme rounded px-3 py-2 text-sm"
                  onClick={() => {
                    const nextFilter = filter.trim();
                    if (saverOn) {
                      if (revealed) {
                        setRevealed(false);
                        if (nextFilter !== appliedFilter) setAppliedFilter(nextFilter);
                        return;
                      }
                      if (nextFilter === appliedFilter) void load("summary");
                      else setAppliedFilter(nextFilter);
                      return;
                    }
                    if (nextFilter === appliedFilter) void load("full");
                    else setAppliedFilter(nextFilter);
                  }}
                >
                  查詢
                </button>
              </div>
            </section>
          )}

          <section className="border-themed bg-card rounded-lg p-4">
            <div className="mb-3">
              <h2 className="text-t1 text-base font-semibold">確認名冊</h2>
              {batchName && <p className="text-t3 mt-1 text-xs">本次查調：{batchName}</p>}
            </div>
            {batch && stripHtmlToText(batch.instructions).trim() && (
              <RichTextContent html={batch.instructions} className="text-t3 mb-3 text-xs" />
            )}
            {saverOn && !revealed ? (
              <div className="border border-themed bg-card rounded-lg">
                <RevealListCard
                  label="班級"
                  onReveal={() => setRevealed(true)}
                  summary={`${batchName ? `本次查調「${batchName}」：` : ""}共 ${stats.total} 位學生`}
                />
              </div>
            ) : listLoading || rows === null ? (
              <p className="text-t3 text-sm" role="status">
                讀取班級名冊中…
              </p>
            ) : rows.length === 0 ? (
              <p className="text-t3 text-sm">目前沒有資料。</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-sm">
                  <thead>
                    <tr className="bg-surface text-t2">
                      <th className="border border-themed px-2 py-2 text-left">班級</th>
                      <th className="border border-themed px-2 py-2 text-left">座號</th>
                      <th className="border border-themed px-2 py-2 text-left">姓名</th>
                      <th className="border border-themed px-2 py-2 text-left">註冊身分</th>
                      <th className="border border-themed px-2 py-2 text-left">確認</th>
                      <th className="border border-themed px-2 py-2 text-left">財稅查調</th>
                      {canUpdateTax && (
                        <th className="border border-themed px-2 py-2 text-left">操作</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      return (
                      <tr key={row.studentUid}>
                        <td className="border border-themed px-2 py-2">{row.className || row.classCode}</td>
                        <td className="border border-themed px-2 py-2">{row.seatNo || "—"}</td>
                        <td className="border border-themed text-t1 px-2 py-2">{row.studentName || "—"}</td>
                        <td className="border border-themed px-2 py-2">
                          {summarizeSelections(row.identitySelections) ||
                            row.identities.join("、") ||
                            "—"}
                        </td>
                        <td className="border border-themed px-2 py-2">
                          {row.status === "missing" ? "未填寫" : CONFIRMATION_STATUS_LABELS[row.status]}
                          {row.confirmedAt ? (
                            <span className="text-t3 block text-xs">{formatDateTime(row.confirmedAt)}</span>
                          ) : null}
                        </td>
                        <td className="border border-themed px-2 py-2">
                          {TAX_INQUIRY_STATUS_LABELS[row.taxInquiry.status]}
                          {row.taxInquiry.updatedAt ? (
                            <span className="text-t3 block text-xs">
                              {row.taxInquiry.updatedByName || "承辦"}・
                              {formatDateTime(row.taxInquiry.updatedAt)}
                            </span>
                          ) : null}
                        </td>
                        {canUpdateTax && (
                          <td className="border border-themed px-2 py-2">
                            <button
                              type="button"
                              className="btn-theme rounded px-2 py-1 text-xs disabled:opacity-50"
                              disabled={row.status !== "confirmed"}
                              onClick={() => openTaxModal(row)}
                            >
                              更新查調
                            </button>
                          </td>
                        )}
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          </>
        )}
      </div>
      )}

      <hr className="content-width border-themed mb-4" />

      <div className="content-width flex justify-start gap-3 mb-8">{actionButtons}</div>

      {systemSettings.sponsorAdEnabled && (
        <div className="content-width">
          <AdSense />
        </div>
      )}

      <div className="content-width mt-auto">
        <Copyright mode={systemSettings.copyrightNotice ? "啟用" : "關閉"} />
      </div>

      {!managerAllowed && target && batch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(0,0,0,0.45)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tax-modal-title"
            className="border-themed bg-card w-full max-w-md rounded-lg border p-4 shadow-lg"
          >
            <h2 id="tax-modal-title" className="text-t1 text-base font-semibold">
              更新財稅查調：{target.studentName}
            </h2>
            <p className="text-t3 mt-1 text-xs">查調條目：{batch.name}</p>
            <p className="text-t3 mt-1 text-xs">
              查調證號：
              {target.father.idNumber ||
              target.mother.idNumber ||
              target.self.idNumber ||
              target.guardian.idNumber
                ? "已填寫"
                : "未填寫"}
            </p>
            <label className="mt-3 block text-sm">
              <span className="text-t2 mb-1 block">查調狀態</span>
              <select
                className="input-theme w-full rounded px-3 py-2"
                value={taxStatus}
                onChange={(event) =>
                  setTaxStatus(event.target.value as Exclude<TaxInquiryStatus, "none">)
                }
              >
                {TAX_STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {TAX_INQUIRY_STATUS_LABELS[status]}
                  </option>
                ))}
              </select>
            </label>
            <label className="mt-3 block text-sm">
              <span className="text-t2 mb-1 block">備註（選填）</span>
              <textarea
                className="input-theme min-h-24 w-full rounded px-3 py-2"
                maxLength={500}
                value={taxNote}
                onChange={(event) => setTaxNote(event.target.value)}
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="btn-theme rounded px-4 py-2 text-sm"
                disabled={saving}
                onClick={() => setTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn-primary rounded px-4 py-2 text-sm disabled:opacity-50"
                disabled={saving}
                onClick={() => void saveTax()}
              >
                {saving ? "儲存中…" : "儲存"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
