import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const host = path.resolve(process.argv[2] || path.join(root, "..", "campus-toolkit"));
const hostRequire = createRequire(path.join(host, "package.json"));
const swc = hostRequire("next/dist/build/swc");

function loadTs(relativePath, imports = {}) {
  const source = fs.readFileSync(path.join(root, relativePath), "utf8");
  const { code } = swc.transformSync(source, {
    jsc: { parser: { syntax: "typescript" }, target: "es2022" },
    module: { type: "commonjs" },
  });
  const module = { exports: {} };
  const require = (name) => {
    if (Object.hasOwn(imports, name)) return imports[name];
    throw new Error(`Unexpected dependency: ${name}`);
  };
  new Function("require", "module", "exports", code)(require, module, module.exports);
  return module.exports;
}

const types = loadTs(path.join("types", "identity-tax-inquiry.ts"));
const {
  DEFAULT_IDENTITY_TAX_INQUIRY_SETTINGS,
  PERSONAL_DATA_CONSENT_VERSION,
  maskIdNumber,
  parseRecordInput,
} = types;
const now = 1_800_000_000_000;
const settings = { ...DEFAULT_IDENTITY_TAX_INQUIRY_SETTINGS, openAt: now - 1000, closeAt: null };
const person = { idNumber: "A123456789" };
const motherPerson = { idNumber: "B223456782" };

function input(overrides = {}) {
  return {
    identitySelections: [{ optionId: "low-income", values: {} }],
    taxSubject: "both",
    father: { ...person },
    mother: { ...motherPerson },
    self: { idNumber: "" },
    guardian: { idNumber: "" },
    personalDataConsent: true,
    personalDataConsentVersion: PERSONAL_DATA_CONSENT_VERSION,
    ...overrides,
  };
}

for (const taxSubject of ["both", "one", "self", "guardian"]) {
  test(`confirmation accepts ${taxSubject} without tax-subject names`, () => {
    const raw = input({
      taxSubject,
      father: taxSubject === "both" || taxSubject === "one" ? person : {},
      mother: taxSubject === "both" ? motherPerson : {},
      self: taxSubject === "self" ? person : {},
      guardian: taxSubject === "guardian" ? person : {},
    });
    const parsed = parseRecordInput(raw, settings, "confirm");
    assert.equal(parsed.ok, true);
    for (const key of ["father", "mother", "self", "guardian"]) {
      assert.deepEqual(Object.keys(parsed.value[key]), ["idNumber"]);
    }
  });

  test(`confirmation still requires ID numbers for ${taxSubject}`, () => {
    const parsed = parseRecordInput(
      input({ taxSubject, father: {}, mother: {}, self: {}, guardian: {} }),
      settings,
      "confirm"
    );
    assert.equal(parsed.ok, false);
    assert.match(parsed.message, /身分證字號/);
    assert.doesNotMatch(parsed.message, /姓名/);
  });
}

test("legacy names and client-supplied consent timestamps are discarded", () => {
  const parsed = parseRecordInput(
    input({ father: { ...person, name: "Legacy name" }, agreedAt: 123 }),
    settings,
    "confirm"
  );
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value.father, person);
  assert.equal(Object.hasOwn(parsed.value, "agreedAt"), false);
});

test("every confirmation requires explicit consent and the current notice version", () => {
  for (const consent of [undefined, false, "true", 1, {}]) {
    const parsed = parseRecordInput(input({ personalDataConsent: consent }), settings, "confirm");
    assert.equal(parsed.ok, false);
    assert.match(parsed.message, /個人資料授權/);
  }
  for (const version of [undefined, "", "old-version"]) {
    assert.equal(
      parseRecordInput(input({ personalDataConsentVersion: version }), settings, "confirm").ok,
      false
    );
  }
  const nonTax = input({
    identitySelections: [{ optionId: "indigenous", values: {} }],
    father: {},
    mother: {},
    personalDataConsent: false,
  });
  assert.equal(parseRecordInput(nonTax, settings, "confirm").ok, false);
  assert.equal(
    parseRecordInput({ ...nonTax, personalDataConsent: true }, settings, "confirm").ok,
    true
  );
});

test("drafts do not require consent, identities, names or complete ID numbers", () => {
  const parsed = parseRecordInput(
    { father: { name: "Discard this" }, personalDataConsent: true },
    settings,
    "draft"
  );
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value.father, { idNumber: "" });
  assert.equal(parsed.value.personalDataConsentVersion, null);
});

test("malformed ID numbers are still rejected for drafts and confirmations", () => {
  for (const mode of ["draft", "confirm"]) {
    assert.equal(
      parseRecordInput(input({ father: { idNumber: "bad" } }), settings, mode).ok,
      false
    );
  }
});

test("ID numbers must pass the Taiwan national ID checksum", () => {
  for (const valid of ["A123456789", "a123456789", "B223456782", "C123456781", "Z123456780"]) {
    assert.equal(types.isValidIdNumber(valid), true, valid);
  }
  for (const invalid of [
    "A123456788",
    "A123456780",
    "B223456789",
    "A323456789",
    "A823456789",
    "A12345678",
    "A1234567890",
    "AB23456789",
    "",
  ]) {
    assert.equal(types.isValidIdNumber(invalid), false, invalid);
  }
  for (const mode of ["draft", "confirm"]) {
    const badChecksum = parseRecordInput(
      input({ taxSubject: "both", father: { idNumber: "A123456780" } }),
      settings,
      mode
    );
    assert.equal(badChecksum.ok, false);
    assert.match(badChecksum.message, /中華民國國民身分證字號/);
  }
});

test("required identity fields must be filled before confirmation", () => {
  const option = types.DEFAULT_IDENTITY_OPTIONS.find((item) => item.id === "disabled-student");
  const customSettings = { identityOptions: [option] };
  const raw = input({
    identitySelections: [{ optionId: "disabled-student", values: {} }],
    father: person,
    mother: motherPerson,
  });
  const missing = parseRecordInput(raw, customSettings, "confirm");
  assert.equal(missing.ok, false);
  assert.match(missing.message, /障礙程度/);
  const filled = parseRecordInput(
    {
      ...raw,
      identitySelections: [
        { optionId: "disabled-student", values: { "disability-level": ["重度"] } },
      ],
    },
    customSettings,
    "confirm"
  );
  assert.equal(filled.ok, true);
});

