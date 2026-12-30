import { bc02CacheKey } from "@/lib/bc02";
import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/income-supabase";
import type { DashboardFilters, MonthlyTarget, RevenueRecord } from "@/lib/types";
import { buildAfypPlanSummary, buildAfypPlanTable } from "@/lib/afyp-plan";
import { applyFilters, buildAdsDebugReport, buildAdsReport, buildAgentRanking, buildGroupRanking, buildOverview, buildStatusReport, buildTimeSeries, buildYearPlanSeries, countDistinct, countDistinctActiveAgents, dedupeRevenueRecordsByContract, filterOptions, isCountedRevenueRecord, sortContractDetails, sumAfyp, sumIp } from "@/lib/reports";
import { getVietnamToday, monthBounds, toMonthStart } from "@/lib/format";
import { buildStarVietGroupReport, buildStarVietReport, normalizeText } from "@/lib/star-viet";
import { readStarVietData, type StarVietData } from "@/lib/star-viet-data";
import { getAdsMonthlyTarget, normalizeAdsName, resolveAdsName } from "@/lib/ads-plan";
import { buildAdoReport } from "@/lib/ado-report";
import { userCodeFromRequest } from "@/lib/user-auth";

const responseCache = new Map<string, { expiresAt: number; payload: any }>();
const RESPONSE_TTL_MS = 30_000;

function visibleName(value: unknown, codePattern: RegExp) {
  const name = String(value ?? "").trim();
  return name && !codePattern.test(name) ? name : "";
}

function buildAdsPlanActuals(records: RevenueRecord[], filters: DashboardFilters) {
  if (!filters.ads) return null;

  const selectedMonth = Number(filters.month.slice(5, 7));
  const quarterStart = (Math.ceil(selectedMonth / 3) - 1) * 3 + 1;
  const quarterEnd = quarterStart + 2;
  const filteredRecords = records.filter((record) => {
    const recordMonth = Number(record.paid_date.slice(5, 7));
    if (filters.ban && record.ban_name !== filters.ban) return false;
    if (filters.group && record.group_name !== filters.group) return false;
    if (filters.agent && visibleName(record.agent_name, /^D\d+/i) !== filters.agent) return false;
    if (normalizeAdsName(resolveAdsName(record.ads_name, record.ban_name, record.group_name)) !== normalizeAdsName(filters.ads)) return false;
    if (filters.status && record.policy_status !== filters.status) return false;
    return Number.isFinite(recordMonth);
  }).filter(isCountedRevenueRecord);

  const sum = (items: RevenueRecord[]) => items.reduce((total, record) => total + (Number(record.afyp) || 0), 0);
  return {
    monthlyActual: sum(filteredRecords.filter((record) => record.paid_date.slice(0, 7) === filters.month.slice(0, 7))),
    quarterActual: sum(filteredRecords.filter((record) => {
      const recordMonth = Number(record.paid_date.slice(5, 7));
      return recordMonth >= quarterStart && recordMonth <= quarterEnd;
    })),
    yearActual: sum(filteredRecords)
  };
}

