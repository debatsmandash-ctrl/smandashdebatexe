import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls, Html } from "@react-three/drei";
import { EffectComposer, Bloom, ChromaticAberration, Vignette, Noise } from "@react-three/postprocessing";
import { BlendFunction } from "postprocessing";
import { useMemo, useRef, useEffect, useState, Suspense } from "react";
import * as THREE from "three";
import { buildGraph, setSpreadMult } from "@/lib/graph/build";
import { MOTIONS } from "@/data";
import { useUniverse, useSettings, type QualityPreset } from "@/lib/store";
import type { StarNode, StarEdge, NodeKind } from "@/data/types";
import { MilkyWaySky } from "./MilkyWaySky";
import { DeepSpaceBackground } from "./DeepSpaceBackground";
import { HoverEdges } from "./HoverEdges";
import { FlowEdges } from "./FlowEdges";
import { useDeviceProfile, type DeviceProfile } from "@/hooks/useDeviceProfile";
const MOTIONS_BY_ID = new Map(MOTIONS.map((m) => [m.id, m]));

// ─── Halo texture (shared canvas radial gradient) ───
function makeHaloTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.00, "rgba(255,255,255,1)");
  g.addColorStop(0.18, "rgba(255,255,255,0.85)");
  g.addColorStop(0.40, "rgba(255,255,255,0.35)");
  g.addColorStop(0.70, "rgba(255,255,255,0.08)");
  g.addColorStop(1.00, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ─── Star field with 4 parallax layers (dimmer base for calm space) ───
function StarField() {
  const layers = useMemo(() => {
    const make = (count: number, rMin: number, rMax: number, sizeMin: number, sizeMax: number, brightness: number) => {
      const g = new THREE.BufferGeometry();
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const sizes = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        const r = rMin + Math.random() * (rMax - rMin);
        const u = Math.random() * 2 - 1;
        const t = Math.random() * Math.PI * 2;
        const s = Math.sqrt(1 - u * u);
        positions[i * 3 + 0] = r * s * Math.cos(t);
        positions[i * 3 + 1] = r * s * Math.sin(t);
        positions[i * 3 + 2] = r * u;
        // Warna jitter: putih→biru pucat→amber pucat (rendah saturasi)
        const t1 = Math.random();
        if (t1 < 0.6) {
          // putih kebiruan
          colors[i * 3 + 0] = (0.55 + Math.random() * 0.2) * brightness;
          colors[i * 3 + 1] = (0.6 + Math.random() * 0.22) * brightness;
          colors[i * 3 + 2] = (0.7 + Math.random() * 0.2) * brightness;
        } else if (t1 < 0.85) {
          // amber/kuning pucat
          colors[i * 3 + 0] = (0.7 + Math.random() * 0.2) * brightness;
          colors[i * 3 + 1] = (0.55 + Math.random() * 0.2) * brightness;
          colors[i * 3 + 2] = (0.3 + Math.random() * 0.15) * brightness;
        } else {
          // merah redup
          colors[i * 3 + 0] = (0.65 + Math.random() * 0.2) * brightness;
          colors[i * 3 + 1] = (0.32 + Math.random() * 0.15) * brightness;
          colors[i * 3 + 2] = (0.28 + Math.random() * 0.12) * brightness;
        }
        sizes[i] = sizeMin + Math.random() * (sizeMax - sizeMin);
      }
      g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      g.setAttribute("size", new THREE.BufferAttribute(sizes, 1));
      return g;
    };
    return [
      // dekat
      { geom: make(1600, 220, 360, 0.7, 1.5, 0.55), speed: 0.010, size: 1.15, opacity: 0.78 },
      // tengah
      { geom: make(2200, 380, 620, 0.4, 1.0, 0.42), speed: 0.006, size: 0.85, opacity: 0.7 },
      // jauh — debu bintang
      { geom: make(2800, 640, 920, 0.25, 0.6, 0.30), speed: 0.0025, size: 0.55, opacity: 0.55 },
      // dust haze (kabut tipis)
      { geom: make(1400, 280, 800, 1.8, 3.4, 0.18), speed: 0.0015, size: 2.4, opacity: 0.25 },
    ];
  }, []);

  const refs = useRef<(THREE.Points<any, any> | null)[]>([]);
  useFrame((_, dt) => {
    refs.current.forEach((p, i) => {
      if (p) p.rotation.y += dt * layers[i].speed;
    });
  });

  return (
    <>
      {layers.map((l, i) => (
        <points key={i} ref={(el) => { refs.current[i] = el; }} geometry={l.geom}>
          <pointsMaterial
            size={l.size}
            sizeAttenuation
            vertexColors
            transparent
            opacity={l.opacity}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </points>
      ))}
    </>
  );
}

