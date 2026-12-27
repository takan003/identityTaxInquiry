import { NextRequest } from "next/server";
import { assertSameOrigin } from "@/lib/csrf";
import { enforceRateLimit, RATE } from "@/lib/rate-limit";
import { requireModulePermission, requireRole, toAuthResponse } from "@/lib/dal";
import { requireFeatureModuleEnabled } from "@/lib/module-gate";
import { handleManagementGet, handleManagementPost } from "../../../../lib/management-api";
import { IDENTITY_TAX_INQUIRY_VALUE } from "../../../../types/identity-tax-inquiry";

/**
 * 教職員承辦人的管理 API：與 /api/admin/identity-tax-inquiry 共用同一組處理器。
 * 主程式 /api/admin/* 的 runtime wrapper 只允許 role=admin，教職員承辦人改走本路徑，
 * 由 requireModulePermission 依名冊 managedModules 的子權限把關（管理員仍走 admin 路徑）。
 */
export async function GET(request: NextRequest) {
  const limited = enforceRateLimit(
    request,
    "identity-tax-inquiry-manage",
    RATE.IDENTITY_TAX_INQUIRY_ADMIN.limit,
    RATE.IDENTITY_TAX_INQUIRY_ADMIN.windowMs
  );
  if (limited) return limited;

  const auth = await requireRole("staff");
  if (auth.denial) return toAuthResponse(auth.denial);
  const gate = await requireFeatureModuleEnabled(IDENTITY_TAX_INQUIRY_VALUE, auth.session);
  if (gate) return gate;
  const { context, denial } = await requireModulePermission(IDENTITY_TAX_INQUIRY_VALUE);
  if (denial) return toAuthResponse(denial);
  return handleManagementGet(request, context);
}

export async function POST(request: NextRequest) {
  const limited = enforceRateLimit(
    request,
    "identity-tax-inquiry-manage-mutate",
    RATE.IDENTITY_TAX_INQUIRY_ADMIN.limit,
    RATE.IDENTITY_TAX_INQUIRY_ADMIN.windowMs
  );
  if (limited) return limited;

  const originDenied = assertSameOrigin(request);
  if (originDenied) return originDenied;

  const auth = await requireRole("staff");
  if (auth.denial) return toAuthResponse(auth.denial);
  const gate = await requireFeatureModuleEnabled(IDENTITY_TAX_INQUIRY_VALUE, auth.session);
  if (gate) return gate;
  const { context, denial } = await requireModulePermission(IDENTITY_TAX_INQUIRY_VALUE);
  if (denial) return toAuthResponse(denial);
  return handleManagementPost(request, context);
}
