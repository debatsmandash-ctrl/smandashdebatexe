import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useState, useEffect } from "react";
import { z } from "zod";
import { ReadingView } from "@/components/shell/ReadingView";
import { Button } from "@/components/ui/button";
import { Loader } from "@/components/shell/Loader";
import { Sidebar } from "@/components/shell/Sidebar";
import { SidePanel } from "@/components/shell/SidePanel";
import { MobileShell } from "@/components/shell/MobileShell";
import { SearchOverlay } from "@/components/shell/SearchOverlay";
import { EditorUnlockModal } from "@/components/shell/EditorUnlockModal";
import { SettingsPanel } from "@/components/shell/SettingsPanel";
import { AmbientAudio } from "@/components/shell/AmbientAudio";
import { AssistantPanel } from "@/components/shell/AssistantPanel";
import { FontPresetApplier } from "@/components/shell/FontPresetApplier";
import { OfflineStatus } from "@/components/shell/OfflineStatus";
import { MissionControl } from "@/components/lobby/MissionControl";
import { Intro } from "@/components/lobby/Intro";
import { useSettings } from "@/lib/store";
import { useUniverse } from "@/lib/store";
import { CLUSTER_META } from "@/lib/graph/build";

const Universe = lazy(() => import("@/components/universe/Universe").then((module) => ({ default: module.Universe })));
const Graph2D = lazy(() => import("@/components/universe/Graph2D").then((module) => ({ default: module.Graph2D })));

export const Route = createFileRoute("/")({
  validateSearch: z.object({ focus: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "SMANDASH Debate Club — Suarakan Asa, Raih Juara" },
      { name: "description", content: "Landing futuristik SMANDASH Debate Club, galeri prestasi, dan semesta belajar debat interaktif dalam mode 3D, 2D, serta Bacaan." },
      { property: "og:title", content: "SMANDASH Debate Club — Suarakan Asa, Raih Juara" },
      { property: "og:description", content: "Jelajahi galeri prestasi klub dan atlas debat SMANDASH dalam tampilan semesta interaktif." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  const [loading, setLoading] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const lobbySeen = useSettings((s) => s.lobbySeen);
  const introSeen = useSettings((s) => s.introSeen);
  const update = useSettings((s) => s.update);
  const [lobbyOpen, setLobbyOpen] = useState(!lobbySeen);
  const [introOpen, setIntroOpen] = useState(!introSeen);
  const graphMode = useSettings((s) => s.graphMode);
  const graphModeChosen = useSettings((s) => s.graphModeChosen);
  const search = Route.useSearch();
  const select = useUniverse((s) => s.select);

  useEffect(() => {
    if (!search.focus || !CLUSTER_META.some((cluster) => cluster.key === search.focus)) return;
    select(`cluster:${search.focus}`);
  }, [search.focus, select]);

  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse), (max-width: 900px)");
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  return (
    <main style={{ position: "fixed", inset: 0, overflow: "hidden", background: "#05080f" }}>
      <FontPresetApplier />
      <div className="aurora-bg" />
      {!loading && !introOpen && !lobbyOpen && <Suspense fallback={<div role="status" className="dark fixed inset-0 flex items-center justify-center bg-background text-muted-foreground">Memuat tampilan…</div>}>
        {graphMode === "read" ? <ReadingView /> : graphMode === "2d" ? <Graph2D /> : <Universe />}
      </Suspense>}
      {!loading && !introOpen && !lobbyOpen && graphMode !== "read" && (isMobile ? (
        <MobileShell />
      ) : (
        <>
          <Sidebar />
          <SidePanel />
        </>
      ))}
      {!loading && !introOpen && !lobbyOpen && <nav aria-label="Pilih tampilan" className="view-switch fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 gap-1 border border-border bg-card p-1 shadow-lg">
        {([ ["3d", "3D"], ["2d", "2D"], ["read", "Bacaan"] ] as const).map(([mode, label]) => <Button key={mode} size="sm" variant={graphMode === mode ? "default" : "ghost"} onClick={() => update({ graphMode: mode, graphModeChosen: true })} aria-current={graphMode === mode ? "page" : undefined}>{label}</Button>)}
      </nav>}
      {!loading && !introOpen && !lobbyOpen && <><SearchOverlay /><EditorUnlockModal /><SettingsPanel /><AmbientAudio /><AssistantPanel /></>}
      {!loading && !introOpen && !lobbyOpen && (
        <button
          onClick={() => setLobbyOpen(true)}
          title="Kembali ke lobby"
          style={{
            position: "fixed", top: 16, left: "50%", transform: "translateX(-50%)", zIndex: 24,
            display: "flex", alignItems: "center", gap: 8, padding: "8px 16px", borderRadius: 999,
            background: "linear-gradient(180deg, rgba(9,14,26,0.85), rgba(2,4,10,0.9))",
            border: "1px solid rgba(148,163,184,0.22)", color: "#cfe3ff", cursor: "pointer",
            fontFamily: "Space Mono, monospace", fontSize: 10, letterSpacing: "0.22em",
            textTransform: "uppercase", backdropFilter: "blur(14px)",
          }}
        >
          ← Lobby
        </button>
      )}
      {loading && <Loader onDone={() => setLoading(false)} />}
      {!loading && introOpen && (
        <Intro onDone={() => { update({ introSeen: true }); setIntroOpen(false); }} />
      )}
      {!loading && !introOpen && lobbyOpen && (
        <MissionControl onInitiate={() => { if (isMobile && !graphModeChosen) update({ graphMode: "read" }); setLobbyOpen(false); }} />
      )}
      {!loading && !introOpen && <OfflineStatus />}
      <div
        style={{
          position: "fixed", top: 18, right: 22, zIndex: 20,
          fontFamily: "Space Mono", fontSize: 9, letterSpacing: "0.3em",
          color: "rgba(168,85,247,0.55)", textTransform: "uppercase", pointerEvents: "none",
        }}
      >
         v1.2.2 · {graphMode === "2d" ? "OBSIDIAN 2D" : graphMode === "read" ? "BACAAN" : "UNIVERSE 3D"}
      </div>
    </main>
  );
}
