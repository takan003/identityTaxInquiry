import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { getClientIp, logActivity } from "@/lib/audit";
import { hasAdminModule, type ModulePermissionContext } from "@/lib/dal";
import { getCurrentPeriod } from "@/lib/settings-server";
import { normalizeRichHtmlField } from "./rich-text";
import {
  archiveInquiryBatch,
  buildInquiryCsv,
  buildInquiryRows,
  buildProgressRows,
  clearStudentRecord,
  countProgressRows,
  createInquiryBatch,
  deleteInquiryBatch,
  ensureLegacyBatch,
  getInquiryBatch,
  getSettings,
  listInquiryBatches,
  loadInquiryTargetOptions,
  loadTargetStudents,
  normalizeProgressScope,
  saveSettings,
  statsOf,
  unarchiveInquiryBatch,
  updateInquiryBatch,
} from "./identity-tax-inquiry";
import {
  IDENTITY_TAX_INQUIRY_MANAGER_PERMISSIONS,
  normalizeBatchName,
  normalizeInquiryTargets,
  normalizeSettings,
  periodLabelOf,
  windowStateOf,
  type IdentityTaxInquirySettings,
} from "../types/identity-tax-inquiry";

const noStore = { "Cache-Control": "no-store" };

function errorMessage(error: unknown, fallback: string): string {
  if (process.env.NODE_ENV !== "production" && error instanceof Error) return error.message;
  return fallback;
}

function can(context: ModulePermissionContext, permission: string): boolean {
  if (context.kind === "admin") return true;
  return context.permissions.includes(permission);
}

/** 目前登入者實際具備的管理子權限清單（管理員恆為全部；承辦人只回傳被指派的已知權限碼） */
export function effectivePermissions(context: ModulePermissionContext): string[] {
  if (context.kind === "admin") return [...IDENTITY_TAX_INQUIRY_MANAGER_PERMISSIONS];
  return IDENTITY_TAX_INQUIRY_MANAGER_PERMISSIONS.filter((code) =>
    context.permissions.includes(code)
  );
}

