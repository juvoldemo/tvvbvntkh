"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Award, Crown, Diamond, Check } from "lucide-react";
import "./ban-dinh-form.css";
import { BanDinhSession, BanDinhRank, BanDinhRegistration, banDinhRanks, validBanDinhRegistration } from "@/lib/ban-dinh";

export default function BanDinhPage() {
  const [revenueTarget, setRevenueTarget] = useState("");
  const [starRank, setStarRank] = useState<BanDinhRank | "">("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [session, setSession] = useState<BanDinhSession | null>(null);
  const round = useRef<string | null>(null);
  const congratulationsDialog = useRef<HTMLDialogElement>(null);
  const [congratulations, setCongratulations] = useState<(BanDinhRegistration & { name: string }) | null>(null);
  useEffect(() => {
    if (congratulations) congratulationsDialog.current?.showModal();
  }, [congratulations]);
  async function load() {
    setLoading(true); setError(""); setBlocked(false);
    try {
      const r = await fetch("/api/ban-dinh", { cache: "no-store" });
      const result = await r.json();
      if (!r.ok) { setBlocked(r.status === 401 || r.status === 403); throw new Error(result.error || "Không tải được số liệu."); }
      setSession(result.session || null);
      round.current = result.session?.reportPrefix || "latest";
      setSubmitted(Boolean(result.entry));
      if (result.entry) {
        if (!validBanDinhRegistration(result.entry)) throw new Error("Bạn đã gửi theo mẫu cũ. Vui lòng chờ quản trị viên mở đợt đăng ký mới.");
        setRevenueTarget(String(result.entry.revenueTarget)); setStarRank(result.entry.starRank);
      } else { setRevenueTarget(""); setStarRank(""); }
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const r = await fetch("/api/ban-dinh-session", { cache: "no-store", signal: controller.signal });
        const result = await r.json();
        if (!r.ok || typeof result.session?.running !== "boolean") throw new Error("Invalid status");
        if (!controller.signal.aborted) {
          setSession(result.session);
          if (round.current !== null && round.current !== (result.session.reportPrefix || "latest")) {
            round.current = result.session.reportPrefix || "latest";
            setNotice("");
            void load();
          }
        }
      } catch { if (!controller.signal.aborted) setSession(null); }
      finally { pending = false; }
    }
    const timer = window.setInterval(refresh, 2000);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || submitted || !session?.running) return;
    const value = { revenueTarget: Number(revenueTarget), starRank };
    if (!revenueTarget.trim() || !validBanDinhRegistration(value)) { setNotice("Vui lòng nhập mục tiêu doanh thu là số nguyên không âm và chọn hạng Sao Việt 2027."); return; }
    setBusy(true); setNotice("");
    try {
      const r = await fetch("/api/ban-dinh", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
      const result = await r.json();
      if (!r.ok) {
        if (result.submitted) { await load(); return; }
        if (r.status === 409) setSession(result.session || null);
        if (r.status === 401 || r.status === 403) { setBlocked(true); setError(result.error); }
        throw new Error(result.error || "Không lưu được số liệu.");
      }
      setSubmitted(true); setNotice("");
      setCongratulations({ ...value, starRank: value.starRank as BanDinhRank, name: result.advisorName || "bạn" });
    } catch (e) { setNotice((e as Error).message); }
    finally { setBusy(false); }
  }
  return <main className="ban-dinh-page"><header><Link href="/" aria-label="Quay lại trang chủ"><ArrowLeft size={22} /></Link><h1>Bán đỉnh 3.0</h1></header>
    <section className="ban-dinh-form-card">
      {loading ? <p role="status">Đang tải số liệu...</p> : error ? <><p role="alert">{error}</p>{blocked ? <Link href="/">Về trang chủ / Đăng nhập</Link> : <button onClick={() => void load()}>Thử lại</button>}</> : <form onSubmit={save}>
        <h2 className="ban-dinh-form-title">Bạn đã sẵn sàng tham gia chiến dịch?<span className="ban-dinh-form-subtitle">Hãy đăng ký mục tiêu ở dưới nhé</span></h2>
        <fieldset disabled={busy || submitted || !session?.running}>
          <label className="ban-dinh-revenue" htmlFor="ban-dinh-revenue"><span>Đăng ký mục tiêu doanh thu từ 1 - 8/12/2026</span><input id="ban-dinh-revenue" aria-describedby="ban-dinh-revenue-unit" type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" required value={revenueTarget} onChange={e => { setRevenueTarget(e.target.value.replace(/[^0-9]/g, "")); setNotice(""); }} /><span id="ban-dinh-revenue-unit" className="ban-dinh-unit">Đơn vị: triệu đồng</span></label>
          <div className="ban-dinh-rank-field"><span id="ban-dinh-rank-label">Đăng ký hạng Sao Việt 2027</span><div className="ban-dinh-rank-options" role="group" aria-labelledby="ban-dinh-rank-label">{banDinhRanks.map((rank, index) => {
            const Icon = [Award, Crown, Diamond][index];
            return <button key={rank} className={`ban-dinh-rank ban-dinh-rank-${index}`} type="button" aria-pressed={starRank === rank} onClick={() => { setStarRank(rank); setNotice(""); }}><Icon className="ban-dinh-rank-icon" size={28} strokeWidth={1.8} aria-hidden="true" /><span>{rank}</span>{starRank === rank && <Check className="ban-dinh-rank-check" size={14} strokeWidth={3} aria-hidden="true" />}</button>;
          })}</div></div>
          <button type="submit" disabled={busy || submitted || !session?.running}>{submitted ? "Cảm ơn bạn !" : busy ? "Đang xác nhận..." : "Xác nhận"}</button>
        </fieldset>
        {notice && <p role="status">{notice}</p>}
      </form>}
    </section>
    <dialog ref={congratulationsDialog} className="ban-dinh-congratulations" aria-labelledby="ban-dinh-congratulations-title" onClose={() => setCongratulations(null)}>
      {congratulations && <><Award size={44} className="ban-dinh-congratulations-icon" aria-hidden="true" /><h2 id="ban-dinh-congratulations-title">Đăng ký thành công!</h2><p>Chúc Sao Việt <strong>{congratulations.name}</strong> đạt doanh thu <strong>{congratulations.revenueTarget.toLocaleString("vi-VN")} triệu</strong> và <strong>Hạng {congratulations.starRank} Sao Việt 2027</strong> nhé!</p><button type="button" onClick={() => congratulationsDialog.current?.close()}>Cảm ơn</button></>}
    </dialog>
  </main>;
}
