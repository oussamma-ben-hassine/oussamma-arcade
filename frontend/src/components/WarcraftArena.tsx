import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  LogIn,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Sparkles,
  Swords,
  Trophy,
} from 'lucide-react';
import {
  GAME_MODES,
  type FinishedRun,
  type GameMode,
  type SubmitScoreResponse,
} from '../types';
import { sound } from '../lib/audio';

interface WarcraftArenaProps {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  highScore: number;
  isAuthenticated: boolean;
  onLoginClick: () => void;
  onRunFinished: (run: FinishedRun) => Promise<SubmitScoreResponse | null>;
}

type Phase = 'idle' | 'playing' | 'paused' | 'ended';
type UnitKind = 'peasant' | 'footman' | 'archer' | 'paladin' | 'grunt' | 'warlord';
type Stance = 'attack' | 'defend';

const W = 800;
const H = 450;

const WAR_SPRITES = [
  'townhall',
  'barracks',
  'goldmine',
  'forest',
  'orc_base',
  'tower',
  'peasant',
  'footman',
  'archer',
  'paladin',
  'grunt',
  'warlord',
] as const;

type WarSprite = (typeof WAR_SPRITES)[number];

const warImages: Partial<Record<WarSprite, HTMLImageElement>> = {};
if (typeof window !== 'undefined') {
  for (const key of WAR_SPRITES) {
    const img = new Image();
    img.src = `/assets/warcraft/${key}.png`;
    warImages[key] = img;
  }
}

interface Unit {
  id: number;
  kind: UnitKind;
  team: 'alliance' | 'horde';
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  atk: number;
  range: number;
  speed: number;
  cooldown: number;
  carryType?: 'gold' | 'lumber' | null;
  gatherTimer?: number;
  role?: 'gold' | 'lumber';
}