/** GET：設定與名冊（`?mode=records`）、查調進度（`?mode=progress*`）、查調名冊 CSV（`?format=csv`） */
export async function handleManagementGet(
  request: NextRequest,
  context: ModulePermissionContext
): Promise<Response> {
  try {
    const permission = context;
    const permissions = effectivePermissions(permission);
    const settings = await getSettings();
    const periodInfo = await getCurrentPeriod();
    const period = periodLabelOf(periodInfo);
    await ensureLegacyBatch(period, settings);
    const classCode = request.nextUrl.searchParams.get("classCode")?.trim() || undefined;
    const format = request.nextUrl.searchParams.get("format");
    const mode = request.nextUrl.searchParams.get("mode");
    const batchId = request.nextUrl.searchParams.get("batch")?.trim() ?? "";
    const scopeRaw = request.nextUrl.searchParams.get("scope");
    const progressScope = normalizeProgressScope(scopeRaw);
    const canViewProgress =
      can(permission, "viewRecords") || can(permission, "taxInquiry") || can(permission, "configure");

    if (mode === "target-options" || mode === "target-students") {
      if (
        !can(permission, "configure") &&
        !can(permission, "viewRecords") &&
        !can(permission, "taxInquiry")
      ) {
        return NextResponse.json(
          { success: false, message: "你沒有查看學生名冊的權限" },
          { status: 403, headers: noStore }
        );
      }
      if (mode === "target-options") {
        const options = await loadInquiryTargetOptions();
        return NextResponse.json({ success: true, options, permissions }, { headers: noStore });
      }
      const scope = request.nextUrl.searchParams.get("scope")?.trim() ?? "";
      const scopeValue = scope.startsWith("grade:")
        ? scope.slice("grade:".length)
        : scope.startsWith("class:")
          ? scope.slice("class:".length)
          : "";
      const validScope =
        scope === "all" ||
        ((scope.startsWith("grade:") || scope.startsWith("class:")) &&
          scopeValue.length > 0 &&
          scopeValue.length <= 40 &&
          !/[\\/\s]/.test(scopeValue));
      if (!validScope) {
        return NextResponse.json(
          { success: false, message: "請提供有效的搜尋範圍" },
          { status: 400, headers: noStore }
        );
      }
      const students = await loadTargetStudents(periodInfo, scope);
      return NextResponse.json({ success: true, scope, students }, { headers: noStore });
    }

    if (mode === "progress-count" || mode === "progress") {
      if (!canViewProgress) {
        return NextResponse.json(
          { success: false, message: "你沒有查看查調進度的權限" },
          { status: 403, headers: noStore }
        );
      }
      if (!batchId) {
        return NextResponse.json(
          { success: false, message: "缺少查調條目編號" },
          { status: 400, headers: noStore }
        );
      }
      if (!progressScope) {
        return NextResponse.json(
          { success: false, message: "請提供有效的檢視範圍" },
          { status: 400, headers: noStore }
        );
      }
      const batch = await getInquiryBatch(batchId);
      if (!batch) {
        return NextResponse.json(
          { success: false, message: "查無此查調條目" },
          { status: 404, headers: noStore }
        );
      }
      if (mode === "progress-count") {
        const count = await countProgressRows(periodInfo, batch, progressScope);
        return NextResponse.json(
          { success: true, batch, count, period, scope: progressScope, permissions },
          { headers: noStore }
        );
      }
      const rows = await buildProgressRows({
        period: periodInfo,
        batch,
        scope: progressScope,
      });
      return NextResponse.json(
        {
          success: true,
          batch,
          period,
          scope: progressScope,
          rows,
          stats: statsOf(rows),
          windowState: windowStateOf(batch),
          permissions,
        },
        { headers: noStore }
      );
    }

    if (format === "csv") {
      if (!can(permission, "export")) {
        return NextResponse.json(
          { success: false, message: "你沒有匯出查調名冊的權限" },
          { status: 403, headers: noStore }
        );
      }
      if (batchId) {
        if (!progressScope) {
          return NextResponse.json(
            { success: false, message: "請提供有效的檢視範圍" },
            { status: 400, headers: noStore }
          );
        }
        const batch = await getInquiryBatch(batchId);
        if (!batch) {
          return NextResponse.json(
            { success: false, message: "查無此查調條目" },
            { status: 404, headers: noStore }
          );
        }
        const rows = await buildProgressRows({
          period: periodInfo,
          batch,
          scope: progressScope,
        });
        const csv = buildInquiryCsv(rows, true);
        const filename = `註冊身分與財稅查調_${period}_${batch.name}_${progressScope.replace(":", "_")}.csv`;
        return new NextResponse(`\uFEFF${csv}`, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
            "Cache-Control": "no-store",
          },
        });
      }
      const rows = await buildInquiryRows({ period: periodInfo, classCode });
      const csv = buildInquiryCsv(rows, true);
      const filename = `註冊身分與財稅查調_${period}${classCode ? `_${classCode}` : ""}.csv`;
      return new NextResponse(`\uFEFF${csv}`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (mode === "records") {
      if (!can(permission, "viewRecords") && !can(permission, "taxInquiry") && !can(permission, "configure")) {
        return NextResponse.json(
          { success: false, message: "你沒有查看名冊的權限" },
          { status: 403, headers: noStore }
        );
      }
      const rows = await buildInquiryRows({ period: periodInfo, classCode });
      return NextResponse.json(
        {
          success: true,
          settings,
          period,
          windowState: windowStateOf(settings),
          classCode: classCode ?? "",
          rows,
          stats: statsOf(rows),
          permissions,
        },
        { headers: noStore }
      );
    }

    const rows = await buildInquiryRows({ period: periodInfo });
    const batches = await listInquiryBatches();
    // 「設定承辦人員」卡片僅開放給具「功能模組管理」權限的管理員（非管理員承辦人看不到）；
    // 實際指派走主程式 /api/admin/feature-modules/managers，由主程式再驗一次權限。
    const canAssignManagers =
      context.kind === "admin" && (await hasAdminModule(context.session, "modules"));
    return NextResponse.json(
      {
        success: true,
        settings,
        period,
        windowState: windowStateOf(settings),
        stats: statsOf(rows),
        batches,
        canAssignManagers,
        permissions,
      },
      { headers: noStore }
    );
  } catch (error) {
    console.error("identityTaxInquiry management GET error:", error);
    return NextResponse.json(
      { success: false, message: errorMessage(error, "讀取資料失敗") },
      { status: 500, headers: noStore }
    );
  }
}

