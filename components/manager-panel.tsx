"use client";

import { useEffect, useState } from "react";
import { fetchSession } from "@/lib/session";
import IdentityTaxInquiryAdminPage from "../admin/identity-tax-inquiry/page";
import {
  IDENTITY_TAX_INQUIRY_MANAGER_PERMISSIONS,
  IDENTITY_TAX_INQUIRY_VALUE,
} from "../types/identity-tax-inquiry";

/**
 * 教職員承辦人的管理區塊（比照管理員管理頁的排版）：
 * 非管理員教職員被指派本模組的管理子權限（session.delegatedModules）後，
 * 直接以與管理頁相同的卡片排版呈現（不含僅管理員可見的「設定承辦人員」），
 * 其餘卡片與按鈕由管理 API 回傳的 permissions 決定；未被指派者不渲染。
 */
export default function IdentityTaxInquiryManagerPanel({
  onAvailabilityChange,
}: {
  /** 回報目前登入者是否為被指派本模組子權限的承辦人員（供教職員頁隱藏下方一般教職員區塊） */
  onAvailabilityChange?: (allowed: boolean) => void;
} = {}) {
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const session = await fetchSession(true).catch(() => null);
      if (cancelled) return;
      let next = false;
      if (session && session.role === "staff") {
        const grant = (session.delegatedModules ?? []).find(
          (item) => item.module === IDENTITY_TAX_INQUIRY_VALUE
        );
        const known = (grant?.permissions ?? []).filter((code) =>
          (IDENTITY_TAX_INQUIRY_MANAGER_PERMISSIONS as readonly string[]).includes(code)
        );
        next = known.length > 0;
      }
      setAllowed(next);
      onAvailabilityChange?.(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [onAvailabilityChange]);

  if (!allowed) return null;

  return (
    <section className="content-width mb-4 print:hidden">
      <IdentityTaxInquiryAdminPage
        apiBase="/api/staff/identity-tax-inquiry/manage"
        progressHrefBase="/staff/identity-tax-inquiry/progress"
        embedded
      />
    </section>
  );
}