interface Projectile {
  x: number;
  y: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  color: string;
  dmg: number;
  team: 'alliance' | 'horde';
  life: number;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

const UNIT_CFG: Record<
  'peasant' | 'footman' | 'archer' | 'paladin',
  { label: string; gold: number; lumber: number; hp: number; atk: number; range: number; speed: number }
> = {
  peasant: { label: 'Paysan', gold: 50, lumber: 0, hp: 70, atk: 5, range: 26, speed: 58 },
  footman: { label: 'Fantassin', gold: 80, lumber: 15, hp: 160, atk: 18, range: 30, speed: 54 },
  archer: { label: 'Archère', gold: 95, lumber: 30, hp: 95, atk: 16, range: 135, speed: 58 },
  paladin: { label: 'Paladin', gold: 220, lumber: 60, hp: 360, atk: 34, range: 34, speed: 62 },
};

export default function WarcraftArena({
  mode,
  onModeChange,
  highScore,
  isAuthenticated,
  onLoginClick,
  onRunFinished,
}: WarcraftArenaProps) {
  const warModes = GAME_MODES.filter((m) => m.game === 'warcraft');
  const activeMode = mode.startsWith('warcraft_') ? mode : 'warcraft_skirmish';
  const isSurvival = activeMode === 'warcraft_survival';

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [hudGold, setHudGold] = useState(200);
  const [hudLumber, setHudLumber] = useState(80);
  const [hudPop, setHudPop] = useState(2);
  const [hudWave, setHudWave] = useState(1);
  const [hudScore, setHudScore] = useState(0);
  const [stance, setStance] = useState<Stance>('attack');
  const [hasTower, setHasTower] = useState(false);
  const [healCd, setHealCd] = useState(0);

  const [summary, setSummary] = useState<{
    victory: boolean;
    score: number;
    wave: number;
    kills: number;
    submitResult: SubmitScoreResponse | null;
    submitting: boolean;
  } | null>(null);

  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const highScoreRef = useRef<number>(highScore);
  highScoreRef.current = highScore;
  const isSurvivalRef = useRef<boolean>(isSurvival);
  isSurvivalRef.current = isSurvival;
  const stanceRef = useRef<Stance>(stance);
  stanceRef.current = stance;

  const gameRef = useRef({
    gold: 200,
    lumber: 80,
    score: 0,
    wave: 1,
    kills: 0,
    seq: 1,
    townHallHp: 1200,
    townHallMax: 1200,
    orcBaseHp: 1800,
    orcBaseMax: 1800,
    towerBuilt: false,
    towerCd: 0,
    healCd: 0,
    waveTimer: 9,
    rallyPoint: { x: 420, y: 240 } as { x: number; y: number } | null,
    units: [] as Unit[],
    projectiles: [] as Projectile[],
    popups: [] as Popup[],
    startTimeMs: 0,
    activeMode: activeMode as GameMode,
  });

  const syncHud = useCallback(() => {
    const g = gameRef.current;
    setHudGold(g.gold);
    setHudLumber(g.lumber);
    setHudPop(g.units.filter((u) => u.team === 'alliance').length);
    setHudWave(g.wave);
    setHudScore(Math.floor(g.score));
    setHasTower(g.towerBuilt);
    setHealCd(Math.ceil(g.healCd));
  }, []);

  const finishGame = useCallback(
    async (victory: boolean) => {
      const g = gameRef.current;
      setPhase('ended');
      phaseRef.current = 'ended';
      const finalScore = Math.floor(g.score + (victory ? 1000 : 0));
      const durationMs = Math.max(1000, Math.round(performance.now() - g.startTimeMs));

      if (victory) sound.fanfare();
      else sound.marioDie();

      setSummary({
        victory,
        score: finalScore,
        wave: g.wave,
        kills: g.kills,
        submitResult: null,
        submitting: isAuthenticated,
      });

      if (isAuthenticated && finalScore > 0) {
        try {
          const res = await onRunFinished({
            mode: g.activeMode,
            score: finalScore,
            hits: Math.max(1, g.kills),
            misses: 0,
            max_combo: g.wave,
            avg_reaction_ms: 0,
            duration_ms: durationMs,
          });
          setSummary((prev) => (prev ? { ...prev, submitResult: res, submitting: false } : prev));
        } catch {
          setSummary((prev) => (prev ? { ...prev, submitting: false } : prev));
        }
      } else {
        setSummary((prev) => (prev ? { ...prev, submitting: false } : prev));
      }
    },
    [isAuthenticated, onRunFinished],
  );

  const startGame = useCallback(() => {
    const g = gameRef.current;
    g.gold = 220;
    g.lumber = 90;
    g.score = 0;
    g.wave = 1;
    g.kills = 0;
    g.townHallHp = 1200;
    g.orcBaseHp = 1800;
    g.towerBuilt = false;
    g.towerCd = 0;
    g.healCd = 0;
    g.waveTimer = 8;
    g.rallyPoint = { x: 430, y: 245 };
    g.projectiles = [];
    g.popups = [];
    g.units = [
      {
        id: g.seq++,
        kind: 'peasant',
        team: 'alliance',
        x: 130,
        y: 190,
        hp: 70,
        maxHp: 70,
        atk: 5,
        range: 26,
        speed: 58,
        cooldown: 0,
        carryType: null,
        gatherTimer: 0,
        role: 'gold',
      },
      {
        id: g.seq++,
        kind: 'peasant',
        team: 'alliance',
        x: 135,
        y: 295,
        hp: 70,
        maxHp: 70,
        atk: 5,
        range: 26,
        speed: 58,
        cooldown: 0,
        carryType: null,
        gatherTimer: 0,
        role: 'lumber',
      },
      {
        id: g.seq++,
        kind: 'footman',
        team: 'alliance',
        x: 240,
        y: 240,
        hp: 160,
        maxHp: 160,
        atk: 18,
        range: 30,
        speed: 54,
        cooldown: 0,
      },
    ];
    g.startTimeMs = performance.now();
    g.activeMode = activeMode;
    setStance('attack');
    setSummary(null);
    syncHud();
    setPhase('playing');
    phaseRef.current = 'playing';
    sound.fanfare();
  }, [activeMode, syncHud]);

  const toggleLandscapeFullscreen = async () => {
    const el = stageWrapRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement && !isFullscreen) {
        if (el.requestFullscreen) await el.requestFullscreen();
        try {
          const orient = screen.orientation as unknown as { lock?: (o: string) => Promise<void> };
          await orient?.lock?.('landscape');
        } catch {
          // ignore
        }
        setIsFullscreen(true);
      } else {
        if (document.fullscreenElement) await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  };

  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement) setIsFullscreen(false);
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const trainUnit = (kind: 'peasant' | 'footman' | 'archer' | 'paladin') => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    const cfg = UNIT_CFG[kind];
    if (g.gold < cfg.gold || g.lumber < cfg.lumber) return;
    const allyCount = g.units.filter((u) => u.team === 'alliance').length;
    if (allyCount >= 22) return;

