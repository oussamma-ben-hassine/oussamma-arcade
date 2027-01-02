import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  LogIn,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
} from 'lucide-react';
import {
  GAME_MODES,
  type FinishedRun,
  type GameMode,
  type SubmitScoreResponse,
} from '../types';
import { sound } from '../lib/audio';

interface SubwayArenaProps {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  highScore: number;
  isAuthenticated: boolean;
  onLoginClick: () => void;
  onRunFinished: (run: FinishedRun) => Promise<SubmitScoreResponse | null>;
}

type Phase = 'idle' | 'playing' | 'paused' | 'ended';
type PowerKind = 'magnet' | 'jetpack' | 'sneakers' | 'x2';

const W = 480;
const H = 600;
const HORIZON_Y = 148;
const GROUND_Y = H - 28;
const PLAYER_Z = 4.2;
const TRAIN_H = 1.45; // world units height

interface Obstacle {
  id: number;
  kind: 'train' | 'ramp_train' | 'low_barrier' | 'high_barrier';
  lane: number; // -1, 0, 1
  z: number; // front z
  length: number;
  speed: number; // relative extra speed toward camera
  color: string;
  accent: string;
}

interface Coin {
  id: number;
  lane: number;
  y: number; // world height above ground
  z: number;
  collected: boolean;
}

interface PowerUpItem {
  id: number;
  kind: PowerKind;
  lane: number;
  y: number;
  z: number;
  collected: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  size: number;
}

function project(lanePos: number, worldY: number, z: number) {
  const depth = Math.max(0.2, z);
  const scale = 1 / (1 + depth * 0.13);
  const sy = HORIZON_Y + (GROUND_Y - HORIZON_Y) * scale - worldY * 115 * scale;
  const laneSpacing = 128 * scale;
  const sx = W / 2 + lanePos * laneSpacing;
  return { sx, sy, scale };
}

