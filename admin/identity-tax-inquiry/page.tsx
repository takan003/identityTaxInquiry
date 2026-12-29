"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Toast, { type ToastMessage } from "@/components/Toast";
import DisclosureArrow from "@/components/DisclosureArrow";
import { RichTextEditor } from "../../components/rich-text-editor";
import InquiryTargetEditor from "../../components/inquiry-target-editor";
import InquiryManagersCard from "../../components/inquiry-managers-card";
import {
  BATCH_NAME_MAX,
  CONFIRMATION_STATUS_LABELS,
  IDENTITY_WINDOW_LABELS,
  INQUIRY_BATCH_STATUS_LABELS,
  TAX_INQUIRY_STATUS_LABELS,
  defaultBatchName,
  filledTaxIds,
  formatDateTime,
  fromDateTimeLocal,
  makeId,
  summarizeSelections,
  toDateTimeLocal,
  windowStateOf,
  type IdentityFieldDef,
  type IdentityFieldOption,
  type IdentityOptionDef,
  type IdentityTaxInquiryBatch,
  type IdentityTaxInquirySettings,
  type InquiryRow,
  type InquiryStats,
  type InquiryTargetConfig,
} from "../../types/identity-tax-inquiry";

interface SettingsForm {
  enabled: boolean;
  identityOptions: IdentityOptionDef[];
}

const EMPTY_STATS: InquiryStats = {
  total: 0,
  confirmed: 0,
  draft: 0,
  missing: 0,
  taxPending: 0,
  taxDone: 0,
  taxExempt: 0,
};

function formOf(settings: IdentityTaxInquirySettings): SettingsForm {
  return {
    enabled: settings.enabled,
    identityOptions: settings.identityOptions.map((option) => ({
      ...option,
      fields: option.fields.map((field) => ({ ...field, options: [...field.options] })),
    })),
  };
}

const PAGE_SIZE = 20;

/** 原本的「本次查調／管理舊查調」卡片先暫停顯示，程式碼保留待後續整合 */
const SHOW_LEGACY_INQUIRY_CARDS = false;

interface BatchDialogState {
  name: string;
}

interface BatchEditForm {
  name: string;
  inquiryTargets: InquiryTargetConfig;
  openAt: string;
  closeAt: string;
  instructions: string;
}

interface BatchConfirmState {
  action: "archive" | "unarchive" | "delete";
  batch: IdentityTaxInquiryBatch;
}

export interface IdentityTaxInquiryAdminPageProps {
  /** 管理 API 基底路徑（管理員預設 admin；教職員承辦人嵌在教職員頁時走 staff 管理 API） */
  apiBase?: string;
  /** 查調進度頁路徑（管理員預設 /admin/...；教職員承辦人走 /staff/...） */
  progressHrefBase?: string;
  /** 嵌入其他頁面時不套用 content-width 外框 */
  embedded?: boolean;
}

