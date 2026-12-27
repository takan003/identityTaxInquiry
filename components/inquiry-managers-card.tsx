"use client";

import { useEffect, useState } from "react";
import DisclosureArrow from "@/components/DisclosureArrow";
import RevealListCard from "@/components/RevealListCard";
import type { ToastMessage } from "@/components/Toast";
import { useDataSaver } from "@/lib/data-saver";
import { ROSTER_ROLES, type RosterRole } from "@/types/roster";
import { STAFF_ATTRIBUTES } from "@/types/users";
import { IDENTITY_TAX_INQUIRY_VALUE } from "../types/identity-tax-inquiry";

/** 主程式「功能模組管理」管理人員 API（與 /admin/modules 共用同一份指派資料） */
const MANAGERS_API = "/api/admin/feature-modules/managers";

interface ManagerPermissionDef {
  value: string;
  label: string;
}

interface ManagerRow {
  uid: string;
  role: RosterRole;
  name: string;
  email: string;
  account: string;
  permissions: string[];
  attribute?: string;
  unit?: string;
  title?: string;
  grade?: string;
  classCode?: string;
  className?: string;
  studentId?: string;
  rollNo?: string;
  studentName?: string;
}

/** 可被指派承辦的身分（管理員恆為全權、不列入指派） */
const DELEGATABLE_ROLES = ROSTER_ROLES.filter((roster) => roster.value !== "admin");

/** 學生候選搜尋欄位（班號／學號／姓名） */
const STUDENT_SEARCH_FIELDS = [
  { value: "rollNo", label: "班號" },
  { value: "studentId", label: "學號" },
  { value: "name", label: "姓名" },
] as const;

function roleLabel(role: RosterRole): string {
  return ROSTER_ROLES.find((item) => item.value === role)?.label || role;
}

/**
 * 管理頁第一張卡片「設定承辦人員」（僅管理員看得到）：
 * 指派非管理員身分承辦本功能，並勾選其可使用的功能。
 * 指派資料寫入各身分名冊條目的 managedModules（與主程式 /admin/modules 相同），
 * 因此由主程式 API 把關、稽核與生效。
 */
export default function InquiryManagersCard({
  onNotify,
}: {
  onNotify: (message: ToastMessage) => void;
}) {
  const [opened, setOpened] = useState(false);

  return (
    <details
      className="border border-themed bg-card rounded-lg p-4"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
        <h2 className="text-warning flex items-center gap-2 text-base font-bold">
          <DisclosureArrow />
          設定承辦人員
        </h2>
      </summary>
      {opened && <ManagerPanel onNotify={onNotify} />}
    </details>
  );
}

/**
 * 承辦人員指派區（展開後才載入，避免未使用時多讀名冊）：
 * 列出已指派的承辦人員與各功能勾選 → 可即時調整或移除；
 * 新增承辦人員：選身分 → 選人（教職員可依屬性篩選；省流模式先顯示人數）→ 勾選功能 → 指派。
 */