// ─── Distant galaxies — gradient sprites di area sangat jauh ───

// ─── Globular star clusters (gugusan bintang) — small dense Points blobs ───
function StarClusters() {
  const clusters = useMemo(() => {
    const make = (cx: number, cy: number, cz: number, n: number, spread: number) => {
      const g = new THREE.BufferGeometry();
      const positions = new Float32Array(n * 3);
      const colors = new Float32Array(n * 3);
      const sizes = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        // gaussian-ish falloff: sum 3 randoms
        const dx = (Math.random()+Math.random()+Math.random()-1.5)/1.5;
        const dy = (Math.random()+Math.random()+Math.random()-1.5)/1.5;
        const dz = (Math.random()+Math.random()+Math.random()-1.5)/1.5;
        positions[i*3+0] = cx + dx * spread;
        positions[i*3+1] = cy + dy * spread;
        positions[i*3+2] = cz + dz * spread;
        const b = 0.4 + Math.random() * 0.4;
        colors[i*3+0] = b * (0.7 + Math.random()*0.3);
        colors[i*3+1] = b * (0.75 + Math.random()*0.25);
        colors[i*3+2] = b * (0.85 + Math.random()*0.15);
        sizes[i] = 0.4 + Math.random() * 0.8;
      }
      g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      g.setAttribute("size", new THREE.BufferAttribute(sizes, 1));
      return g;
    };
    return [
      make(-620,  280,  -780, 220, 28),
      make( 700, -120,  -880, 180, 24),
      make(-340, -460,   820, 160, 22),
      make( 480,  520,   720, 140, 20),
      make( -50,  700,  -640, 120, 18),
    ];
  }, []);
  return (
    <>
      {clusters.map((g, i) => (
        <points key={i} geometry={g}>
          <pointsMaterial size={0.9} sizeAttenuation vertexColors transparent opacity={0.62} depthWrite={false} blending={THREE.AdditiveBlending} />
        </points>
      ))}
    </>
  );
}

// ─── Edge line ───
function Edge({ a, b, color, dashed, dim, lit }: { a: StarNode; b: StarNode; color: string; dashed: boolean; dim: boolean; lit: boolean }) {
  const line = useMemo(() => {
    const geom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(...a.pos),
      new THREE.Vector3(...b.pos),
    ]);
    const mat = dashed
      ? new THREE.LineDashedMaterial({ color, dashSize: 1.4, gapSize: 1.0, transparent: true, opacity: lit ? 0.9 : dim ? 0.03 : 0.13 })
      : new THREE.LineBasicMaterial({ color, transparent: true, opacity: lit ? 1.0 : dim ? 0.04 : 0.22 });
    const l = new THREE.Line(geom, mat);
    if (dashed) l.computeLineDistances();
    return l;
  }, [a.pos, b.pos, color, dashed, lit, dim]);

  useEffect(() => () => {
    line.geometry.dispose();
    (line.material as THREE.Material).dispose();
  }, [line]);

  return <primitive object={line} />;
}

// ─── Label distance thresholds per kind ───
const LABEL_THRESHOLDS: Record<NodeKind, number> = {
  root: 99999,
  cluster: 320,
  subhub: 180,
  domain: 140,
  bab: 70,
  subbab: 28,
  role: 90,
  roleskill: 36,
  style: 110,
  motion: 32,
  jenis: 100,
  vocab: 30,
  section: 80,
  school: 130,
  team: 70,
  speaker: 30,
  bracket: 110,
  letter: 90,
};