export default function SubwayArena({
  mode,
  onModeChange,
  highScore,
  isAuthenticated,
  onLoginClick,
  onRunFinished,
}: SubwayArenaProps) {
  const subwayModes = GAME_MODES.filter((m) => m.game === 'subway');
  const activeMode = mode.startsWith('subway_') ? mode : 'subway_classic';
  const isTurbo = activeMode === 'subway_turbo';

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [hudScore, setHudScore] = useState(0);
  const [hudCoins, setHudCoins] = useState(0);
  const [hudMult, setHudMult] = useState(1);
  const [hudBoards, setHudBoards] = useState(3);
  const [activePowers, setActivePowers] = useState<{
    magnet: number;
    jetpack: number;
    sneakers: number;
    x2: number;
    board: number;
  }>({ magnet: 0, jetpack: 0, sneakers: 0, x2: 0, board: 0 });
  const [summary, setSummary] = useState<{
    score: number;
    coins: number;
    mult: number;
    distance: number;
    submitResult: SubmitScoreResponse | null;
    submitting: boolean;
  } | null>(null);

  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const highScoreRef = useRef<number>(highScore);
  highScoreRef.current = highScore;
  const isTurboRef = useRef<boolean>(isTurbo);
  isTurboRef.current = isTurbo;

  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const gameRef = useRef({
    lane: 0,
    visualLane: 0,
    y: 0,
    vy: 0,
    rollTimer: 0,
    invulnTimer: 0,
    speed: 22,
    distance: 0,
    score: 0,
    coins: 0,
    boards: 3,
    nextBoardCoin: 50,
    baseMult: 1,
    magnetTimer: 0,
    jetpackTimer: 0,
    sneakersTimer: 0,
    x2Timer: 0,
    boardTimer: 0,
    obstacles: [] as Obstacle[],
    coinItems: [] as Coin[],
    powerItems: [] as PowerUpItem[],
    particles: [] as Particle[],
    nextSpawnZ: 28,
    seq: 1,
    trackScroll: 0,
    runAnim: 0,
    guardOffset: 0.9,
    startTimeMs: 0,
    activeMode: activeMode as GameMode,
  });

  const moveLane = useCallback((dir: -1 | 1) => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    const next = Math.max(-1, Math.min(1, g.lane + dir));
    if (next !== g.lane) {
      g.lane = next;
      sound.subwayWhoosh(true);
    }
  }, []);

  const triggerJump = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.jetpackTimer > 0) return;

    // Check floor height under player (ground or train roof)
    let floorY = 0;
    for (const ob of g.obstacles) {
      if ((ob.kind === 'train' || ob.kind === 'ramp_train') && ob.lane === g.lane) {
        if (PLAYER_Z >= ob.z - 0.5 && PLAYER_Z <= ob.z + ob.length + 0.5 && g.y >= TRAIN_H - 0.25) {
          floorY = Math.max(floorY, TRAIN_H);
        }
      }
    }

    if (g.y <= floorY + 0.08) {
      g.rollTimer = 0;
      g.vy = g.sneakersTimer > 0 ? 9.8 : 7.6;
      sound.subwayWhoosh(true);
    }
  }, []);

  const triggerRoll = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.jetpackTimer > 0) return;
    if (g.y > 0.1) {
      g.vy = -14; // fast slam down!
    }
    g.rollTimer = 0.65;
    sound.subwayWhoosh(false);
  }, []);

  const triggerHoverboard = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    const g = gameRef.current;
    if (g.boardTimer > 0 || g.boards <= 0) return;
    g.boards -= 1;
    g.boardTimer = 15;
    setHudBoards(g.boards);
    sound.subwayPowerup();
  }, []);

  const finishGame = useCallback(async () => {
    const g = gameRef.current;
    setPhase('ended');
    phaseRef.current = 'ended';
    const finalScore = Math.floor(g.score);
    const mult = g.baseMult * (g.x2Timer > 0 ? 2 : 1);
    const durationMs = Math.max(1000, Math.round(performance.now() - g.startTimeMs));

    setSummary({
      score: finalScore,
      coins: g.coins,
      mult,
      distance: Math.floor(g.distance),
      submitResult: null,
      submitting: isAuthenticated,
    });

    if (isAuthenticated && finalScore > 0) {
      try {
        const res = await onRunFinished({
          mode: g.activeMode,
          score: finalScore,
          hits: Math.max(1, g.coins + Math.floor(g.distance / 10)),
          misses: 0,
          max_combo: mult,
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
  }, [isAuthenticated, onRunFinished]);

  const startGame = useCallback(() => {
    const g = gameRef.current;
    g.lane = 0;
    g.visualLane = 0;
    g.y = 0;
    g.vy = 0;
    g.rollTimer = 0;
    g.invulnTimer = 0;
    g.speed = isTurboRef.current ? 30 : 22;
    g.distance = 0;
    g.score = 0;
    g.coins = 0;
    g.boards = 3;
    g.nextBoardCoin = 50;
    g.baseMult = isTurboRef.current ? 2 : 1;
    g.magnetTimer = 0;
    g.jetpackTimer = 0;
    g.sneakersTimer = 0;
    g.x2Timer = 0;
    g.boardTimer = 0;
    g.obstacles = [];
    g.coinItems = [];
    g.powerItems = [];
    g.particles = [];
    g.nextSpawnZ = 24;
    g.guardOffset = 1.2;
    g.startTimeMs = performance.now();
    g.activeMode = activeMode;

    setHudScore(0);
    setHudCoins(0);
    setHudMult(g.baseMult);
    setHudBoards(3);
    setActivePowers({ magnet: 0, jetpack: 0, sneakers: 0, x2: 0, board: 0 });
    setSummary(null);
    setPhase('playing');
    phaseRef.current = 'playing';
    sound.subwayPowerup();
  }, [activeMode]);

  // Keyboard controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'playing' && phaseRef.current !== 'paused') return;
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        moveLane(-1);
        e.preventDefault();
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        moveLane(1);
        e.preventDefault();
      } else if (e.code === 'ArrowUp' || e.code === 'KeyW') {
        triggerJump();
        e.preventDefault();
      } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        triggerRoll();
        e.preventDefault();
      } else if (e.code === 'Space' || e.code === 'KeyE') {
        triggerHoverboard();
        e.preventDefault();
      } else if (e.code === 'KeyP') {
        setPhase((p) => (p === 'playing' ? 'paused' : p === 'paused' ? 'playing' : p));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moveLane, triggerJump, triggerRoll, triggerHoverboard]);

  // Main 60fps 3D Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();

    const spawnPattern = (zStart: number) => {
      const g = gameRef.current;
      const lanes = [-1, 0, 1];
      const trainThemes = [
        { color: '#2563eb', accent: '#60a5fa' },
        { color: '#dc2626', accent: '#fbbf24' },
        { color: '#16a34a', accent: '#86efac' },
      ];

      // Pick 1 or 2 lanes to block
      const pattern = Math.random();
      if (pattern < 0.42) {
        // Trains in 1 or 2 lanes, maybe with a ramp!
        const blockedCount = Math.random() < 0.45 ? 2 : 1;
        const shuffled = [...lanes].sort(() => Math.random() - 0.5);
        for (let i = 0; i < blockedCount; i++) {
          const lane = shuffled[i];
          const isRamp = Math.random() < 0.45;
          const theme = trainThemes[Math.floor(Math.random() * trainThemes.length)];
          const len = 14 + Math.random() * 6;
          g.obstacles.push({
            id: g.seq++,
            kind: isRamp ? 'ramp_train' : 'train',
            lane,
            z: zStart,
            length: len,
            speed: isRamp ? 0 : Math.random() < 0.35 ? 6 : 0,
            color: theme.color,
            accent: theme.accent,
          });
          // Roof coins!
          if (isRamp || Math.random() < 0.5) {
            for (let cz = 2; cz < len - 2; cz += 2.5) {
              g.coinItems.push({
                id: g.seq++,
                lane,
                y: TRAIN_H + 0.45,
                z: zStart + cz,
                collected: false,
              });
            }
          }
        }
        // Coin trail in free lane
        const freeLane = shuffled[blockedCount];
        if (freeLane !== undefined) {
          for (let cz = 0; cz < 12; cz += 2.4) {
            g.coinItems.push({
              id: g.seq++,
              lane: freeLane,
              y: 0.45,
              z: zStart + cz,
              collected: false,
            });
          }
        }
        g.nextSpawnZ = zStart + 24;
      } else if (pattern < 0.78) {
        // Low or high barriers across 2 lanes
        const shuffled = [...lanes].sort(() => Math.random() - 0.5);
        for (let i = 0; i < 2; i++) {
          const isHigh = Math.random() < 0.45;
          g.obstacles.push({
            id: g.seq++,
            kind: isHigh ? 'high_barrier' : 'low_barrier',
            lane: shuffled[i],
            z: zStart,
            length: 1.2,
            speed: 0,
            color: isHigh ? '#eab308' : '#ef4444',
            accent: '#ffffff',
          });
        }
        // Arc of coins over barrier
        for (let i = -2; i <= 2; i++) {
          g.coinItems.push({
            id: g.seq++,
            lane: shuffled[0],
            y: 1.15 - Math.abs(i) * 0.18,
            z: zStart + i * 1.4,
            collected: false,
          });
        }
        g.nextSpawnZ = zStart + 18;
      } else {
        // Coin wave + occasional PowerUp!
        const lane = lanes[Math.floor(Math.random() * 3)];
        for (let cz = 0; cz < 10; cz += 2.2) {
          g.coinItems.push({
            id: g.seq++,
            lane,
            y: 0.45,
            z: zStart + cz,
            collected: false,
          });
        }
        if (Math.random() < 0.55) {
          const kinds: PowerKind[] = ['magnet', 'jetpack', 'sneakers', 'x2'];
          const kind = kinds[Math.floor(Math.random() * kinds.length)];
          const pLane = lanes[(lanes.indexOf(lane) + 1) % 3];
          g.powerItems.push({
            id: g.seq++,
            kind,
            lane: pLane,
            y: 0.6,
            z: zStart + 4,
            collected: false,
          });
        }
        g.nextSpawnZ = zStart + 17;
      }
    };

    const spawnSkyCoins = () => {
      const g = gameRef.current;
      for (let z = 14; z <= 68; z += 3.2) {
        const lane = Math.floor(Math.sin(z * 0.25) * 1.4);
        const clampedLane = Math.max(-1, Math.min(1, lane));
        g.coinItems.push({
          id: g.seq++,
          lane: clampedLane,
          y: 2.55,
          z,
          collected: false,
        });
      }
    };

    const step = (now: number) => {
      const dt = Math.min(0.04, (now - lastTime) / 1000);
      lastTime = now;

      const g = gameRef.current;
      const currentPhase = phaseRef.current;

      if (currentPhase === 'playing') {
        // Speed ramp
        const maxSpd = isTurboRef.current ? 46 : 39;
        g.speed = Math.min(maxSpd, g.speed + dt * (isTurboRef.current ? 0.45 : 0.3));
        g.distance += g.speed * dt;
        g.trackScroll = (g.trackScroll + g.speed * dt) % 4;
        g.runAnim += dt * g.speed * 0.45;
        g.baseMult = (isTurboRef.current ? 2 : 1) + Math.floor(g.distance / 280);
        const totalMult = g.baseMult * (g.x2Timer > 0 ? 2 : 1);
        g.score += g.speed * dt * totalMult * 1.4;

        setHudScore(Math.floor(g.score));
        setHudMult(totalMult);

        if (g.rollTimer > 0) g.rollTimer = Math.max(0, g.rollTimer - dt);
        if (g.invulnTimer > 0) g.invulnTimer = Math.max(0, g.invulnTimer - dt);
        if (g.magnetTimer > 0) g.magnetTimer = Math.max(0, g.magnetTimer - dt);
        if (g.jetpackTimer > 0) g.jetpackTimer = Math.max(0, g.jetpackTimer - dt);
        if (g.sneakersTimer > 0) g.sneakersTimer = Math.max(0, g.sneakersTimer - dt);
        if (g.x2Timer > 0) g.x2Timer = Math.max(0, g.x2Timer - dt);
        if (g.boardTimer > 0) g.boardTimer = Math.max(0, g.boardTimer - dt);
        if (g.guardOffset > 0.15) g.guardOffset = Math.max(0.15, g.guardOffset - dt * 0.25);

        setActivePowers({
          magnet: Math.ceil(g.magnetTimer),
          jetpack: Math.ceil(g.jetpackTimer),
          sneakers: Math.ceil(g.sneakersTimer),
          x2: Math.ceil(g.x2Timer),
          board: Math.ceil(g.boardTimer),
        });

        // Smooth lane interpolation
        g.visualLane += (g.lane - g.visualLane) * Math.min(1, dt * 16);

        // Vertical physics / Jetpack
        if (g.jetpackTimer > 0) {
          g.y += (2.5 - g.y) * Math.min(1, dt * 7);
          g.vy = 0;
        } else {
          let floorY = 0;
          for (const ob of g.obstacles) {
            if ((ob.kind === 'train' || ob.kind === 'ramp_train') && ob.lane === g.lane) {
              const inTrainZ = PLAYER_Z >= ob.z - 0.3 && PLAYER_Z <= ob.z + ob.length + 0.3;
              if (inTrainZ) {
                if (ob.kind === 'ramp_train' && PLAYER_Z < ob.z + 2.8) {
                  const rampFrac = Math.max(0, Math.min(1, (PLAYER_Z - ob.z) / 2.8));
                  floorY = Math.max(floorY, rampFrac * TRAIN_H);
                } else if (g.y >= TRAIN_H - 0.35) {
                  floorY = Math.max(floorY, TRAIN_H);
                }
              }
            }
          }
          g.vy -= 21 * dt;
          g.y += g.vy * dt;
          if (g.y <= floorY) {
            g.y = floorY;
            g.vy = 0;
          }
        }

        // Spawn ahead
        g.nextSpawnZ -= g.speed * dt;
        while (g.nextSpawnZ < 82) {
          spawnPattern(Math.max(58, g.nextSpawnZ));
        }

        // Move & check Obstacles
        const nextObs: Obstacle[] = [];
        let crashed = false;
        for (const ob of g.obstacles) {
          ob.z -= (g.speed + ob.speed) * dt;
          if (ob.z + ob.length < -2) continue;

          if (g.jetpackTimer <= 0 && g.invulnTimer <= 0 && ob.lane === g.lane) {
            const zHit = PLAYER_Z >= ob.z - 0.45 && PLAYER_Z <= ob.z + ob.length - 0.2;
            if (zHit) {
              let hit = false;
              if (ob.kind === 'train') {
                if (g.y < TRAIN_H - 0.35) hit = true;
              } else if (ob.kind === 'ramp_train') {
                if (PLAYER_Z > ob.z + 2.8 && g.y < TRAIN_H - 0.35) hit = true;
              } else if (ob.kind === 'low_barrier') {
                if (g.y < 0.68) hit = true;
              } else if (ob.kind === 'high_barrier') {
                if (g.rollTimer <= 0 && g.y < 0.95) hit = true;
              }

              if (hit) {
                if (g.boardTimer > 0) {
                  g.boardTimer = 0;
                  g.invulnTimer = 1.6;
                  sound.subwayCrash(true);
                  // Shockwave clears nearby obstacles!
                  for (let k = 0; k < 24; k++) {
                    g.particles.push({
                      x: W / 2 + g.visualLane * 100,
                      y: GROUND_Y - 60,
                      vx: (Math.random() - 0.5) * 320,
                      vy: (Math.random() - 0.5) * 280,
                      color: k % 2 === 0 ? '#22d3ee' : '#facc15',
                      life: 0.5,
                      size: 5,
                    });
                  }
                  continue; // destroy obstacle
                } else {
                  crashed = true;
                  sound.subwayCrash(false);
                }
              }
            }
          }
          nextObs.push(ob);
        }
        g.obstacles = nextObs;
        if (crashed) {
          finishGame();
        }

        // Move & collect Coins
        const nextCoins: Coin[] = [];
        for (const c of g.coinItems) {
          c.z -= g.speed * dt;
          if (c.z < -2 || c.collected) continue;

          if (g.magnetTimer > 0 && c.z < 18) {
            c.lane += (g.lane - c.lane) * Math.min(1, dt * 12);
            c.y += (g.y + 0.45 - c.y) * Math.min(1, dt * 12);
          }

          if (
            Math.abs(c.z - PLAYER_Z) < 1.25 &&
            Math.abs(c.lane - g.visualLane) < 0.65 &&
            Math.abs(c.y - (g.y + 0.45)) < 0.95
          ) {
            c.collected = true;
            g.coins += 1;
            g.score += 10 * totalMult;
            setHudCoins(g.coins);
            if (g.coins >= g.nextBoardCoin) {
              g.boards += 1;
              g.nextBoardCoin += 50;
              setHudBoards(g.boards);
              sound.extraLife();
            } else {
              sound.subwayCoin();
            }
            continue;
          }
          nextCoins.push(c);
        }
        g.coinItems = nextCoins;

        // Move & collect PowerUps
        const nextPowers: PowerUpItem[] = [];
        for (const p of g.powerItems) {
          p.z -= g.speed * dt;
          if (p.z < -2 || p.collected) continue;
          if (
            Math.abs(p.z - PLAYER_Z) < 1.3 &&
            Math.abs(p.lane - g.visualLane) < 0.65 &&
            Math.abs(p.y - (g.y + 0.5)) < 1.0
          ) {
            p.collected = true;
            if (p.kind === 'magnet') g.magnetTimer = 8;
            else if (p.kind === 'jetpack') {
              g.jetpackTimer = 6;
              spawnSkyCoins();
            } else if (p.kind === 'sneakers') g.sneakersTimer = 8;
            else if (p.kind === 'x2') g.x2Timer = 8;
            sound.subwayPowerup();
            continue;
          }
          nextPowers.push(p);
        }
        g.powerItems = nextPowers;
      }

      // Particles
      g.particles = g.particles.filter((pt) => {
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.life -= dt;
        return pt.life > 0;
      });

      // === RENDER 3D SUBWAY WORLD ===
      // Sky gradient
      const skyGrad = ctx.createLinearGradient(0, 0, 0, HORIZON_Y);
      skyGrad.addColorStop(0, '#0284c7');
      skyGrad.addColorStop(1, '#7dd3fc');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, W, HORIZON_Y);

      // City skyline silhouette
      ctx.fillStyle = '#0369a1';
      const buildings = [24, 54, 38, 72, 44, 62, 30, 68, 48, 36];
      buildings.forEach((bh, i) => {
        ctx.fillRect(i * 48, HORIZON_Y - bh, 44, bh);
      });

      // Ground gravel base
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, HORIZON_Y, W, H - HORIZON_Y);

      // Side walls (Graffiti / Subway brick)
      ctx.fillStyle = '#9a3412';
      ctx.beginPath();
      ctx.moveTo(0, HORIZON_Y - 12);
      ctx.lineTo(W / 2 - 42, HORIZON_Y);
      ctx.lineTo(0, GROUND_Y);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(W, HORIZON_Y - 12);
      ctx.lineTo(W / 2 + 42, HORIZON_Y);
      ctx.lineTo(W, GROUND_Y);
      ctx.closePath();
      ctx.fill();

      // 3 Track beds + Sleepers + Steel Rails
      for (const lane of [-1, 0, 1]) {
        const farL = project(lane - 0.42, 0, 80);
        const farR = project(lane + 0.42, 0, 80);
        const nearL = project(lane - 0.42, 0, 0.2);
        const nearR = project(lane + 0.42, 0, 0.2);

        // Gravel bed
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.moveTo(farL.sx, farL.sy);
        ctx.lineTo(farR.sx, farR.sy);
        ctx.lineTo(nearR.sx, nearR.sy);
        ctx.lineTo(nearL.sx, nearL.sy);
        ctx.closePath();
        ctx.fill();

        // Sleepers
        ctx.fillStyle = '#78350f';
        for (let z = 4 - g.trackScroll; z < 60; z += 4) {
          if (z < 0.3) continue;
          const pL = project(lane - 0.34, 0, z);
          const pR = project(lane + 0.34, 0, z);
          ctx.fillRect(pL.sx, pL.sy - 2 * pL.scale, pR.sx - pL.sx, Math.max(1.5, 4 * pL.scale));
        }

        // Steel rails
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        for (const rOff of [-0.26, 0.26]) {
          const rf = project(lane + rOff, 0, 70);
          const rn = project(lane + rOff, 0, 0.2);
          ctx.beginPath();
          ctx.moveTo(rf.sx, rf.sy);
          ctx.lineTo(rn.sx, rn.sy);
          ctx.stroke();
        }
      }

      // Painter's algorithm: sort drawables far -> near
      type DrawItem =
        | { z: number; type: 'ob'; ob: Obstacle }
        | { z: number; type: 'coin'; coin: Coin }
        | { z: number; type: 'power'; power: PowerUpItem };

      const drawList: DrawItem[] = [];
      for (const ob of g.obstacles) drawList.push({ z: ob.z + ob.length * 0.5, type: 'ob', ob });
      for (const c of g.coinItems) if (!c.collected) drawList.push({ z: c.z, type: 'coin', coin: c });
      for (const p of g.powerItems) if (!p.collected) drawList.push({ z: p.z, type: 'power', power: p });
      drawList.sort((a, b) => b.z - a.z);

      for (const item of drawList) {
        if (item.type === 'ob') {
          const ob = item.ob;
          if (ob.kind === 'train' || ob.kind === 'ramp_train') {
            const front = project(ob.lane, 0, Math.max(0.2, ob.z));
            const back = project(ob.lane, 0, Math.max(0.3, ob.z + ob.length));
            const fw = 92 * front.scale;
            const fh = 155 * front.scale;
            const bw = 92 * back.scale;
            const bh = 155 * back.scale;

            // Roof / top surface
            ctx.fillStyle = '#cbd5e1';
            ctx.beginPath();
            ctx.moveTo(back.sx - bw / 2, back.sy - bh);
            ctx.lineTo(back.sx + bw / 2, back.sy - bh);
            ctx.lineTo(front.sx + fw / 2, front.sy - fh);
            ctx.lineTo(front.sx - fw / 2, front.sy - fh);
            ctx.closePath();
            ctx.fill();

            // Front face
            if (ob.z > 0.2) {
              ctx.fillStyle = ob.color;
              ctx.fillRect(front.sx - fw / 2, front.sy - fh, fw, fh);
              // Windshield
              ctx.fillStyle = '#0f172a';
              ctx.fillRect(front.sx - fw * 0.38, front.sy - fh * 0.85, fw * 0.76, fh * 0.32);
              // Accent stripe & headlights
              ctx.fillStyle = ob.accent;
              ctx.fillRect(front.sx - fw / 2, front.sy - fh * 0.42, fw, fh * 0.12);
              ctx.fillStyle = '#fef08a';
              ctx.fillRect(front.sx - fw * 0.36, front.sy - fh * 0.22, fw * 0.16, fh * 0.1);
              ctx.fillRect(front.sx + fw * 0.2, front.sy - fh * 0.22, fw * 0.16, fh * 0.1);

              // Ramp if ramp_train
              if (ob.kind === 'ramp_train') {
                const rampBase = project(ob.lane, 0, Math.max(0.2, ob.z - 2.4));
                const rw = 84 * rampBase.scale;
                ctx.fillStyle = '#facc15';
                ctx.beginPath();
                ctx.moveTo(rampBase.sx - rw / 2, rampBase.sy);
                ctx.lineTo(rampBase.sx + rw / 2, rampBase.sy);
                ctx.lineTo(front.sx + fw / 2, front.sy - fh);
                ctx.lineTo(front.sx - fw / 2, front.sy - fh);
                ctx.closePath();
                ctx.fill();
              }
            }
          } else if (ob.kind === 'low_barrier') {
            const p = project(ob.lane, 0, Math.max(0.2, ob.z));
            const bw = 96 * p.scale;
            const bh = 48 * p.scale;
            ctx.fillStyle = '#ef4444';
            ctx.fillRect(p.sx - bw / 2, p.sy - bh, bw, bh * 0.55);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(p.sx - bw * 0.35, p.sy - bh, bw * 0.2, bh * 0.55);
            ctx.fillRect(p.sx + bw * 0.15, p.sy - bh, bw * 0.2, bh * 0.55);
            // Legs
            ctx.fillStyle = '#94a3b8';
            ctx.fillRect(p.sx - bw * 0.42, p.sy - bh * 0.45, bw * 0.1, bh * 0.45);
            ctx.fillRect(p.sx + bw * 0.32, p.sy - bh * 0.45, bw * 0.1, bh * 0.45);
          } else if (ob.kind === 'high_barrier') {
            const p = project(ob.lane, 0, Math.max(0.2, ob.z));
            const bw = 100 * p.scale;
            const postH = 118 * p.scale;
            // Side posts
            ctx.fillStyle = '#cbd5e1';
            ctx.fillRect(p.sx - bw * 0.46, p.sy - postH, bw * 0.1, postH);
            ctx.fillRect(p.sx + bw * 0.36, p.sy - postH, bw * 0.1, postH);
            // Overhead sign
            ctx.fillStyle = '#eab308';
            ctx.fillRect(p.sx - bw / 2, p.sy - postH, bw, postH * 0.42);
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(p.sx - bw * 0.35, p.sy - postH * 0.88, bw * 0.7, postH * 0.18);
          }
        } else if (item.type === 'coin') {
          const c = item.coin;
          const p = project(c.lane, c.y, Math.max(0.2, c.z));
          const r = 13 * p.scale;
          const spin = Math.abs(Math.cos(now * 0.008 + c.id));
          ctx.fillStyle = '#facc15';
          ctx.beginPath();
          ctx.ellipse(p.sx, p.sy, Math.max(2, r * spin), r, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.ellipse(p.sx, p.sy, Math.max(1, r * spin * 0.45), r * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (item.type === 'power') {
          const pw = item.power;
          const p = project(pw.lane, pw.y + Math.sin(now * 0.006) * 0.12, Math.max(0.2, pw.z));
          const sz = 24 * p.scale;
          ctx.fillStyle =
            pw.kind === 'magnet'
              ? '#ef4444'
              : pw.kind === 'jetpack'
                ? '#f97316'
                : pw.kind === 'sneakers'
                  ? '#22c55e'
                  : '#3b82f6';
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, sz, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${Math.max(10, Math.round(14 * p.scale))}px sans-serif`;
          ctx.textAlign = 'center';
          const icon =
            pw.kind === 'magnet' ? 'U' : pw.kind === 'jetpack' ? '▲' : pw.kind === 'sneakers' ? '⚡' : '2x';
          ctx.fillText(icon, p.sx, p.sy + 5 * p.scale);
        }
      }

      // === RENDER RUNNER CHARACTER ===
      const rp = project(g.visualLane, g.y, PLAYER_Z);
      const isRolling = g.rollTimer > 0;
      const charW = 36 * rp.scale;
      const charH = (isRolling ? 38 : 76) * rp.scale;

      // Shadow on ground/train
      const shadowP = project(g.visualLane, g.y > TRAIN_H - 0.1 ? TRAIN_H : 0, PLAYER_Z);
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath();
      ctx.ellipse(shadowP.sx, shadowP.sy, 20 * shadowP.scale, 7 * shadowP.scale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Hoverboard under feet
      if (g.boardTimer > 0) {
        ctx.fillStyle = '#22d3ee';
        ctx.beginPath();
        ctx.ellipse(rp.sx, rp.sy - 4 * rp.scale, 28 * rp.scale, 9 * rp.scale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Jetpack flames
      if (g.jetpackTimer > 0) {
        ctx.fillStyle = Math.floor(now / 60) % 2 === 0 ? '#f97316' : '#facc15';
        ctx.fillRect(rp.sx - 12 * rp.scale, rp.sy - 4 * rp.scale, 8 * rp.scale, 20 * rp.scale);
        ctx.fillRect(rp.sx + 4 * rp.scale, rp.sy - 4 * rp.scale, 8 * rp.scale, 20 * rp.scale);
      }

      // Character body (Jake-style Street Surfer)
      if (g.invulnTimer <= 0 || Math.floor(g.invulnTimer * 14) % 2 === 0) {
        const legSwing = g.y > 0.1 || isRolling ? 0 : Math.sin(g.runAnim) * 7 * rp.scale;
        // Sneakers
        ctx.fillStyle = g.sneakersTimer > 0 ? '#4ade80' : '#ef4444';
        ctx.fillRect(rp.sx - charW * 0.35, rp.sy - 10 * rp.scale + legSwing, charW * 0.3, 10 * rp.scale);
        ctx.fillRect(rp.sx + charW * 0.05, rp.sy - 10 * rp.scale - legSwing, charW * 0.3, 10 * rp.scale);
        // Jeans
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(rp.sx - charW * 0.32, rp.sy - charH * 0.45, charW * 0.64, charH * 0.35);
        // Hoodie
        ctx.fillStyle = '#0ea5e9';
        ctx.fillRect(rp.sx - charW * 0.42, rp.sy - charH * 0.78, charW * 0.84, charH * 0.36);
        // Head + Red Cap
        ctx.fillStyle = '#fed7aa';
        ctx.fillRect(rp.sx - charW * 0.28, rp.sy - charH, charW * 0.56, charH * 0.24);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(rp.sx - charW * 0.32, rp.sy - charH, charW * 0.64, charH * 0.11);
      }

      // Magnet aura
      if (g.magnetTimer > 0) {
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(rp.sx, rp.sy - charH * 0.5, 42 * rp.scale, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Particles
      for (const pt of g.particles) {
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x, pt.y, pt.size, pt.size);
      }

      // Top Arcade HUD inside canvas
      ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
      ctx.fillRect(0, 0, W, 42);
      ctx.font = 'bold 14px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(Math.floor(g.score).toString().padStart(7, '0'), 14, 26);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#22d3ee';
      ctx.fillText(`x${g.baseMult * (g.x2Timer > 0 ? 2 : 1)}`, W / 2 - 40, 26);
      ctx.fillStyle = '#4ade80';
      ctx.fillText(`🛹 ${g.boards}`, W / 2 + 45, 26);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#facc15';
      ctx.fillText(`🪙 ${g.coins}`, W - 14, 26);

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [finishGame]);

  // Touch Swipe handlers on Canvas
  const handleTouchStart = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase !== 'playing') return;
    const now = performance.now();
    if (now - lastTapRef.current < 260) {
      triggerHoverboard();
    }
    lastTapRef.current = now;
    touchStartRef.current = { x: e.clientX, y: e.clientY, time: now };
  };

  const handleTouchMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase !== 'playing' || !touchStartRef.current) return;
    const dx = e.clientX - touchStartRef.current.x;
    const dy = e.clientY - touchStartRef.current.y;
    if (Math.abs(dx) > 26 || Math.abs(dy) > 26) {
      if (Math.abs(dx) > Math.abs(dy)) {
        moveLane(dx > 0 ? 1 : -1);
      } else {
        if (dy < 0) triggerJump();
        else triggerRoll();
      }
      touchStartRef.current = null;
    }
  };

  return (
    <section className="arena-section">
      {/* Mode bar */}
      <div className="mode-bar">
        {subwayModes.map((m) => (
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
      </div>

      {/* Live HUD */}
      <div className="hud-bar">
        <div className="hud-item">
          <span className="hud-label">Score</span>
          <strong className="hud-val mono">{hudScore.toLocaleString('fr-FR')}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Pièces</span>
          <strong className="hud-val mono text-gold">{hudCoins}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Multi</span>
          <strong className="hud-val mono text-cyan">x{hudMult}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Boards</span>
          <strong className="hud-val mono">🛹 {hudBoards}</strong>
        </div>
        {(phase === 'playing' || phase === 'paused') && (
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setPhase((p) => (p === 'playing' ? 'paused' : 'playing'))}
          >
            {phase === 'paused' ? <Play size={14} /> : <Pause size={14} />}
            {phase === 'paused' ? 'Reprendre' : 'Pause'}
          </button>
        )}
      </div>

      {/* Active Power-Up Badges */}
      {phase === 'playing' &&
        (activePowers.magnet > 0 ||
          activePowers.jetpack > 0 ||
          activePowers.sneakers > 0 ||
          activePowers.x2 > 0 ||
          activePowers.board > 0) && (
          <div className="subway-powers">
            {activePowers.board > 0 && <span className="power-pill cyan">🛹 {activePowers.board}s</span>}
            {activePowers.jetpack > 0 && <span className="power-pill orange">🚀 {activePowers.jetpack}s</span>}
            {activePowers.magnet > 0 && <span className="power-pill red">🧲 {activePowers.magnet}s</span>}
            {activePowers.sneakers > 0 && <span className="power-pill green">👟 {activePowers.sneakers}s</span>}
            {activePowers.x2 > 0 && <span className="power-pill blue">2x {activePowers.x2}s</span>}
          </div>
        )}

      {/* 3D Stage */}
      <div className="galaxia-stage-wrap">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          className="galaxia-canvas"
          onPointerDown={handleTouchStart}
          onPointerMove={handleTouchMove}
          onPointerUp={() => {
            touchStartRef.current = null;
          }}
        />

        {phase === 'idle' && (
          <div className="arena-overlay">
            <div className="overlay-card">
              <div className="overlay-badge">
                <Sparkles size={14} /> 3 VOIES 3D · ENDLESS RUNNER
              </div>
              <h2>Subway Surfers</h2>
              <p>
                Esquive les <strong>trains</strong>, saute sur les rampes, glisse sous les
                barrières et attrape <strong>Aimant, Jetpack, Super Baskets</strong> et{' '}
                <strong>Hoverboards</strong> !
              </p>
              <button type="button" className="btn-primary btn-lg" onClick={startGame}>
                <Play size={18} /> TAP TO RUN
              </button>
              <p className="galaxia-keys-hint">
                Swipe / Clavier : <code>←</code> <code>→</code> voie • <code>↑</code> saut •{' '}
                <code>↓</code> roulade • <code>Espace</code> / double-tap Hoverboard
              </p>
            </div>
          </div>
        )}

        {phase === 'paused' && (
          <div className="arena-overlay">
            <div className="overlay-card">
              <h2>PAUSE</h2>
              <p>Appuie sur P ou clique ci-dessous pour reprendre la course.</p>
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
                {summary.submitResult?.is_new_champion ? (
                  <>
                    <Trophy size={14} /> NOUVEAU RECORD GLOBAL !
                  </>
                ) : summary.submitResult?.is_personal_best ? (
                  <>
                    <Sparkles size={14} /> RECORD PERSONNEL !
                  </>
                ) : (
                  <>
                    <Crosshair size={14} /> BUSTED !
                  </>
                )}
              </div>

              <div className="final-score mono">
                {summary.score.toLocaleString('fr-FR')}
                <span>pts</span>
              </div>

              <div className="result-stats">
                <div>
                  <small>Distance</small>
                  <strong className="mono">{summary.distance}m</strong>
                </div>
                <div>
                  <small>Pièces</small>
                  <strong className="mono">🪙 {summary.coins}</strong>
                </div>
                <div>
                  <small>Multi</small>
                  <strong className="mono">x{summary.mult}</strong>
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
                  <p>Connecte-toi avec oussamma.tn pour sauvegarder ton score au classement.</p>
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

      {/* Quick On-Screen Controls */}
      <div className="galaxia-pad">
        <div className="galaxia-pad-move">
          <button type="button" className="arcade-btn" onPointerDown={() => moveLane(-1)}>
            ◀
          </button>
          <button type="button" className="arcade-btn" onPointerDown={triggerRoll}>
            ▼
          </button>
          <button type="button" className="arcade-btn" onPointerDown={triggerJump}>
            ▲
          </button>
          <button type="button" className="arcade-btn" onPointerDown={() => moveLane(1)}>
            ▶
          </button>
        </div>
        <button type="button" className="arcade-btn fire" onPointerDown={triggerHoverboard}>
          🛹 {hudBoards}
        </button>
      </div>
    </section>
  );
}