export default function IdentityTaxInquiryAdminPage({
  apiBase = "/api/admin/identity-tax-inquiry",
  progressHrefBase = "/admin/identity-tax-inquiry/progress",
  embedded = false,
}: IdentityTaxInquiryAdminPageProps = {}) {
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [stats, setStats] = useState<InquiryStats>(EMPTY_STATS);
  const [period, setPeriod] = useState("");
  const [rows, setRows] = useState<InquiryRow[] | null>(null);
  const [batches, setBatches] = useState<IdentityTaxInquiryBatch[] | null>(null);
  const [batchDialog, setBatchDialog] = useState<BatchDialogState | null>(null);
  const [batchConfirm, setBatchConfirm] = useState<BatchConfirmState | null>(null);
  const [batchSaving, setBatchSaving] = useState(false);
  const [editBatchId, setEditBatchId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<BatchEditForm | null>(null);
  const [classCode, setClassCode] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [optionInput, setOptionInput] = useState("");
  const [toast, setToast] = useState<ToastMessage | null>(null);
  /** 僅管理員可指派承辦人員（由伺服器依登入者權限回傳） */
  const [canAssignManagers, setCanAssignManagers] = useState(false);
  /** 目前登入者實際具備的管理子權限（由 API 依身分回傳；管理員為全部） */
  const [permissions, setPermissions] = useState<string[]>([]);

  const applyPayload = useCallback(
    (data: {
      settings?: IdentityTaxInquirySettings;
      stats?: InquiryStats;
      period?: string;
      rows?: InquiryRow[];
      batches?: IdentityTaxInquiryBatch[];
      canAssignManagers?: boolean;
      permissions?: string[];
    }) => {
      if (data.settings) setForm(formOf(data.settings));
      if (data.stats) setStats(data.stats);
      if (typeof data.period === "string") setPeriod(data.period);
      if (Array.isArray(data.rows)) {
        setRows(data.rows);
        setPage(1);
      }
      if (Array.isArray(data.batches)) setBatches(data.batches);
      if (typeof data.canAssignManagers === "boolean") {
        setCanAssignManagers(data.canAssignManagers);
      }
      if (Array.isArray(data.permissions)) {
        setPermissions(data.permissions.filter((item): item is string => typeof item === "string"));
      }
    },
    []
  );

  const load = useCallback(async () => {
    try {
      const response = await fetch(apiBase, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setToast({ kind: "error", text: data.message || "讀取設定失敗" });
        return;
      }
      applyPayload(data);
    } catch {
      setToast({ kind: "error", text: "讀取設定失敗" });
    } finally {
      setLoading(false);
    }
  }, [apiBase, applyPayload]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadRows = useCallback(async () => {
    try {
      const query = new URLSearchParams({ mode: "records" });
      if (classCode.trim()) query.set("classCode", classCode.trim());
      const response = await fetch(`${apiBase}?${query.toString()}`, {
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setToast({ kind: "error", text: data.message || "讀取名冊失敗" });
        return;
      }
      applyPayload(data);
    } catch {
      setToast({ kind: "error", text: "讀取名冊失敗" });
    }
  }, [apiBase, applyPayload, classCode]);

  const save = async () => {
    if (!form || saving) return;
    setSaving(true);
    try {
      // 取消「開放勾選」的項目儲存時自動排到最後（同組內維持原順序）
      const orderedOptions = [...form.identityOptions].sort(
        (a, b) => Number(b.enabled) - Number(a.enabled)
      );
      setForm({ ...form, identityOptions: orderedOptions });
      const response = await fetch(apiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: form.enabled,
          identityOptions: orderedOptions,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setToast({ kind: "error", text: data.message || "儲存失敗" });
        return;
      }
      applyPayload(data);
      setToast({ kind: "success", text: data.message || "已儲存設定" });
    } catch {
      setToast({ kind: "error", text: "儲存失敗" });
    } finally {
      setSaving(false);
    }
  };

  const openCreateBatch = () => {
    setBatchDialog({ name: defaultBatchName(period, batches?.length ?? 0) });
  };

  const openEditBatch = (batch: IdentityTaxInquiryBatch) => {
    if (editBatchId === batch.id) return;
    const targets = batch.inquiryTargets;
    setEditBatchId(batch.id);
    setEditForm({
      name: batch.name,
      inquiryTargets: {
        allSchool: targets?.allSchool !== false,
        grades: [...(targets?.grades ?? [])],
        classes: [...(targets?.classes ?? [])],
        students: [...(targets?.students ?? [])],
        studentLabels: { ...(targets?.studentLabels ?? {}) },
      },
      openAt: toDateTimeLocal(batch.openAt),
      closeAt: toDateTimeLocal(batch.closeAt),
      instructions: batch.instructions ?? "",
    });
  };

  const cancelBatchEdit = () => {
    if (batchSaving) return;
    setEditBatchId(null);
    setEditForm(null);
  };

  const submitBatchDialog = async (name: string) => {
    if (!batchDialog || batchSaving) return;
    const trimmed = name.trim().slice(0, BATCH_NAME_MAX);
    if (!trimmed) {
      setToast({ kind: "error", text: "請輸入查調名稱" });
      return;
    }
    setBatchSaving(true);
    try {
      const response = await fetch(apiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "batch:create", name: trimmed }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setToast({ kind: "error", text: data.message || "發起查調失敗" });
        return;
      }
      const saved = data.batch as IdentityTaxInquiryBatch;
      setBatches((prev) => [saved, ...(prev ?? [])]);
      setBatchDialog(null);
      setToast({ kind: "success", text: data.message || "已發起查調" });
    } catch {
      setToast({ kind: "error", text: "發起查調失敗" });
    } finally {
      setBatchSaving(false);
    }
  };

  const saveBatchEdit = async () => {
    if (!editBatchId || !editForm || batchSaving) return;
    const name = editForm.name.trim();
    if (!name) {
      setToast({ kind: "error", text: "請輸入查調名稱" });
      return;
    }
    setBatchSaving(true);
    try {
      const response = await fetch(apiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "batch:update",
          id: editBatchId,
          name,
          inquiryTargets: editForm.inquiryTargets,
          openAt: fromDateTimeLocal(editForm.openAt),
          closeAt: fromDateTimeLocal(editForm.closeAt),
          instructions: editForm.instructions,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setToast({ kind: "error", text: data.message || "儲存查調失敗" });
        return;
      }
      const saved = data.batch as IdentityTaxInquiryBatch;
      setBatches((prev) => (prev ?? []).map((item) => (item.id === saved.id ? saved : item)));
      setEditBatchId(null);
      setEditForm(null);
      setToast({ kind: "success", text: data.message || "已儲存查調" });
    } catch {
      setToast({ kind: "error", text: "儲存查調失敗" });
    } finally {
      setBatchSaving(false);
    }
  };

  const confirmBatchAction = async () => {
    if (!batchConfirm || batchSaving) return;
    setBatchSaving(true);
    try {
      const response = await fetch(apiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action:
            batchConfirm.action === "archive"
              ? "batch:archive"
              : batchConfirm.action === "unarchive"
                ? "batch:unarchive"
                : "batch:delete",
          id: batchConfirm.batch.id,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setToast({ kind: "error", text: data.message || "更新查調條目失敗" });
        return;
      }
      if (batchConfirm.action !== "delete") {
        const saved = data.batch as IdentityTaxInquiryBatch;
        setBatches((prev) => (prev ?? []).map((item) => (item.id === saved.id ? saved : item)));
      } else {
        setBatches((prev) => (prev ?? []).filter((item) => item.id !== batchConfirm.batch.id));
        if (editBatchId === batchConfirm.batch.id) {
          setEditBatchId(null);
          setEditForm(null);
        }
      }
      setBatchConfirm(null);
      setToast({
        kind: "success",
        text:
          data.message ||
          (batchConfirm.action === "archive"
            ? "已封存查調"
            : batchConfirm.action === "unarchive"
              ? "已解封存查調"
              : "已刪除查調"),
      });
    } catch {
      setToast({ kind: "error", text: "更新查調條目失敗" });
    } finally {
      setBatchSaving(false);
    }
  };

  const addOption = () => {
    if (!form) return;
    const text = optionInput.trim().slice(0, 40);
    if (!text) return;
    if (form.identityOptions.some((option) => option.label === text)) {
      setToast({ kind: "error", text: "身分別已存在" });
      return;
    }
    setForm({
      ...form,
      identityOptions: [
        ...form.identityOptions,
        {
          id: makeId("option"),
          label: text,
          enabled: true,
          taxInquiry: false,
          exclusiveGroup: "",
          exclusiveAll: false,
          benefitType: "",
          benefitAmount: null,
          benefitNote: "",
          fields: [],
        },
      ],
    });
    setOptionInput("");
  };

  /** 更新單一身分別欄位 */
  const updateOption = (id: string, patch: Partial<IdentityOptionDef>) => {
    if (!form) return;
    setForm({
      ...form,
      identityOptions: form.identityOptions.map((option) =>
        option.id === id ? { ...option, ...patch } : option
      ),
    });
  };

  /** 設為唯一選項（全體只能有一個；勾選新的會自動取消其他選項） */
  const setUniqueOption = (id: string, checked: boolean) => {
    if (!form) return;
    setForm({
      ...form,
      identityOptions: form.identityOptions.map((option) => ({
        ...option,
        exclusiveAll:
          option.id === id
            ? checked
            : checked
              ? false
              : Boolean(option.exclusiveAll),
      })),
    });
  };

  /** 在目前群組（開放／候選）內調整順序 */
  const moveOption = (id: string, delta: number) => {
    if (!form) return;
    const current = form.identityOptions.find((option) => option.id === id);
    if (!current) return;
    const group = form.identityOptions.filter((option) => option.enabled === current.enabled);
    const index = group.findIndex((option) => option.id === id);
    const target = group[index + delta];
    if (!target) return;
    const list = [...form.identityOptions];
    const i = list.findIndex((option) => option.id === id);
    const j = list.findIndex((option) => option.id === target.id);
    [list[i], list[j]] = [list[j], list[i]];
    setForm({ ...form, identityOptions: list });
  };

  const removeOption = (id: string) => {
    if (!form) return;
    setForm({
      ...form,
      identityOptions: form.identityOptions.filter((option) => option.id !== id),
    });
  };

  const addField = (optionId: string) => {
    if (!form) return;
    updateOption(optionId, {
      fields: [
        ...(form.identityOptions.find((option) => option.id === optionId)?.fields ?? []),
        {
          id: makeId("field"),
          type: "select",
          label: "新選項",
          required: false,
          matchTaxId: false,
          options: [],
        } satisfies IdentityFieldDef,
      ],
    });
  };

  const updateField = (optionId: string, fieldId: string, patch: Partial<IdentityFieldDef>) => {
    if (!form) return;
    updateOption(optionId, {
      fields: (form.identityOptions.find((option) => option.id === optionId)?.fields ?? []).map(
        (field) => (field.id === fieldId ? { ...field, ...patch } : field)
      ),
    });
  };

  const removeField = (optionId: string, fieldId: string) => {
    if (!form) return;
    updateOption(optionId, {
      fields: (form.identityOptions.find((option) => option.id === optionId)?.fields ?? []).filter(
        (field) => field.id !== fieldId
      ),
    });
  };

  /** 更新進階選項的單一可選值 */
  const updateFieldOption = (
    optionId: string,
    fieldId: string,
    index: number,
    patch: Partial<IdentityFieldOption>
  ) => {
    if (!form) return;
    const fields = form.identityOptions.find((option) => option.id === optionId)?.fields ?? [];
    updateField(optionId, fieldId, {
      options: (fields.find((field) => field.id === fieldId)?.options ?? []).map((item, i) =>
        i === index ? { ...item, ...patch } : item
      ),
    });
  };

  /** 新增一個可選值（預設空白，由管理者填代碼與名稱） */
  const addFieldOption = (optionId: string, fieldId: string) => {
    const fields = form?.identityOptions.find((option) => option.id === optionId)?.fields ?? [];
    updateField(optionId, fieldId, {
      options: [...(fields.find((field) => field.id === fieldId)?.options ?? []), { code: "", name: "" }],
    });
  };

  const removeFieldOption = (optionId: string, fieldId: string, index: number) => {
    const fields = form?.identityOptions.find((option) => option.id === optionId)?.fields ?? [];
    updateField(optionId, fieldId, {
      options: (fields.find((field) => field.id === fieldId)?.options ?? []).filter(
        (_, i) => i !== index
      ),
    });
  };

  /** 單一身分別卡片（group 用來判斷上移／下移是否到頂） */
  const renderOptionCard = (option: IdentityOptionDef, group: IdentityOptionDef[]) => {
    const index = group.findIndex((item) => item.id === option.id);
    return (
      <div key={option.id} className="border-themed rounded-md border p-3">
        <div className="flex items-start gap-3">
          <div className="flex shrink-0 flex-col gap-1">
            <button
              type="button"
              className="btn-theme rounded px-2 py-1 text-xs disabled:opacity-40"
              disabled={index <= 0}
              aria-label="上移"
              onClick={() => moveOption(option.id, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="btn-theme rounded px-2 py-1 text-xs disabled:opacity-40"
              disabled={index === group.length - 1}
              aria-label="下移"
              onClick={() => moveOption(option.id, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="text-danger rounded px-2 py-1 text-xs"
              onClick={() => removeOption(option.id)}
            >
              刪除
            </button>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-t3 w-6 shrink-0 text-xs tabular-nums" aria-hidden="true">
                {index + 1}.
              </span>
              <input
                className="input-theme min-w-40 flex-1 rounded px-3 py-2 text-sm"
                value={option.label}
                maxLength={40}
                aria-label="身分別名稱"
                onChange={(event) => updateOption(option.id, { label: event.target.value })}
              />
            </div>
        <div className="mt-2 flex flex-wrap items-center gap-4 text-sm">
          <label className="text-danger flex items-center gap-2">
            <input
              type="checkbox"
              checked={option.enabled}
              onChange={(event) => updateOption(option.id, { enabled: event.target.checked })}
            />
            開放勾選
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={option.taxInquiry}
              onChange={(event) => updateOption(option.id, { taxInquiry: event.target.checked })}
            />
            需財稅查調
          </label>
          <label className="flex items-center gap-2">
            <span className="text-t2 text-xs">互斥群組</span>
            <input
              className="input-theme w-32 rounded px-3 py-2 text-sm"
              value={option.exclusiveGroup}
              maxLength={40}
              placeholder="例：lowIncome"
              onChange={(event) =>
                updateOption(option.id, { exclusiveGroup: event.target.value })
              }
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={Boolean(option.exclusiveAll)}
              onChange={(event) => setUniqueOption(option.id, event.target.checked)}
            />
            設為唯一選項（啟用後，勾選時其他選項失去作用）
          </label>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-4 text-sm">
          <span className="text-t2 text-xs">優待性質</span>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={option.benefitType === "reduction"}
              onChange={(event) =>
                updateOption(option.id, {
                  benefitType: event.target.checked ? "reduction" : "",
                })
              }
            />
            減免
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={option.benefitType === "subsidy"}
              onChange={(event) =>
                updateOption(option.id, {
                  benefitType: event.target.checked ? "subsidy" : "",
                })
              }
            />
            補助
          </label>
          <label className="flex items-center gap-2">
            <span className="text-t2 text-xs">金額</span>
            <input
              type="text"
              inputMode="numeric"
              className="input-theme w-28 rounded px-3 py-2 text-sm"
              value={option.benefitAmount ?? ""}
              placeholder="正整數"
              onChange={(event) => {
                const digits = event.target.value.replace(/\D/g, "");
                updateOption(option.id, {
                  benefitAmount: digits ? Number(digits) : null,
                });
              }}
            />
          </label>
        </div>
        <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-t2 shrink-0 text-xs">項目說明</span>
          <input
            type="text"
            className="input-theme w-full max-w-xl rounded px-3 py-2 text-sm"
            value={option.benefitNote ?? ""}
            maxLength={100}
            placeholder="例：學雜費減免"
            onChange={(event) => updateOption(option.id, { benefitNote: event.target.value })}
          />
        </label>
        <details className="mt-2">
          <summary className="text-t2 flex cursor-pointer list-none items-center gap-1 text-xs">
            <DisclosureArrow />
            進階選項（{option.fields.length}）
          </summary>
          <div className="mt-2 space-y-2">
            {option.fields.map((field) => (
              <div key={field.id} className="border-themed bg-surface rounded-md border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="input-theme min-w-32 flex-1 rounded px-3 py-2 text-sm"
                    value={field.label}
                    maxLength={40}
                    aria-label="進階選項名稱"
                    onChange={(event) =>
                      updateField(option.id, field.id, { label: event.target.value })
                    }
                  />
                  <select
                    className="input-theme rounded px-3 py-2 text-sm"
                    value={field.type}
                    aria-label="進階選項型態"
                    onChange={(event) => {
                      const nextType = event.target.value as IdentityFieldDef["type"];
                      updateField(option.id, field.id, {
                        type: nextType,
                        matchTaxId: nextType === "text" ? field.matchTaxId === true : false,
                      });
                    }}
                  >
                    <option value="select">下拉單選</option>
                    <option value="checkbox">勾選</option>
                    <option value="text">文字</option>
                  </select>
                  <label className="text-t2 flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={field.required}
                      onChange={(event) =>
                        updateField(option.id, field.id, { required: event.target.checked })
                      }
                    />
                    必填
                  </label>
                  <button
                    type="button"
                    className="text-danger rounded px-2 py-1 text-xs"
                    onClick={() => removeField(option.id, field.id)}
                  >
                    刪除
                  </button>
                </div>
                {option.taxInquiry && field.type === "text" && (
                  <label className="text-t2 mt-2 flex items-start gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={field.matchTaxId === true}
                      onChange={(event) =>
                        updateField(option.id, field.id, { matchTaxId: event.target.checked })
                      }
                    />
                    利用此欄檢核與財稅查調者的身分證字號是否相符
                  </label>
                )}
                {field.type !== "text" && (
                  <div className="mt-1 space-y-1">
                    <span className="text-t3 block text-xs">
                      選項清單（項目代碼＋項目名稱；下拉＝單選、勾選＝可多選）
                    </span>
                    {field.options.map((item, optionIndex) => (
                      <div
                        key={`${field.id}-${optionIndex}`}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input
                          className="input-theme w-24 rounded px-2 py-1.5 text-sm"
                          placeholder="代碼"
                          value={item.code}
                          maxLength={20}
                          aria-label="項目代碼"
                          onChange={(event) =>
                            updateFieldOption(option.id, field.id, optionIndex, {
                              code: event.target.value,
                            })
                          }
                        />
                        <input
                          className="input-theme min-w-40 flex-1 rounded px-2 py-1.5 text-sm"
                          placeholder="項目名稱"
                          value={item.name}
                          maxLength={100}
                          aria-label="項目名稱"
                          onChange={(event) =>
                            updateFieldOption(option.id, field.id, optionIndex, {
                              name: event.target.value,
                            })
                          }
                        />
                        <button
                          type="button"
                          className="text-danger rounded px-2 py-1 text-xs"
                          onClick={() => removeFieldOption(option.id, field.id, optionIndex)}
                        >
                          刪除
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn-theme rounded px-3 py-1 text-xs"
                      onClick={() => addFieldOption(option.id, field.id)}
                    >
                      新增選項
                    </button>
                  </div>
                )}
              </div>
            ))}
            <button
              type="button"
              className="btn-theme rounded px-3 py-1 text-xs"
              onClick={() => addField(option.id)}
            >
              新增進階選項
            </button>
          </div>
        </details>
          </div>
        </div>
      </div>
    );
  };

  const pageCount = useMemo(() => {
    if (!rows) return 0;
    return Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  }, [rows]);

  const pageRows = useMemo(() => {
    if (!rows) return [];
    return rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  }, [rows, page]);

  if (loading) {
    return <p className="text-t2 p-4 text-sm">載入中…</p>;
  }
  if (!form) {
    return <p className="text-danger p-4 text-sm">無法載入設定，請重新整理。</p>;
  }

  const enabledOptions = form.identityOptions.filter((option) => option.enabled);
  const disabledOptions = form.identityOptions.filter((option) => !option.enabled);
  const canConfigure = permissions.includes("configure");
  const canViewProgress = permissions.some(
    (code) => code === "configure" || code === "viewRecords" || code === "taxInquiry"
  );
  const canExport = permissions.includes("export");

  return (
    <div className={embedded ? "space-y-4" : "content-width mx-auto space-y-4"}>
      <Toast message={toast} onClose={() => setToast(null)} />

      {canAssignManagers && <InquiryManagersCard onNotify={setToast} />}

      {canConfigure && (
      <details className="border border-themed bg-card rounded-lg p-4">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
          <h2 className="text-warning flex items-center gap-2 text-base font-bold">
            <DisclosureArrow />
            管理規則
          </h2>
        </summary>

        <div className="mt-3 space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              className="btn-primary rounded px-4 py-2 text-sm disabled:opacity-50"
              disabled={saving}
              onClick={() => void save()}
            >
              {saving ? "儲存中…" : "儲存設定"}
            </button>
          </div>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={form.enabled}
              onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
            />
            <span>
              <span className="text-t1 block text-base font-bold">啟用本功能</span>
              <span className="text-t3 block text-xs">
                關閉後學生／教職員／家長端只顯示維護說明，資料仍保留。
              </span>
            </span>
          </label>

          <div className="border-themed rounded-md border p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-t2 text-base font-bold">身分別選項（依序顯示）</p>
              <span className="text-t3 text-xs">共 {enabledOptions.length} 項</span>
            </div>
            <div className="space-y-2">
              {enabledOptions.map((option) => renderOptionCard(option, enabledOptions))}
              {enabledOptions.length === 0 && (
                <span className="text-t3 text-xs">目前沒有開放勾選的身分別。</span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                className="input-theme min-w-40 flex-1 rounded px-3 py-2 text-sm"
                placeholder="新增身分別（例：僑生）"
                value={optionInput}
                maxLength={40}
                onChange={(event) => setOptionInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addOption();
                  }
                }}
              />
              <button type="button" className="btn-theme rounded px-3 py-2 text-sm" onClick={addOption}>
                新增
              </button>
            </div>
            <p className="text-t3 mt-2 text-xs">
              互斥群組填相同代號的身分別，學生只能擇一勾選（例：低收入戶子女與中低收入戶子女同為
              lowIncome）。設為唯一選項的身分別被學生勾選後，其他身分別會停用並清空其他勾選與輸入；同一時間僅能有一個唯一選項。
            </p>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              className="btn-primary rounded px-4 py-2 text-sm disabled:opacity-50"
              disabled={saving}
              onClick={() => void save()}
            >
              {saving ? "儲存中…" : "儲存設定"}
            </button>
          </div>

          <div className="border-themed mt-2 rounded-md border border-dashed p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-t2 text-base font-bold">候選區</p>
              <span className="text-t3 text-xs">共 {disabledOptions.length} 項</span>
            </div>
            <p className="text-t3 mb-2 text-xs">
              取消「開放勾選」並儲存後，身分別會移到這裡；重新勾選「開放勾選」即可回到上方清單。
            </p>
            <div className="space-y-2">
              {disabledOptions.map((option) => renderOptionCard(option, disabledOptions))}
              {disabledOptions.length === 0 && (
                <span className="text-t3 text-xs">目前沒有候選項目。</span>
              )}
            </div>
          </div>
        </div>
      </details>
      )}

      {SHOW_LEGACY_INQUIRY_CARDS && (
        <>
      <details open className="border border-themed bg-card rounded-lg p-4">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
          <h2 className="text-t1 flex items-center gap-2 text-base font-bold">
            <DisclosureArrow />
            本次查調
          </h2>
        </summary>

        <div className="mt-3 space-y-4">
      <section className="border border-themed bg-card rounded-lg p-4">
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
            <div key={String(label)} className="border-themed bg-surface rounded-md border px-3 py-2">
              <p className="text-t3 text-xs">{label}</p>
              <p className="text-t1 text-lg font-semibold">{value}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border border-themed bg-card rounded-lg p-4">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-t1 text-base font-bold">確認名冊</h2>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">
              <span className="text-t2 mb-1 block text-xs">班級代碼（可留空＝全部）</span>
              <input
                className="input-theme w-40 rounded px-3 py-2 text-sm"
                value={classCode}
                onChange={(event) => setClassCode(event.target.value)}
                placeholder="例：301"
              />
            </label>
            <button type="button" className="btn-theme rounded px-3 py-2 text-sm" onClick={() => void loadRows()}>
              載入名冊
            </button>
            <a
              className="btn-primary rounded px-3 py-2 text-sm"
              href={`${apiBase}?format=csv${
                classCode.trim() ? `&classCode=${encodeURIComponent(classCode.trim())}` : ""
              }`}
            >
              匯出查調名冊
            </a>
          </div>
        </div>

        {!rows ? (
          <p className="text-t3 text-sm">尚未載入名冊。</p>
        ) : rows.length === 0 ? (
          <p className="text-t3 text-sm">目前沒有資料。</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-sm">
                <thead>
                  <tr className="bg-surface text-t2">
                    <th className="border border-themed px-2 py-2 text-left">班級</th>
                    <th className="border border-themed px-2 py-2 text-left">座號</th>
                    <th className="border border-themed px-2 py-2 text-left">姓名</th>
                    <th className="border border-themed px-2 py-2 text-left">註冊身分</th>
                    <th className="border border-themed px-2 py-2 text-left">確認</th>
                    <th className="border border-themed px-2 py-2 text-left">財稅查調</th>
                    <th className="border border-themed px-2 py-2 text-left">更新</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr key={row.studentUid}>
                      <td className="border border-themed px-2 py-2">{row.className || row.classCode}</td>
                      <td className="border border-themed px-2 py-2">{row.seatNo || "—"}</td>
                      <td className="border border-themed text-t1 px-2 py-2">{row.studentName || "—"}</td>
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
                        {row.status === "missing" ? "未填寫" : CONFIRMATION_STATUS_LABELS[row.status]}
                      </td>
                      <td className="border border-themed px-2 py-2">
                        {TAX_INQUIRY_STATUS_LABELS[row.taxInquiry.status]}
                      </td>
                      <td className="border border-themed px-2 py-2 text-xs">
                        {formatDateTime(row.updatedAt || null)}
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
        </div>
      </details>

      <details className="border border-themed bg-card rounded-lg p-4">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
          <h2 className="text-t1 flex items-center gap-2 text-base font-bold">
            <DisclosureArrow />
            管理舊查調
          </h2>
        </summary>
        <div className="mt-3">
          <p className="text-t3 text-sm">目前尚無舊查調資料。</p>
        </div>
      </details>
        </>
      )}

      <section className="border border-themed bg-card rounded-lg p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {canConfigure ? (
            <button
              type="button"
              className="btn-primary rounded px-4 py-2 text-sm disabled:opacity-50"
              onClick={openCreateBatch}
              disabled={loading}
            >
              發起查調
            </button>
          ) : (
            <h2 className="text-t1 text-base font-bold">查調條目</h2>
          )}
          <span className="text-t3 text-xs">
            {batches
              ? `共 ${batches.length} 筆（進行中 ${
                  batches.filter((item) => item.status === "active").length
                } 筆）`
              : "載入中…"}
          </span>
        </div>
        {!batches ? (
          <p className="text-t3 text-sm">載入查調條目中…</p>
        ) : batches.length === 0 ? (
          <p className="text-t3 text-sm">
            {canConfigure
              ? "尚未發起任何查調，請按「發起查調」建立第一筆。"
              : "尚未發起任何查調。"}
          </p>
        ) : (
          <ul className="space-y-2">
            {batches.map((batch) => (
              <li key={batch.id} className="border-themed bg-surface rounded-md border">
                <div className="flex flex-wrap items-start justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-t1 text-base font-bold break-words">{batch.name}</span>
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
                      建立 {formatDateTime(batch.createdAt)}
                      {batch.createdByName ? `（${batch.createdByName}）` : ""}
                      {batch.status === "archived" && batch.archivedAt
                        ? ` · 封存 ${formatDateTime(batch.archivedAt)}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {canConfigure && (
                      <button
                        type="button"
                        className="btn-theme rounded px-3 py-1 text-xs"
                        onClick={() => openEditBatch(batch)}
                      >
                        編輯
                      </button>
                    )}
                    {canViewProgress && (
                      <a
                        className="btn-theme rounded px-3 py-1 text-xs"
                        href={`${progressHrefBase}?batch=${encodeURIComponent(batch.id)}`}
                      >
                        查調進度
                      </a>
                    )}
                    {canExport && (
                      <a
                        className="btn-theme rounded px-3 py-1 text-xs"
                        href={`${apiBase}?format=csv&batch=${encodeURIComponent(batch.id)}&scope=all`}
                      >
                        匯出
                      </a>
                    )}
                    {canConfigure && batch.status === "active" && (
                      <button
                        type="button"
                        className="btn-theme rounded px-3 py-1 text-xs"
                        onClick={() => setBatchConfirm({ action: "archive", batch })}
                      >
                        封存
                      </button>
                    )}
                    {canConfigure && batch.status === "archived" && (
                      <button
                        type="button"
                        className="btn-theme rounded px-3 py-1 text-xs"
                        onClick={() => setBatchConfirm({ action: "unarchive", batch })}
                      >
                        解封存
                      </button>
                    )}
                    {canConfigure && (
                      <button
                        type="button"
                        className="btn-danger rounded px-3 py-1 text-xs"
                        onClick={() => setBatchConfirm({ action: "delete", batch })}
                      >
                        刪除
                      </button>
                    )}
                  </div>
                </div>

                {editBatchId === batch.id && editForm && (
                  <div className="border-themed space-y-4 border-t px-3 pt-3 pb-3">
                    <label className="block">
                      <span className="text-t2 mb-1 block text-sm font-bold">查調名稱</span>
                      <input
                        type="text"
                        className="input-theme w-full rounded px-3 py-2 text-sm"
                        value={editForm.name}
                        maxLength={BATCH_NAME_MAX}
                        onChange={(event) =>
                          setEditForm((prev) => (prev ? { ...prev, name: event.target.value } : prev))
                        }
                        aria-label="查調名稱"
                      />
                    </label>

                    <InquiryTargetEditor
                      apiBase={apiBase}
                      value={editForm.inquiryTargets}
                      onChange={(inquiryTargets) =>
                        setEditForm((prev) => (prev ? { ...prev, inquiryTargets } : prev))
                      }
                    />

                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-t2 mb-1 block text-sm font-bold">確認開放時間</span>
                        <input
                          type="datetime-local"
                          className="input-theme w-full rounded px-3 py-2 text-sm"
                          value={editForm.openAt}
                          onChange={(event) =>
                            setEditForm((prev) =>
                              prev ? { ...prev, openAt: event.target.value } : prev
                            )
                          }
                        />
                      </label>
                      <label className="block">
                        <span className="text-t2 mb-1 block text-sm font-bold">確認截止時間</span>
                        <input
                          type="datetime-local"
                          className="input-theme w-full rounded px-3 py-2 text-sm"
                          value={editForm.closeAt}
                          onChange={(event) =>
                            setEditForm((prev) =>
                              prev ? { ...prev, closeAt: event.target.value } : prev
                            )
                          }
                        />
                      </label>
                    </div>
                    <p className="text-t3 text-xs">
                      目前狀態：
                      {
                        IDENTITY_WINDOW_LABELS[
                          windowStateOf({
                            openAt: fromDateTimeLocal(editForm.openAt),
                            closeAt: fromDateTimeLocal(editForm.closeAt),
                          })
                        ]
                      }
                      （未設定開放時間＝學生端唯讀）
                    </p>

                    <label className="block">
                      <span className="text-t2 mb-1 block text-sm font-bold">實施說明</span>
                      <RichTextEditor
                        value={editForm.instructions}
                        onChange={(instructions) =>
                          setEditForm((prev) => (prev ? { ...prev, instructions } : prev))
                        }
                        maxLength={2000}
                        placeholder="提供給學生與家長閱讀的說明"
                        ariaLabel="實施說明"
                      />
                    </label>

                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        className="btn-theme rounded px-4 py-2 text-sm disabled:opacity-50"
                        onClick={cancelBatchEdit}
                        disabled={batchSaving}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn-primary rounded px-4 py-2 text-sm disabled:opacity-50"
                        onClick={() => void saveBatchEdit()}
                        disabled={batchSaving || !editForm.name.trim()}
                      >
                        {batchSaving ? "儲存中…" : "儲存查調"}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {batchDialog && (
        <BatchNameDialog
          initialName={batchDialog.name}
          saving={batchSaving}
          onCancel={() => {
            if (!batchSaving) setBatchDialog(null);
          }}
          onSubmit={(name) => void submitBatchDialog(name)}
        />
      )}
      {batchConfirm && (
        <BatchConfirmDialog
          action={batchConfirm.action}
          batchName={batchConfirm.batch.name}
          saving={batchSaving}
          onCancel={() => {
            if (!batchSaving) setBatchConfirm(null);
          }}
          onConfirm={() => void confirmBatchAction()}
        />
      )}
    </div>
  );
}

function BatchNameDialog({
  initialName,
  saving,
  onCancel,
  onSubmit,
}: {
  initialName: string;
  saving: boolean;
  onCancel: () => void;
  onSubmit: (name: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(initialName);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-name-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onCancel();
      }}
      className="border-themed bg-card text-t1 max-w-md overflow-y-auto rounded-lg border p-4 shadow-lg"
      style={{ margin: "auto", width: "calc(100% - 2rem)" }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(name);
        }}
      >
        <h2 id="batch-name-dialog-title" className="text-base font-bold">
          發起查調
        </h2>
        <label className="mt-3 block text-sm">
          <span className="text-t2 mb-1 block text-xs">查調名稱</span>
          <input
            className="input-theme w-full rounded px-3 py-2 text-sm"
            value={name}
            maxLength={BATCH_NAME_MAX}
            onChange={(event) => setName(event.target.value)}
            autoFocus
            placeholder="例：115-1 第1次查調"
          />
        </label>
        <p className="text-t3 mt-2 text-xs">最多 {BATCH_NAME_MAX} 字。</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="btn-theme rounded px-4 py-2 text-sm disabled:opacity-50"
            onClick={onCancel}
            disabled={saving}
          >
            取消
          </button>
          <button
            type="submit"
            className="btn-primary rounded px-4 py-2 text-sm disabled:opacity-50"
            disabled={saving || !name.trim()}
          >
            {saving ? "建立中…" : "建立"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function BatchConfirmDialog({
  action,
  batchName,
  saving,
  onCancel,
  onConfirm,
}: {
  action: "archive" | "unarchive" | "delete";
  batchName: string;
  saving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const actionLabel =
    action === "archive" ? "封存" : action === "unarchive" ? "解封存" : "刪除";
  const dialogTitle =
    action === "archive" ? "封存查調" : action === "unarchive" ? "解封存查調" : "刪除查調";
  const description =
    action === "archive"
      ? "封存後條目與學生紀錄仍會保留供查閱，但學生端改為唯讀、無法再修改。"
      : action === "unarchive"
        ? "解封存後條目恢復為進行中，學生端與管理端可依原設定繼續填寫與編輯。"
        : "刪除後此查調條目與其底下所有學生的確認紀錄都會一併刪除，且無法復原。";

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="batch-confirm-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onCancel();
      }}
      className="border-themed bg-card text-t1 max-w-md overflow-y-auto rounded-lg border p-4 shadow-lg"
      style={{ margin: "auto", width: "calc(100% - 2rem)" }}
    >
      <h2 id="batch-confirm-dialog-title" className="text-base font-bold">
        {dialogTitle}
      </h2>
      <p className="text-t2 mt-2 text-sm">
        確定要{actionLabel}「{batchName}」嗎？
      </p>
      <p className="text-t3 mt-1 text-xs">{description}</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className="btn-theme rounded px-4 py-2 text-sm disabled:opacity-50"
          onClick={onCancel}
          disabled={saving}
        >
          取消
        </button>
        <button
          type="button"
          className={
            action === "delete"
              ? "btn-danger rounded px-4 py-2 text-sm disabled:opacity-50"
              : "btn-primary rounded px-4 py-2 text-sm disabled:opacity-50"
          }
          onClick={onConfirm}
          disabled={saving}
        >
          {saving ? "處理中…" : actionLabel}
        </button>
      </div>
    </dialog>
  );
}
