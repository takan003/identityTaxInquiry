import { NextRequest, NextResponse } from "next/server";
import { assertSameOrigin } from "@/lib/csrf";
import { enforceRateLimit, RATE } from "@/lib/rate-limit";
import { getClientIp, logActivity } from "@/lib/audit";
import { requireRole, toAuthResponse, type VerifiedSession } from "@/lib/dal";
import { requireFeatureModuleEnabled } from "@/lib/module-gate";
import { getCurrentPeriod } from "@/lib/settings-server";
import {
  buildProgressRows,
  ensureLegacyBatch,
  getInquiryBatch,
  getRecord,
  getSettings,
  listInquiryBatches,
  saveStudentRecord,
  statsOf,
} from "../../../lib/identity-tax-inquiry";
import {
  MAINTENANCE_TITLE,
  isLegacyBatchId,
  matchesInquiryTarget,
  parseRecordInput,
  periodLabelOf,
  windowStateOf,
  type IdentityTaxInquiryBatch,
  type StudentInquiry,
  type StudentInquiryBatch,
} from "../../../types/identity-tax-inquiry";

const noStore = { "Cache-Control": "no-store" };

interface StudentIdentity {
  uid: string;
  name: string;
  grade: string;
  classCode: string;
  className: string;
}

/** 由名冊條目（`session.__entry`）組出學生身分；缺年級＝非本校名冊學生 */
function studentIdentityOf(session: VerifiedSession): StudentIdentity | null {
  const entry = session.__entry;
  const grade = entry && typeof entry.grade === "string" ? entry.grade : "";
  if (!grade) return null;
  return {
    uid: session.uid,
    name:
      entry && typeof entry.name === "string" && entry.name
        ? entry.name
        : session.displayName || session.account,
    grade,
    classCode: entry && typeof entry.classCode === "string" ? entry.classCode : "",
    className: entry && typeof entry.className === "string" ? entry.className : "",
  };
}

function errorMessage(error: unknown, fallback: string): string {
  if (process.env.NODE_ENV !== "production" && error instanceof Error) return error.message;
  return fallback;
}

function studentBatchOf(batch: IdentityTaxInquiryBatch): StudentInquiryBatch {
  return {
    id: batch.id,
    name: batch.name,
    status: batch.status,
    openAt: batch.openAt,
    closeAt: batch.closeAt,
    instructions: batch.instructions,
  };
}

/** GET：設定＋本學期與我有關的查調條目（各自紀錄與開放狀態） */
export async function GET(request: NextRequest) {
  try {
    const limited = enforceRateLimit(
      request,
      "identity-tax-inquiry-list",
      RATE.IDENTITY_TAX_INQUIRY_LIST.limit,
      RATE.IDENTITY_TAX_INQUIRY_LIST.windowMs
    );
    if (limited) return limited;

    const { session, denial } = await requireRole("student");
    if (denial) return toAuthResponse(denial);

    const gate = await requireFeatureModuleEnabled("identityTaxInquiry", session);
    if (gate) return gate;

    const student = studentIdentityOf(session as VerifiedSession);
    if (!student) {
      return NextResponse.json(
        { success: false, message: "查無名冊身分資料，無法使用本功能" },
        { status: 403, headers: noStore }
      );
    }

    const settings = await getSettings();
    const periodInfo = await getCurrentPeriod();
    const period = periodLabelOf(periodInfo);

    if (!settings.enabled) {
      return NextResponse.json(
        {
          success: true,
          maintenance: true,
          settings,
          inquiries: [],
          period,
          student: { name: student.name, className: student.className },
        },
        { headers: noStore }
      );
    }

    await ensureLegacyBatch(period, settings);
    const batches = await listInquiryBatches(period);
    const candidates = await Promise.all(
      batches.map(async (batch) => ({
        batch,
        record: await getRecord(period, student.uid, batch.id),
      }))
    );
    const visible = candidates
      .filter(
        ({ batch, record }) =>
          matchesInquiryTarget(batch.inquiryTargets, student) ||
          (isLegacyBatchId(batch.id) && record !== null)
      )
      .filter(({ batch, record }) => batch.status === "active" || record !== null)
      .sort((a, b) =>
        a.batch.status === b.batch.status
          ? b.batch.createdAt - a.batch.createdAt
          : a.batch.status === "active"
            ? -1
            : 1
      );
    const inquiries: StudentInquiry[] = await Promise.all(
      visible.map(async ({ batch, record }) => {
        let classStats = { total: 0, confirmed: 0 };
        if (student.classCode) {
          const stats = statsOf(
            await buildProgressRows({
              period: periodInfo,
              batch,
              scope: `class:${student.classCode}`,
            })
          );
          classStats = { total: stats.total, confirmed: stats.confirmed };
        }
        return {
          batch: studentBatchOf(batch),
          record,
          windowState: windowStateOf(batch),
          inquiryTarget: matchesInquiryTarget(batch.inquiryTargets, student),
          classStats,
        };
      })
    );

    return NextResponse.json(
      {
        success: true,
        settings,
        inquiries,
        period,
        student: { name: student.name, className: student.className },
      },
      { headers: noStore }
    );
  } catch (error) {
    console.error("identityTaxInquiry student GET error:", error);
    return NextResponse.json(
      { success: false, message: errorMessage(error, "讀取資料失敗") },
      { status: 500, headers: noStore }
    );
  }
}

