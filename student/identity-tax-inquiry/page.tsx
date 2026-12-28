"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import AdSense from "@/components/AdSense";
import Copyright from "@/components/Copyright";
import Toast, { type ToastMessage } from "@/components/Toast";
import { RichTextContent } from "../../components/rich-text-editor";
import PersonalDataConsentDialog from "../../components/personal-data-consent-dialog";
import { stripHtmlToText } from "../../lib/rich-text";
import { fetchSettings } from "@/lib/settings-client";
import { logout } from "@/lib/session";
import { defaultSettings, type Settings } from "@/types/settings";
import {
  CONFIRMATION_STATUS_LABELS,
  IDENTITY_WINDOW_LABELS,
  INQUIRY_BATCH_STATUS_LABELS,
  MAINTENANCE_HINT,
  MAINTENANCE_TITLE,
  PERSONAL_DATA_CONSENT_VERSION,
  TAX_SUBJECT_LABELS,
  benefitSummaryOf,
  enabledIdentityOptions,
  hasBenefitInfo,
  fieldOptionName,
  formatDateTime,
  isValidIdNumber,
  needsTaxInquiry,
  taxIdMatchFieldError,
  type IdentityOptionDef,
  type IdentitySelection,
  type IdentityTaxInquiryRecord,
  type IdentityTaxInquirySettings,
  type IdentityWindowState,
  type StudentInquiry,
  type StudentInquiryBatch,
  type TaxSubject,
} from "../../types/identity-tax-inquiry";

interface StudentPayload {
  student: { name: string; className: string };
}

