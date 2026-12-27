import { NextRequest } from "next/server";
import { assertSameOrigin } from "@/lib/csrf";
import { enforceRateLimit, RATE } from "@/lib/rate-limit";
import { requireModulePermission, toAuthResponse } from "@/lib/dal";
import { handleManagementGet, handleManagementPost } from "../../../lib/management-api";
import { IDENTITY_TAX_INQUIRY_VALUE } from "../../../types/identity-tax-inquiry";

/**
 * 管理端 API：GET 讀取設定／名冊／查調進度／CSV，POST 儲存與查調條目動作。
 * 子權限檢查（viewRecords／taxInquiry／configure／export）在 lib/management-api.ts；
 * 管理員恆全權，非管理員承辦人由 requireModulePermission 依名冊 managedModules 判定。
 */
export async function GET(request: NextRequest) {
  const limited = enforceRateLimit(
    request,
    "identity-tax-inquiry-admin",
    RATE.IDENTITY_TAX_INQUIRY_ADMIN.limit,
    RATE.IDENTITY_TAX_INQUIRY_ADMIN.windowMs
  );
  if (limited) return limited;

  const { context, denial } = await requireModulePermission(IDENTITY_TAX_INQUIRY_VALUE);
  if (denial) return toAuthResponse(denial);
  return handleManagementGet(request, context);
}

export async function POST(request: NextRequest) {
  const limited = enforceRateLimit(
    request,
    "identity-tax-inquiry-admin-mutate",
    RATE.IDENTITY_TAX_INQUIRY_ADMIN.limit,
    RATE.IDENTITY_TAX_INQUIRY_ADMIN.windowMs
  );
  if (limited) return limited;

  const originDenied = assertSameOrigin(request);
  if (originDenied) return originDenied;

  const { context, denial } = await requireModulePermission(IDENTITY_TAX_INQUIRY_VALUE);
  if (denial) return toAuthResponse(denial);
  return handleManagementPost(request, context);
}
