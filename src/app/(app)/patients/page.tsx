import { closeEndedSessions, isAppointmentSessionClosed, isAppointmentSessionOver, type SessionCache } from "@/lib/sessionClose";
import { istTodayRange } from "@/lib/ist";
import { requirePermission, scopeDoctorId, userCan } from "@/lib/rbac";
import { visitRecordScope } from "@/lib/patient-access";
import { loadRelatedPatients } from "@/lib/related-patients";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { startOfDay, subDays, format } from "date-fns";
import { complaintText } from "@/lib/appointment-cc";
import { PatientsClient, type LibraryTab } from "./PatientsClient";
import { getNoShowRegistry, noShowScopeFor } from "@/lib/noShowRegistry";
import { NO_SHOW_KIND_ORDER } from "@/lib/noShowKinds";

export default async function PatientsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp   = await searchParams;
  const user = await requirePermission("patients.view");
  // Close any doctor session that has ended, so incomplete visits are up to date
  await closeEndedSessions();
  const isHospital = user.role === "HOSPITAL";

  const q              = (sp.q        ?? "").trim();
  const categoryFilter = sp.category  ?? "";
  const sexFilter      = sp.sex       ?? "";
  const hospitalFilter = sp.hospital  ?? "";
  const diagnosisFilter    = sp.diagnosis    ?? "";
  const diagnosisLatFilter = sp.diagnosisLat ?? "";
  const complaintFilter    = sp.complaint    ?? "";
  const complaintLatFilter = sp.complaintLat ?? "";
  const activeCard     = sp.card      ?? "";
  const rawOpStatus    = sp.opStatus  ?? "dispensed";
  const opStatusFilter = rawOpStatus === "all" ? "" : rawOpStatus;
  const sortBy         = sp.sort      ?? "lastvisit";
  const registered     = sp.registered ?? "";
  const page     = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
  const pageSize = ([10, 25, 50] as number[]).includes(parseInt(sp.size ?? "25", 10))
    ? parseInt(sp.size ?? "25", 10) : 25;

  // ── Scope conditions ────────────────────────────────────────────────────────
  const scopeConds: any[] = [];
  let doctorHospitals: { id: string; name: string }[] = [];
  if (user.role === "DOCTOR") {
    const doctorId = scopeDoctorId(user);
    const links = await prisma.doctorHospitalLink.findMany({
      where: { doctorId, active: true },
      include: { hospital: { select: { id: true, name: true } } },
    });
    const hospitalIds = links.map(l => l.hospitalId);
    doctorHospitals = links.map(l => ({ id: l.hospital.id, name: l.hospital.name }));
    scopeConds.push({
      OR: [
        { doctorId },
        ...(hospitalIds.length > 0 ? [{ registeredAtId: { in: hospitalIds } }] : []),
      ],
    });
  } else if (user.hospitalId) {
    // Any hospital-affiliated user — the shared HOSPITAL login and every named
    // staff role alike — sees only their own hospital's patients.
    scopeConds.push({ registeredAtId: user.hospitalId });
  } else {
    // No doctor scope and no hospital: match nothing. An empty condition list
    // would fall through to `{}` and return every patient in the database.
    scopeConds.push({ id: "__no_scope__" });
  }

  const scopeWhere: any = scopeConds.length > 0 ? { AND: scopeConds } : {};

  // No Show Registry — card count and list both come from these records.
  const noShowRecords = await getNoShowRegistry(await noShowScopeFor(user));
  const noShowPatientIds = [...new Set(noShowRecords.map(r => r.patientId))];
  // Each type's patients; a patient with two types of no-show counts under both, so the total is the sum of the tabs
  const noShowsOf = (shown?: Set<string>) => NO_SHOW_KIND_ORDER.map(k => ({
    part: k, ids: [...new Set(noShowRecords.filter(r => r.kind === k && (!shown || shown.has(r.patientId))).map(r => r.patientId))],
  }));
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

  // ── List conditions ─────────────────────────────────────────────────────────
  // No Show Registry tabs: one per type, then all of them together
  const noShowTab = opStatusFilter !== "noshowreg" ? null
    : sp.tab === "total" ? "total" as const : NO_SHOW_KIND_ORDER.find(k => k === sp.tab) ?? NO_SHOW_KIND_ORDER[0];
  const listedNoShows = noShowTab && noShowTab !== "total" ? noShowRecords.filter(r => r.kind === noShowTab) : noShowRecords;

  // Filters only; who is listed (card and tab) is added below.
  const listConds: typeof scopeConds = [];
  if (q) {
    listConds.push({
      OR: [
        { name:   { contains: q, mode: "insensitive" as const } },
        { udid:   { contains: q, mode: "insensitive" as const } },
        { mobile: { contains: q, mode: "insensitive" as const } },
      ],
    });
  }
  if (categoryFilter) listConds.push({ category: categoryFilter });
  if (sexFilter)      listConds.push({ sex: sexFilter });
  if (hospitalFilter) listConds.push({ registeredAtId: hospitalFilter });
  // Diagnosis is a controlled description, so it matches exactly. A chief
  // complaint is a composite string ("RE | Since: 3 days | Eye Pain"), so the
  // option value is the complaint text and it matches on contains.
  if (diagnosisFilter || diagnosisLatFilter) {
    const dxConds: any[] = [];
    if (diagnosisFilter)    dxConds.push({ description: { contains: diagnosisFilter,  mode: "insensitive" as const } });
    if (diagnosisLatFilter) dxConds.push({ laterality: diagnosisLatFilter });
    listConds.push({
      visits: { some: { diagnoses: { some: dxConds.length === 1 ? dxConds[0] : { AND: dxConds } } } },
    });
  }
  if (complaintFilter || complaintLatFilter) {
    const ccConds: any[] = [];
    if (complaintFilter)    ccConds.push({ chiefComplaint: { contains: complaintFilter,     mode: "insensitive" as const } });
    if (complaintLatFilter) ccConds.push({
      OR: [
        { chiefComplaint: { contains: `[${complaintLatFilter}]`, mode: "insensitive" as const } },
        { chiefComplaint: { contains: `${complaintLatFilter} |`,  mode: "insensitive" as const } },
      ],
    });
    listConds.push({
      visits: { some: { generalExam: ccConds.length === 1 ? ccConds[0] : { AND: ccConds } } },
    });
  }
  // The day runs midnight to midnight IST. A patient finalized today is in Dispensed Today
  // only; at 12 am IST they move to Total Dispensed.
  const { dayStart: listToday, dayEnd: listTodayEnd } = istTodayRange();
  const finalizedTodayVisit: Prisma.VisitWhereInput = { finalizedAt: { gte: listToday, lte: listTodayEnd }, appointment: { status: "DISPENSED", consultationStatus: "FINALIZED" } };
  const opdTodayWhere: Prisma.PatientWhereInput = { AND: [...scopeConds, { visits: { some: finalizedTodayVisit } }] };
  // Patients with at least one completed consultation who are NOT currently in queue today
  // and were not finalized today (those are still in Dispensed Today)
  const opdTotalWhere: Prisma.PatientWhereInput = {
      AND: [
        ...scopeConds,
        { appointments: { some: { status: "DISPENSED", consultationStatus: "FINALIZED" } } },
        { appointments: { none: { status: { in: ["CONFIRMED", "PARTIAL_DISPENSE"] }, dateTime: { gte: listToday, lte: listTodayEnd } } } },
        { visits: { none: finalizedTodayVisit } },
      ],
  };

  // IPD tabs of the two Dispensed cards: discharged patients who came to the library from IPD, today or ever
  // (at the end of the day after discharge, or when sent sooner),
  // with the same reach as the IPD module. Only for those who can open IPD.
  const ipdScope = userCan(user, "ipd.view") ? await visitRecordScope(user) : null;
  const libraryNow = new Date();
  const dischargedAdmission = (todayOnly: boolean) => ({
    status: "DISCHARGED", libraryAt: todayOnly ? { gte: listToday, lte: libraryNow } : { lte: libraryNow },
  });
  const ipdWhere = (todayOnly: boolean): Prisma.PatientWhereInput => ({
    visits: { some: { ...ipdScope, finalizedAt: { not: null }, ipdAdmission: { is: dischargedAdmission(todayOnly) } } },
  });
  // The card's number: OPD and IPD added up, as its Total tab lists them
  const dispensedCount = async (todayOnly: boolean) => sum(await Promise.all([
    prisma.patient.count({ where: todayOnly ? opdTodayWhere : opdTotalWhere }),
    ipdScope ? prisma.patient.count({ where: ipdWhere(todayOnly) }) : 0,
  ]));

  const isToday = opStatusFilter === "dispensed";
  const hasTabs = !!ipdScope && (isToday || opStatusFilter === "totaldispensed");
  const tab = hasTabs && (sp.tab === "ipd" || sp.tab === "total") ? sp.tab : "opd";
  const opdWhere = isToday ? opdTodayWhere : opdTotalWhere;

  if (isToday || opStatusFilter === "totaldispensed") {
    listConds.unshift(tab === "ipd" ? ipdWhere(isToday) : tab === "total" ? { OR: [opdWhere, ipdWhere(isToday)] } : opdWhere);
  } else {
    listConds.unshift(...scopeConds);
    if (noShowTab) listConds.push({ id: { in: [...new Set(listedNoShows.map(r => r.patientId))] } });
  }

  const listWhere: any = listConds.length > 0 ? { AND: listConds } : {};
  // Tab counts follow the filters, like the list
  const tabFilters = listConds.slice(1);
  let tabCounts: Partial<Record<LibraryTab, number>> | null = null;
  // A Total tab lists every row of the other tabs, so a patient in two of them is there twice, once for each
  let parts: { part: Exclude<LibraryTab, "total">; ids: string[] }[] | null = null;
  if (noShowTab) {
    const shown = new Set((await prisma.patient.findMany({
      where: { AND: [...listConds.slice(0, -1), { id: { in: noShowPatientIds } }] }, select: { id: true },
    })).map(p => p.id));
    const kinds = noShowsOf(shown);
    tabCounts = { total: sum(kinds.map(k => k.ids.length)) };
    for (const k of kinds) tabCounts[k.part] = k.ids.length;
    if (noShowTab === "total") parts = kinds;
  } else if (hasTabs) {
    const idsOf = async (where: Prisma.PatientWhereInput) => (await prisma.patient.findMany({ where: { AND: [where, ...tabFilters] }, select: { id: true } })).map(p => p.id);
    const [opd, ipd] = await Promise.all([idsOf(opdWhere), idsOf(ipdWhere(isToday))]);
    tabCounts = { opd: opd.length, ipd: ipd.length, total: opd.length + ipd.length };
    if (tab === "total") parts = [{ part: "opd", ids: opd }, { part: "ipd", ids: ipd }];
  }

  // Each patient's latest discharge, for the order and the details of the IPD and Total tabs
  const discharges = hasTabs && tab !== "opd" ? await prisma.ipdAdmission.findMany({
    where: { ...dischargedAdmission(isToday), visit: { ...ipdScope, finalizedAt: { not: null } } },
    orderBy: { dischargedAt: "desc" },
    select: { id: true, patientId: true, dischargedAt: true },
  }) : [];
  const dischargeOf = new Map<string, { id: string; at: number }>();
  for (const x of discharges) {
    if (!dischargeOf.has(x.patientId)) dischargeOf.set(x.patientId, { id: x.id, at: x.dischargedAt?.getTime() ?? 0 });
  }

  // Filter options come from scopeWhere, not listWhere: they must stay stable
  // as filters are applied, otherwise picking a diagnosis empties the complaint
  // list and the user cannot get back. Capped so a large practice cannot build
  // a thousand-row <select>.
  const OPTION_CAP = 200;
  const [diagnosisRows, complaintRows] = await Promise.all([
    prisma.diagnosis.findMany({
      where: { visit: { patient: scopeWhere } },
      select: { description: true },
      distinct: ["description"],
      orderBy: { description: "asc" },
      take: OPTION_CAP,
    }),
    prisma.generalExamination.findMany({
      where: { chiefComplaint: { not: null }, visit: { patient: scopeWhere } },
      select: { chiefComplaint: true },
      distinct: ["chiefComplaint"],
      take: OPTION_CAP * 3,
    }),
  ]);
  const diagnosisOptions = diagnosisRows.map(d => d.description).filter(Boolean);
  // Reduce "RE | Since: 3 days | Eye Pain Severe" to "Eye Pain Severe" so the
  // dropdown lists complaints rather than one entry per laterality/duration
  // permutation. The stored value still matches via `contains`.
  const complaintOptions = [...new Set(
    complaintRows
      .map(r => complaintText(r.chiefComplaint))
      .filter((t): t is string => !!t),
  )].sort((a, b) => a.localeCompare(b)).slice(0, OPTION_CAP);
  const orderBy: any   =
    sortBy === "oldest" ? { createdAt: "asc"  } :
    sortBy === "name"   ? { name:      "asc"  } :
                          { createdAt: "desc" };

  const patientInclude = {
    registeredAt: { select: { name: true } },
    visits: {
      where: { appointment: { is: { status: "DISPENSED", consultationStatus: "FINALIZED" } } },
      orderBy: { date: "desc" as const },
      take: 1,
      select: {
        id: true,
        date: true,
        finalizedAt: true,
        generalExam: { select: { chiefComplaint: true } },
        appointment: { select: { id: true, arrivedAt: true, status: true, consultationStatus: true, doctorId: true, hospitalId: true, dateTime: true } },
        diagnoses: { select: { description: true, laterality: true, status: true }, orderBy: { createdAt: "asc" as const } },
      },
    },
  };

  // For lastvisit sort: fetch all IDs+dates, sort in JS, then paginate
  let total: number;
  let patients: Awaited<ReturnType<typeof prisma.patient.findMany<{ include: typeof patientInclude }>>>;

  // Which tab each listed row belongs to (the open one, outside Total)
  let rowParts: LibraryTab[] = [];

  if (parts) {
    const slim = new Map((await prisma.patient.findMany({
      where:  { id: { in: [...new Set(parts.flatMap(x => x.ids))] } },
      select: { id: true, name: true, createdAt: true, visits: { where: patientInclude.visits.where, orderBy: { date: "desc" }, take: 1, select: { date: true } } },
    })).map(p => [p.id, p]));
    const latestNoShow = new Map<string, number>();
    for (const r of listedNoShows) {
      const key = `${r.kind}:${r.patientId}`;
      latestNoShow.set(key, Math.max(latestNoShow.get(key) ?? 0, new Date(r.arrivedAt ?? r.dateTime).getTime()));
    }
    const rows = parts.flatMap(({ part, ids }) => ids.flatMap(id => {
      const p = slim.get(id);
      if (!p) return [];
      const at = part === "opd" ? p.visits[0]?.date.getTime() : part === "ipd" ? dischargeOf.get(id)?.at : latestNoShow.get(`${part}:${id}`);
      return [{ id, part, name: p.name, createdAt: p.createdAt.getTime(), at: at ?? 0 }];
    }));
    rows.sort((a, b) =>
      sortBy === "lastvisit" ? b.at - a.at :
      sortBy === "oldest"    ? a.createdAt - b.createdAt :
      sortBy === "name"      ? a.name.localeCompare(b.name) :
                               b.createdAt - a.createdAt);
    total = rows.length;
    const pageRows = rows.slice((page - 1) * pageSize, page * pageSize);
    const full = new Map((await prisma.patient.findMany({ where: { id: { in: pageRows.map(r => r.id) } }, include: patientInclude })).map(p => [p.id, p]));
    const shownRows = pageRows.filter(r => full.has(r.id));
    patients = shownRows.map(r => full.get(r.id)!);
    rowParts = shownRows.map(r => r.part);
  } else if (sortBy === "lastvisit") {
    const allSlim = await prisma.patient.findMany({
      where:  listWhere,
      // Same visits as the "last visit" date each card shows, so the order matches it
      select: { id: true, visits: { where: { appointment: { is: { status: "DISPENSED", consultationStatus: "FINALIZED" } } }, orderBy: { date: "desc" }, take: 1, select: { date: true } } },
    });
    if (opStatusFilter === "noshowreg") {
      // No Show Registry cards show each patient's most recent no-show, so order by that
      const latestNoShow = new Map<string, number>();
      for (const r of listedNoShows) {
        const t = new Date(r.arrivedAt ?? r.dateTime).getTime();
        if (t > (latestNoShow.get(r.patientId) ?? 0)) latestNoShow.set(r.patientId, t);
      }
      allSlim.sort((a, b) => (latestNoShow.get(b.id) ?? 0) - (latestNoShow.get(a.id) ?? 0));
    } else if (tab !== "opd") {
      // Latest discharge
      allSlim.sort((a, b) => (dischargeOf.get(b.id)?.at ?? 0) - (dischargeOf.get(a.id)?.at ?? 0));
    } else {
      allSlim.sort((a, b) => (b.visits[0]?.date?.getTime() ?? 0) - (a.visits[0]?.date?.getTime() ?? 0));
    }
    total = allSlim.length;
    const pageIds = allSlim.slice((page - 1) * pageSize, page * pageSize).map(p => p.id);
    const pageRows = await prisma.patient.findMany({ where: { id: { in: pageIds } }, include: patientInclude });
    patients = pageIds.map(id => pageRows.find(p => p.id === id)!).filter(Boolean) as typeof pageRows;
  } else {
    [total, patients] = await Promise.all([
      prisma.patient.count({ where: listWhere }),
      prisma.patient.findMany({ where: listWhere, orderBy, include: patientInclude, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
  }

  const today     = startOfDay(new Date());
  const weekStart = subDays(today, 6);

  const [
    totalDispensed,
    insurancePatients,
    todayDispensed,
    catGroups,
    trendRaw,
    recentReg,
  ] = await Promise.all([
    // All-time dispensed: doctor-finalized consultation ever AND not currently in queue today
    // (plus everyone sent from IPD, for those who can open IPD)
    dispensedCount(false),
    prisma.patient.count({ where: { AND: [...scopeConds, { category: { in: ["ECHS", "INSURANCE"] } }] } }),
    dispensedCount(true),
    prisma.patient.groupBy({
      by:    ["category"],
      where: scopeWhere,
      _count: { id: true },
    }),
    prisma.patient.findMany({
      where:   { AND: [...scopeConds, { createdAt: { gte: weekStart } }] },
      select:  { createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.patient.findMany({
      where:   scopeWhere,
      orderBy: { createdAt: "desc" },
      take:    6,
      select:  { name: true, udid: true, uhid: true, sex: true, age: true, category: true, createdAt: true, mobile: true, photoUrl: true },
    }),
  ]);

  // 7-day registration trend — single-pass bucket reduce (O(N) not O(7N))
  const trendBuckets: Record<string, number> = {};
  for (const p of trendRaw) {
    const key = format(new Date(p.createdAt), "yyyy-MM-dd");
    trendBuckets[key] = (trendBuckets[key] ?? 0) + 1;
  }
  const trendData = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (6 - i));
    const dayStr = format(d, "yyyy-MM-dd");
    return {
      label:   i === 6 ? "Today" : format(d, "EEE"),
      count:   trendBuckets[dayStr] ?? 0,
      isToday: i === 6,
    };
  });

  // dispensedApptId comes from the visit's linked appointment (already fetched above).
  // This ensures Undo targets the exact appointment tied to the finalized visit,
  // not an unrelated appointment that also happens to be DISPENSED today.

  // Patients whose session the doctor closed ("Mark as incomplete") cannot be reverted to the queue
  // (button disabled). Once the session's end time has passed, the button is hidden.
  const sessionCache: SessionCache = new Map();
  const undoLockedIds = new Set<string>();
  const undoHiddenIds = new Set<string>();
  if (opStatusFilter === "dispensed") {
    for (const p of patients) {
      const a = p.visits[0]?.appointment;
      if (!a || a.status !== "DISPENSED") continue;
      if (await isAppointmentSessionOver(a, sessionCache)) undoHiddenIds.add(p.id);
      else if (await isAppointmentSessionClosed(a, sessionCache)) undoLockedIds.add(p.id);
    }
  }

  const pageIdsNow = [...new Set(patients.map(p => p.id))];
  const partOf = (i: number): LibraryTab => rowParts[i] ?? noShowTab ?? tab;
  const pageDischarges = tab === "opd" ? [] : await prisma.ipdAdmission.findMany({
    where: { id: { in: pageIdsNow.map(id => dischargeOf.get(id)?.id).filter((x): x is string => !!x) } },
    select: {
      patientId: true, admittedOn: true, dischargedAt: true, admissionType: true, surgery: true, laterality: true, anaesthesia: true,
      visit: { select: { generalExam: { select: { chiefComplaint: true } }, diagnoses: { select: { description: true, laterality: true, status: true }, orderBy: { createdAt: "asc" } } } },
    },
  });
  const ipdOf = new Map(pageDischarges.map(a => [a.patientId, {
    admittedOn:   a.admittedOn.toISOString(),
    dischargedAt: a.dischargedAt?.toISOString() ?? null,
    surgery:      a.admissionType === "PRE_OP" ? a.surgery : null,
    laterality:   a.laterality,
    anaesthesia:  a.anaesthesia,
    chiefComplaint: a.visit.generalExam?.chiefComplaint ?? null,
    diagnoses:    a.visit.diagnoses.map(d => ({ description: d.description, laterality: d.laterality ?? null, status: d.status ?? null })),
  }]));

  const relatedOf = await loadRelatedPatients(pageIdsNow);

  const serialized = patients.map((p, i) => ({
    related:      relatedOf.get(p.id) ?? [],
    part:         partOf(i),
    ipd:          partOf(i) === "ipd" ? ipdOf.get(p.id) ?? null : null,
    id:           p.id,
    udid:         p.udid ?? "",
    uhid:         p.uhid ?? "",
    name:         p.name,
    age:          p.age,
    sex:          p.sex,
    mobile:       p.mobile,
    category:     p.category,
    createdAt:     p.createdAt.toISOString(),
    hospitalName:  p.registeredAt?.name ?? null,
    lastVisit:     p.visits[0]?.date.toISOString() ?? null,
    queueTime:     p.visits[0]?.appointment?.arrivedAt?.toISOString() ?? null,
    finalizeTime:  p.visits[0]?.finalizedAt?.toISOString() ?? null,
    chiefComplaint: p.visits[0]?.generalExam?.chiefComplaint ?? (p as any).complaint ?? null,
    photoUrl:      p.photoUrl ?? null,
    dispensedApptId: (
      partOf(i) === "opd" &&
      p.visits[0]?.appointment?.status === "DISPENSED" &&
      p.visits[0]?.appointment?.consultationStatus === "FINALIZED" &&
      p.visits[0]?.finalizedAt != null
    ) ? (p.visits[0].appointment?.id ?? null) : null,
    undoLocked: undoLockedIds.has(p.id),
    undoHidden: undoHiddenIds.has(p.id),
    diagnoses: (p.visits[0] as any)?.diagnoses?.map((d: any) => ({ description: d.description, laterality: d.laterality ?? null, status: d.status ?? null })) ?? [],
  }));

  const recentSerialized = recentReg.map(p => ({
    name:      p.name,
    udid:      p.udid ?? "",
    sex:       p.sex,
    age:       p.age,
    category:  p.category,
    createdAt: p.createdAt.toISOString(),
    mobile:    p.mobile,
    photoUrl:  p.photoUrl ?? null,
  }));

  const noShowRegSerialized = listedNoShows.map((a) => ({
    id:            a.id,
    kind:          a.kind,
    patientId:     a.patientId,
    arrivedAt:     a.arrivedAt?.toISOString() ?? null,
    // Scheduled appointment date, or the missed follow-up date
    dateTime:      a.dateTime.toISOString(),
    status:        a.status,
    isWalkIn:      a.isWalkIn,
    visitType:     a.visitType,
    hospitalName:  a.hospitalName,
    visitStarted:  a.visitStarted,
    chiefComplaint: null,
    diagnoses:     [],
    patient: {
      name:     a.patient.name,
      udid:     a.patient.udid ?? "",
      uhid:     a.patient.uhid ?? "",
      age:      a.patient.age,
      sex:      a.patient.sex,
      mobile:   a.patient.mobile,
      photoUrl: a.patient.photoUrl ?? null,
    },
  }));

  return (
    <div className="fade-in">
      {registered && (
        <div className="mb-4 rounded-xl bg-[var(--color-success-100)] text-[var(--color-success-600)] px-4 py-3 text-sm font-medium border border-[var(--color-success-200)]">
          Patient registered successfully. UHID{" "}
          <span className="font-mono">{registered}</span> has been generated.
        </div>
      )}
      <PatientsClient
        patients={serialized}
        total={total}
        page={page}
        pageSize={pageSize}
        q={q}
        categoryFilter={categoryFilter}
        sexFilter={sexFilter}
        hospitalFilter={hospitalFilter}
        diagnosisFilter={diagnosisFilter}
        diagnosisLatFilter={diagnosisLatFilter}
        complaintFilter={complaintFilter}
        complaintLatFilter={complaintLatFilter}
        diagnosisOptions={diagnosisOptions}
        complaintOptions={complaintOptions}
        opStatusFilter={rawOpStatus}
        doctorHospitals={doctorHospitals}
        sortBy={sortBy}
        isHospital={isHospital}
        activeCard={activeCard}
        tab={noShowTab ?? tab}
        tabCounts={tabCounts}
        kpis={{ totalDispensed, insurancePatients, todayDispensed, noShowPatients: sum(noShowsOf().map(k => k.ids.length)) }}
        trendData={trendData}
        catDist={catGroups.map(g => ({ category: g.category, count: g._count.id }))}
        recentReg={recentSerialized}
        noShowReg={noShowRegSerialized}
      />
    </div>
  );
}