export default function IdentityTaxInquiryStudentPage() {
  const router = useRouter();
  const [systemSettings, setSystemSettings] = useState<Settings>(defaultSettings);
  const [settings, setSettings] = useState<IdentityTaxInquirySettings | null>(null);
  const [inquiries, setInquiries] = useState<StudentInquiry[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [student, setStudent] = useState<StudentPayload["student"] | null>(null);
  const [period, setPeriod] = useState("");
  const [maintenance, setMaintenance] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<"draft" | "confirm" | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [showConsent, setShowConsent] = useState(false);
  const [openBenefitIds, setOpenBenefitIds] = useState<string[]>([]);

  const [selections, setSelections] = useState<IdentitySelection[]>([]);
  const [taxSubject, setTaxSubject] = useState<TaxSubject>("both");
  const [father, setFather] = useState({ idNumber: "" });
  const [mother, setMother] = useState({ idNumber: "" });
  const [self, setSelf] = useState({ idNumber: "" });
  const [guardian, setGuardian] = useState({ idNumber: "" });
  const [note, setNote] = useState("");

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

  const populateForm = useCallback((current: IdentityTaxInquiryRecord | null) => {
    setSelections(current?.identitySelections ?? []);
    setTaxSubject(current?.taxSubject ?? "both");
    setFather({ idNumber: current?.father.idNumber ?? "" });
    setMother({ idNumber: current?.mother.idNumber ?? "" });
    setSelf({ idNumber: current?.self.idNumber ?? "" });
    setGuardian({ idNumber: current?.guardian.idNumber ?? "" });
    setNote(current?.note ?? "");
  }, []);

  const load = useCallback(
    async (preferBatchId?: string) => {
      try {
        const response = await fetch("/api/student/identity-tax-inquiry", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok || !data.success) {
          setToast({ kind: "error", text: data.message || "讀取資料失敗" });
          return;
        }
        setMaintenance(Boolean(data.maintenance));
        setSettings((data.settings as IdentityTaxInquirySettings) ?? null);
        setPeriod(typeof data.period === "string" ? data.period : "");
        setStudent((data.student as StudentPayload["student"]) ?? null);
        const list = Array.isArray(data.inquiries) ? (data.inquiries as StudentInquiry[]) : [];
        setInquiries(list);
        const preferred =
          list.find((item) => item.batch.id === preferBatchId) ??
          list.find((item) => item.batch.status === "active" && item.windowState === "open") ??
          list[0] ??
          null;
        setSelectedBatchId(preferred?.batch.id ?? "");
        populateForm(preferred?.record ?? null);
      } catch {
        setToast({ kind: "error", text: "讀取資料失敗" });
      } finally {
        setLoading(false);
      }
    },
    [populateForm]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const selected = inquiries.find((item) => item.batch.id === selectedBatchId) ?? null;
  const selectedRecord = selected?.record ?? null;
  const windowState: IdentityWindowState = selected?.windowState ?? "unset";
  const canEdit =
    !maintenance &&
    Boolean(selected) &&
    selected?.batch.status === "active" &&
    selected?.inquiryTarget === true &&
    windowState === "open" &&
    Boolean(settings);
  const taxRequired = Boolean(
    settings && selected?.inquiryTarget === true && needsTaxInquiry(selections, settings)
  );
  /** 班級填寫情形：此查調條目中同班查調對象的應確認／已確認人數與完成率 */
  const classStats = selected?.classStats ?? { total: 0, confirmed: 0 };
  /** 班級完成率＝已確認 ÷ 應確認 × 100%，小數點第 3 位四捨五入（與教職員頁相同） */
  const completionRate =
    classStats.total > 0
      ? `${((classStats.confirmed / classStats.total) * 100).toFixed(2)}%`
      : "0.00%";
  const formatInquiryTime = (value: number | null) => (value ? formatDateTime(value) : "未設定");
  const inquiryWindowText =
    selected && (selected.batch.openAt !== null || selected.batch.closeAt !== null)
      ? `${formatInquiryTime(selected.batch.openAt)} ～ ${formatInquiryTime(selected.batch.closeAt)}`
      : "未設定";

  const selectInquiry = (inquiry: StudentInquiry) => {
    if (saving) return;
    setSelectedBatchId(inquiry.batch.id);
    populateForm(inquiry.record);
  };

  const submit = async (action: "draft" | "confirm", consentGiven = false) => {
    if (saving || !selected) return;
    if (action === "confirm") {
      if (selections.length === 0) {
        setToast({ kind: "error", text: "請至少選擇一個註冊身分別" });
        return;
      }
      if (settings) {
        for (const selection of selections) {
          const def = settings.identityOptions.find((option) => option.id === selection.optionId);
          if (!def) continue;
          for (const field of def.fields) {
            const values = (selection.values[field.id] ?? [])
              .map((value) => value.trim())
              .filter(Boolean);
            if (field.required && values.length === 0) {
              setToast({
                kind: "error",
                text: `「${def.label}」請${field.type === "text" ? "填寫" : "選擇"}${field.label}`,
              });
              return;
            }
            if (field.label.includes("身分證") && values[0] && !isValidIdNumber(values[0])) {
              setToast({
                kind: "error",
                text: `「${def.label}」${field.label}須為有效的中華民國國民身分證字號（例：A123456789）`,
              });
              return;
            }
          }
        }
      }
      for (const parent of [father, mother, self, guardian]) {
        if (parent.idNumber && !isValidIdNumber(parent.idNumber)) {
          setToast({
            kind: "error",
            text: "財稅查調對象須填寫有效的中華民國國民身分證字號（例：A123456789）",
          });
          return;
        }
      }
      if (settings && taxRequired) {
        const complete = (info: { idNumber: string }) => isValidIdNumber(info.idNumber);
        if (taxSubject === "both" && !(complete(father) && complete(mother))) {
          setToast({ kind: "error", text: "請填寫父、母雙方的身分證字號" });
          return;
        }
        if (taxSubject === "one" && !(complete(father) || complete(mother))) {
          setToast({ kind: "error", text: "請填寫具有撫養權一方的身分證字號" });
          return;
        }
        if (taxSubject === "self" && !complete(self)) {
          setToast({ kind: "error", text: "請填寫本人的身分證字號" });
          return;
        }
        if (taxSubject === "guardian" && !complete(guardian)) {
          setToast({ kind: "error", text: "請填寫監護人的身分證字號" });
          return;
        }
        if (
          (taxSubject === "both" || taxSubject === "one") &&
          father.idNumber.trim() &&
          mother.idNumber.trim() &&
          father.idNumber.trim().toUpperCase() === mother.idNumber.trim().toUpperCase()
        ) {
          setToast({ kind: "error", text: "父、母的身分證字號不可相同，請確認是否填錯" });
          return;
        }
        const taxIdError = taxIdMatchFieldError(settings, selections, taxSubject, {
          father,
          mother,
          self,
          guardian,
        });
        if (taxIdError) {
          setToast({ kind: "error", text: taxIdError });
          return;
        }
      }
      if (!consentGiven) {
        setShowConsent(true);
        return;
      }
    }
    setSaving(action);
    try {
      const response = await fetch("/api/student/identity-tax-inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: action === "confirm" ? "confirm" : "save",
          batchId: selected.batch.id,
          identitySelections: selections,
          taxSubject,
          father,
          mother,
          self,
          guardian,
          note,
          personalDataConsent: action === "confirm" && consentGiven,
          personalDataConsentVersion: action === "confirm" ? PERSONAL_DATA_CONSENT_VERSION : null,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setToast({ kind: "error", text: data.message || "儲存失敗" });
        return;
      }
      await load(selected.batch.id);
      setToast({
        kind: "success",
        text: data.message || (action === "confirm" ? "已送出確認" : "已儲存草稿"),
      });
    } catch {
      setToast({ kind: "error", text: "儲存失敗" });
    } finally {
      setSaving(null);
    }
  };

  const activeUniqueOption = settings
    ? enabledIdentityOptions(settings).find(
        (option) =>
          option.exclusiveAll === true &&
          selections.some((selection) => selection.optionId === option.id)
      ) ?? null
    : null;

  /** 勾選／取消身分別（互斥群組自動取消同組；唯一選項會清空其他勾選與輸入） */
  const toggleIdentity = (def: IdentityOptionDef) => {
    if (!settings || !canEdit) return;
    const selected = selections.some((selection) => selection.optionId === def.id);
    if (!selected && activeUniqueOption && activeUniqueOption.id !== def.id) return;
    setSelections((prev) => {
      if (prev.some((selection) => selection.optionId === def.id)) {
        return prev.filter((selection) => selection.optionId !== def.id);
      }
      if (def.exclusiveAll === true) {
        return [{ optionId: def.id, label: def.label, values: {} }];
      }
      const kept = def.exclusiveGroup
        ? prev.filter((selection) => {
            const other = settings.identityOptions.find(
              (option) => option.id === selection.optionId
            );
            return (other?.exclusiveGroup ?? "") !== def.exclusiveGroup;
          })
        : prev;
      return [...kept, { optionId: def.id, label: def.label, values: {} }];
    });
    if (!selected && def.exclusiveAll === true) {
      setTaxSubject("both");
      setFather({ idNumber: "" });
      setMother({ idNumber: "" });
      setSelf({ idNumber: "" });
      setGuardian({ idNumber: "" });
      setNote("");
    }
  };

  /** 更新身分別的進階選項 */
  const setFieldValues = (optionId: string, fieldId: string, values: string[]) => {
    setSelections((prev) =>
      prev.map((selection) =>
        selection.optionId === optionId
          ? { ...selection, values: { ...selection.values, [fieldId]: values } }
          : selection
      )
    );
  };

  const actionButtons = (
    <>
      <button
        type="button"
        onClick={() => router.push("/student")}
        className="btn-theme rounded-lg px-4 py-2 text-sm"
      >
        返回功能首頁
      </button>
      <button
        type="button"
        onClick={() => {
          void logout();
          router.push("/");
        }}
        className="btn-theme rounded-lg px-4 py-2 text-sm"
      >
        登出
      </button>
    </>
  );

  const renderShell = (inner: ReactNode) => (
    <div className="bg-page flex min-h-screen flex-col items-center px-4 pt-[20px]">
      <Toast message={toast} onClose={() => setToast(null)} />
      <div className="mb-2 text-center">
        <h1 className="mb-2 text-4xl font-bold">
          {systemSettings.systemName || "數位校園工具箱"}
        </h1>
        <p className="text-t2 text-xl">{systemSettings.schoolFullName || "學校名稱"}</p>
        <p className="text-t3 text-lg">
          {systemSettings.academicYear} 學年度 第{systemSettings.semester}學期
        </p>
      </div>
      <div className="content-width mt-4 mb-2 text-center">
        <h2 className="text-t1 text-2xl font-bold">註冊身分與財稅查調</h2>
      </div>
      <div className="content-width mb-4 flex justify-end gap-2">{actionButtons}</div>
      <hr className="content-width border-themed mb-4" />
      <main className="content-width mb-6 space-y-4">{inner}</main>
      <hr className="content-width border-themed mb-4" />
      <div className="content-width mb-4 flex justify-start gap-2">{actionButtons}</div>
      {systemSettings.sponsorAdEnabled && (
        <div className="content-width mt-8">
          <AdSense />
        </div>
      )}
      <div className="content-width mt-auto">
        <Copyright mode={systemSettings.copyrightNotice ? "啟用" : "關閉"} />
      </div>
    </div>
  );

  if (loading) {
    return renderShell(<p className="text-t2 text-sm">載入中…</p>);
  }

  if (maintenance) {
    return renderShell(
      <div className="border-themed bg-card space-y-2 rounded-lg p-6 text-center">
        <p className="text-t1 text-lg font-medium">{MAINTENANCE_TITLE}</p>
        <p className="text-t2 text-sm">{MAINTENANCE_HINT}</p>
      </div>
    );
  }

  if (!settings) {
    return renderShell(<p className="text-danger text-sm">無法載入設定，請重新整理。</p>);
  }

  if (inquiries.length === 0 || !selected) {
    return renderShell(
      <section className="border-themed bg-card rounded-lg p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-t1 font-medium">
              {student?.name || "—"}
              <span className="text-t3 ml-2 text-sm font-normal">{student?.className || ""}</span>
            </p>
            <p className="text-t3 mt-1 text-sm">{period} 學期</p>
          </div>
        </div>
        <p className="text-t2 mt-4 text-sm">目前沒有開放的查調項目。</p>
      </section>
    );
  }

  const batch: StudentInquiryBatch = selected.batch;
  const noEditReason =
    batch.status === "archived"
      ? "此查調已封存，僅供檢視。"
      : selected.inquiryTarget !== true
        ? "你不在此次查調對象內，僅供檢視既有紀錄。"
        : windowState === "upcoming"
          ? "尚未開放，開放後即可填寫。"
          : windowState === "unset"
            ? "學校尚未設定確認期間，目前僅供檢視。"
            : "確認期間已結束，如需修改請洽教務處。";

  return renderShell(
    <>
      <section className="border-themed bg-card rounded-lg p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-t1 text-xl font-semibold">
              {student?.name || "—"}
              <span className="text-t2 ml-2 font-normal">{student?.className || ""}</span>
            </p>
            <p className="text-t3 mt-1 text-xl">
              {batch.name}
              {batch.status === "archived" ? `（${INQUIRY_BATCH_STATUS_LABELS[batch.status]}）` : ""}
            </p>
          </div>
          <div className="text-right text-sm">
            <span
              className={
                windowState === "open" && batch.status === "active"
                  ? "text-success"
                  : windowState === "upcoming"
                    ? "text-warning"
                    : "text-t2"
              }
            >
              {IDENTITY_WINDOW_LABELS[windowState]}
            </span>
            {selectedRecord && (
              <span
                className={`mt-1 block text-xs ${
                  selectedRecord.status === "confirmed" ? "text-success" : "text-t3"
                }`}
              >
                {CONFIRMATION_STATUS_LABELS[selectedRecord.status]}
                {selectedRecord.confirmedAt ? `（${formatDateTime(selectedRecord.confirmedAt)}）` : ""}
              </span>
            )}
          </div>
        </div>

        {inquiries.length > 1 && (
          <div
            className="mt-3 flex flex-wrap gap-2"
            role="tablist"
            aria-label="查調項目"
          >
            {inquiries.map((item) => {
              const active = item.batch.id === selectedBatchId;
              return (
                <button
                  key={item.batch.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => selectInquiry(item)}
                  className={`rounded px-3 py-1.5 text-sm ${
                    active ? "btn-primary" : "btn-theme"
                  }`}
                >
                  {item.batch.name}
                  {item.batch.status === "archived" ? "（已封存）" : ""}
                </button>
              );
            })}
          </div>
        )}

        <div className="border-themed bg-surface mt-3 rounded-md border p-3">
          <p className="text-t2 text-xs font-medium">班級填寫情形</p>
          <div className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            {(
              [
                ["應確認", classStats.total],
                ["已確認", classStats.confirmed],
                ["完成率", completionRate],
              ] as Array<[string, number | string]>
            ).map(([label, value]) => (
              <div
                key={String(label)}
                className="border-themed bg-card rounded-md border px-3 py-2"
              >
                <p className="text-t3 text-xs">{label}</p>
                <p className="text-t1 text-lg font-semibold">{value}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="text-t3 mt-3 text-sm">查調起訖時間：{inquiryWindowText}</p>

        {stripHtmlToText(batch.instructions).trim() && (
          <div className="border-themed bg-surface mt-3 rounded-md border p-3">
            <p className="text-t1 text-xs font-medium">實施說明</p>
            <RichTextContent html={batch.instructions} className="text-t2 mt-1 text-sm" />
          </div>
        )}
      </section>

      <section className="border-themed bg-card rounded-lg p-4">
        <h3 className="text-t1 mb-3 font-medium">註冊身分別（可複選）</h3>
        <div className="space-y-2">
          {enabledIdentityOptions(settings).map((option) => {
            const selection = selections.find((item) => item.optionId === option.id);
            const checked = Boolean(selection);
            const benefitText = benefitSummaryOf(option);
            const benefitNote = option.benefitNote?.trim() ?? "";
            const showBenefitInfo = hasBenefitInfo(option);
            const benefitOpen = openBenefitIds.includes(option.id);
            const lockedByUnique = Boolean(
              activeUniqueOption && activeUniqueOption.id !== option.id
            );
            return (
              <div
                key={option.id}
                className={`border-themed rounded-md border px-3 py-2${lockedByUnique ? " opacity-60" : ""}`}
              >
                <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <label className="text-t1 flex shrink-0 items-center gap-2 py-0.5 text-sm">
                  <input
                    type="checkbox"
                    disabled={!canEdit || lockedByUnique}
                    checked={checked}
                    onChange={() => toggleIdentity(option)}
                  />
                  <span>{option.label}</span>
                  {option.taxInquiry && (
                    <span className="text-warning text-xs">（需查調財稅資料）</span>
                  )}
                </label>
                {showBenefitInfo && (
                  <details
                    className="min-w-0"
                    style={{ border: "none", borderRadius: 0, padding: 0 }}
                    open={benefitOpen}
                    onToggle={(event) => {
                      const isOpen = event.currentTarget.open;
                      setOpenBenefitIds((prev) =>
                        isOpen
                          ? prev.includes(option.id)
                            ? prev
                            : [...prev, option.id]
                          : prev.filter((id) => id !== option.id)
                      );
                    }}
                  >
                    <summary
                      className="text-t3 inline-flex cursor-pointer list-none items-center rounded p-1"
                      aria-label={`${option.label}的優待性質與項目說明`}
                      title="點擊查看優待性質與項目說明"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        className="h-4 w-4 shrink-0"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M9.6 9.4a2.5 2.5 0 1 1 4.1 2c-.9.7-1.7 1.2-1.7 2.3" />
                        <circle cx="12" cy="17" r="0.9" fill="currentColor" stroke="none" />
                      </svg>
                    </summary>
                  </details>
                )}
                </div>
                {benefitOpen && showBenefitInfo && (
                  <div className="border-themed bg-surface text-t2 mt-2 space-y-1 rounded-md border p-3 text-sm">
                    {benefitText && (
                      <p>
                        <span className="text-t3">優待性質：</span>
                        {benefitText}
                      </p>
                    )}
                    {benefitNote && (
                      <p>
                        <span className="text-t3">項目說明：</span>
                        {benefitNote}
                      </p>
                    )}
                  </div>
                )}
                {checked && option.fields.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2">
                  {option.fields.map((field) => {
                    const values = selection?.values[field.id] ?? [];
                    if (field.type === "select") {
                      return (
                        <label key={field.id} className="flex items-center gap-2 text-xs">
                          <span className="text-t3 shrink-0">
                            {field.label}
                            {field.required ? " *" : ""}
                          </span>
                          <select
                            className="input-theme min-w-24 rounded px-2 py-1 text-sm"
                            disabled={!canEdit}
                            value={values[0] ?? ""}
                            onChange={(event) =>
                              setFieldValues(
                                option.id,
                                field.id,
                                event.target.value ? [event.target.value] : []
                              )
                            }
                          >
                            <option value="">請選擇</option>
                            {field.options.map((item) => (
                              <option key={fieldOptionName(item)} value={fieldOptionName(item)}>
                                {fieldOptionName(item)}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    }
                    if (field.type === "checkbox") {
                      return (
                        <div key={field.id} className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-t3">
                            {field.label}
                            {field.required ? " *" : ""}
                          </span>
                          {field.options.map((item) => {
                            const label = fieldOptionName(item);
                            const active = values.includes(label);
                            return (
                              <label key={label} className="text-t1 flex items-center gap-1">
                                <input
                                  type="checkbox"
                                  disabled={!canEdit}
                                  checked={active}
                                  onChange={() =>
                                    setFieldValues(
                                      option.id,
                                      field.id,
                                      active
                                        ? values.filter((value) => value !== label)
                                        : [...values, label]
                                    )
                                  }
                                />
                                {label}
                              </label>
                            );
                          })}
                        </div>
                      );
                    }
                    return (
                      <label
                        key={field.id}
                        className="flex w-full flex-wrap items-center gap-2 text-xs sm:w-auto sm:min-w-64"
                      >
                        <span className="text-t3 shrink-0">
                          {field.label}
                          {field.required ? " *" : ""}
                        </span>
                        <input
                          className="input-theme min-w-40 flex-1 rounded px-2 py-1 text-sm"
                          disabled={!canEdit}
                          maxLength={100}
                          value={values[0] ?? ""}
                          placeholder={
                            field.label.includes("身分證") ? "例：A123456789" : undefined
                          }
                          onChange={(event) =>
                            setFieldValues(
                              option.id,
                              field.id,
                              event.target.value ? [event.target.value] : []
                            )
                          }
                        />
                      </label>
                    );
                  })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <p className="text-t3 mt-2 text-xs">請依實際情形勾選。</p>
      </section>

      {taxRequired && (
        <section className="border-themed bg-card rounded-lg p-4">
          <h3 className="text-t1 mb-1 font-medium">財稅查調資料</h3>
          <p className="text-t3 mb-3 text-xs">
            你勾選的身分別需要財稅查調，請依下方查調對象填寫中華民國國民身分證字號（含檢核碼），不需填寫姓名。
          </p>
          <fieldset className="mb-3">
            <legend className="text-t2 mb-1 text-xs">查調對象</legend>
            <div className="flex flex-wrap gap-3 text-sm">
              {(["both", "one", "self", "guardian"] as const).map((value) => (
                <label key={value} className="text-t1 flex items-center gap-2">
                  <input
                    type="radio"
                    name="tax-subject"
                    disabled={!canEdit}
                    checked={taxSubject === value}
                    onChange={() => setTaxSubject(value)}
                  />
                  {TAX_SUBJECT_LABELS[value]}
                </label>
              ))}
            </div>
          </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          {(taxSubject === "self"
            ? ([["本人", self, setSelf]] as const)
            : taxSubject === "guardian"
              ? ([["監護人", guardian, setGuardian]] as const)
              : ([
                  ["父", father, setFather],
                  ["母", mother, setMother],
                ] as const)
          ).map(([label, value, setter]) => (
            <div key={label} className="space-y-2">
              <p className="text-t2 text-sm font-medium">{label}</p>
              <input
                className="input-theme w-full rounded px-3 py-2 text-sm"
                aria-label={`${label}身分證字號`}
                placeholder={`${label}身分證字號（例：A123456789）`}
                maxLength={10}
                disabled={!canEdit}
                value={value.idNumber}
                onChange={(event) =>
                  setter({ ...value, idNumber: event.target.value.toUpperCase() })
                }
              />
            </div>
          ))}
        </div>
        {taxRequired && taxSubject === "one" && (
          <p className="text-t3 mt-2 text-xs">
            父母離異或一方亡故時，請填寫具有撫養權或存續一方的資料即可。
          </p>
        )}
        <label className="mt-3 block text-sm">
          <span className="text-t2 mb-1 block">備註（選填）</span>
          <textarea
            className="input-theme min-h-24 w-full rounded px-3 py-2"
            maxLength={500}
            disabled={!canEdit}
            value={note}
            placeholder="如有特殊情形，可在此說明"
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        </section>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {canEdit ? (
          <>
            <button
              type="button"
              className="btn-theme rounded px-4 py-2 text-sm disabled:opacity-50"
              disabled={saving !== null}
              onClick={() => void submit("draft")}
            >
              {saving === "draft" ? "儲存中…" : "儲存草稿"}
            </button>
            <button
              type="button"
              className="btn-primary rounded px-4 py-2 text-sm disabled:opacity-50"
              disabled={saving !== null}
              onClick={() => void submit("confirm")}
            >
              {saving === "confirm" ? "送出中…" : "送出確認"}
            </button>
          </>
        ) : (
          <p className="text-t3 text-sm">{noEditReason}</p>
        )}
      </div>
      {showConsent && (
        <PersonalDataConsentDialog
          schoolName={systemSettings.schoolFullName}
          onCancel={() => setShowConsent(false)}
          onConfirm={() => {
            setShowConsent(false);
            void submit("confirm", true);
          }}
        />
      )}
    </>
  );
}