// ─── Star node ───
function StarNodeMesh({ node, isSelected, isHovered, isLit, isDim, dimK, haloTex, profile, starSize, highContrast }: {
  node: StarNode; isSelected: boolean; isHovered: boolean; isLit: boolean; isDim: boolean; dimK: number; haloTex: THREE.Texture; profile: DeviceProfile; starSize: number; highContrast: boolean;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const lightRef = useRef<THREE.PointLight>(null);
  const hover = useUniverse((s) => s.hover);
  const select = useUniverse((s) => s.select);

  const baseSize = (0.08 + node.size * 1.0) * starSize;
  const segs = baseSize > 0.25 ? profile.starSegments + 6 : baseSize > 0.12 ? profile.starSegments : Math.max(12, profile.starSegments - 6);

  // importance 0..1 — boost emissive + add pointLight when high
  const imp = node.importance ?? 0.4;
  const baseEmissive = 1.6 + imp * 2.6; // 1.6..4.2
  const hasOwnLight = profile.tier === "desktop" && imp >= 0.7;
  const pulses = !!node.pulse;

  // distance-based label visibility (throttled state)
  const [labelVisible, setLabelVisible] = useState(node.kind === "root" || node.kind === "cluster");
  const lastCheck = useRef(0);
  const threshold = LABEL_THRESHOLDS[node.kind] ?? 40;
  const nodePos = useMemo(() => new THREE.Vector3(...node.pos), [node.pos]);

  useFrame((state, dt) => {
    if (meshRef.current) {
      const target = (isSelected || isHovered) ? 1.55 : pulses ? 1.0 + Math.sin(state.clock.elapsedTime * 2.4) * 0.18 : 1.0;
      meshRef.current.scale.lerp(new THREE.Vector3(target, target, target), Math.min(1, dt * 6));
    }
    if (lightRef.current && hasOwnLight) {
      const flick = 0.92 + Math.sin(state.clock.elapsedTime * (1.2 + imp) + node.pos[0]) * 0.08;
      lightRef.current.intensity = imp * 1.4 * flick * (pulses ? 1.6 : 1);
    }
    lastCheck.current += dt;
    if (lastCheck.current > 0.2) {
      lastCheck.current = 0;
      const d = state.camera.position.distanceTo(nodePos);
      const shouldShow = d < threshold || isHovered || isSelected;
      if (shouldShow !== labelVisible) setLabelVisible(shouldShow);
    }
  });

  const emissive = node.color;
  const opacity = isDim ? dimK : 1;
  const isHub = node.kind === "root" || node.kind === "cluster" || node.kind === "subhub";
  const haloBoost = 1 + imp * 0.6;

  return (
    <group position={node.pos}>
      <mesh
        ref={meshRef}
        onPointerOver={(e) => { e.stopPropagation(); hover(node.id); document.body.style.cursor = "pointer"; }}
        onPointerOut={() => { hover(null); document.body.style.cursor = ""; }}
        onClick={(e) => { e.stopPropagation(); select(node.id); }}
      >
        <sphereGeometry args={[baseSize, segs, segs]} />
        <meshPhysicalMaterial
          color={emissive}
          emissive={emissive}
          emissiveIntensity={isSelected ? baseEmissive + 2.5 : (isHovered || isLit) ? baseEmissive + 1.2 : baseEmissive}
          transparent
          opacity={opacity}
          roughness={0.18}
          clearcoat={0.6}
          clearcoatRoughness={0.25}
        />
      </mesh>
       {hasOwnLight && !isDim && (
        <pointLight
          ref={lightRef}
          color={emissive}
          intensity={imp * 1.4}
          distance={pulses ? 60 : 24 + imp * 24}
          decay={2}
        />
      )}
      {/* inner sharp halo */}
      <sprite scale={[baseSize * 6 * haloBoost, baseSize * 6 * haloBoost, 1]}>
        <spriteMaterial map={haloTex} color={emissive} transparent opacity={isDim ? dimK * 0.5 : 0.5 + imp * 0.22} blending={THREE.AdditiveBlending} depthWrite={false} />
      </sprite>
      {/* outer soft glow (desktop only) */}
      {profile.haloLayers > 1 && (
        <sprite scale={[baseSize * 16 * haloBoost, baseSize * 16 * haloBoost, 1]}>
          <spriteMaterial map={haloTex} color={emissive} transparent opacity={isDim ? dimK * 0.25 : 0.18 + imp * 0.12} blending={THREE.AdditiveBlending} depthWrite={false} />
        </sprite>
      )}
      {labelVisible && (
        <Html
          center
          distanceFactor={isHub ? (node.kind === "root" ? 70 : node.kind === "cluster" ? 50 : 35) : 18}
          style={{ pointerEvents: "none", zIndex: 5 }}
          zIndexRange={[5, 0]}
        >
          <div
            style={{
              fontFamily: isHub ? "Bebas Neue, sans-serif" : "DM Sans, sans-serif",
              fontSize: node.kind === "root" ? 26 : node.kind === "cluster" ? 18 : node.kind === "subhub" ? 16 : 12,
              fontWeight: isHub ? 700 : 500,
              letterSpacing: isHub ? "0.22em" : "0.05em",
              color: emissive,
              textShadow: highContrast
                ? `0 0 2px #000, 0 0 4px #000, 0 0 8px #000, 0 0 18px ${emissive}`
                : `0 0 12px ${emissive}, 0 0 28px ${emissive}aa, 0 0 50px ${emissive}66`,
              whiteSpace: "nowrap",
              padding: "2px 10px",
              borderRadius: 4,
              background: highContrast ? "rgba(0,0,0,0.85)" : "rgba(5,8,15,0.6)",
              border: `1px solid ${emissive}44`,
              transform: `translateY(${baseSize * 28}px)`,
              opacity: isDim ? Math.max(0.08, dimK) : 1,
              transition: "opacity 180ms",
            }}
          >
            {node.label}
          </div>
        </Html>
      )}

    </group>
  );
}

/** Ponsel memakai satu draw-call untuk seluruh bintang; label dibatasi ke gugus dan pilihan aktif. */
function MobileStarBatch({ nodes }: { nodes: StarNode[] }) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const selectedId = useUniverse((s) => s.selectedId);
  const hoveredId = useUniverse((s) => s.hoveredId);
  const hover = useUniverse((s) => s.hover);
  const select = useUniverse((s) => s.select);
  const geometry = useMemo(() => new THREE.SphereGeometry(1, 8, 6), []);
  const material = useMemo(() => new THREE.MeshBasicMaterial({ toneMapped: false }), []);
  const labels = useMemo(
    () => nodes.filter((node) => node.kind === "root" || node.kind === "cluster" || node.id === selectedId || node.id === hoveredId),
    [nodes, selectedId, hoveredId],
  );

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const transform = new THREE.Object3D();
    nodes.forEach((node, index) => {
      transform.position.set(...node.pos);
      const active = node.id === selectedId || node.id === hoveredId;
      transform.scale.setScalar((0.08 + node.size) * (active ? 1.55 : 1));
      transform.updateMatrix();
      mesh.setMatrixAt(index, transform.matrix);
      mesh.setColorAt(index, new THREE.Color(node.color).multiplyScalar(active ? 1.45 : 1));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [nodes, selectedId, hoveredId]);

  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  return (
    <>
      <instancedMesh
        ref={meshRef}
        args={[geometry, material, nodes.length]}
        frustumCulled={false}
        onPointerOver={(event) => {
          event.stopPropagation();
          const index = event.instanceId;
          const node = index === undefined ? undefined : nodes[index];
          if (node) { hover(node.id); document.body.style.cursor = "pointer"; }
        }}
        onPointerOut={() => { hover(null); document.body.style.cursor = ""; }}
        onClick={(event) => {
          event.stopPropagation();
          const index = event.instanceId;
          const node = index === undefined ? undefined : nodes[index];
          if (node) select(node.id);
        }}
      />
      {labels.map((node) => (
        <Html key={node.id} center distanceFactor={node.kind === "root" ? 70 : node.kind === "cluster" ? 50 : 18} style={{ pointerEvents: "none" }}>
          <div style={{
            fontFamily: node.kind === "root" || node.kind === "cluster" ? "Bebas Neue, sans-serif" : "DM Sans, sans-serif",
            fontSize: node.kind === "root" ? 22 : node.kind === "cluster" ? 15 : 12,
            color: node.color,
            textShadow: `0 0 8px ${node.color}, 0 0 18px ${node.color}88`,
            whiteSpace: "nowrap",
            padding: "2px 8px",
            background: "rgba(5,8,15,0.72)",
            border: `1px solid ${node.color}44`,
            borderRadius: 4,
          }}>{node.label}</div>
        </Html>
      ))}
    </>
  );
}

// ─── Camera flyer ───
function CameraController({ targetId, graph, profile, autoRotate, autoRotateSpeed, damping }: { targetId: string | null; graph: ReturnType<typeof buildGraph>; profile: DeviceProfile; autoRotate: boolean; autoRotateSpeed: number; damping: number }) {
  const controls = useRef<any>(null);
  const { camera } = useThree();
  const [interacting, setInteracting] = useState(false);
  const idleTimerRef = useRef<number | null>(null);
  const zoomSens = useSettings((s) => s.zoomSens);
  const rotateSens = useSettings((s) => s.rotateSens);
  const panSens = useSettings((s) => s.panSens);
  const sens = { zoom: zoomSens, rotate: rotateSens, pan: panSens };

  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const onStart = () => {
      setInteracting(true);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
    const onEnd = () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => setInteracting(false), 3000);
    };
    c.addEventListener?.("start", onStart);
    c.addEventListener?.("end", onEnd);
    return () => {
      c.removeEventListener?.("start", onStart);
      c.removeEventListener?.("end", onEnd);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!targetId) return;
    const node = graph.byId.get(targetId);
    if (!node) return;
    const target = new THREE.Vector3(...node.pos);
    const dir = target.clone().sub(new THREE.Vector3(0, 0, 0)).normalize();
    const offset =
      node.kind === "root" ? 180 :
      node.kind === "cluster" ? 58 :
      node.kind === "subhub" ? 34 :
      node.kind === "domain" ? 28 : 18;
    const camTarget = target.clone().add(dir.multiplyScalar(offset));
    const startCam = camera.position.clone();
    const startLook = (controls.current?.target as THREE.Vector3 | undefined)?.clone() ?? new THREE.Vector3();

    let t = 0;
    const duration = 1.2;
    const tick = () => {
      t += 1 / 60;
      const k = Math.min(1, t / duration);
      const ease = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      camera.position.lerpVectors(startCam, camTarget, ease);
      if (controls.current) {
        const newLook = startLook.clone().lerp(target, ease);
        controls.current.target.copy(newLook);
        controls.current.update();
      }
      if (k < 1) requestAnimationFrame(tick);
    };
    tick();
  }, [targetId, camera, graph]);

  return (
    <OrbitControls
      ref={controls}
      enablePan
      enableZoom
      enableRotate
      enableDamping
      dampingFactor={damping}
      zoomToCursor
      zoomSpeed={0.8 * sens.zoom}
      rotateSpeed={profile.rotateSpeed * sens.rotate}
      panSpeed={0.7 * sens.pan}
      maxDistance={1800}
      minDistance={3}
      autoRotate={autoRotate && !interacting && !targetId}
      autoRotateSpeed={autoRotateSpeed}
    />
  );
}