function previousMonthKey(month: string) {
  const year = Number(month.slice(0, 4));
  const monthNo = Number(month.slice(5, 7));
  const date = new Date(year, monthNo - 2, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function buildAgentIpPeriods(records: RevenueRecord[], month: string) {
  const selectedMonth = month.slice(0, 7);
  const selectedMonthNo = Number(selectedMonth.slice(5, 7));
  const quarterStart = Math.floor((selectedMonthNo - 1) / 3) * 3 + 1;
  const quarterEnd = quarterStart + 2;
  const rows = new Map<string, { agentCode: string; agentName: string; monthIp: number; quarterIp: number; yearIp: number }>();

  records.filter(isCountedRevenueRecord).forEach((record) => {
    const agentCode = String(record.agent_code ?? "").trim();
    const agentName = String(record.agent_name ?? "").trim();
    const key = agentCode || agentName;
    if (!key) return;
    const current = rows.get(key) ?? { agentCode, agentName, monthIp: 0, quarterIp: 0, yearIp: 0 };
    const ip = Number(record.ip) || 0;
    const recordMonth = Number(record.paid_date.slice(5, 7));
    current.yearIp += ip;
    if (recordMonth >= quarterStart && recordMonth <= quarterEnd) current.quarterIp += ip;
    if (record.paid_date.slice(0, 7) === selectedMonth) current.monthIp += ip;
    rows.set(key, current);
  });

  return [...rows.values()];
}

function periodCutoffDay(month: string) {
  const today = getVietnamToday();
  if (today.slice(0, 7) === month.slice(0, 7)) return Number(today.slice(8, 10));
  return monthBounds(month).totalDays;
}

function samePeriodPreviousFilters(filters: DashboardFilters) {
  const prevMonth = previousMonthKey(filters.month);
  const prevBounds = monthBounds(prevMonth);
  const targetDay = filters.paidDate ? Number(filters.paidDate.slice(8, 10)) : periodCutoffDay(filters.month);
  const cappedDay = Math.min(Math.max(targetDay || 1, 1), prevBounds.totalDays);
  const paidDate = filters.paidDate ? `${prevMonth}-${String(cappedDay).padStart(2, "0")}` : undefined;
  return {
    ...filters,
    month: prevMonth,
    paidDate
  };
}

function buildOverviewComparisons(current: ReturnType<typeof buildOverview>, previousRecords: RevenueRecord[], previousActiveAgentRecords = previousRecords) {
  const metrics = {
    monthlyAfyp: sumAfyp(previousRecords),
    monthlyIp: sumIp(previousRecords),
    totalContracts: countDistinct(previousRecords, "contract_no"),
    activeAgents: countDistinctActiveAgents(previousActiveAgentRecords)
  };
  const build = (currentValue: number, previousValue: number) => {
    if (previousValue <= 0) return { percent: null, direction: "none" as const, hasPrevious: false };
    const percent = ((currentValue - previousValue) / previousValue) * 100;
    return {
      percent,
      direction: percent > 0 ? "up" as const : percent < 0 ? "down" as const : "flat" as const,
      hasPrevious: true
    };
  };
  return {
    monthlyAfyp: build(Number(current.monthlyAfyp ?? 0), metrics.monthlyAfyp),
    monthlyIp: build(Number(current.monthlyIp ?? 0), metrics.monthlyIp),
    totalContracts: build(Number(current.totalContracts ?? 0), metrics.totalContracts),
    activeAgents: build(Number(current.activeAgents ?? 0), metrics.activeAgents)
  };
}

export async function GET(request: NextRequest) {
  try {
    const signedInAdvisorCode = userCodeFromRequest(request);
    const params = request.nextUrl.searchParams;
    const cacheKey = `${await bc02CacheKey()}:${signedInAdvisorCode || "public"}:${params.toString()}`;
    const cachedResponse = responseCache.get(cacheKey);
    if (cachedResponse && cachedResponse.expiresAt > Date.now()) {
      return NextResponse.json(cachedResponse.payload, { headers: { "Cache-Control": "private, no-store", "X-Data-Cache": "HIT" } });
    }
    const month = params.get("month") || new Date().toISOString().slice(0, 7);
    const filters: DashboardFilters = {
      month,
      paidDate: params.get("paidDate") || undefined,
      ban: params.get("ban") || undefined,
      group: params.get("group") || undefined,
      agent: params.get("agent") || undefined,
      ads: params.get("ads") || undefined,
      status: params.get("status") || undefined
    };
    const { start, end } = monthBounds(month);
    const previousFilters = samePeriodPreviousFilters(filters);
    const previousBounds = monthBounds(previousFilters.month);
    const previousCutoffDay = previousFilters.paidDate ? Number(previousFilters.paidDate.slice(8, 10)) : Math.min(periodCutoffDay(month), previousBounds.totalDays);
    const previousEnd = `${previousFilters.month}-${String(previousCutoffDay).padStart(2, "0")}`;
    const supabase = getSupabaseAdmin();

    // Exact matching lets Postgres use the advisor composite indexes; `ilike`
    // previously forced a much more expensive scan for every signed-in user.
    const advisorScope = (query: any) =>
      signedInAdvisorCode ? query.eq("agent_code", signedInAdvisorCode) : query;

    // The home screen only needs a small advisor snapshot. The former initial
    // request built and serialized the complete reporting dataset (including
    // several duplicate contract arrays), delaying first paint by seconds.
    if (params.get("view") === "initial" && signedInAdvisorCode) {
      // production revenue_records keeps product details inside raw_data; it
      // does not have the newer product_name column from the local schema.
      const compactColumns = "id,agent_code,agent_name,ban_name,group_name,ads_name,application_no,contract_no,raw_data,paid_date,issued_date,policy_status,ip,afyp,data_month";
      const [{ data: initialRecords, error: initialError }, { data: initialYearRecords, error: initialYearError }, { data: initialUploads }] = await Promise.all([
        advisorScope(supabase.from("revenue_records").select(compactColumns).eq("data_month", toMonthStart(month)).gte("paid_date", start).lte("paid_date", end)),
        advisorScope(supabase.from("revenue_records").select(compactColumns).neq("data_month", "2099-01-01").gte("paid_date", "2026-01-01").lte("paid_date", "2026-12-31")),
        supabase.from("upload_batches").select("data_month,uploaded_at").order("uploaded_at", { ascending: false })
      ]);
      if (initialError) throw initialError;
      if (initialYearError) throw initialYearError;

      const compactRecords = (initialRecords ?? []) as unknown as RevenueRecord[];
      const compactYearRecords = dedupeRevenueRecordsByContract((initialYearRecords ?? []) as unknown as RevenueRecord[]);
      const countedRecords = sortContractDetails(compactRecords.filter(isCountedRevenueRecord));
      const availableMonths = [...new Set(((initialUploads ?? []) as Array<{ data_month?: string | null }>)
        .map((item) => String(item.data_month ?? "").slice(0, 7))
        .filter((value) => value && value !== "2099-01"))]
        .sort((a, b) => b.localeCompare(a));
      const latestUpload = (initialUploads ?? []).find((item: any) => String(item.data_month || "").slice(0, 7) === month.slice(0, 7));

      let currentStarViet = null;
      let starVietWarning: string | null = null;
      try {
        const initialStarData = await readStarVietData(supabase, month.slice(0, 7));
        starVietWarning = initialStarData.warning;
        const starRows = buildStarVietReport(initialStarData.personalRecords).rows;
        currentStarViet = starRows.find((row) => String(row.agentCode).trim().toUpperCase() === signedInAdvisorCode) ?? null;
        if (!currentStarViet) {
          const { data: advisorProfile } = await supabase.from("authorized_users").select("full_name").eq("advisor_code", signedInAdvisorCode).maybeSingle();
          const advisorName = normalizeText(advisorProfile?.full_name);
          currentStarViet = advisorName ? starRows.find((row) => normalizeText(row.agentName) === advisorName) ?? null : null;
        }
      } catch (error) {
        starVietWarning = error instanceof Error ? error.message : "Không tải được dữ liệu Sao Việt.";
      }

      const payload = {
        month,
        availableMonths,
        updatedAt: latestUpload?.uploaded_at ?? null,
        agents: buildAgentRanking(countedRecords),
        agentIpPeriods: buildAgentIpPeriods(compactYearRecords, month),
        statusContracts: sortContractDetails(compactRecords),
        contracts: countedRecords.slice(0, 500),
        currentStarViet,
        starVietWarning
      };
      responseCache.set(cacheKey, { expiresAt: Date.now() + RESPONSE_TTL_MS, payload });
      return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store", "X-Data-Cache": "MISS", "X-Dashboard-View": "initial" } });
    }

    const [{ data: records, error: recordsError }, { data: previousRecords, error: previousRecordsError }, { data: previousMonthRecords, error: previousMonthRecordsError }, { data: yearRecords, error: yearRecordsError }, { data: target, error: targetError }, { data: latestUpload }, { data: uploadsByMonth }] = await Promise.all([
      advisorScope(supabase.from("revenue_records").select("*").eq("data_month", toMonthStart(month)).gte("paid_date", start).lte("paid_date", end)),
      advisorScope(supabase.from("revenue_records").select("*").eq("data_month", toMonthStart(previousFilters.month)).gte("paid_date", previousBounds.start).lte("paid_date", previousEnd)),
      advisorScope(supabase.from("revenue_records").select("*").eq("data_month", toMonthStart(previousFilters.month)).gte("paid_date", previousBounds.start).lte("paid_date", previousBounds.end)),
      advisorScope(supabase.from("revenue_records").select("*").neq("data_month", "2099-01-01").gte("paid_date", "2026-01-01").lte("paid_date", "2026-12-31")),
      supabase.from("monthly_targets").select("*").eq("target_month", toMonthStart(month)).eq("target_level", "company").is("target_code", null).maybeSingle(),
      supabase.from("upload_batches").select("*").eq("data_month", toMonthStart(month)).order("uploaded_at", { ascending: false }).limit(1).maybeSingle(),
      supabase.from("upload_batches").select("data_month, uploaded_at").order("uploaded_at", { ascending: false })
    ]);

    if (recordsError) throw recordsError;
    if (previousRecordsError) throw previousRecordsError;
    if (previousMonthRecordsError) throw previousMonthRecordsError;
    if (yearRecordsError) throw yearRecordsError;
    if (targetError) throw targetError;

    const availableMonths = [...new Set(((uploadsByMonth ?? []) as Array<{ data_month?: string | null }>)
      .map((item) => String(item.data_month ?? "").slice(0, 7))
      .filter((value) => value && value !== "2099-01"))]
      .sort((a, b) => b.localeCompare(a));

    const withDisplayContractNo = (items: RevenueRecord[]) => items.map((record) => ({
      ...record,
      contract_no_display: record.contract_no?.startsWith("Num-") ? "Num" : record.contract_no
    }));
    const allRecords = withDisplayContractNo((records ?? []) as RevenueRecord[]);
    const allPreviousRecords = withDisplayContractNo((previousRecords ?? []) as RevenueRecord[]);
    const allPreviousMonthRecords = withDisplayContractNo((previousMonthRecords ?? []) as RevenueRecord[]);
    const allYearRecords = dedupeRevenueRecordsByContract(withDisplayContractNo((yearRecords ?? []) as RevenueRecord[]));
    let starVietData: StarVietData | null = null;
    let starVietWarning: string | null = null;
    try {
      starVietData = await readStarVietData(supabase, month.slice(0, 7));
      starVietWarning = starVietData.warning;
    } catch (error) {
      starVietWarning = error instanceof Error ? error.message : "Không tải được dữ liệu Sao Việt.";
    }
    const starVietReport = buildStarVietReport(starVietData?.personalRecords ?? []);
    const starVietGroupReport = buildStarVietGroupReport(starVietData?.groupRecords ?? []);
    let currentStarViet = signedInAdvisorCode
      ? starVietReport.rows.find((row) => String(row.agentCode).trim().toUpperCase() === signedInAdvisorCode) ?? null
      : null;
    if (signedInAdvisorCode && !currentStarViet) {
      const { data: advisorProfile } = await supabase
        .from("authorized_users")
        .select("full_name")
        .eq("advisor_code", signedInAdvisorCode)
        .maybeSingle();
      const advisorName = normalizeText(advisorProfile?.full_name);
      currentStarViet = advisorName
        ? starVietReport.rows.find((row) => normalizeText(row.agentName) === advisorName) ?? null
        : null;
    }
    const filteredRecords = sortContractDetails(applyFilters(allRecords, filters));
    const previousFilteredRecords = sortContractDetails(applyFilters(allPreviousRecords, previousFilters));
    const previousMonthActiveAgentFilters = { ...previousFilters, paidDate: undefined };
    const previousMonthFilteredRecords = sortContractDetails(applyFilters(allPreviousMonthRecords, previousMonthActiveAgentFilters));
    const countedRecords = sortContractDetails(filteredRecords.filter(isCountedRevenueRecord));
    const previousCountedRecords = sortContractDetails(previousFilteredRecords.filter(isCountedRevenueRecord));
    const previousMonthCountedRecords = sortContractDetails(previousMonthFilteredRecords.filter(isCountedRevenueRecord));
    const countedYearRecords = sortContractDetails(allYearRecords.filter(isCountedRevenueRecord));
    const companyTarget = target as MonthlyTarget | null;
    const planTable = buildAfypPlanTable(countedYearRecords);
    const adsMonthlyTarget = filters.ads ? getAdsMonthlyTarget(filters.ads, month) : 0;
    const adsDebug = buildAdsDebugReport(countedRecords, month);
    const overview = buildOverview(countedRecords, month, companyTarget);
    if (filters.ads) {
      overview.monthlyTargetAfyp = adsMonthlyTarget;
      overview.achievementRate = adsMonthlyTarget > 0 ? (overview.monthlyAfyp / adsMonthlyTarget) * 100 : null;
    }

    const payload = {
      month,
      availableMonths,
      updatedAt: latestUpload?.uploaded_at ?? null,
      options: filterOptions(allRecords),
      overview,
      overviewComparisons: buildOverviewComparisons(overview, previousCountedRecords, previousMonthCountedRecords),
      overviewGroups: buildGroupRanking(countedRecords),
      overviewAgents: buildAgentRanking(countedRecords),
      overviewTimeSeries: buildTimeSeries(countedRecords, month, companyTarget),
      overviewContracts: countedRecords.slice(0, 500),
      adsPlanActuals: buildAdsPlanActuals(countedYearRecords, filters),
      adsDebug,
      planSummary: buildAfypPlanSummary(month, countedYearRecords, companyTarget),
      planTable,
      groups: buildGroupRanking(countedRecords),
      agents: buildAgentRanking(countedRecords),
      agentIpPeriods: buildAgentIpPeriods(allYearRecords, month),
      yearStatusContracts: sortContractDetails(allYearRecords),
      yearContracts: countedYearRecords.slice(0, 5000),
      statuses: buildStatusReport(countedRecords, filteredRecords),
      statusContracts: filteredRecords,
      timeSeries: {
        ...buildTimeSeries(countedRecords, month, companyTarget),
        yearPlanRows: buildYearPlanSeries(planTable)
      },
      ads: buildAdsReport(countedRecords),
      ado: buildAdoReport(allYearRecords, month, filters),
      starViet: starVietReport,
      starVietGroup: starVietGroupReport,
      currentStarViet,
      starVietWarning,
      competitionContracts: allRecords,
      contracts: countedRecords.slice(0, 500)
    };
    responseCache.set(cacheKey, { expiresAt: Date.now() + RESPONSE_TTL_MS, payload });
    if (responseCache.size > 500) {
      for (const [entryKey, value] of responseCache) if (value.expiresAt <= Date.now()) responseCache.delete(entryKey);
    }
    return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store", "X-Data-Cache": "MISS" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown dashboard error.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
