import { Link, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { useApp } from "../store/app";

/**
 * The bottom dock: Home · Requests · (+) · Settings.
 *
 * A floating glass pill with a sliding highlight (one shared layoutId,
 * so the pill glides between tabs instead of blinking), a live count
 * badge on Requests, and Add-by-PIN as the raised centre action — it
 * replaces the old floating button that used to hover over Home.
 * Shown on the tab screens only; the Talk screen stays immersive and
 * auth/onboarding stay clean. Motion is transform/opacity only.
 */
function HomeIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3 10.8 12 3l9 7.8" /><path d="M5.5 9.5V21h13V9.5" /><path d="M9.5 21v-6h5v6" /></svg>;
}
function RequestsIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="10" cy="8" r="3.4" /><path d="M4.5 20c.6-3.2 2.8-5 5.5-5 1.5 0 2.9.6 3.9 1.6" /><path d="M18.5 8.5v6" /><path d="M15.5 11.5h6" /></svg>;
}
function SettingsIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7.5h9" /><path d="M17.5 7.5H20" /><circle cx="15" cy="7.5" r="2.2" /><path d="M4 16.5h3.5" /><path d="M12 16.5h8" /><circle cx="9.5" cy="16.5" r="2.2" /></svg>;
}

const TAB_PATHS = ["/", "/requests", "/settings", "/add", "/blocked"];

export default function BottomNav() {
  const { pathname } = useLocation();
  const { user, requests } = useApp();
  if (!user || !TAB_PATHS.includes(pathname)) return null;
  const active = pathname === "/" ? "home" : pathname === "/requests" ? "requests" : pathname === "/settings" || pathname === "/blocked" ? "settings" : "";
  const tab = (key: string, to: string, label: string, Icon: () => JSX.Element, badge = 0) => (
    <Link key={key} to={to} aria-label={label} aria-current={active === key ? "page" : undefined} className={`relative flex flex-col items-center justify-center gap-[2px] min-w-[64px] min-h-[52px] rounded-full px-3 active:scale-95 transition-transform ${active === key ? "text-cyanx" : "text-mist/55"}`}>
      {active === key && <motion.span layoutId="dock-pill" className="absolute inset-0 rounded-full bg-cyanx/15 border border-cyanx/25" transition={{ type: "spring", stiffness: 480, damping: 38, mass: 0.7 }} />}
      <span className="relative">
        <Icon />
        {badge > 0 && <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-magenta text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-[#1B1430]" aria-label={`${badge} waiting`}>{badge}</span>}
      </span>
      <span className="relative text-[10px] font-semibold leading-none">{label}</span>
    </Link>
  );
  return (
    <motion.nav initial={{ y: 70, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 320, damping: 30, delay: 0.1 }} aria-label="Main" className="fixed inset-x-0 bottom-[max(0.8rem,env(safe-area-inset-bottom))] z-40 flex justify-center pointer-events-none px-4">
      <div className="pointer-events-auto glass-deep rounded-full p-1.5 flex items-center gap-1 shadow-[0_24px_50px_-16px_rgba(0,0,0,0.75)]">
        {tab("home", "/", "Home", HomeIcon)}
        {tab("requests", "/requests", "Requests", RequestsIcon, requests.length)}
        <Link to="/add" aria-label="Add a friend by PIN" className="relative mx-1 w-[52px] h-[52px] shrink-0 rounded-full bg-cyanx text-harbor flex items-center justify-center shadow-[0_12px_28px_-8px_rgba(139,124,199,0.8),inset_0_1px_0_rgba(255,255,255,0.55)] active:scale-90 transition-transform">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M12 5v14" /><path d="M5 12h14" /></svg>
        </Link>
        {tab("settings", "/settings", "Settings", SettingsIcon)}
      </div>
    </motion.nav>
  );
}