test("required select without options cannot pass confirmation", () => {
  const customSettings = {
    identityOptions: [
      {
        id: "custom",
        label: "測試身分別",
        enabled: true,
        taxInquiry: false,
        exclusiveGroup: "",
        fields: [{ id: "level", type: "select", label: "程度", required: true, options: [] }],
      },
    ],
  };
  const parsed = parseRecordInput(
    input({ identitySelections: [{ optionId: "custom", values: {} }], father: {}, mother: {} }),
    customSettings,
    "confirm"
  );
  assert.equal(parsed.ok, false);
  assert.match(parsed.message, /請選擇程度/);
});

test("duplicate parent ID numbers are rejected for both and one", () => {
  for (const taxSubject of ["both", "one"]) {
    const parsed = parseRecordInput(
      input({ taxSubject, father: person, mother: { ...person } }),
      settings,
      "confirm"
    );
    assert.equal(parsed.ok, false);
    assert.match(parsed.message, /不可相同/);
  }
  const draft = parseRecordInput(
    input({ father: person, mother: { ...person }, personalDataConsent: false }),
    settings,
    "draft"
  );
  assert.equal(draft.ok, false);
  assert.match(draft.message, /不可相同/);
  const distinct = parseRecordInput(
    input({ taxSubject: "both", father: person, mother: motherPerson }),
    settings,
    "confirm"
  );
  assert.equal(distinct.ok, true);
});

test("fields flagged to match tax filer ID must match the active tax subject", () => {
  const makeSettings = (matchTaxId) => ({
    identityOptions: [
      {
        id: "custom",
        label: "自訂身分別",
        enabled: true,
        taxInquiry: true,
        exclusiveGroup: "",
        fields: [
          {
            id: "holder",
            type: "text",
            label: "持證者身分證字號",
            required: true,
            matchTaxId,
            options: [],
          },
        ],
      },
    ],
  });
  const selection = (holder) => [{ optionId: "custom", values: { holder: [holder] } }];
  const flagged = makeSettings(true);

  const mismatched = parseRecordInput(
    input({
      identitySelections: selection("A123456789"),
      father: { idNumber: "B123456780" },
      mother: { idNumber: "C123456781" },
    }),
    flagged,
    "confirm"
  );
  assert.equal(mismatched.ok, false);
  assert.match(mismatched.message, /須與財稅查調者的身分證字號相符/);

  for (const holder of ["B123456780", "C123456781"]) {
    const matched = parseRecordInput(
      input({
        identitySelections: selection(holder),
        father: { idNumber: "B123456780" },
        mother: { idNumber: "C123456781" },
      }),
      flagged,
      "confirm"
    );
    assert.equal(matched.ok, true);
  }

  // 未勾選檢核旗標時，即使欄位標籤叫「持證者身分證字號」也不特別檢核
  const unflagged = parseRecordInput(
    input({
      identitySelections: selection("A123456789"),
      father: { idNumber: "B123456780" },
      mother: { idNumber: "C123456781" },
    }),
    makeSettings(false),
    "confirm"
  );
  assert.equal(unflagged.ok, true);

  // 查調對象為本人或監護人時，比對該查調對象的證號
  const selfMismatch = parseRecordInput(
    input({
      taxSubject: "self",
      identitySelections: selection("A123456789"),
      father: {},
      mother: {},
      self: { idNumber: "D123456782" },
    }),
    flagged,
    "confirm"
  );
  assert.equal(selfMismatch.ok, false);
  const selfMatched = parseRecordInput(
    input({
      taxSubject: "self",
      identitySelections: selection("D123456782"),
      father: {},
      mother: {},
      self: { idNumber: "D123456782" },
    }),
    flagged,
    "confirm"
  );
  assert.equal(selfMatched.ok, true);
  const guardianMismatch = parseRecordInput(
    input({
      taxSubject: "guardian",
      identitySelections: selection("A123456789"),
      father: {},
      mother: {},
      guardian: { idNumber: "E123456783" },
    }),
    flagged,
    "confirm"
  );
  assert.equal(guardianMismatch.ok, false);
});

test("filled tax IDs list only the subjects with an ID number", () => {
  assert.deepEqual(
    types.filledTaxIds({
      father: { idNumber: "b123456780" },
      mother: { idNumber: "" },
      self: { idNumber: "D123456782" },
      guardian: { idNumber: "   " },
    }),
    [
      { label: "父", idNumber: "B123456780" },
      { label: "本人", idNumber: "D123456782" },
    ]
  );
  assert.deepEqual(
    types.filledTaxIds({
      father: { idNumber: "" },
      mother: { idNumber: "" },
      self: { idNumber: "" },
      guardian: { idNumber: "" },
    }),
    []
  );
});

test("only one identity option can be marked as the exclusive option", () => {
  const normalized = types.normalizeSettings({
    enabled: true,
    identityOptions: [
      { id: "general", label: "一般生", enabled: true, taxInquiry: false, exclusiveGroup: "", exclusiveAll: true, fields: [] },
      { id: "low-income", label: "低收入戶", enabled: true, taxInquiry: true, exclusiveGroup: "", exclusiveAll: true, fields: [] },
    ],
  });
  assert.equal(normalized.identityOptions[0].exclusiveAll, true);
  assert.equal(normalized.identityOptions[1].exclusiveAll, false);
});

test("exclusive option cannot be combined with other identities", () => {
  const uniqueSettings = {
    identityOptions: [
      { id: "general", label: "一般生", enabled: true, taxInquiry: false, exclusiveGroup: "", exclusiveAll: true, fields: [] },
      { id: "low-income", label: "低收入戶", enabled: true, taxInquiry: true, exclusiveGroup: "", exclusiveAll: false, fields: [] },
    ],
  };
  const combined = parseRecordInput(
    input({
      identitySelections: [
        { optionId: "general", values: {} },
        { optionId: "low-income", values: {} },
      ],
      father: {},
      mother: {},
    }),
    uniqueSettings,
    "confirm"
  );
  assert.equal(combined.ok, false);
  assert.match(combined.message, /唯一選項/);
  const only = parseRecordInput(
    input({ identitySelections: [{ optionId: "general", values: {} }], father: {}, mother: {} }),
    uniqueSettings,
    "confirm"
  );
  assert.equal(only.ok, true);
});

