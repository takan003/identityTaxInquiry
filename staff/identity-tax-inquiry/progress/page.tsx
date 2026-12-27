"use client";

import InquiryProgressPage from "../../../components/inquiry-progress-page";

export default function IdentityTaxInquiryStaffProgressPage() {
  return (
    <InquiryProgressPage
      apiBase="/api/staff/identity-tax-inquiry/manage"
      backHref="/staff/identity-tax-inquiry"
      backLabel="返回教職員功能頁"
    />
  );
}