/** POST：儲存管理規則、查調條目動作、清空學生紀錄（全部需要 configure 子權限） */
export async function handleManagementPost(
  request: NextRequest,
  context: ModulePermissionContext
): Promise<Response> {
  try {
    if (!can(context, "configure")) {
      return NextResponse.json(
        { success: false, message: "此帳號未被指派該項操作權限" },
        { status: 403, headers: noStore }
      );
    }
    const session = context.session;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) {
      return NextResponse.json(
        { success: false, message: "缺少設定內容" },
        { status: 400, headers: noStore }
      );
    }

    const actorName = session.displayName || session.account || "";
    const action = typeof body.action === "string" ? body.action : "";
    if (action === "record:clear") {
      const studentUid = typeof body.studentUid === "string" ? body.studentUid.trim() : "";
      if (!studentUid || studentUid.length > 128 || studentUid.includes("/")) {
        return NextResponse.json(
          { success: false, message: "缺少或無效的學生編號" },
          { status: 400, headers: noStore }
        );
      }
      const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";
      if (batchId && (batchId.length > 128 || batchId.includes("/"))) {
        return NextResponse.json(
          { success: false, message: "無效的查調條目編號" },
          { status: 400, headers: noStore }
        );
      }
      const periodInfo = await getCurrentPeriod();
      const result = await clearStudentRecord({
        period: periodLabelOf(periodInfo),
        studentUid,
        batchId: batchId || undefined,
      });
      if (!result.ok) {
        return NextResponse.json(
          { success: false, message: result.message },
          { status: result.status, headers: noStore }
        );
      }
      await logActivity({
        userId: session.uid,
        role: session.role,
        action: "identity_tax_inquiry_record_cleared",
        ip: getClientIp(request),
        details: `清空學生確認紀錄：${result.record.studentName}（${result.record.className || result.record.classCode}）`,
      });
      return NextResponse.json(
        { success: true, message: "已清空學生紀錄" },
        { headers: noStore }
      );
    }
    if (action.startsWith("batch:")) {
      const id = typeof body.id === "string" ? body.id.trim() : "";
      if (action === "batch:create") {
        const periodInfo = await getCurrentPeriod();
        const openAt = typeof body.openAt === "number" && body.openAt > 0 ? body.openAt : null;
        const closeAt = typeof body.closeAt === "number" && body.closeAt > 0 ? body.closeAt : null;
        if (openAt !== null && closeAt !== null && closeAt <= openAt) {
          return NextResponse.json(
            { success: false, message: "確認截止時間必須晚於開放時間" },
            { status: 400, headers: noStore }
          );
        }
        const inquiryTargets = normalizeInquiryTargets(body.inquiryTargets);
        if (
          !inquiryTargets.allSchool &&
          inquiryTargets.grades.length === 0 &&
          inquiryTargets.classes.length === 0 &&
          inquiryTargets.students.length === 0
        ) {
          return NextResponse.json(
            {
              success: false,
              message: "請至少選擇一個查調對象（年級、班級或學生），或勾選「全校」",
            },
            { status: 400, headers: noStore }
          );
        }
        const result = await createInquiryBatch({
          name: typeof body.name === "string" ? body.name : "",
          period: periodLabelOf(periodInfo),
          inquiryTargets,
          openAt,
          closeAt,
          instructions:
            typeof body.instructions === "string"
              ? normalizeRichHtmlField(body.instructions, 20000)
              : "",
          actorUid: session.uid,
          actorName,
        });
        if (!result.ok) {
          return NextResponse.json(
            { success: false, message: result.message },
            { status: result.status, headers: noStore }
          );
        }
        await logActivity({
          userId: session.uid,
          role: session.role,
          action: "identity_tax_inquiry_batch_created",
          ip: getClientIp(request),
          details: `發起查調「${result.batch.name}」`,
        });
        return NextResponse.json(
          { success: true, batch: result.batch, message: "已發起查調" },
          { headers: noStore }
        );
      }
      if (!id) {
        return NextResponse.json(
          { success: false, message: "缺少查調條目編號" },
          { status: 400, headers: noStore }
        );
      }
      if (action === "batch:update") {
        const nameProvided = typeof body.name === "string";
        if (nameProvided && !normalizeBatchName(body.name)) {
          return NextResponse.json(
            { success: false, message: "請輸入查調名稱" },
            { status: 400, headers: noStore }
          );
        }
        let fields:
          | {
              inquiryTargets: ReturnType<typeof normalizeInquiryTargets>;
              openAt: number | null;
              closeAt: number | null;
              instructions: string;
            }
          | undefined;
        if (
          body.inquiryTargets !== undefined ||
          body.openAt !== undefined ||
          body.closeAt !== undefined ||
          body.instructions !== undefined
        ) {
          const openAt = typeof body.openAt === "number" && body.openAt > 0 ? body.openAt : null;
          const closeAt =
            typeof body.closeAt === "number" && body.closeAt > 0 ? body.closeAt : null;
          if (openAt !== null && closeAt !== null && closeAt <= openAt) {
            return NextResponse.json(
              { success: false, message: "確認截止時間必須晚於開放時間" },
              { status: 400, headers: noStore }
            );
          }
          const inquiryTargets = normalizeInquiryTargets(body.inquiryTargets);
          if (
            !inquiryTargets.allSchool &&
            inquiryTargets.grades.length === 0 &&
            inquiryTargets.classes.length === 0 &&
            inquiryTargets.students.length === 0
          ) {
            return NextResponse.json(
              {
                success: false,
                message: "請至少選擇一個查調對象（年級、班級或學生），或勾選「全校」",
              },
              { status: 400, headers: noStore }
            );
          }
          fields = {
            inquiryTargets,
            openAt,
            closeAt,
            instructions: normalizeRichHtmlField(body.instructions, 20000),
          };
        }
        const result = await updateInquiryBatch({
          id,
          ...(nameProvided ? { name: body.name as string } : {}),
          ...(fields ?? {}),
          actorUid: session.uid,
          actorName,
        });
        if (!result.ok) {
          return NextResponse.json(
            { success: false, message: result.message },
            { status: result.status, headers: noStore }
          );
        }
        await logActivity({
          userId: session.uid,
          role: session.role,
          action: "identity_tax_inquiry_batch_updated",
          ip: getClientIp(request),
          details: `更新查調條目「${result.batch.name}」`,
        });
        return NextResponse.json(
          { success: true, batch: result.batch, message: "已更新查調" },
          { headers: noStore }
        );
      }
      if (action === "batch:archive") {
        const result = await archiveInquiryBatch({
          id,
          actorUid: session.uid,
          actorName,
        });
        if (!result.ok) {
          return NextResponse.json(
            { success: false, message: result.message },
            { status: result.status, headers: noStore }
          );
        }
        await logActivity({
          userId: session.uid,
          role: session.role,
          action: "identity_tax_inquiry_batch_archived",
          ip: getClientIp(request),
          details: `封存查調「${result.batch.name}」`,
        });
        return NextResponse.json(
          { success: true, batch: result.batch, message: "已封存查調" },
          { headers: noStore }
        );
      }
      if (action === "batch:unarchive") {
        const result = await unarchiveInquiryBatch({
          id,
          actorUid: session.uid,
          actorName,
        });
        if (!result.ok) {
          return NextResponse.json(
            { success: false, message: result.message },
            { status: result.status, headers: noStore }
          );
        }
        await logActivity({
          userId: session.uid,
          role: session.role,
          action: "identity_tax_inquiry_batch_unarchived",
          ip: getClientIp(request),
          details: `解封存查調「${result.batch.name}」`,
        });
        return NextResponse.json(
          { success: true, batch: result.batch, message: "已解封存查調" },
          { headers: noStore }
        );
      }
      if (action === "batch:delete") {
        const existing = (await listInquiryBatches()).find((item) => item.id === id);
        const result = await deleteInquiryBatch(id);
        if (!result.ok) {
          return NextResponse.json(
            { success: false, message: result.message },
            { status: result.status, headers: noStore }
          );
        }
        await logActivity({
          userId: session.uid,
          role: session.role,
          action: "identity_tax_inquiry_batch_deleted",
          ip: getClientIp(request),
          details: `刪除查調「${existing?.name ?? id}」`,
        });
        return NextResponse.json(
          { success: true, message: "已刪除查調" },
          { headers: noStore }
        );
      }
      return NextResponse.json(
        { success: false, message: "不支援的查調動作" },
        { status: 400, headers: noStore }
      );
    }

    const optionsRaw = Array.isArray(body.identityOptions) ? body.identityOptions : [];
    if (optionsRaw.length === 0) {
      return NextResponse.json(
        { success: false, message: "請至少設定一個身分別選項" },
        { status: 400, headers: noStore }
      );
    }
    // 管理規則只儲存啟用開關與身分別選項；各次查調對象／開放起訖／實施說明改由查調條目各自保存。
    // 舊版 settings 欄位保留原值，僅為相容尚未改讀查調條目的端點。
    const current = await getSettings();
    const draftSettings = normalizeSettings({
      ...current,
      enabled: body.enabled === true,
      identityOptions: optionsRaw,
      updatedAt: Date.now(),
    });
    if (draftSettings.identityOptions.length === 0) {
      return NextResponse.json(
        { success: false, message: "請至少設定一個有效的身分別名稱" },
        { status: 400, headers: noStore }
      );
    }
    const labelSet = new Set<string>();
    const duplicate = draftSettings.identityOptions.find((option) => {
      if (labelSet.has(option.label)) return true;
      labelSet.add(option.label);
      return false;
    });
    if (duplicate) {
      return NextResponse.json(
        { success: false, message: `身分別名稱重複：${duplicate.label}` },
        { status: 400, headers: noStore }
      );
    }
    const next: IdentityTaxInquirySettings = {
      ...draftSettings,
      enabled: body.enabled === true,
      updatedAt: Date.now(),
    };

    const saved = await saveSettings(next);
    await logActivity({
      userId: session.uid,
      role: session.role,
      action: "identity_tax_inquiry_settings_updated",
      ip: getClientIp(request),
      details: `更新註冊身分與財稅查調設定（${saved.enabled ? "啟用" : "停用"}）`,
    });

    return NextResponse.json({ success: true, settings: saved, message: "已儲存設定" }, { headers: noStore });
  } catch (error) {
    console.error("identityTaxInquiry management POST error:", error);
    return NextResponse.json(
      { success: false, message: errorMessage(error, "儲存設定失敗") },
      { status: 500, headers: noStore }
    );
  }
}