test("inquiry targets normalize to default whole school and match union scopes", () => {
  assert.deepEqual(types.normalizeInquiryTargets(undefined), {
    allSchool: true,
    grades: [],
    classes: [],
    students: [],
    studentLabels: {},
  });
  const normalized = types.normalizeInquiryTargets({
    allSchool: false,
    grades: ["1", "1", " 2 "],
    classes: ["101"],
    students: ["uid-a", "uid-a", "uid-b"],
    studentLabels: { "uid-a": "101 1號 王小明", "uid-b": "", "uid-x": "未選學生" },
  });
  assert.deepEqual(normalized, {
    allSchool: false,
    grades: ["1", "2"],
    classes: ["101"],
    students: ["uid-a", "uid-b"],
    studentLabels: { "uid-a": "101 1號 王小明" },
  });
  assert.equal(types.matchesInquiryTarget(normalized, { uid: "x", grade: "1", classCode: "999" }), true);
  assert.equal(types.matchesInquiryTarget(normalized, { uid: "x", grade: "3", classCode: "102" }), false);
  assert.equal(types.matchesInquiryTarget(normalized, { uid: "uid-a", grade: "3", classCode: "102" }), true);
  // 全校設定會清空其他條件，且未設定時相容視為全校
  assert.deepEqual(
    types.normalizeInquiryTargets({ allSchool: true, grades: ["1"], students: ["uid-a"] }),
    { allSchool: true, grades: [], classes: [], students: [], studentLabels: {} }
  );
  assert.equal(types.matchesInquiryTarget(undefined, { uid: "x", grade: "3", classCode: "102" }), true);
});

test("students outside the inquiry target are not required to provide tax ID numbers", () => {
  const noIds = input({ father: {}, mother: {} });
  assert.equal(parseRecordInput(noIds, settings, "confirm").ok, false);
  assert.equal(parseRecordInput(noIds, settings, "confirm", { taxTarget: false }).ok, true);
});

test("benefit summary formats type, amount and empty fallback", () => {
  assert.equal(
    types.benefitSummaryOf({ benefitType: "subsidy", benefitAmount: 16000 }),
    "補助（新臺幣 16,000 元）"
  );
  assert.equal(types.benefitSummaryOf({ benefitType: "reduction", benefitAmount: null }), "減免");
  assert.equal(types.benefitSummaryOf({ benefitType: "", benefitAmount: 500 }), "新臺幣 500 元");
  assert.equal(types.benefitSummaryOf({ benefitType: "", benefitAmount: null }), "");
  assert.equal(types.benefitSummaryOf({ benefitType: "", benefitAmount: 0 }), "");
  assert.equal(types.benefitSummaryOf({ benefitType: "subsidy", benefitAmount: 0 }), "補助");
  assert.equal(types.hasBenefitInfo({ benefitType: "", benefitAmount: null, benefitNote: "" }), false);
  assert.equal(types.hasBenefitInfo({ benefitType: "", benefitAmount: null, benefitNote: "   " }), false);
  assert.equal(types.hasBenefitInfo({ benefitType: "subsidy", benefitAmount: null, benefitNote: "" }), true);
  assert.equal(types.hasBenefitInfo({ benefitType: "", benefitAmount: 500, benefitNote: "" }), true);
  assert.equal(types.hasBenefitInfo({ benefitType: "", benefitAmount: null, benefitNote: "說明" }), true);
});

test("admin can clear a student's confirmation record", async () => {
  const { lib, docs } = batchFixture();
  const missing = await lib.clearStudentRecord({ period: "115-1", studentUid: "u1" });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 404);

  const id = lib.recordDocId("115-1", "u1");
  docs.set(id, {
    id,
    period: "115-1",
    studentUid: "u1",
    studentName: "王小明",
    grade: "1",
    classCode: "101",
    className: "101",
    identities: ["低收入戶"],
    identitySelections: [],
    taxSubject: "both",
    father: { idNumber: "" },
    mother: { idNumber: "" },
    self: { idNumber: "" },
    guardian: { idNumber: "" },
    note: "",
    status: "confirmed",
    confirmedAt: now,
    taxInquiry: { required: false, status: "none", note: "", updatedBy: "", updatedByName: "", updatedAt: 0 },
    updatedAt: now,
  });
  const cleared = await lib.clearStudentRecord({ period: "115-1", studentUid: "u1" });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.record.studentName, "王小明");
  assert.equal(docs.has(id), false);
  assert.equal(await lib.getRecord("115-1", "u1"), null);
});

test("inquiry batch names normalize and default names increment", () => {
  assert.equal(types.normalizeBatchName("  第1次查調  "), "第1次查調");
  assert.equal(types.normalizeBatchName("x".repeat(types.BATCH_NAME_MAX + 10)).length, types.BATCH_NAME_MAX);
  assert.equal(types.normalizeBatchName(123), "");
  assert.equal(types.defaultBatchName("115-1", 0), "115-1 第1次查調");
  assert.equal(types.defaultBatchName("", 2), "第3次查調");
});

function batchFixture() {
  const docs = new Map();
  const queryOf = (filters = []) => ({
    where: (field, op, value) => queryOf([...filters, { field, op, value }]),
    limit: () => queryOf(filters),
    get: async () => ({
      docs: [...docs.entries()]
        .filter(([, value]) =>
          filters.every(({ field, op, value: expected }) => {
            const actual = value?.[field];
            if (op === "in") return Array.isArray(expected) && expected.includes(actual);
            return actual === expected;
          })
        )
        .map(([id, value]) => ({ id, data: () => value })),
    }),
  });
  const collection = {
    doc: (id) => ({
      get: async () => ({ id, exists: docs.has(id), data: () => docs.get(id) }),
      set: async (value) => {
        docs.set(id, JSON.parse(JSON.stringify(value)));
      },
      delete: async () => {
        docs.delete(id);
      },
    }),
    get: async () => ({
      docs: [...docs.entries()].map(([id, value]) => ({ id, data: () => value })),
    }),
    where: (field, op, value) => queryOf([{ field, op, value }]),
  };
  const dbStub = { collection: () => collection };
  const lib = loadTs(path.join("lib", "identity-tax-inquiry.ts"), {
    "server-only": {},
    "@/lib/firebase-admin": { getAdminDb: () => dbStub },
    "@/lib/module-db": { scopedDb: () => dbStub },
    "@/lib/module-host-data": { getSchoolClassesSetting: async () => ({ grades: [] }) },
    "@/lib/settings-server": {
      getCacheTtlSeconds: async () => 0,
      getCurrentPeriod: async () => ({ academicYear: 115, semester: 1 }),
    },
    "@/lib/roster": {},
    "@/lib/read-cache": { cachedRead: async (_key, _ttl, loader) => loader(), invalidateReadCache: () => {} },
    "@/types/roster": {},
    "../types/identity-tax-inquiry": types,
  });
  return { lib, docs };
}

