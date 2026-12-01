"use client";

import { CSSProperties, useEffect, useRef, useState } from "react";
import { BanDinhReport, BanDinhReportSummary, validBanDinhRegistration } from "@/lib/ban-dinh";

type Arrival = { id: string; row: BanDinhReport; lane: number; delay: number };

function ArrivalAvatar({ row }: { row: BanDinhReport }) {
  const [failed, setFailed] = useState<string | null>(null);
  const initials = row.advisorName.trim().split(/\s+/).slice(-2).map(part => part[0]).join("").toUpperCase();
  return <span className="ban-dinh-arrival-avatar" aria-hidden="true">{row.avatarUrl && failed !== row.avatarUrl ? <img src={row.avatarUrl} alt="" onError={() => setFailed(row.avatarUrl!)} /> : initials || "?"}</span>;
}

export default function BanDinhArrivals({ reports, active }: { reports: BanDinhReportSummary | null; active: boolean }) {
  const known = useRef<Set<string> | null>(null);
  const sequence = useRef(0);
  const [arrivals, setArrivals] = useState<Arrival[]>([]);

  useEffect(() => {
    if (!active) { known.current = null; setArrivals([]); return; }
    if (!reports) return;
    const key = (row: BanDinhReport) => `${row.advisorCode}:${row.updatedAt}`;
    const codes = new Set(reports.rows.map(key));
    {
      const added = reports.rows.filter(row => !known.current?.has(key(row)))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
        .slice(-60)
        .map((row, index) => ({ id: `${row.advisorCode}-${++sequence.current}`, row, lane: (sequence.current % 6), delay: index * 1.1 }));
      if (added.length) setArrivals(current => [...current, ...added].slice(-60));
    }
    known.current = codes;
  }, [reports, active]);

  return <div className="ban-dinh-arrivals" aria-live="polite" aria-relevant="additions">
    {arrivals.map(arrival => <div key={arrival.id} className="ban-dinh-arrival" style={{
      left: `${4 + arrival.lane * 9}%`,
      animationDelay: `${arrival.delay}s`,
      "--arrival-drift": `${arrival.lane % 2 ? -4 : 4}vw`,
    } as CSSProperties} onAnimationEnd={() => setArrivals(current => current.filter(item => item.id !== arrival.id))}>
      <ArrivalAvatar row={arrival.row} /><span className="ban-dinh-arrival-text"><span className="ban-dinh-arrival-line">{arrival.row.advisorName} - {arrival.row.groupName || "Chưa có nhóm"}</span><span className="ban-dinh-arrival-line">{validBanDinhRegistration(arrival.row) ? <>{arrival.row.revenueTarget.toLocaleString("vi-VN")} triệu - Hạng Sao Việt {arrival.row.starRank} 2027</> : <>{arrival.row.consultations.toLocaleString("vi-VN")} cuộc tư vấn - {arrival.row.contracts.toLocaleString("vi-VN")} hợp đồng KTM</>}</span></span>
    </div>)}
  </div>;
}