/** POST：儲存指定查調條目的草稿；送出確認時須附本次個人資料授權與告知版本。 */
export async function POST(request: NextRequest) {
  try {
    const limited = enforceRateLimit(
      request,
      "identity-tax-inquiry-student",
      RATE.IDENTITY_TAX_INQUIRY_STUDENT.limit,
      RATE.IDENTITY_TAX_INQUIRY_STUDENT.windowMs
    );
    if (limited) return limited;

    const originDenied = assertSameOrigin(request);
    if (originDenied) return originDenied;

    const { session, denial } = await requireRole("student");
    if (denial) return toAuthResponse(denial);

    const gate = await requireFeatureModuleEnabled("identityTaxInquiry", session);
    if (gate) return gate;

    const student = studentIdentityOf(session as VerifiedSession);
    if (!student) {
      return NextResponse.json(
        { success: false, message: "查無名冊身分資料，無法使用本功能" },
        { status: 403, headers: noStore }
      );
    }

    const settings = await getSettings();
    if (!settings.enabled) {
      return NextResponse.json(
        { success: false, message: MAINTENANCE_TITLE },
        { status: 403, headers: noStore }
      );
    }

    const period = periodLabelOf(await getCurrentPeriod());
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const batchId = typeof body?.batchId === "string" ? body.batchId.trim() : "";
    if (!batchId || batchId.length > 128 || batchId.includes("/")) {
      return NextResponse.json(
        { success: false, message: "缺少或無效的查調條目編號" },
        { status: 400, headers: noStore }
      );
    }
    const batch = await getInquiryBatch(batchId);
    if (!batch || batch.period !== period) {
      return NextResponse.json(
        { success: false, message: "查無此查調條目" },
        { status: 404, headers: noStore }
      );
    }
    if (batch.status !== "active") {
      return NextResponse.json(
        { success: false, message: "此查調已封存，無法修改" },
        { status: 409, headers: noStore }
      );
    }
    if (!matchesInquiryTarget(batch.inquiryTargets, student)) {
      return NextResponse.json(
        { success: false, message: "你不在此次查調對象內" },
        { status: 403, headers: noStore }
      );
    }

    const confirm = body?.action === "confirm";
    const parsed = parseRecordInput(body, settings, confirm ? "confirm" : "draft", {
      taxTarget: true,
    });
    if (!parsed.ok) {
      return NextResponse.json(
        { success: false, message: parsed.message },
        { status: 400, headers: noStore }
      );
    }

    const result = await saveStudentRecord({
      period: batch.period,
      batch,
      student,
      value: parsed.value,
      confirm,
      settings,
      taxTarget: true,
    });
    if (!result.ok) {
      return NextResponse.json(
        { success: false, message: result.message },
        { status: result.status, headers: noStore }
      );
    }

    await logActivity({
      userId: student.uid,
      role: session.role,
      action: confirm
        ? "identity_tax_inquiry_record_confirmed"
        : "identity_tax_inquiry_record_saved",
      ip: getClientIp(request),
      details: `${confirm ? "送出" : "儲存"}註冊身分確認（${batch.name}）${confirm ? "：" : "草稿："}${
        result.record.identities.join("、") || "（未選身分別）"
      }`,
    });

    return NextResponse.json(
      {
        success: true,
        record: result.record,
        message: confirm ? "已送出註冊身分確認" : "已儲存草稿",
      },
      { headers: noStore }
    );
  } catch (error) {
    console.error("identityTaxInquiry student POST error:", error);
    return NextResponse.json(
      { success: false, message: errorMessage(error, "儲存失敗") },
      { status: 500, headers: noStore }
    );
  }
}