// ─── Scene contents ───
function Scene({ profile, fpsCap }: { profile: DeviceProfile; fpsCap: number }) {
  const formationSpread = useSettings((s) => s.formationSpread);
  const graph = useMemo(() => { setSpreadMult(formationSpread); return buildGraph(); }, [formationSpread]);
  const selectedId = useUniverse((s) => s.selectedId);
  const hoveredId = useUniverse((s) => s.hoveredId);
  const select = useUniverse((s) => s.select);
  const setLoaded = useUniverse((s) => s.setLoaded);
  const settings = useSettings();
  // Mobile safety ceiling also applies to desktop settings restored on a phone.
  const quality: QualityPreset = profile.tier === "mobile" ? "low" : settings.quality;
  const maxTier = quality === "ultra" || quality === "cinematic";
  const qScale = quality === "low" ? 0.45 : quality === "medium" ? 0.7 : quality === "high" ? 0.9 : 1.0;
  const crustShells = quality === "low" ? 1 : quality === "medium" ? 1 : maxTier ? 3 : 2;
  const crustOctaves = quality === "low" ? 3 : quality === "medium" ? 4 : quality === "high" ? 6 : profile.crustOctaves;
  void crustShells; void crustOctaves;
  const bloomEnabled = quality !== "low";

  const haloTex = useMemo(() => makeHaloTexture(), []);

  useEffect(() => { setLoaded(true); }, [setLoaded]);
  useEffect(() => () => { haloTex.dispose(); }, [haloTex]);

  const linkMode = settings.linkMode;
  const treeHoverEnabled = settings.treeHoverEnabled;
  const actorNodes = useMemo(() => new Set(graph.nodes.filter((n) => n.kind === "motion" && /aktor/i.test(MOTIONS_BY_ID.get(n.refId ?? "")?.type ?? "")).map((n) => n.id)), [graph]);
  const tone = TONE_PRESETS[settings.colorPreset] ?? TONE_PRESETS.deepspace;

  const litSet = useMemo(() => {
    const s = new Set<string>();
    const activeId = selectedId ?? (linkMode !== "tree" || treeHoverEnabled ? hoveredId : null);
    if (!activeId || linkMode === "stars") return s;
    if (linkMode === "all") {
      // seluruh graph "lit" — tidak ada yang di-dim
      for (const n of graph.nodes) s.add(n.id);
      return s;
    }
    if (linkMode === "tree") {
      // BFS dua arah: turunan sampai leaf + rantai leluhur balik ke pusat.
      const rank = (k: string) => (
        k === "root" ? 0 : k === "cluster" ? 1 : k === "subhub" ? 2 :
        k === "domain" || k === "letter" ? 3 :
        k === "bab" || k === "school" || k === "bracket" ? 4 :
        k === "subbab" || k === "team" ? 5 : 6
      );
      s.add(activeId);
      const queue = [activeId];
      while (queue.length) {
        const cur = queue.shift()!;
        const ns = graph.neighbors.get(cur);
        if (!ns) continue;
        for (const n of ns) {
          if (s.has(n)) continue;
          const child = graph.byId.get(n);
          const parent = graph.byId.get(cur);
           if (!child || !parent || (settings.hideAktorInTree && actorNodes.has(n) && n !== activeId)) continue;
          if (rank(child.kind) <= rank(parent.kind)) continue;
          s.add(n);
          queue.push(n);
        }
      }
      // Naik ke atas: leaf → induk → hub → pusat (jalur balik ikut menyala)
      let cur: string | null = activeId;
      const guard = new Set<string>();
      while (cur && !guard.has(cur)) {
        guard.add(cur);
        const node = graph.byId.get(cur);
        if (!node) break;
        const ns = graph.neighbors.get(cur);
        let best: string | null = null;
        let bestRank = rank(node.kind);
        if (ns) for (const n of ns) {
          const cand = graph.byId.get(n);
          if (!cand) continue;
          if (rank(cand.kind) < bestRank) { bestRank = rank(cand.kind); best = n; }
        }
        if (!best) break;
        s.add(best);
        cur = best;
      }
      return s;
    }
    // NORMAL & FOCUS: bintang terpilih + tautan langsungnya.
    // (FOCUS membedakan diri di dim mendalam + garis lain hilang total.)
    s.add(activeId);
    const ns = graph.neighbors.get(activeId);
    if (ns) for (const n of ns) s.add(n);
    return s;
  }, [selectedId, hoveredId, graph, linkMode, treeHoverEnabled, settings.hideAktorInTree, actorNodes]);

  const activeForFocus = selectedId ?? (linkMode !== "tree" || treeHoverEnabled ? hoveredId : null);
  const anyActive = linkMode === "stars" ? false : linkMode === "all" ? true : !!activeForFocus;
  // FOCUS: bintang tak tertaut nyaris hilang — bukan sekadar redup.
  const dimK = linkMode === "focus" ? Math.min(0.05, settings.dimStrength) : settings.dimStrength;

  return (
    <>
      {/* Pencahayaan realistis: gelap tapi tetap terbaca — ambient lembut +
          key light hangat di pusat dan dua fill dingin untuk kedalaman. */}
      <ambientLight intensity={(quality === "ultra" ? 0.20 : quality === "high" ? 0.18 : 0.16) * tone.ambient} color={tone.ambientColor} />
      <hemisphereLight args={[tone.hemiSky, tone.hemiGround, 0.16 * tone.ambient]} />
      <pointLight position={[0, 0, 0]} intensity={(quality === "ultra" ? 0.85 : 0.6) * tone.key} color={tone.keyColor} distance={quality === "ultra" ? 900 : 520} />
      <pointLight position={[140, 80, -80]} intensity={(quality === "ultra" ? 0.42 : 0.3) * tone.fill} color={tone.fillA} distance={quality === "ultra" ? 760 : 520} />
      <pointLight position={[-140, -60, 100]} intensity={(quality === "ultra" ? 0.38 : 0.26) * tone.fill} color={tone.fillB} distance={quality === "ultra" ? 720 : 480} />
      <directionalLight position={[260, 180, 220]} intensity={0.22 * tone.ambient} color={tone.rim} />

       {quality !== "low" && <StarField />}
      {/* v1.2.2 — objek galaksi jauh di luar peta dihapus agar tidak mengganggu orientasi */}
       {quality !== "low" && <StarClusters />}
      {/* v1.8 — latar prosedural (nebula shader + galaksi + blackhole) pada
          kualitas medium ke atas; mobile/low tetap memakai skybox foto ringan. */}
       {quality === "low" ? (
         <MilkyWaySky opacity={settings.nebulaOpacity * 0.5 * tone.nebula} />
       ) : (
         <DeepSpaceBackground
           opacity={settings.nebulaOpacity * 0.55 * tone.nebula}
           steps={quality === "medium" ? 3 : quality === "high" ? 4 : quality === "ultra" ? 5 : 6}
           dust={quality === "high" || maxTier}
         />
       )}

      {linkMode !== "stars" && (
        <FlowEdges
          graph={graph}
          litSet={litSet}
          anyActive={anyActive}
          showAll={linkMode === "all"}
          focusId={linkMode === "focus" ? activeForFocus : null}
        />
      )}

      {settings.showHoverEdges && linkMode !== "all" && linkMode !== "stars" && (
        <HoverEdges graph={graph} activeId={selectedId ?? (linkMode !== "tree" || treeHoverEnabled ? hoveredId : null)} />
      )}

      <group>
        {profile.tier === "mobile" ? (
          <MobileStarBatch nodes={graph.nodes} />
        ) : graph.nodes.map((n) => (
          <StarNodeMesh
            key={n.id}
            node={n}
            isSelected={selectedId === n.id}
            isHovered={hoveredId === n.id}
            isLit={litSet.has(n.id)}
            isDim={anyActive && !litSet.has(n.id)}
            dimK={dimK}
            haloTex={haloTex}
            profile={profile}
            starSize={settings.starSize}
            highContrast={settings.highContrastLabels}
          />
        ))}
      </group>

      <CameraController
        targetId={selectedId}
        graph={graph}
        profile={profile}
        autoRotate={settings.autoRotate && !settings.reducedMotion}
        autoRotateSpeed={settings.autoRotateSpeed}
        damping={settings.damping}
      />

      <mesh onPointerMissed={() => select(null)} visible={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial />
      </mesh>

      {bloomEnabled ? (
        <EffectComposer multisampling={quality === "cinematic" ? 8 : maxTier ? 4 : 0}>
          <Bloom intensity={profile.bloomIntensity * settings.bloomIntensity * qScale * tone.bloom} luminanceThreshold={0.28} luminanceSmoothing={0.85} mipmapBlur radius={profile.bloomRadius} />
          {profile.chromaticAberration && maxTier ? (
            <ChromaticAberration offset={[0.0008, 0.0008]} radialModulation={false} modulationOffset={0} blendFunction={BlendFunction.NORMAL} />
          ) : <></>}
          {quality === "cinematic" && (
            <>
              <Vignette eskil={false} offset={0.24} darkness={0.52} />
              <Noise premultiply blendFunction={BlendFunction.SOFT_LIGHT} opacity={0.35} />
            </>
          )}
        </EffectComposer>
      ) : null}
      <FrameLimiter fpsCap={fpsCap} />
    </>
  );
}

function FrameLimiter({ fpsCap }: { fpsCap: number }) {
  const { invalidate } = useThree();
  useEffect(() => {
    if (!fpsCap) return;
    const interval = 1000 / fpsCap;
    // Jeda render saat tab tidak aktif → hemat baterai & CPU.
    const id = window.setInterval(() => { if (!document.hidden) invalidate(); }, interval);
    return () => window.clearInterval(id);
  }, [fpsCap, invalidate]);
  return null;
}

function FpsCounter() {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let frames = 0;
    let last = performance.now();
    let raf = 0;
    const tick = () => {
      frames++;
      const now = performance.now();
      if (now - last >= 500) {
        setFps(Math.round((frames * 1000) / (now - last)));
        frames = 0; last = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div style={{
      position: "fixed", bottom: 18, left: 18, zIndex: 25,
      fontFamily: "Space Mono", fontSize: 11, letterSpacing: "0.15em",
      color: fps >= 50 ? "#00ffc8" : fps >= 30 ? "#fde047" : "#fb7185",
      padding: "4px 10px", borderRadius: 4,
      background: "rgba(11,18,32,0.7)", border: "1px solid rgba(168,85,247,0.25)",
      backdropFilter: "blur(8px)",
    }}>{fps} FPS</div>
  );
}

/** Preset tone warna & pencahayaan universe (Settings → Tampilan). */
export const TONE_PRESETS = {
  deepspace: {
    label: "Deep Space Realistis",
    ambient: 1.0, key: 1.0, fill: 0.85, bloom: 0.85, nebula: 0.85,
    ambientColor: "#c9d8f5", hemiSky: "#9fc4ff", hemiGround: "#12060a",
    keyColor: "#ffd9a8", fillA: "#8fb6ff", fillB: "#8aa6d8", rim: "#cfe2ff",
  },
  neon: {
    label: "Neon Teal–Violet",
    ambient: 1.25, key: 1.15, fill: 1.35, bloom: 1.6, nebula: 1.15,
    ambientColor: "#a5f3ff", hemiSky: "#5eead4", hemiGround: "#1a0b2e",
    keyColor: "#7dd3fc", fillA: "#00ffc8", fillB: "#a855f7", rim: "#e9d5ff",
  },
} as const;

export function Universe() {
  const quality = useSettings((s) => s.quality);
  const profile = useDeviceProfile(quality);
  const requestedFpsCap = useSettings((s) => s.fpsCap);
  const fpsCap = profile.tier === "mobile" ? Math.min(requestedFpsCap || 30, 30) : requestedFpsCap;
  const showFps = useSettings((s) => s.showFps);
  return (
    <>
    <Canvas
      camera={{ position: [-40, 120, 720], fov: 58, near: 0.1, far: 5200 }}
      dpr={profile.dpr}
      frameloop={fpsCap ? "demand" : "always"}
      gl={{
        antialias: profile.tier !== "mobile",
        alpha: true,
        powerPreference: profile.tier === "mobile" ? "low-power" : "high-performance",
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 0.95,
        outputColorSpace: THREE.SRGBColorSpace,
      }}
      style={{ position: "absolute", inset: 0, background: "transparent" }}
    >
      <color attach="background" args={["#03060f"]} />
      <fog attach="fog" args={["#03060f", 700, 1900]} />
      <Suspense fallback={null}>
        <Scene profile={profile} fpsCap={fpsCap} />
      </Suspense>
    </Canvas>
    {showFps && <FpsCounter />}
    </>
  );
}