test("inquiry batches can be created, edited, archived and deleted", async () => {
  const { lib, docs } = batchFixture();
  const empty = await lib.createInquiryBatch({
    name: "   ",
    period: "115-1",
    actorUid: "u1",
    actorName: "王主任",
    now,
  });
  assert.equal(empty.ok, false);
  assert.equal(empty.status, 400);
  assert.equal(docs.size, 0);

  const created = await lib.createInquiryBatch({
    name: "  第1次查調  ",
    period: "115-1",
    actorUid: "u1",
    actorName: "王主任",
    now,
  });
  assert.equal(created.ok, true);
  assert.equal(created.batch.name, "第1次查調");
  assert.equal(created.batch.status, "active");
  assert.deepEqual(created.batch.inquiryTargets, {
    allSchool: true,
    grades: [],
    classes: [],
    students: [],
    studentLabels: {},
  });
  assert.equal(created.batch.openAt, null);
  assert.equal(created.batch.closeAt, null);
  assert.equal(created.batch.instructions, "");
  assert.equal((await lib.listInquiryBatches()).length, 1);

  const updated = await lib.updateInquiryBatch({
    id: created.batch.id,
    name: "補件查調",
    actorUid: "u2",
    actorName: "李組長",
    now: now + 1000,
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.batch.name, "補件查調");
  assert.equal(updated.batch.createdByName, "王主任");
  assert.equal(updated.batch.updatedByName, "李組長");
  assert.equal(updated.batch.updatedAt, now + 1000);

  const updatedFields = await lib.updateInquiryBatch({
    id: created.batch.id,
    inquiryTargets: { allSchool: true, grades: [], classes: [], students: [], studentLabels: {} },
    openAt: null,
    closeAt: now + 20000,
    instructions: "2. 修改後說明",
    actorUid: "u2",
    actorName: "李組長",
    now: now + 1500,
  });
  assert.equal(updatedFields.ok, true);
  assert.equal(updatedFields.batch.name, "補件查調");
  assert.equal(updatedFields.batch.inquiryTargets.allSchool, true);
  assert.equal(updatedFields.batch.openAt, null);
  assert.equal(updatedFields.batch.closeAt, now + 20000);
  assert.equal(updatedFields.batch.instructions, "2. 修改後說明");
  assert.equal((await lib.listInquiryBatches())[0].instructions, "2. 修改後說明");

  const archived = await lib.archiveInquiryBatch({
    id: created.batch.id,
    actorUid: "u2",
    actorName: "李組長",
    now: now + 2000,
  });
  assert.equal(archived.ok, true);
  assert.equal(archived.batch.status, "archived");
  assert.equal(archived.batch.archivedAt, now + 2000);
  assert.equal(archived.batch.archivedByName, "李組長");

  const unarchived = await lib.unarchiveInquiryBatch({
    id: created.batch.id,
    actorUid: "u2",
    actorName: "李組長",
    now: now + 2500,
  });
  assert.equal(unarchived.ok, true);
  assert.equal(unarchived.batch.status, "active");
  assert.equal(unarchived.batch.archivedAt, null);
  assert.equal(unarchived.batch.archivedBy, "");
  assert.equal(unarchived.batch.archivedByName, "");
  assert.equal(unarchived.batch.updatedAt, now + 2500);
  assert.equal(unarchived.batch.updatedByName, "李組長");

  const deleted = await lib.deleteInquiryBatch(created.batch.id);
  assert.equal(deleted.ok, true);
  assert.equal((await lib.listInquiryBatches()).length, 0);
  assert.equal((await lib.deleteInquiryBatch(created.batch.id)).status, 404);
});

test("inquiry batch creation accepts its own targets, window and instructions", async () => {
  const { lib } = batchFixture();
  const created = await lib.createInquiryBatch({
    name: "補件查調",
    period: "115-1",
    inquiryTargets: {
      allSchool: false,
      grades: ["1"],
      classes: [],
      students: ["uid-a"],
      studentLabels: { "uid-a": "101 1號 王小明" },
    },
    openAt: now - 1000,
    closeAt: now + 10000,
    instructions: "1. 測試說明",
    actorUid: "u1",
    actorName: "王主任",
    now,
  });
  assert.equal(created.ok, true);
  assert.equal(created.batch.inquiryTargets.allSchool, false);
  assert.deepEqual(created.batch.inquiryTargets.students, ["uid-a"]);
  assert.equal(created.batch.openAt, now - 1000);
  assert.equal(created.batch.closeAt, now + 10000);
  assert.equal(created.batch.instructions, "1. 測試說明");
});

test("progress scope accepts all, grade and class and rejects malformed scopes", () => {
  const { lib } = batchFixture();
  assert.equal(lib.normalizeProgressScope(""), "all");
  assert.equal(lib.normalizeProgressScope("all"), "all");
  assert.equal(lib.normalizeProgressScope("grade:1"), "grade:1");
  assert.equal(lib.normalizeProgressScope("  class:101  "), "class:101");
  assert.equal(lib.normalizeProgressScope("school"), null);
  assert.equal(lib.normalizeProgressScope("grade:"), null);
  assert.equal(lib.normalizeProgressScope("class:a/b"), null);
  assert.equal(lib.normalizeProgressScope("class:a b"), null);
});

function storageFixture() {
  const docs = new Map();
  const writes = [];
  let reads = 0;
  const collectionStub = () => ({
    doc: (id) => ({
      get: async () => {
        reads += 1;
        return { id, exists: docs.has(id), data: () => docs.get(id) };
      },
      set: async (value, options) => {
        writes.push({ id, value, options });
        assert.equal(options, undefined, "replace the record to remove legacy nested names");
        docs.set(id, JSON.parse(JSON.stringify(value)));
      },
    }),
    where: () => ({
      where: () => ({
        limit: () => ({
          get: async () => ({ docs: [] }),
        }),
      }),
    }),
  });
  const dbStub = { collection: collectionStub };
  const lib = loadTs(path.join("lib", "identity-tax-inquiry.ts"), {
    "server-only": {},
    "@/lib/firebase-admin": { getAdminDb: () => dbStub },
    "@/lib/module-db": { scopedDb: () => dbStub },
    "@/lib/module-host-data": { getSchoolClassesSetting: async () => ({ grades: [] }) },
    "@/lib/settings-server": {
      getCacheTtlSeconds: async () => 0,
      getCurrentPeriod: async () => ({ academicYear: 115, semester: 1 }),
    },
    "@/lib/roster": {},
    "@/lib/read-cache": { invalidateReadCache: () => {} },
    "@/types/roster": {},
    "../types/identity-tax-inquiry": types,
  });
  const parsed = parseRecordInput(input(), settings, "confirm");
  assert.equal(parsed.ok, true);
  const saveInput = {
    period: "115-1",
    student: { uid: "fixture-student", name: "Test student", grade: "1", classCode: "101", className: "101" },
    value: parsed.value,
    confirm: true,
    settings,
    now,
  };
  return { lib, docs, writes, saveInput, reads: () => reads };
}

test("non-target student record does not become a pending tax inquiry", async () => {
  const { lib, saveInput } = storageFixture();
  const saved = await lib.saveStudentRecord({ ...saveInput, taxTarget: false });
  assert.equal(saved.ok, true);
  assert.equal(saved.record.taxInquiry.required, false);
  assert.equal(saved.record.taxInquiry.status, "none");
});

test("stored consent uses server time, is refreshed on resubmit and is cleared by a draft", async () => {
  const { lib, docs, writes, saveInput } = storageFixture();
  const first = await lib.saveStudentRecord(saveInput);
  assert.equal(first.ok, true);
  assert.deepEqual(first.record.personalDataConsent, {
    version: PERSONAL_DATA_CONSENT_VERSION,
    agreedAt: now,
  });

  const old = docs.get(first.record.id);
  old.father.name = "Legacy father";
  old.mother.name = "Legacy mother";
  const second = await lib.saveStudentRecord({ ...saveInput, now: now + 1000 });
  assert.equal(second.ok, true);
  assert.equal(second.record.personalDataConsent.agreedAt, now + 1000);
  assert.equal(second.record.confirmedAt, now + 1000);
  assert.deepEqual(docs.get(first.record.id).father, person);
  assert.equal(JSON.stringify(docs.get(first.record.id)).includes("Legacy"), false);

  const draft = await lib.saveStudentRecord({
    ...saveInput,
    confirm: false,
    value: { ...saveInput.value, personalDataConsentVersion: null },
    now: now + 2000,
  });
  assert.equal(draft.ok, true);
  assert.equal(draft.record.status, "draft");
  assert.equal(draft.record.personalDataConsent, null);
  assert.equal(writes.length, 3);
});

test("storage rejects confirmations without new consent before reading or writing", async () => {
  const fixture = storageFixture();
  const result = await fixture.lib.saveStudentRecord({
    ...fixture.saveInput,
    value: { ...fixture.saveInput.value, personalDataConsentVersion: null },
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
  assert.equal(fixture.reads(), 0);
  assert.equal(fixture.writes.length, 0);
});

test("legacy reads omit tax names and do not invent consent", async () => {
  const { lib, docs, saveInput } = storageFixture();
  const id = lib.recordDocId(saveInput.period, saveInput.student.uid);
  docs.set(id, {
    ...saveInput.value,
    father: { ...person, name: "Legacy father" },
    self: { ...person, name: "Legacy self" },
  });
  const record = await lib.getRecord(saveInput.period, saveInput.student.uid);
  assert.deepEqual(record.father, person);
  assert.deepEqual(record.self, person);
  assert.equal(record.personalDataConsent, null);
  const masked = lib.maskRecordForParent(record);
  assert.deepEqual(masked.father, { idNumber: maskIdNumber(person.idNumber) });
  assert.equal(JSON.stringify(masked).includes("Legacy"), false);
});

test("CSV has no tax-name columns and includes all four subject ID numbers", async () => {
  const { lib, saveInput } = storageFixture();
  const saved = await lib.saveStudentRecord({
    ...saveInput,
    value: {
      ...saveInput.value,
      taxSubject: "self",
      father: person,
      mother: motherPerson,
      self: person,
      guardian: motherPerson,
    },
  });
  const row = { ...saved.record, studentId: "fixture-id", seatNo: "1" };
  const expectedIds = {
    父身分證: person.idNumber,
    母身分證: motherPerson.idNumber,
    本人身分證: person.idNumber,
    監護人身分證: motherPerson.idNumber,
  };
  for (const includeIdNumbers of [true, false]) {
    const csv = lib.buildInquiryCsv([row], includeIdNumbers);
    const [header, data] = csv.split("\r\n").map((line) => line.split(","));
    assert.equal(header.length, data.length);
    assert.equal(header.includes("姓名"), true, "retain the student's roster name");
    for (const label of ["父姓名", "母姓名", "監護人姓名"]) {
      assert.equal(header.includes(label), false);
    }
    for (const [label, idNumber] of Object.entries(expectedIds)) {
      assert.equal(
        data[header.indexOf(label)],
        includeIdNumbers ? idNumber : maskIdNumber(idNumber)
      );
    }
  }
});

function fullFixture(seed = {}) {
  const stores = new Map();
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  const matches = (data, filters) =>
    filters.every(({ field, op, value }) => {
      const actual = data?.[field];
      if (op === "in") return Array.isArray(value) && value.includes(actual);
      return actual === value;
    });
  const filtered = (name, filters) =>
    [...store(name).entries()].filter(([, data]) => matches(data, filters));
  const makeQuery = (name, filters = [], max = null) => ({
    where: (field, op, value) => makeQuery(name, [...filters, { field, op, value }], max),
    limit: (count) => makeQuery(name, filters, count),
    get: async () => {
      let rows = filtered(name, filters);
      if (max !== null) rows = rows.slice(0, max);
      return { docs: rows.map(([id, data]) => ({ id, data: () => data })) };
    },
    count: () => ({
      get: async () => ({ data: () => ({ count: filtered(name, filters).length }) }),
    }),
  });
  const dbStub = {
    collection: (name) => ({
      doc: (id) => ({
        get: async () => ({ id, exists: store(name).has(id), data: () => store(name).get(id) }),
        set: async (value, options) => {
          const previous = options?.merge ? store(name).get(id) ?? {} : {};
          store(name).set(id, JSON.parse(JSON.stringify({ ...previous, ...value })));
        },
        delete: async () => {
          store(name).delete(id);
        },
      }),
      get: async () => ({
        docs: [...store(name).entries()].map(([id, data]) => ({ id, data: () => data })),
      }),
      where: (field, op, value) => makeQuery(name, [{ field, op, value }]),
    }),
  };
  const lib = loadTs(path.join("lib", "identity-tax-inquiry.ts"), {
    "server-only": {},
    "@/lib/firebase-admin": { getAdminDb: () => dbStub },
    "@/lib/module-db": { scopedDb: () => dbStub },
    "@/lib/module-host-data": { getSchoolClassesSetting: async () => ({ grades: [] }) },
    "@/lib/settings-server": {
      getCacheTtlSeconds: async () => 0,
      getCurrentPeriod: async () => ({ academicYear: 115, semester: 1 }),
    },
    "@/lib/roster": {
      isActiveEntry: (entry) => !entry?.status || entry.status === "active",
      managedModulesOf: () => [],
    },
    "@/lib/read-cache": {
      cachedRead: async (_key, _ttl, loader) => loader(),
      invalidateReadCache: () => {},
    },
    "@/types/roster": { rosterCollection: () => "rosterStudents" },
    "../types/identity-tax-inquiry": types,
  });
  store("identityTaxInquirySettings").set("default", {
    ...DEFAULT_IDENTITY_TAX_INQUIRY_SETTINGS,
    enabled: true,
    identityOptions: DEFAULT_IDENTITY_TAX_INQUIRY_SETTINGS.identityOptions.map((option) => ({
      ...option,
      fields: option.fields.map((field) => ({ ...field, options: [...field.options] })),
    })),
  });
  for (const [name, entries] of Object.entries(seed)) {
    for (const [id, data] of Object.entries(entries)) store(name).set(id, data);
  }
  return { lib, stores, store };
}

const period = { academicYear: 115, semester: 1 };
const periodLabel = "115-1";
const studentOf = (uid, overrides = {}) => ({
  uid,
  name: `學生${uid}`,
  grade: "1",
  classCode: "101",
  className: "101",
  ...overrides,
});
const confirmedValue = (identitySelections, overrides = {}) => {
  const parsed = parseRecordInput(
    input({ identitySelections, father: {}, mother: {}, ...overrides }),
    settings,
    "confirm"
  );
  assert.equal(parsed.ok, true, parsed.message);
  return parsed.value;
};

test("batch record doc ids isolate batches and keep legacy mapping", () => {
  const { lib } = fullFixture();
  assert.equal(lib.recordDocId("115-1", "u1"), "115-1_u1");
  assert.equal(lib.recordDocId("115-1", "u1", "batch-abc"), "115-1_batch-abc_u1");
  assert.equal(
    lib.recordDocId("115-1", "u1", types.legacyBatchIdOf("115-1")),
    "115-1_u1"
  );
});

test("student records are stored per batch with independent windows and payloads", async () => {
  const { lib, stores } = fullFixture();
  const one = await lib.createInquiryBatch({
    name: "第一次",
    period: periodLabel,
    openAt: now - 1000,
    closeAt: now + 1000,
    actorUid: "a1",
    actorName: "承辦",
    now,
  });
  const two = await lib.createInquiryBatch({
    name: "第二次",
    period: periodLabel,
    openAt: now - 1000,
    closeAt: now + 1000,
    actorUid: "a1",
    actorName: "承辦",
    now: now + 1,
  });
  assert.equal(one.ok && two.ok, true);
  const student = studentOf("u1");
  const first = await lib.saveStudentRecord({
    period: periodLabel,
    batch: one.batch,
    student,
    value: confirmedValue([{ optionId: "indigenous", values: {} }]),
    confirm: true,
    settings,
    now,
  });
  const second = await lib.saveStudentRecord({
    period: periodLabel,
    batch: two.batch,
    student,
    value: confirmedValue([{ optionId: "indigenous", values: {} }], { note: "第二次備註" }),
    confirm: true,
    settings,
    now,
  });
  assert.equal(first.ok && second.ok, true);
  assert.equal(first.record.id, `115-1_${one.batch.id}_u1`);
  assert.equal(second.record.id, `115-1_${two.batch.id}_u1`);
  assert.equal(first.record.batchId, one.batch.id);
  assert.equal(second.record.batchId, two.batch.id);
  assert.equal(stores.get("identityTaxInquiryRecords").size, 2);
  assert.equal((await lib.getRecord(periodLabel, "u1", one.batch.id)).note, "");
  assert.equal((await lib.getRecord(periodLabel, "u1", two.batch.id)).note, "第二次備註");
  assert.equal(await lib.getRecord(periodLabel, "u1"), null);

  const upcoming = await lib.createInquiryBatch({
    name: "未開放",
    period: periodLabel,
    openAt: now + 100000,
    closeAt: null,
    actorUid: "a1",
    actorName: "承辦",
    now,
  });
  const blocked = await lib.saveStudentRecord({
    period: periodLabel,
    batch: upcoming.batch,
    student,
    value: confirmedValue([{ optionId: "indigenous", values: {} }]),
    confirm: true,
    settings,
    now,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);

  await lib.archiveInquiryBatch({ id: two.batch.id, actorUid: "a1", actorName: "承辦", now: now + 2 });
  const archived = await lib.getInquiryBatch(two.batch.id);
  const archivedSave = await lib.saveStudentRecord({
    period: periodLabel,
    batch: archived,
    student,
    value: confirmedValue([{ optionId: "indigenous", values: {} }]),
    confirm: true,
    settings,
    now,
  });
  assert.equal(archivedSave.ok, false);
  assert.equal(archivedSave.status, 409);

  const legacyId = types.legacyBatchIdOf(periodLabel);
  const legacySave = await lib.saveStudentRecord({
    period: periodLabel,
    batch: { ...one.batch, id: legacyId },
    student,
    value: confirmedValue([{ optionId: "indigenous", values: {} }], { note: "舊版" }),
    confirm: true,
    settings,
    now,
  });
  assert.equal(legacySave.ok, true);
  assert.equal(legacySave.record.id, "115-1_u1");
  assert.equal(legacySave.record.batchId, "");
  assert.equal((await lib.getRecord(periodLabel, "u1")).note, "舊版");
});

test("legacy settings or records materialize a fixed legacy batch once", async () => {
  const empty = fullFixture();
  assert.equal(await empty.lib.ensureLegacyBatch(periodLabel), null);
  assert.equal((await empty.lib.listInquiryBatches()).length, 0);

  const settingsOnly = fullFixture();
  settingsOnly.store("identityTaxInquirySettings").set("default", {
    ...DEFAULT_IDENTITY_TAX_INQUIRY_SETTINGS,
    enabled: true,
    openAt: now - 1000,
    closeAt: now + 5000,
    instructions: "舊版說明",
    inquiryTargets: { allSchool: false, grades: ["1"], classes: [], students: [], studentLabels: {} },
  });
  const created = await settingsOnly.lib.ensureLegacyBatch(periodLabel);
  assert.equal(created.id, types.legacyBatchIdOf(periodLabel));
  assert.equal(created.name, `舊版查調（${periodLabel}）`);
  assert.equal(created.openAt, now - 1000);
  assert.equal(created.closeAt, now + 5000);
  assert.equal(created.instructions, "舊版說明");
  assert.equal(created.inquiryTargets.allSchool, false);
  assert.deepEqual(created.inquiryTargets.grades, ["1"]);
  assert.equal(created.status, "active");
  const again = await settingsOnly.lib.ensureLegacyBatch(periodLabel);
  assert.equal(again.id, created.id);
  assert.equal(settingsOnly.store("identityTaxInquiryBatches").size, 1);

  const recordsOnly = fullFixture({
    identityTaxInquiryRecords: {
      "115-1_old": {
        period: periodLabel,
        studentUid: "old",
        status: "confirmed",
      },
    },
  });
  const fromRecord = await recordsOnly.lib.ensureLegacyBatch(periodLabel);
  assert.equal(fromRecord.id, types.legacyBatchIdOf(periodLabel));

  const deleted = await settingsOnly.lib.deleteInquiryBatch(created.id);
  assert.equal(deleted.ok, true);
  assert.equal(settingsOnly.store("identityTaxInquiryBatches").size, 0);
  const settingsAfter = settingsOnly.store("identityTaxInquirySettings").get("default");
  assert.equal(settingsAfter.openAt, null);
  assert.equal(settingsAfter.closeAt, null);
  assert.equal(settingsAfter.instructions, "");
  assert.equal(settingsAfter.inquiryTargets.allSchool, true);
  assert.equal(await settingsOnly.lib.ensureLegacyBatch(periodLabel), null);
  assert.equal(settingsOnly.store("identityTaxInquiryBatches").size, 0);

  await recordsOnly.lib.deleteInquiryBatch(fromRecord.id);
  assert.equal(recordsOnly.store("identityTaxInquiryRecords").size, 0);
  assert.equal(await recordsOnly.lib.ensureLegacyBatch(periodLabel), null);
});

test("progress for a batch only includes its own targets and records", async () => {
  const { lib, store } = fullFixture();
  const roster = store("rosterStudents");
  roster.set("s1", {
    uid: "s1", name: "甲", studentId: "1", seatNo: "1", grade: "1",
    classCode: "101", className: "101", academicYear: 115, semester: 1, status: "active",
  });
  roster.set("s2", {
    uid: "s2", name: "乙", studentId: "2", seatNo: "2", grade: "1",
    classCode: "102", className: "102", academicYear: 115, semester: 1, status: "active",
  });
  roster.set("s3", {
    uid: "s3", name: "丙", studentId: "3", seatNo: "3", grade: "2",
    classCode: "201", className: "201", academicYear: 115, semester: 1, status: "active",
  });

  const batchA = await lib.createInquiryBatch({
    name: "一年級查調",
    period: periodLabel,
    inquiryTargets: { allSchool: false, grades: ["1"], classes: [], students: [], studentLabels: {} },
    openAt: now - 1000,
    closeAt: null,
    actorUid: "a1",
    actorName: "承辦",
    now,
  });
  const batchB = await lib.createInquiryBatch({
    name: "102班查調",
    period: periodLabel,
    inquiryTargets: { allSchool: false, grades: [], classes: ["102"], students: [], studentLabels: {} },
    openAt: now - 1000,
    closeAt: null,
    actorUid: "a1",
    actorName: "承辦",
    now: now + 1,
  });
  const batchAll = await lib.createInquiryBatch({
    name: "全校查調",
    period: periodLabel,
    openAt: now - 1000,
    closeAt: null,
    actorUid: "a1",
    actorName: "承辦",
    now: now + 2,
  });
  assert.equal(batchA.ok && batchB.ok && batchAll.ok, true);

  const saveA = await lib.saveStudentRecord({
    period: periodLabel,
    batch: batchA.batch,
    student: studentOf("s1"),
    value: confirmedValue([{ optionId: "indigenous", values: {} }]),
    confirm: true,
    settings,
    now,
  });
  const saveB = await lib.saveStudentRecord({
    period: periodLabel,
    batch: batchB.batch,
    student: studentOf("s2", { classCode: "102", className: "102" }),
    value: confirmedValue([{ optionId: "low-income", values: {} }], {
      father: { ...person },
      mother: { ...motherPerson },
    }),
    confirm: true,
    settings,
    now,
  });
  assert.equal(saveA.ok && saveB.ok, true);

  assert.equal(await lib.countProgressRows(period, batchA.batch, "all"), 2);
  assert.equal(await lib.countProgressRows(period, batchA.batch, "grade:2"), 0);
  assert.equal(await lib.countProgressRows(period, batchA.batch, "class:101"), 1);
  assert.equal(await lib.countProgressRows(period, batchB.batch, "all"), 1);
  assert.equal(await lib.countProgressRows(period, batchAll.batch, "all"), 3);

  const rowsA = await lib.buildProgressRows({ period, batch: batchA.batch, scope: "all" });
  assert.deepEqual(rowsA.map((row) => row.studentUid), ["s1", "s2"]);
  const rowS1 = rowsA.find((row) => row.studentUid === "s1");
  const rowS2 = rowsA.find((row) => row.studentUid === "s2");
  assert.equal(rowS1.status, "confirmed");
  assert.deepEqual(rowS1.identities, ["原住民"]);
  assert.equal(rowS2.status, "missing");
  assert.equal(rowsA.some((row) => row.studentUid === "s3"), false);

  const rowsB = await lib.buildProgressRows({ period, batch: batchB.batch, scope: "all" });
  assert.deepEqual(rowsB.map((row) => row.studentUid), ["s2"]);
  assert.equal(rowsB[0].status, "confirmed");
  assert.equal(rowsB[0].taxInquiry.status, "pending");
  assert.deepEqual(rowsB[0].identities, ["低收入戶子女"]);

  const rowsAll = await lib.buildProgressRows({ period, batch: batchAll.batch, scope: "all" });
  assert.deepEqual(rowsAll.map((row) => row.studentUid), ["s1", "s2", "s3"]);
  assert.equal(rowsAll.every((row) => row.status === "missing"), true);
});

test("deleting a batch removes only that batch's student records", async () => {
  const { lib, store } = fullFixture();
  const first = await lib.createInquiryBatch({
    name: "甲", period: periodLabel, openAt: now - 1000, closeAt: null,
    actorUid: "a1", actorName: "承辦", now,
  });
  const second = await lib.createInquiryBatch({
    name: "乙", period: periodLabel, openAt: now - 1000, closeAt: null,
    actorUid: "a1", actorName: "承辦", now: now + 1,
  });
  for (const batch of [first.batch, second.batch]) {
    const saved = await lib.saveStudentRecord({
      period: periodLabel,
      batch,
      student: studentOf("u1"),
      value: confirmedValue([{ optionId: "indigenous", values: {} }]),
      confirm: true,
      settings,
      now,
    });
    assert.equal(saved.ok, true);
  }
  const records = store("identityTaxInquiryRecords");
  assert.equal(records.size, 2);
  const deleted = await lib.deleteInquiryBatch(first.batch.id);
  assert.equal(deleted.ok, true);
  assert.equal(records.size, 1);
  assert.equal(records.has(`115-1_${first.batch.id}_u1`), false);
  assert.equal(records.has(`115-1_${second.batch.id}_u1`), true);
  assert.equal(await lib.getRecord(periodLabel, "u1", first.batch.id), null);
  assert.notEqual(await lib.getRecord(periodLabel, "u1", second.batch.id), null);
});

test("clearing and tax updates only affect the chosen batch record", async () => {
  const { lib } = fullFixture();
  const first = await lib.createInquiryBatch({
    name: "甲", period: periodLabel, openAt: now - 1000, closeAt: null,
    actorUid: "a1", actorName: "承辦", now,
  });
  const second = await lib.createInquiryBatch({
    name: "乙", period: periodLabel, openAt: now - 1000, closeAt: null,
    actorUid: "a1", actorName: "承辦", now: now + 1,
  });
  const taxValue = confirmedValue([{ optionId: "low-income", values: {} }], {
    father: { ...person },
    mother: { ...motherPerson },
  });
  for (const batch of [first.batch, second.batch]) {
    const saved = await lib.saveStudentRecord({
      period: periodLabel,
      batch,
      student: studentOf("u1"),
      value: taxValue,
      confirm: true,
      settings,
      now,
    });
    assert.equal(saved.ok, true);
  }
  const updated = await lib.updateTaxInquiry({
    period: periodLabel,
    batchId: first.batch.id,
    studentUid: "u1",
    status: "done",
    note: "已查調",
    staffUid: "t1",
    staffName: "老師",
    now: now + 10,
  });
  assert.equal(updated.ok, true);
  assert.equal((await lib.getRecord(periodLabel, "u1", first.batch.id)).taxInquiry.status, "done");
  assert.equal((await lib.getRecord(periodLabel, "u1", second.batch.id)).taxInquiry.status, "pending");

  const cleared = await lib.clearStudentRecord({
    period: periodLabel,
    studentUid: "u1",
    batchId: first.batch.id,
  });
  assert.equal(cleared.ok, true);
  assert.equal(await lib.getRecord(periodLabel, "u1", first.batch.id), null);
  assert.notEqual(await lib.getRecord(periodLabel, "u1", second.batch.id), null);
});

test("manifest exposes the delegatable manager permissions and matches the latest changelog", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "module.json"), "utf8"));
  assert.equal(manifest.author.version, manifest.changelog[0].version);
  assert.equal(manifest.author.releasedAt, manifest.changelog[0].releasedAt);
  assert.deepEqual(
    manifest.managerPermissions.map((item) => item.value),
    ["configure", "viewRecords", "taxInquiry", "export"]
  );
  assert.deepEqual(
    [...types.IDENTITY_TAX_INQUIRY_MANAGER_PERMISSIONS],
    ["configure", "viewRecords", "taxInquiry", "export"]
  );
  const labels = Object.fromEntries(
    manifest.managerPermissions.map((item) => [item.value, item.label])
  );
  assert.match(labels.configure, /清空學生紀錄/);
  assert.match(labels.configure, /封存／解封存／刪除查調/);
  assert.match(labels.viewRecords, /教職員端可跨班/);
  assert.match(labels.taxInquiry, /跨班查看名冊/);
  assert.match(labels.export, /本人.*監護人/);
  const routes = manifest.routes.map((item) => `${item.kind}:${item.path}`);
  assert.equal(routes.includes("page:/staff/identity-tax-inquiry/progress"), true);
  assert.equal(routes.includes("api:/api/staff/identity-tax-inquiry/manage"), true);
  assert.equal(manifest.dataCollections.includes("identityTaxInquiryBatches"), true);
  assert.equal(manifest.dataCollections.includes("rosterStudents"), true);
});
