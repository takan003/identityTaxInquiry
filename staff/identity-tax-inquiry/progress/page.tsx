"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdSense from "@/components/AdSense";
import Copyright from "@/components/Copyright";
import { logout } from "@/lib/session";
import { fetchSettings } from "@/lib/settings-client";
import { defaultSettings, type Settings } from "@/types/settings";
import InquiryProgressPage from "../../../components/inquiry-progress-page";

export default function IdentityTaxInquiryStaffProgressPage() {
  const router = useRouter();
  const [systemSettings, setSystemSettings] = useState<Settings>(defaultSettings);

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

  return (
    <div className="min-h-screen flex flex-col items-center bg-page px-4 pt-[20px]">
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
      </div>

      <div className="content-width flex justify-end gap-3 mb-4">{actionButtons}</div>

      <hr className="content-width border-themed mb-4" />

      <main className="w-full mb-8">
        <InquiryProgressPage
          apiBase="/api/staff/identity-tax-inquiry/manage"
          backHref="/staff/identity-tax-inquiry"
          backLabel="返回教職員功能"
        />
      </main>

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
    </div>
  );
}
