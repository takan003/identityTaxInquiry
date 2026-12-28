"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type {
  InquiryTargetConfig,
  InquiryTargetOptions,
  InquiryTargetStudent,
} from "../types/identity-tax-inquiry";

/** 本次查調對象編輯（全校／年級／班級／個別學生）；只在使用者需要時載入清單與搜尋 */
export default function InquiryTargetEditor({
  value,
  onChange,
  apiBase = "/api/admin/identity-tax-inquiry",
}: {
  value: InquiryTargetConfig;
  onChange: (next: InquiryTargetConfig) => void;
  /** 管理 API 基底路徑（教職員承辦人使用 /api/staff/identity-tax-inquiry/manage） */
  apiBase?: string;
}) {
  const [targetOptions, setTargetOptions] = useState<InquiryTargetOptions | null>(null);
  const [targetOptionsError, setTargetOptionsError] = useState("");
  const [targetOptionsLoading, setTargetOptionsLoading] = useState(false);
  const [studentScope, setStudentScope] = useState("");
  const [studentQuery, setStudentQuery] = useState("");
  const [studentResults, setStudentResults] = useState<InquiryTargetStudent[] | null>(null);
  const [studentSearchScope, setStudentSearchScope] = useState("");
  const [studentSearchError, setStudentSearchError] = useState("");
  const [studentSearching, setStudentSearching] = useState(false);
  const targetOptionsRequested = useRef(false);
  const studentScopeCache = useRef<Map<string, InquiryTargetStudent[]>>(new Map());

  const labels = value.studentLabels ?? {};

  const ensureTargetOptions = useCallback(async () => {
    if (targetOptionsRequested.current) return;
    targetOptionsRequested.current = true;
    setTargetOptionsLoading(true);
    setTargetOptionsError("");
    try {
      const response = await fetch(`${apiBase}?mode=target-options`, {
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        targetOptionsRequested.current = false;
        setTargetOptionsError(data.message || "讀取年級／班級清單失敗");
        return;
      }
      setTargetOptions(data.options as InquiryTargetOptions);
    } catch {
      targetOptionsRequested.current = false;
      setTargetOptionsError("讀取年級／班級清單失敗");
    } finally {
      setTargetOptionsLoading(false);
    }
  }, [apiBase]);

  const update = (patch: Partial<InquiryTargetConfig>) => {
    onChange({ ...value, ...patch });
  };

  const toggleGroupTarget = (key: "grades" | "classes", target: string) => {
    const current = value[key];
    const next = current.includes(target)
      ? current.filter((item) => item !== target)
      : [...current, target];
    update({ [key]: next });
  };

  const filterStudents = (list: InquiryTargetStudent[], query: string) => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return list;
    return list.filter((student) =>
      [student.name, student.studentId, student.classCode, student.className, student.seatNo].some(
        (text) => text.toLowerCase().includes(keyword)
      )
    );
  };

  const runStudentSearch = async () => {
    const scope = studentScope.trim();
    if (!scope) {
      setStudentSearchError("請先選擇搜尋範圍（全校、年級或班級）");
      return;
    }
    setStudentSearchError("");
    let list = studentScopeCache.current.get(scope);
    if (!list) {
      setStudentSearching(true);
      try {
        const response = await fetch(
          `${apiBase}?mode=target-students&scope=${encodeURIComponent(scope)}`,
          { cache: "no-store" }
        );
        const data = await response.json();
        if (!response.ok || !data.success) {
          setStudentSearchError(data.message || "讀取學生失敗");
          return;
        }
        list = Array.isArray(data.students) ? (data.students as InquiryTargetStudent[]) : [];
        studentScopeCache.current.set(scope, list);
      } catch {
        setStudentSearchError("讀取學生失敗");
        return;
      } finally {
        setStudentSearching(false);
      }
    }
    setStudentSearchScope(scope);
    setStudentResults(filterStudents(list, studentQuery));
  };

  const handleStudentQueryChange = (text: string) => {
    setStudentQuery(text);
    const scope = studentScope.trim();
    if (scope && scope === studentSearchScope && studentResults !== null) {
      const cached = studentScopeCache.current.get(scope);
      if (cached) setStudentResults(filterStudents(cached, text));
    }
  };

  const toggleStudentTarget = (student: InquiryTargetStudent) => {
    const current = value.students;
    const nextLabels = { ...labels };
    let next: string[];
    if (current.includes(student.uid)) {
      next = current.filter((uid) => uid !== student.uid);
      delete nextLabels[student.uid];
    } else {
      next = [...current, student.uid];
      nextLabels[student.uid] =
        `${student.className || student.classCode}${student.seatNo ? ` ${student.seatNo}號` : ""} ${student.name}`.trim();
    }
    update({ students: next, studentLabels: nextLabels });
  };

  const removeTargetStudent = (uid: string) => {
    const nextLabels = { ...labels };
    delete nextLabels[uid];
    update({
      students: value.students.filter((item) => item !== uid),
      studentLabels: nextLabels,
    });
  };

  const selectedStudentEntries = useMemo(
    () => value.students.map((uid) => ({ uid, label: labels[uid] || uid })),
    [labels, value.students]
  );

  return (
    <div className="border-themed rounded-md border p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-t2 text-base font-bold">本次查調對象</p>
        <span className="text-t3 text-xs">
          {value.allSchool
            ? "全校"
            : `年級 ${value.grades.length}、班級 ${value.classes.length}、學生 ${value.students.length}`}
        </span>
      </div>
      <p className="text-t3 mb-2 text-xs">
        指定本次需要辦理財稅查調的學生；未列入的學生仍可確認註冊身分，但不會列入財稅查調。
      </p>
      <label className="text-t1 flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={value.allSchool}
          onChange={(event) => {
            if (event.target.checked) {
              update({ allSchool: true, grades: [], classes: [], students: [], studentLabels: {} });
            } else {
              update({ allSchool: false });
              void ensureTargetOptions();
            }
          }}
        />
        全校
      </label>

      {!value.allSchool &&
        (targetOptionsError ? (
          <p className="text-danger mt-2 text-xs">
            {targetOptionsError}{" "}
            <button
              type="button"
              className="underline"
              onClick={() => {
                targetOptionsRequested.current = false;
                void ensureTargetOptions();
              }}
            >
              重試
            </button>
          </p>
        ) : !targetOptions ? (
          <p className="text-t3 mt-2 text-xs">
            {targetOptionsLoading ? "載入年級／班級清單中…" : ""}
          </p>
        ) : (
          <div className="mt-3 grid gap-3 lg:grid-cols-3">
            <div>
              <p className="text-t2 mb-1 text-sm font-medium">年級</p>
              <div className="border-themed bg-surface max-h-48 space-y-1 overflow-y-auto rounded border p-2 text-sm">
                {targetOptions.grades.length === 0 ? (
                  <span className="text-t3 text-xs">尚未設定年級資料</span>
                ) : (
                  targetOptions.grades.map((grade) => (
                    <label key={grade.value} className="text-t1 flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={value.grades.includes(grade.value)}
                        onChange={() => toggleGroupTarget("grades", grade.value)}
                      />
                      {grade.label}
                    </label>
                  ))
                )}
              </div>
            </div>

            <div>
              <p className="text-t2 mb-1 text-sm font-medium">班級</p>
              <div className="border-themed bg-surface max-h-48 space-y-1 overflow-y-auto rounded border p-2 text-sm">
                {targetOptions.classes.length === 0 ? (
                  <span className="text-t3 text-xs">尚未設定班級資料</span>
                ) : (
                  targetOptions.classes.map((item) => (
                    <label key={item.code} className="text-t1 flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={value.classes.includes(item.code)}
                        onChange={() => toggleGroupTarget("classes", item.code)}
                      />
                      {item.name === item.code ? item.code : `${item.name}（${item.code}）`}
                    </label>
                  ))
                )}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <p className="text-t2 text-sm font-medium">學生</p>
                {value.students.length > 0 && (
                  <button
                    type="button"
                    className="text-t3 text-xs underline"
                    onClick={() => update({ students: [], studentLabels: {} })}
                  >
                    清除已選
                  </button>
                )}
              </div>
              <select
                className="input-theme mb-2 w-full rounded px-2 py-1 text-sm"
                value={studentScope}
                aria-label="選擇學生搜尋範圍"
                onChange={(event) => {
                  setStudentScope(event.target.value);
                  setStudentResults(null);
                  setStudentSearchScope("");
                  setStudentSearchError("");
                }}
              >
                <option value="">選擇搜尋範圍</option>
                <option value="all">全校</option>
                {targetOptions.grades.length > 0 && (
                  <optgroup label="年級">
                    {targetOptions.grades.map((grade) => (
                      <option key={`grade:${grade.value}`} value={`grade:${grade.value}`}>
                        {grade.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {targetOptions.classes.length > 0 && (
                  <optgroup label="班級">
                    {targetOptions.classes.map((item) => (
                      <option key={`class:${item.code}`} value={`class:${item.code}`}>
                        {item.name === item.code ? item.code : `${item.name}（${item.code}）`}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <div className="mb-2 flex flex-wrap gap-2">
                <input
                  className="input-theme min-w-0 flex-1 rounded px-2 py-1 text-sm"
                  value={studentQuery}
                  onChange={(event) => handleStudentQueryChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void runStudentSearch();
                    }
                  }}
                  placeholder="姓名／學號／座號（可留空）"
                  aria-label="搜尋學生"
                />
                <button
                  type="button"
                  className="btn-theme rounded px-3 py-1 text-sm disabled:opacity-50"
                  disabled={studentSearching}
                  onClick={() => void runStudentSearch()}
                >
                  {studentSearching ? "搜尋中…" : "搜尋"}
                </button>
              </div>
              {studentSearchError && <p className="text-danger mb-1 text-xs">{studentSearchError}</p>}
              {selectedStudentEntries.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1">
                  {selectedStudentEntries.map((entry) => (
                    <button
                      key={entry.uid}
                      type="button"
                      className="border-themed bg-surface text-t1 rounded border px-2 py-0.5 text-xs"
                      title="點擊移除"
                      onClick={() => removeTargetStudent(entry.uid)}
                    >
                      {entry.label} ✕
                    </button>
                  ))}
                </div>
              )}
              {studentResults === null ? (
                <p className="text-t3 text-xs">
                  尚未載入學生；請選擇搜尋範圍後按「搜尋」或 Enter。
                </p>
              ) : (
                <div className="border-themed bg-surface max-h-48 space-y-1 overflow-y-auto rounded border p-2 text-sm">
                  {studentResults.length === 0 ? (
                    <span className="text-t3 text-xs">沒有符合的學生</span>
                  ) : (
                    studentResults.map((student) => (
                      <label key={student.uid} className="text-t1 flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={value.students.includes(student.uid)}
                          onChange={() => toggleStudentTarget(student)}
                        />
                        <span>
                          {student.className || student.classCode}
                          {student.seatNo ? ` ${student.seatNo}號` : ""} {student.name}
                          {student.studentId ? (
                            <span className="text-t3 text-xs">（{student.studentId}）</span>
                          ) : null}
                        </span>
                      </label>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
    </div>
  );
}