    g.gold -= cfg.gold;
    g.lumber -= cfg.lumber;
    const peasantsCount = g.units.filter((u) => u.kind === 'peasant').length;
    g.units.push({
      id: g.seq++,
      kind,
      team: 'alliance',
      x: kind === 'peasant' ? 145 : 225,
      y: 210 + (Math.random() - 0.5) * 80,
      hp: cfg.hp,
      maxHp: cfg.hp,
      atk: cfg.atk,
      range: cfg.range,
      speed: cfg.speed,
      cooldown: 0,
      carryType: null,
      gatherTimer: 0,
      role: peasantsCount % 2 === 0 ? 'gold' : 'lumber',
    });
    sound.farmPop();
    syncHud();
  };

  const buildTower = () => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.towerBuilt || g.gold < 120 || g.lumber < 50) return;
    g.gold -= 120;
    g.lumber -= 50;
    g.towerBuilt = true;
    sound.marioPowerUp();
    syncHud();
  };

  const castHolyLight = () => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.healCd > 0) return;
    const hasPaladin = g.units.some((u) => u.kind === 'paladin' && u.team === 'alliance');
    if (!hasPaladin) return;
    g.healCd = 12;
    for (const u of g.units) {
      if (u.team === 'alliance') {
        u.hp = Math.min(u.maxHp, u.hp + 90);
        g.popups.push({ x: u.x, y: u.y - 24, text: '+90 ✨', color: '#facc15', life: 0.9 });
      }
    }
    sound.extraLife();
    syncHud();
  };

  // Main RTS Simulation & Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();
    let hudTick = 0;

    const TOWN_POS = { x: 118, y: 235 };
    const MINE_POS = { x: 64, y: 84 };
    const FOREST_POS = { x: 72, y: 382 };
    const BARRACKS_POS = { x: 205, y: 125 };
    const TOWER_POS = { x: 245, y: 335 };
    const ORC_BASE_POS = { x: 705, y: 235 };

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const g = gameRef.current;

      if (phaseRef.current === 'playing') {
        if (g.healCd > 0) g.healCd = Math.max(0, g.healCd - dt);

        // Guard Tower auto-fire
        if (g.towerBuilt) {
          g.towerCd = Math.max(0, g.towerCd - dt);
          if (g.towerCd <= 0) {
            const target = g.units.find(
              (u) => u.team === 'horde' && Math.hypot(u.x - TOWER_POS.x, u.y - TOWER_POS.y) < 220,
            );
            if (target) {
              g.towerCd = 0.9;
              const ang = Math.atan2(target.y - TOWER_POS.y, target.x - TOWER_POS.x);
              g.projectiles.push({
                x: TOWER_POS.x,
                y: TOWER_POS.y - 24,
                tx: target.x,
                ty: target.y,
                vx: Math.cos(ang) * 280,
                vy: Math.sin(ang) * 280,
                color: '#38bdf8',
                dmg: 22,
                team: 'alliance',
                life: 1.0,
              });
            }
          }
        }

        // Spawn Orc waves
        g.waveTimer -= dt;
        if (g.waveTimer <= 0) {
          const count = Math.min(7, 1 + Math.floor(g.wave * 0.7));
          for (let i = 0; i < count; i++) {
            const isBoss = g.wave % 3 === 0 && i === 0;
            g.units.push({
              id: g.seq++,
              kind: isBoss ? 'warlord' : 'grunt',
              team: 'horde',
              x: ORC_BASE_POS.x - 45,
              y: 170 + Math.random() * 140,
              hp: isBoss ? 380 + g.wave * 20 : 120 + g.wave * 10,
              maxHp: isBoss ? 380 + g.wave * 20 : 120 + g.wave * 10,
              atk: isBoss ? 28 : 14,
              range: 30,
              speed: isBoss ? 42 : 48,
              cooldown: 0,
            });
          }
          g.wave += 1;
          g.waveTimer = Math.max(8, 16 - g.wave * 0.5);
        }

        // Update Units
        for (const u of g.units) {
          if (u.hp <= 0) continue;
          if (u.cooldown > 0) u.cooldown = Math.max(0, u.cooldown - dt);

          // Peasant Economy AI
          if (u.kind === 'peasant') {
            const resPos = u.role === 'lumber' ? FOREST_POS : MINE_POS;
            if (!u.carryType) {
              const d = Math.hypot(resPos.x - u.x, resPos.y - u.y);
              if (d > 24) {
                const ang = Math.atan2(resPos.y - u.y, resPos.x - u.x);
                u.x += Math.cos(ang) * u.speed * dt;
                u.y += Math.sin(ang) * u.speed * dt;
              } else {
                u.gatherTimer = (u.gatherTimer ?? 0) + dt;
                if (u.gatherTimer >= 1.6) {
                  u.gatherTimer = 0;
                  u.carryType = u.role === 'lumber' ? 'lumber' : 'gold';
                }
              }
            } else {
              const d = Math.hypot(TOWN_POS.x - u.x, TOWN_POS.y - u.y);
              if (d > 34) {
                const ang = Math.atan2(TOWN_POS.y - u.y, TOWN_POS.x - u.x);
                u.x += Math.cos(ang) * u.speed * dt;
                u.y += Math.sin(ang) * u.speed * dt;
              } else {
                if (u.carryType === 'gold') {
                  g.gold += 18;
                  g.score += 15;
                  g.popups.push({ x: TOWN_POS.x, y: TOWN_POS.y - 36, text: '+18 Or', color: '#facc15', life: 0.8 });
                } else {
                  g.lumber += 14;
                  g.score += 15;
                  g.popups.push({ x: TOWN_POS.x, y: TOWN_POS.y - 36, text: '+14 Bois', color: '#4ade80', life: 0.8 });
                }
                u.carryType = null;
              }
            }
            continue;
          }

          // Combat AI
          const enemyTeam = u.team === 'alliance' ? 'horde' : 'alliance';
          let target: Unit | null = null;
          let minD = 9999;
          for (const other of g.units) {
            if (other.team !== enemyTeam || other.hp <= 0) continue;
            const d = Math.hypot(other.x - u.x, other.y - u.y);
            if (d < minD) {
              minD = d;
              target = other;
            }
          }

          if (target && minD <= u.range) {
            if (u.cooldown <= 0) {
              u.cooldown = u.kind === 'archer' ? 0.9 : 0.85;
              if (u.kind === 'archer') {
                const ang = Math.atan2(target.y - u.y, target.x - u.x);
                g.projectiles.push({
                  x: u.x,
                  y: u.y - 12,
                  tx: target.x,
                  ty: target.y,
                  vx: Math.cos(ang) * 260,
                  vy: Math.sin(ang) * 260,
                  color: '#4ade80',
                  dmg: u.atk,
                  team: u.team,
                  life: 0.8,
                });
              } else {
                target.hp -= u.atk;
                if (target.hp <= 0 && target.team === 'horde') {
                  g.kills += 1;
                  const bounty = target.kind === 'warlord' ? 75 : 25;
                  g.gold += bounty;
                  g.score += bounty * 3;
                  g.popups.push({ x: target.x, y: target.y - 18, text: `+${bounty} Or`, color: '#facc15', life: 0.85 });
                  sound.alienExplosion(target.kind === 'warlord');
                }
              }
            }
          } else if (target && minD < 210) {
            const ang = Math.atan2(target.y - u.y, target.x - u.x);
            u.x += Math.cos(ang) * u.speed * dt;
            u.y += Math.sin(ang) * u.speed * dt;
          } else if (u.team === 'alliance') {
            if (stanceRef.current === 'attack') {
              const dBase = Math.hypot(ORC_BASE_POS.x - u.x, ORC_BASE_POS.y - u.y);
              if (dBase <= u.range + 38) {
                if (u.cooldown <= 0) {
                  u.cooldown = 0.9;
                  g.orcBaseHp -= u.atk;
                  g.score += u.atk * 2;
                  if (g.orcBaseHp <= 0 && !isSurvivalRef.current) {
                    finishGame(true);
                  }
                }
              } else {
                const ang = Math.atan2(ORC_BASE_POS.y - u.y, ORC_BASE_POS.x - u.x);
                u.x += Math.cos(ang) * u.speed * dt;
                u.y += Math.sin(ang) * u.speed * dt;
              }
            } else if (g.rallyPoint) {
              const d = Math.hypot(g.rallyPoint.x - u.x, g.rallyPoint.y - u.y);
              if (d > 32) {
                const ang = Math.atan2(g.rallyPoint.y - u.y, g.rallyPoint.x - u.x);
                u.x += Math.cos(ang) * u.speed * dt;
                u.y += Math.sin(ang) * u.speed * dt;
              }
            }
          } else {
            // Horde marches toward Town Hall
            const dTown = Math.hypot(TOWN_POS.x - u.x, TOWN_POS.y - u.y);
            if (dTown <= u.range + 38) {
              if (u.cooldown <= 0) {
                u.cooldown = 0.95;
                g.townHallHp -= u.atk;
                if (g.townHallHp <= 0) {
                  finishGame(false);
                }
              }
            } else {
              const ang = Math.atan2(TOWN_POS.y - u.y, TOWN_POS.x - u.x);
              u.x += Math.cos(ang) * u.speed * dt;
              u.y += Math.sin(ang) * u.speed * dt;
            }
          }
        }

        g.units = g.units.filter((u) => u.hp > 0);

        // Projectiles
        const nextProj: Projectile[] = [];
        for (const pr of g.projectiles) {
          pr.life -= dt;
          pr.x += pr.vx * dt;
          pr.y += pr.vy * dt;
          if (pr.life <= 0) continue;
          let hit = false;
          for (const u of g.units) {
            if (u.team !== pr.team && u.hp > 0 && Math.hypot(u.x - pr.x, u.y - pr.y) < 18) {
              u.hp -= pr.dmg;
              hit = true;
              if (u.hp <= 0 && u.team === 'horde') {
                g.kills += 1;
                const bounty = u.kind === 'warlord' ? 75 : 25;
                g.gold += bounty;
                g.score += bounty * 3;
                g.popups.push({ x: u.x, y: u.y - 18, text: `+${bounty} Or`, color: '#facc15', life: 0.85 });
              }
              break;
            }
          }
          if (!hit) nextProj.push(pr);
        }
        g.projectiles = nextProj;

        hudTick += dt;
        if (hudTick >= 0.25) {
          hudTick = 0;
          syncHud();
        }
      }

      g.popups = g.popups.filter((p) => {
        p.y -= 24 * dt;
        p.life -= dt;
        return p.life > 0;
      });

      // === RENDER WARCRAFT BATTLEFIELD ===
      const bgGrad = ctx.createLinearGradient(0, 0, W, H);
      bgGrad.addColorStop(0, '#365314');
      bgGrad.addColorStop(0.5, '#4d7c0f');
      bgGrad.addColorStop(1, '#3f6212');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Dirt warpath between Alliance and Horde
      ctx.fillStyle = 'rgba(120, 53, 15, 0.35)';
      ctx.fillRect(90, 195, 630, 88);

      const drawWar = (key: WarSprite, x: number, y: number, w: number, h: number, flipX = false) => {
        const img = warImages[key];
        if (!img || !img.complete || img.naturalWidth === 0) return;
        ctx.save();
        ctx.translate(x, y);
        if (flipX) ctx.scale(-1, 1);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        ctx.restore();
      };

      // Structures
      drawWar('goldmine', MINE_POS.x, MINE_POS.y, 98, 86);
      drawWar('forest', FOREST_POS.x, FOREST_POS.y, 108, 104);
      drawWar('barracks', BARRACKS_POS.x, BARRACKS_POS.y, 100, 88);
      if (g.towerBuilt) drawWar('tower', TOWER_POS.x, TOWER_POS.y, 72, 106);

      // Town Hall + HP Bar
      drawWar('townhall', TOWN_POS.x, TOWN_POS.y, 118, 116);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(TOWN_POS.x - 42, TOWN_POS.y - 64, 84, 7);
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(TOWN_POS.x - 42, TOWN_POS.y - 64, 84 * Math.max(0, g.townHallHp / g.townHallMax), 7);

      // Orc Stronghold + HP Bar
      drawWar('orc_base', ORC_BASE_POS.x, ORC_BASE_POS.y, 128, 114);
      if (!isSurvivalRef.current) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(ORC_BASE_POS.x - 44, ORC_BASE_POS.y - 64, 88, 7);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(ORC_BASE_POS.x - 44, ORC_BASE_POS.y - 64, 88 * Math.max(0, g.orcBaseHp / g.orcBaseMax), 7);
      }

      // Units (sorted by Y for clean isometric depth)
      const sortedUnits = [...g.units].sort((a, b) => a.y - b.y);
      for (const u of sortedUnits) {
        ctx.fillStyle = u.team === 'alliance' ? 'rgba(56, 189, 248, 0.35)' : 'rgba(239, 68, 68, 0.35)';
        ctx.beginPath();
        ctx.ellipse(u.x, u.y + 18, 16, 6, 0, 0, Math.PI * 2);
        ctx.fill();

        const sz = u.kind === 'paladin' || u.kind === 'warlord' ? 58 : u.kind === 'peasant' ? 42 : 48;
        drawWar(u.kind, u.x, u.y, sz, sz, u.team === 'horde');

        // HP bar
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(u.x - 14, u.y - sz * 0.55, 28, 4);
        ctx.fillStyle = u.team === 'alliance' ? '#22c55e' : '#ef4444';
        ctx.fillRect(u.x - 14, u.y - sz * 0.55, 28 * Math.max(0, u.hp / u.maxHp), 4);
      }

      // Projectiles
      for (const pr of g.projectiles) {
        ctx.fillStyle = pr.color;
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Popups
      ctx.font = 'bold 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      for (const p of g.popups) {
        ctx.globalAlpha = Math.min(1, p.life * 1.3);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
      }
      ctx.globalAlpha = 1;

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [finishGame, syncHud]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== 'playing') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const y = ((e.clientY - rect.top) / rect.height) * H;
    gameRef.current.rallyPoint = { x, y };
    setStance('defend');
    gameRef.current.popups.push({ x, y, text: '⚔️', color: '#38bdf8', life: 0.6 });
  };

  return (
    <section className="arena-section">
      {/* Mode bar */}
      <div className="mode-bar">
        {warModes.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`mode-pill ${activeMode === m.id ? 'active' : ''}`}
            disabled={phase === 'playing'}
            onClick={() => onModeChange(m.id)}
          >
            <span className="mode-pill-title">{m.label}</span>
            <span className="mode-pill-badge">{m.shortLabel}</span>
          </button>
        ))}

        <button
          type="button"
          className="mode-pill"
          style={{ marginLeft: 'auto' }}
          onClick={toggleLandscapeFullscreen}
        >
          <Maximize2 size={14} />
          <span className="mode-pill-title">Plein écran horizontal</span>
        </button>
      </div>

      {/* Live HUD */}
      <div className="hud-bar">
        <div className="hud-item">
          <span className="hud-label">Or</span>
          <strong className="hud-val mono text-gold">🪙 {hudGold}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Bois</span>
          <strong className="hud-val mono" style={{ color: '#4ade80' }}>🌲 {hudLumber}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Armée</span>
          <strong className="hud-val mono text-cyan">{hudPop}/22</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Vague</span>
          <strong className="hud-val mono">#{hudWave}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Score</span>
          <strong className="hud-val mono">{hudScore.toLocaleString('fr-FR')}</strong>
        </div>
      </div>

      {/* Fullscreen-capable RTS Container */}
      <div
        ref={stageWrapRef}
        className={`farm-stage-shell ${isFullscreen ? 'farm-fullscreen-active' : ''}`}
      >
        <div className="farm-toolbar">
          <div className="farm-buy-row">
            {(['peasant', 'footman', 'archer', 'paladin'] as const).map((k) => {
              const cfg = UNIT_CFG[k];
              return (
                <button
                  key={k}
                  type="button"
                  className="farm-buy-btn"
                  disabled={phase !== 'playing' || hudGold < cfg.gold || hudLumber < cfg.lumber}
                  onClick={() => trainUnit(k)}
                  title={`${cfg.label} (${cfg.gold} Or, ${cfg.lumber} Bois)`}
                >
                  <img
                    src={`/assets/warcraft/${k}.png`}
                    alt={cfg.label}
                    style={{ width: 22, height: 22, objectFit: 'contain' }}
                  />
                  <small>
                    {cfg.gold}🪙{cfg.lumber > 0 ? ` ${cfg.lumber}🌲` : ''}
                  </small>
                </button>
              );
            })}
            <button
              type="button"
              className="farm-buy-btn"
              disabled={phase !== 'playing' || hasTower || hudGold < 120 || hudLumber < 50}
              onClick={buildTower}
              title="Tour de Garde (120 Or, 50 Bois)"
            >
              <img
                src="/assets/warcraft/tower.png"
                alt="Tour"
                style={{ width: 22, height: 22, objectFit: 'contain' }}
              />
              <small>{hasTower ? 'OK' : '120🪙'}</small>
            </button>
          </div>

          <div className="farm-fs-actions">
            <button
              type="button"
              className={`farm-buy-btn ${stance === 'attack' ? 'active' : ''}`}
              disabled={phase !== 'playing'}
              onClick={() => setStance((s) => (s === 'attack' ? 'defend' : 'attack'))}
            >
              {stance === 'attack' ? <Swords size={14} /> : <Shield size={14} />}
              <small>{stance === 'attack' ? 'Attaque' : 'Défense'}</small>
            </button>
            <button
              type="button"
              className="farm-buy-btn"
              disabled={phase !== 'playing' || healCd > 0}
              onClick={castHolyLight}
            >
              <small>{healCd > 0 ? `✨ ${healCd}s` : '✨ Soin'}</small>
            </button>
            {(phase === 'playing' || phase === 'paused') && (
              <button
                type="button"
                className="farm-buy-btn"
                onClick={() => setPhase((p) => (p === 'playing' ? 'paused' : 'playing'))}
              >
                {phase === 'paused' ? <Play size={14} /> : <Pause size={14} />}
              </button>
            )}
            <button
              type="button"
              className="farm-buy-btn"
              onClick={toggleLandscapeFullscreen}
              title={isFullscreen ? 'Quitter plein écran' : 'Plein écran horizontal'}
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </div>
        </div>

        <div className="farm-canvas-wrap" style={{ borderColor: 'rgba(250, 204, 21, 0.45)' }}>
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            className="farm-canvas"
            onPointerDown={handleCanvasPointerDown}
          />

          {phase === 'idle' && (
            <div className="arena-overlay">
              <div className="overlay-card">
                <div className="overlay-badge">
                  <Sparkles size={14} /> WARCRAFT RTS · STRATÉGIE
                </div>
                <h2>Warcraft : Alliance vs Horde</h2>
                <p>
                  Envoie tes <strong>Paysans</strong> récolter l’Or et le Bois, recrute des{' '}
                  <strong>Fantassins, Archères et Paladins</strong>, et détruis la forteresse Orc !
                </p>
                <div className="overlay-actions">
                  <button type="button" className="btn-primary btn-lg" onClick={startGame}>
                    <Play size={18} /> LANCER LA BATAILLE
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={toggleLandscapeFullscreen}
                  >
                    <Maximize2 size={16} /> Plein écran horizontal
                  </button>
                </div>
              </div>
            </div>
          )}

          {phase === 'paused' && (
            <div className="arena-overlay">
              <div className="overlay-card">
                <h2>PAUSE</h2>
                <div className="overlay-actions">
                  <button type="button" className="btn-primary" onClick={() => setPhase('playing')}>
                    <Play size={16} /> Reprendre
                  </button>
                  <button type="button" className="btn-ghost" onClick={startGame}>
                    <RotateCcw size={16} /> Recommencer
                  </button>
                </div>
              </div>
            </div>
          )}

          {phase === 'ended' && summary && (
            <div className="arena-overlay">
              <div className="overlay-card result-card">
                <div className="overlay-badge">
                  {summary.victory ? (
                    <>
                      <Trophy size={14} /> VICTOIRE POUR L’ALLIANCE !
                    </>
                  ) : (
                    <>
                      <Crosshair size={14} /> DÉFAITE
                    </>
                  )}
                </div>

                <div className="final-score mono">
                  {summary.score.toLocaleString('fr-FR')}
                  <span>pts</span>
                </div>

                <div className="result-stats">
                  <div>
                    <small>Vague</small>
                    <strong className="mono">#{summary.wave}</strong>
                  </div>
                  <div>
                    <small>Orcs vaincus</small>
                    <strong className="mono">{summary.kills}</strong>
                  </div>
                  <div>
                    <small>Record</small>
                    <strong className="mono">{Math.max(highScoreRef.current, summary.score)}</strong>
                  </div>
                </div>

                {isAuthenticated ? (
                  <div className="sync-status">
                    {summary.submitting ? (
                      'Enregistrement du score sur arcade.oussamma.tn…'
                    ) : summary.submitResult ? (
                      <>
                        Score enregistré • Classement actuel :{' '}
                        <strong>#{summary.submitResult.rank}</strong>
                      </>
                    ) : (
                      'Score enregistré.'
                    )}
                  </div>
                ) : (
                  <div className="auth-prompt">
                    <p>Connecte-toi avec oussamma.tn pour sauvegarder ton score.</p>
                    <button type="button" className="btn-ghost" onClick={onLoginClick}>
                      <LogIn size={15} /> Connexion SSO
                    </button>
                  </div>
                )}

                <div className="overlay-actions">
                  <button type="button" className="btn-primary" onClick={startGame}>
                    <RotateCcw size={16} /> Rejouer
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