function ManagerPanel({ onNotify }: { onNotify: (message: ToastMessage) => void }) {
  const [managers, setManagers] = useState<ManagerRow[] | null>(null);
  const [permissionDefs, setPermissionDefs] = useState<ManagerPermissionDef[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [searchRole, setSearchRole] = useState<RosterRole>("staff");
  const [searchQ, setSearchQ] = useState("");
  const [searchField, setSearchField] =
    useState<(typeof STUDENT_SEARCH_FIELDS)[number]["value"]>("name");
  const [staffAttribute, setStaffAttribute] = useState("");
  const [candidates, setCandidates] = useState<ManagerRow[] | null>(null);
  const [draftPerms, setDraftPerms] = useState<Record<string, boolean>>({});
  /** 省流閘門：教職員候選名單是否已由使用者按下「顯示列表」 */
  const [staffRevealed, setStaffRevealed] = useState(false);
  /** 省流模式下的候選人數（count 聚合，不載入名單） */
  const [staffCandidateCount, setStaffCandidateCount] = useState<number | null>(null);
  const { ready: saverReady, saverOn } = useDataSaver();

  async function loadManagers() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `${MANAGERS_API}?module=${encodeURIComponent(IDENTITY_TAX_INQUIRY_VALUE)}`,
        { cache: "no-store" }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || `載入失敗（HTTP ${res.status}）`);
      }
      setManagers(Array.isArray(data.managers) ? data.managers : []);
      setPermissionDefs(Array.isArray(data.permissionDefs) ? data.permissionDefs : []);
    } catch (e) {
      setManagers([]);
      setError(e instanceof Error ? e.message : "載入失敗");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void loadManagers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function search() {
    const q = searchQ.trim();
    if (!q) return;
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({
        module: IDENTITY_TAX_INQUIRY_VALUE,
        role: searchRole,
        q,
      });
      if (searchRole === "student") params.set("field", searchField);
      const res = await fetch(`${MANAGERS_API}?${params.toString()}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || `搜尋失敗（HTTP ${res.status}）`);
      }
      setCandidates(Array.isArray(data.people) ? data.people : []);
    } catch (e) {
      setCandidates([]);
      setError(e instanceof Error ? e.message : "搜尋失敗");
    } finally {
      setBusy(false);
    }
  }

  /** 教職員候選名單：列出當期名冊，可依屬性篩選（不需輸入關鍵字） */
  async function loadStaffCandidates(attribute: string) {
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({
        module: IDENTITY_TAX_INQUIRY_VALUE,
        role: "staff",
      });
      if (attribute) params.set("attribute", attribute);
      const res = await fetch(`${MANAGERS_API}?${params.toString()}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || `載入候選名單失敗（HTTP ${res.status}）`);
      }
      setCandidates(Array.isArray(data.people) ? data.people : []);
    } catch (e) {
      setCandidates([]);
      setError(e instanceof Error ? e.message : "載入候選名單失敗");
    } finally {
      setBusy(false);
    }
  }

  // 省流模式：以 count 聚合取得候選人數，供「顯示候選人員列表」按鈕顯示總數
  useEffect(() => {
    if (!saverReady || !saverOn || searchRole !== "staff") return;
    let cancelled = false;
    const params = new URLSearchParams({
      module: IDENTITY_TAX_INQUIRY_VALUE,
      role: "staff",
      summary: "count",
    });
    if (staffAttribute) params.set("attribute", staffAttribute);
    void fetch(`${MANAGERS_API}?${params.toString()}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.success) return;
        setStaffCandidateCount(typeof data.count === "number" ? data.count : null);
      })
      .catch(() => {
        /* 人數僅為提示，失敗時不阻擋手動顯示 */
      });
    return () => {
      cancelled = true;
    };
  }, [saverReady, saverOn, searchRole, staffAttribute]);

  // 教職員候選名單：省流模式須等使用者按下「顯示列表」才載入；一般模式自動載入
  useEffect(() => {
    if (searchRole !== "staff") return;
    // 設定尚未判定前不得載入，否則省流模式下會白打一發請求
    if (!saverReady) return;
    if (saverOn && !staffRevealed) return;
    void loadStaffCandidates(staffAttribute);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchRole, staffAttribute, saverReady, saverOn, staffRevealed]);

  /** 指派／更新一個人的子權限：以呼叫端算好的 permissions 為準 */
  async function assign(person: ManagerRow) {
    const permissions = person.permissions.filter((code) =>
      permissionDefs.some((def) => def.value === code)
    );
    if (permissions.length === 0) {
      onNotify({ kind: "error", text: "請至少勾選一項功能" });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(MANAGERS_API, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          module: IDENTITY_TAX_INQUIRY_VALUE,
          uid: person.uid,
          role: person.role,
          permissions,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || `指派失敗（HTTP ${res.status}）`);
      }
      await loadManagers();
      setDraftPerms({});
      if (searchRole === "staff" && (!saverOn || staffRevealed)) {
        await loadStaffCandidates(staffAttribute);
      } else if (searchRole !== "staff" && searchQ.trim()) {
        await search();
      }
      onNotify({ kind: "success", text: "已更新承辦人員指派" });
    } catch (e) {
      onNotify({ kind: "error", text: e instanceof Error ? e.message : "指派失敗" });
    } finally {
      setBusy(false);
    }
  }

  async function remove(person: ManagerRow) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        `${MANAGERS_API}?module=${encodeURIComponent(IDENTITY_TAX_INQUIRY_VALUE)}&uid=${encodeURIComponent(person.uid)}&role=${person.role}`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || `移除失敗（HTTP ${res.status}）`);
      }
      await loadManagers();
      if (searchRole === "staff" && (!saverOn || staffRevealed)) {
        await loadStaffCandidates(staffAttribute);
      } else if (searchRole !== "staff" && searchQ.trim()) {
        await search();
      }
      onNotify({ kind: "success", text: "已移除承辦人員指派" });
    } catch (e) {
      onNotify({ kind: "error", text: e instanceof Error ? e.message : "移除失敗" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-3">
      <div className="space-y-1">
        <p className="text-t2 text-sm font-medium">
          承辦人員（指定非管理員身分承辦本功能；管理員本身恆為全權、不需指派）
        </p>
        <p className="text-t3 text-xs">
          勾選承辦人員可使用的功能，變更立即生效；指派結果與主程式「功能模組管理」的管理人員設定共用。
        </p>
      </div>

      {error && (
        <p className="text-danger text-xs" role="alert">
          {error}
        </p>
      )}

      <div className="border-themed space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-t2 text-sm font-bold">目前承辦人員</p>
          <span className="text-t3 text-xs">
            {managers === null ? "" : `共 ${managers.length} 位`}
          </span>
        </div>
        {managers === null ? (
          <p className="text-t3 text-xs">承辦人員載入中...</p>
        ) : managers.length === 0 ? (
          <p className="text-t3 text-xs">目前無被指定的承辦人員。</p>
        ) : (
          <ul className="space-y-2">
            {managers.map((person) => (
              <li
                key={`${person.role}:${person.uid}`}
                className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center"
              >
                <span className="text-t1 whitespace-nowrap">
                  [{roleLabel(person.role)}] {person.name}
                  <span className="text-t3 ml-1 text-xs">
                    {person.account || person.email}
                  </span>
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-1">
                  {permissionDefs.map((def) => (
                    <label
                      key={def.value}
                      className="text-t2 inline-flex items-center gap-1 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={person.permissions.includes(def.value)}
                        disabled={busy}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? [...person.permissions, def.value]
                            : person.permissions.filter((code) => code !== def.value);
                          void assign({ ...person, permissions: next });
                        }}
                        className="accent-current"
                      />
                      {def.label}
                    </label>
                  ))}
                </span>
                <button
                  type="button"
                  onClick={() => void remove(person)}
                  disabled={busy}
                  className="btn-danger cursor-pointer rounded px-2 py-1 text-xs disabled:opacity-50 sm:ml-auto"
                >
                  移除
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-themed space-y-2 rounded-md border p-3">
        <p className="text-t2 text-sm font-bold">新增承辦人員</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <select
            value={searchRole}
            onChange={(event) => {
              const next = event.target.value as RosterRole;
              setSearchRole(next);
              setCandidates(null);
              setSearchQ("");
              setDraftPerms({});
            }}
            className="input-theme rounded px-2 py-1 text-sm"
            disabled={busy}
            aria-label="選擇承辦人員身分"
          >
            {DELEGATABLE_ROLES.map((roster) => (
              <option key={roster.value} value={roster.value}>
                {roster.label}
              </option>
            ))}
          </select>
          {searchRole === "staff" ? (
            <>
              <select
                value={staffAttribute}
                onChange={(event) => {
                  setStaffAttribute(event.target.value);
                  setCandidates(null);
                  setDraftPerms({});
                }}
                className="input-theme rounded px-2 py-1 text-sm"
                disabled={busy}
                aria-label="依屬性篩選教職員"
              >
                <option value="">全部屬性</option>
                {STAFF_ATTRIBUTES.map((attribute) => (
                  <option key={attribute} value={attribute}>
                    {attribute}
                  </option>
                ))}
              </select>
              <span className="text-t3 text-xs">候選人員名單（依屬性篩選）</span>
            </>
          ) : (
            <>
              {searchRole === "student" && (
                <select
                  value={searchField}
                  onChange={(event) =>
                    setSearchField(
                      event.target.value as (typeof STUDENT_SEARCH_FIELDS)[number]["value"]
                    )
                  }
                  className="input-theme rounded px-2 py-1 text-sm"
                  disabled={busy}
                  aria-label="選擇搜尋欄位"
                >
                  {STUDENT_SEARCH_FIELDS.map((field) => (
                    <option key={field.value} value={field.value}>
                      {field.label}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={searchQ}
                onChange={(event) => setSearchQ(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void search();
                  }
                }}
                placeholder={
                  searchRole === "student"
                    ? `輸入${STUDENT_SEARCH_FIELDS.find((field) => field.value === searchField)?.label ?? "姓名"}（精確比對）`
                    : "輸入帳號或姓名（精確比對）"
                }
                className="input-theme flex-1 rounded px-2 py-1 text-sm"
                disabled={busy}
                aria-label="搜尋承辦人員候選人"
              />
              <button
                type="button"
                onClick={() => void search()}
                disabled={busy || !searchQ.trim()}
                className="btn-theme cursor-pointer rounded px-3 py-1 text-xs disabled:opacity-50"
              >
                搜尋
              </button>
            </>
          )}
        </div>
        {searchRole === "staff" && saverOn && !staffRevealed ? (
          <div className="border border-themed bg-card rounded-lg">
            <RevealListCard
              label="候選人員"
              onReveal={() => setStaffRevealed(true)}
              summary={
                staffCandidateCount === null
                  ? undefined
                  : `目前候選 ${staffCandidateCount} 人${
                      staffAttribute ? `（${staffAttribute}）` : ""
                    }`
              }
            />
          </div>
        ) : (
          candidates !== null &&
          (candidates.length === 0 ? (
            <p className="text-t3 text-xs">查無符合的當期名冊條目。</p>
          ) : (
            <ul className="max-h-96 space-y-2 overflow-y-auto">
              {candidates.map((person) => {
                const existing = managers?.find(
                  (m) => m.uid === person.uid && m.role === person.role
                );
                const allChecked =
                  permissionDefs.length > 0 &&
                  permissionDefs.every(
                    (def) =>
                      draftPerms[`${person.uid}:${def.value}`] ??
                      existing?.permissions.includes(def.value) ??
                      false
                  );
                const meta =
                  person.role === "staff"
                    ? [person.attribute, person.unit, person.title].filter(Boolean).join("／")
                    : person.role === "student"
                      ? [
                          person.className || person.classCode,
                          person.studentId ? `學號 ${person.studentId}` : "",
                          person.rollNo ? `班號 ${person.rollNo}` : "",
                        ]
                          .filter(Boolean)
                          .join("／")
                      : person.studentName
                        ? `子女：${person.studentName}`
                        : "";
                return (
                  <li
                    key={`${person.role}:${person.uid}`}
                    className="border-themed flex flex-col gap-2 rounded border p-2 text-sm sm:flex-row sm:items-center"
                  >
                    <span className="text-t1">
                      [{roleLabel(person.role)}] {person.name}
                      <span className="text-t3 ml-1 text-xs">
                        {person.account || person.email}
                      </span>
                      {meta && <span className="text-t3 ml-1 text-xs">{meta}</span>}
                      {existing && <span className="text-warning ml-1 text-xs">已指派</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {permissionDefs.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraftPerms((current) => {
                              const next = { ...current };
                              for (const def of permissionDefs) {
                                next[`${person.uid}:${def.value}`] = !allChecked;
                              }
                              return next;
                            })
                          }
                          disabled={busy}
                          className="btn-soft cursor-pointer rounded px-2 py-0.5 text-xs disabled:opacity-50"
                        >
                          {allChecked ? "取消全選" : "全選"}
                        </button>
                      )}
                      {permissionDefs.map((def) => (
                        <label
                          key={def.value}
                          className="text-t2 inline-flex items-center gap-1 text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={
                              draftPerms[`${person.uid}:${def.value}`] ??
                              existing?.permissions.includes(def.value) ??
                              false
                            }
                            disabled={busy}
                            onChange={(event) =>
                              setDraftPerms((current) => ({
                                ...current,
                                [`${person.uid}:${def.value}`]: event.target.checked,
                              }))
                            }
                            className="accent-current"
                          />
                          {def.label}
                        </label>
                      ))}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const permissions = permissionDefs
                          .filter(
                            (def) =>
                              draftPerms[`${person.uid}:${def.value}`] ??
                              existing?.permissions.includes(def.value) ??
                              false
                          )
                          .map((def) => def.value);
                        void assign({ ...person, permissions });
                      }}
                      disabled={busy || permissionDefs.length === 0}
                      className="btn-theme cursor-pointer rounded px-2 py-1 text-xs disabled:opacity-50 sm:ml-auto"
                    >
                      {existing ? "更新" : "指派"}
                    </button>
                  </li>
                );
              })}
            </ul>
          ))
        )}
      </div>
    </div>
  );
}
