import { Component, type ReactNode } from "react";

/**
 * Last-resort screen guard: if any screen throws while rendering, the user
 * gets a calm recovery screen — never a blank page. "Try again" remounts
 * the screen; most transient failures (a half-loaded chunk, a null in an
 * edge-case state) clear on remount.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error("Screen error:", error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="relative z-10 min-h-dvh max-w-md mx-auto px-6 flex flex-col items-center justify-center text-center">
        <p className="font-display text-[26px] font-bold tracking-tight">Something hiccuped</p>
        <p className="text-mist/70 mt-2 text-[15px] leading-relaxed">This screen hit a snag. Your account and friends are safe — nothing was lost.</p>
        <button type="button" onClick={() => this.setState({ failed: false })} className="mt-6 min-h-[52px] px-7 rounded-full bg-cyanx text-harbor font-bold active:scale-[0.97] transition-transform">Try again</button>
        <button type="button" onClick={() => { window.location.hash = "#/"; this.setState({ failed: false }); }} className="mt-3 min-h-[48px] px-6 rounded-full glass font-semibold active:scale-[0.97] transition-transform">Back to your circle</button>
      </main>
    );
  }
}
