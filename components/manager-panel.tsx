"use client";

import { useEffect, useState } from "react";
import DisclosureArrow from "@/components/DisclosureArrow";
import { fetchSession } from "@/lib/session";
import { FEATURE_MODULES } from "@/types/feature-modules";
import IdentityTaxInquiryAdminPage from "../admin/identity-tax-inquiry/page";
import {
  IDENTITY_TAX_INQUIRY_MANAGER_PERMISSIONS,
  IDENTITY_TAX_INQUIRY_VALUE,
} from "../types/identity-tax-inquiry";

/** 子權限中文標題：與「功能模組管理」頁同源（manifest 宣告，主程式註冊表提供） */
const PERMISSION_LABELS = (
  FEATURE_MODULES.find((item) => item.value === IDENTITY_TAX_INQUIRY_VALUE)?.managerPermissions ?? []
).reduce<Record<string, string>>((map, item) => {
  map[item.value] = item.label;
  return map;
}, {});

/**
 * 教職員頁的管理面板（比照 E／F 的 manager-panel）：
 * 非管理員教職員被指派本模組的管理子權限（session.delegatedModules）後，
 * 在自己的功能頁直接使用被授權的功能，不必前往 /admin（/admin 與 /api/admin 僅限管理員角色）。
 * 實際可用的卡片與按鈕由管理 API 回傳的 permissions 決定；未被指派者不渲染。
 */
export default function IdentityTaxInquiryManagerPanel() {
  // null＝尚未確認是否被指派；[]＝未被指派（不渲染）
  const [permissions, setPermissions] = useState<string[] | null>(null);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const session = await fetchSession(true).catch(() => null);
      if (cancelled) return;
      if (!session || session.role !== "staff") {
        setPermissions([]);
        return;
      }
      const grant = (session.delegatedModules ?? []).find(
        (item) => item.module === IDENTITY_TAX_INQUIRY_VALUE
      );
      const known = (grant?.permissions ?? []).filter((code) =>
        (IDENTITY_TAX_INQUIRY_MANAGER_PERMISSIONS as readonly string[]).includes(code)
      );
      setPermissions(known);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (permissions === null || permissions.length === 0) return null;

  return (
    <section className="content-width mb-4 print:hidden">
      <details
        className="border border-themed bg-card rounded-lg p-4"
        onToggle={(event) => {
          if (event.currentTarget.open) setOpened(true);
        }}
      >
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
          <h2 className="text-t1 flex items-center gap-2 text-base font-bold">
            <DisclosureArrow />
            管理功能
          </h2>
          <span className="text-t3 text-xs">依被指派的子權限顯示可執行的操作</span>
        </summary>
        {opened && (
          <div className="mt-3 space-y-3">
            <p className="text-t3 text-xs">
              你被管理員指派承辦「註冊身分與財稅查調」，可使用的功能：
              {permissions.map((code) => PERMISSION_LABELS[code] ?? code).join("、")}。
            </p>
            <IdentityTaxInquiryAdminPage
              apiBase="/api/staff/identity-tax-inquiry/manage"
              progressHrefBase="/staff/identity-tax-inquiry/progress"
              embedded
            />
          </div>
        )}
      </details>
    </section>
  );
}
