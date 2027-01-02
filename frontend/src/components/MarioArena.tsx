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

interface MarioArenaProps {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  highScore: number;
  isAuthenticated: boolean;
  onLoginClick: () => void;
  onRunFinished: (run: FinishedRun) => Promise<SubmitScoreResponse | null>;
}

type Phase = 'idle' | 'playing' | 'paused' | 'ended';

const W = 640;
const H = 384;
const TILE = 32;
const ROWS = 12;

interface LevelDef {
  name: string;
  sky: string;
  groundColor: string;
  groundTop: string;
  brickColor: string;
  isNight: boolean;
  map: string[];
}

// 12 rows per level.
// # = ground, B = brick, ? = coin block, M = mushroom block,
// T/t = pipe top, P/p = pipe body, C = coin, G = goomba, K = koopa, F = flagpole
const LEVELS: LevelDef[] = [
  {
    name: '1-1',
    sky: '#5c94fc',
    groundColor: '#c84c0c',
    groundTop: '#e09050',
    brickColor: '#b84818',
    isNight: false,
    map: [
      '........................................................................................',
      '........................................................................................',
      '........................BBBB................................................F...........',
      '.............................................?M?............................F...........',
      '...........M.......B?B?B..............C.C..............BB?B.................F...........',
      '.....................................BBBBB....................B.............F...........',
      '.....?....................Tt..................................BB.....Tt.....F...........',
      '..........................Pp....G..........G....K.......G.....BBB....Pp.....F...........',
      '................Tt........Pp..................BBBB............BBBB...Pp.....F...........',
      '..G......G......Pp...G....Pp....G.....K..............G...K....BBBBB..Pp.....F...........',
      '################Pp########Pp#########...########..#######################..#############',
      '################Pp########Pp#########...########..#######################..#############',
    ],
  },
  {
    name: '1-2',
    sky: '#0f172a',
    groundColor: '#1d4ed8',
    groundTop: '#60a5fa',
    brickColor: '#334155',
    isNight: true,
    map: [
      '........................................................................................',
      '........................................................................................',
      '........BBBBBBBB......................C.C.C.................................F...........',
      '.....................................BBBBBBB.........M?B....................F...........',
      '.............M?B............C.C.............................................F...........',
      '...........................BBBBB................BB?B.........C.C............F...........',
      '....?................Tt.............K.......................BBBBB....Tt.....F...........',
      '.....................Pp....G.............G.....G.....K...............Pp.....F...........',
      '...........Tt........Pp...........BBBB...............................Pp.....F...........',
      '..G...K....Pp...G....Pp....G.............K....G...........G...K......Pp.....F...........',
      '###########Pp########Pp########..#################..#####################..#############',
      '###########Pp########Pp########..#################..#####################..#############',
    ],
  },
  {
    name: '1-3',
    sky: '#312e81',
    groundColor: '#7c2d12',
    groundTop: '#fb923c',
    brickColor: '#9a3412',
    isNight: true,
    map: [
      '........................................................................................',
      '........................................................................................',
      '..................................C.C.C.....................................F...........',
      '.............?M?.................BBBBBBB.............?M?....................F...........',
      '.....C.C..............BB?B......................................C.C.........F...........',
      '....BBBB......................................BBBB.............BBBBB........F...........',
      '.............G..............Tt..........K..............G.............Tt.....F...........',
      '..G..............K..........Pp....G...........G.............K........Pp.....F...........',
      '........BBB.................Pp..........BBB.........BBBB.............Pp.....F...........',
      '...............G......K.....Pp.......................G.......K.......Pp.....F...........',
      '#####..###########..########Pp..#############..#############..###########..#############',
      '#####..###########..########Pp..#############..#############..###########..#############',
    ],
  },
];

interface Enemy {
  id: number;
  kind: 'goomba' | 'koopa';
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  state: 'walk' | 'squashed' | 'shell_idle' | 'shell_slide';
  timer: number;
  alive: boolean;
}

interface Mushroom {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alive: boolean;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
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

function isSolidTile(ch: string): boolean {
  return ch === '#' || ch === 'B' || ch === '?' || ch === 'M' || ch === 'U' || ch === 'T' || ch === 't' || ch === 'P' || ch === 'p';
}

export default function MarioArena({
  mode,
  onModeChange,
  highScore,
  isAuthenticated,
  onLoginClick,
  onRunFinished,
}: MarioArenaProps) {
  const marioModes = GAME_MODES.filter((m) => m.game === 'mario');
  const activeMode = mode.startsWith('mario_') ? mode : 'mario_classic';
  const isSpeedrun = activeMode === 'mario_speedrun';

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [hudScore, setHudScore] = useState(0);
  const [hudCoins, setHudCoins] = useState(0);
  const [hudWorld, setHudWorld] = useState('1-1');
  const [hudLives, setHudLives] = useState(3);
  const [hudTime, setHudTime] = useState(240);
  const [summary, setSummary] = useState<{
    score: number;
    coins: number;
    world: string;
    hits: number;
    submitResult: SubmitScoreResponse | null;
    submitting: boolean;
  } | null>(null);

  const keysRef = useRef<{ left: boolean; right: boolean; jump: boolean; sprint: boolean }>({
    left: false,
    right: false,
    jump: false,
    sprint: false,
  });
  const jumpPressedThisFrameRef = useRef(false);

  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const highScoreRef = useRef<number>(highScore);
  highScoreRef.current = highScore;
  const isSpeedrunRef = useRef<boolean>(isSpeedrun);
  isSpeedrunRef.current = isSpeedrun;

  const gameRef = useRef({
    levelIdx: 0,
    loopCount: 0,
    grid: [] as string[][],
    cols: 88,
    enemies: [] as Enemy[],
    mushrooms: [] as Mushroom[],
    popups: [] as Popup[],
    particles: [] as Particle[],
    player: {
      x: 64,
      y: 256,
      vx: 0,
      vy: 0,
      w: 22,
      h: 28,
      big: false,
      facing: 1,
      onGround: false,
      coyoteTimer: 0,
      jumpBuffer: 0,
      invulnTimer: 0,
      stompCombo: 0,
      animFrame: 0,
      dead: false,
      deadTimer: 0,
      flagClear: false,
      flagTimer: 0,
    },
    camX: 0,
    score: 0,
    coins: 0,
    lives: 3,
    hits: 0,
    timeLeft: 240,
    startTimeMs: 0,
    activeMode: activeMode as GameMode,
  });

  const loadLevel = useCallback((idx: number) => {
    const g = gameRef.current;
    const def = LEVELS[idx % LEVELS.length];
    g.levelIdx = idx;
    g.cols = def.map[0].length;
    g.grid = def.map.map((row) => row.split(''));
    g.enemies = [];
    g.mushrooms = [];
    g.popups = [];
    g.particles = [];
    let eid = 1;
    const speedBoost = 1 + Math.min(g.loopCount, 3) * 0.15;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < g.cols; c++) {
        const ch = g.grid[r][c];
        if (ch === 'G') {
          g.grid[r][c] = '.';
          g.enemies.push({
            id: eid++,
            kind: 'goomba',
            x: c * TILE + 4,
            y: r * TILE + 4,
            vx: -58 * speedBoost,
            vy: 0,
            w: 24,
            h: 24,
            state: 'walk',
            timer: 0,
            alive: true,
          });
        } else if (ch === 'K') {
          g.grid[r][c] = '.';
          g.enemies.push({
            id: eid++,
            kind: 'koopa',
            x: c * TILE + 4,
            y: r * TILE,
            vx: -64 * speedBoost,
            vy: 0,
            w: 24,
            h: 30,
            state: 'walk',
            timer: 0,
            alive: true,
          });
        }
      }
    }

    g.player.x = 64;
    g.player.y = 8 * TILE;
    g.player.vx = 0;
    g.player.vy = 0;
    g.player.onGround = false;
    g.player.dead = false;
    g.player.flagClear = false;
    g.player.flagTimer = 0;
    g.player.stompCombo = 0;
    g.player.h = g.player.big ? 42 : 28;
    g.camX = 0;
    g.timeLeft = isSpeedrunRef.current ? 150 : 240;

    const worldLabel = `${g.loopCount + 1}-${(idx % LEVELS.length) + 1}`;
    setHudWorld(worldLabel);
    setHudTime(Math.ceil(g.timeLeft));
  }, []);

  const finishGame = useCallback(async () => {
    const g = gameRef.current;
    setPhase('ended');
    phaseRef.current = 'ended';
    const worldLabel = `${g.loopCount + 1}-${(g.levelIdx % LEVELS.length) + 1}`;
    const durationMs = Math.max(1000, Math.round(performance.now() - g.startTimeMs));

    setSummary({
      score: g.score,
      coins: g.coins,
      world: worldLabel,
      hits: g.hits,
      submitResult: null,
      submitting: isAuthenticated,
    });

    if (isAuthenticated && g.score > 0) {
      try {
        const res = await onRunFinished({
          mode: g.activeMode,
          score: g.score,
          hits: Math.max(1, g.hits),
          misses: 0,
          max_combo: g.coins,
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
    g.score = 0;
    g.coins = 0;
    g.lives = 3;
    g.hits = 0;
    g.loopCount = 0;
    g.player.big = false;
    g.player.invulnTimer = 0;
    g.startTimeMs = performance.now();
    g.activeMode = activeMode;
    loadLevel(0);

    setHudScore(0);
    setHudCoins(0);
    setHudLives(3);
    setSummary(null);
    setPhase('playing');
    phaseRef.current = 'playing';
    sound.marioJump(false);
  }, [activeMode, loadLevel]);

  // Keyboard controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'playing' && phaseRef.current !== 'paused') return;
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        keysRef.current.left = true;
        e.preventDefault();
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        keysRef.current.right = true;
        e.preventDefault();
      } else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'KeyZ') {
        if (!keysRef.current.jump) jumpPressedThisFrameRef.current = true;
        keysRef.current.jump = true;
        e.preventDefault();
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        keysRef.current.sprint = true;
      } else if (e.code === 'KeyP') {
        setPhase((p) => (p === 'playing' ? 'paused' : p === 'paused' ? 'playing' : p));
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') keysRef.current.left = false;
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') keysRef.current.right = false;
      else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'KeyZ') {
        keysRef.current.jump = false;
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        keysRef.current.sprint = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Main 60fps loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();

    const addScore = (pts: number, x?: number, y?: number, color = '#facc15') => {
      const g = gameRef.current;
      g.score += pts;
      setHudScore(g.score);
      if (x !== undefined && y !== undefined) {
        g.popups.push({ x, y, text: `+${pts}`, color, life: 0.85 });
      }
    };

    const killPlayer = () => {
      const g = gameRef.current;
      const p = g.player;
      if (p.dead || p.invulnTimer > 0 || p.flagClear) return;
      if (p.big) {
        p.big = false;
        p.h = 28;
        p.y += 14;
        p.invulnTimer = 1.8;
        sound.marioBump();
        return;
      }
      p.dead = true;
      p.deadTimer = 1.3;
      p.vx = 0;
      p.vy = -340;
      g.lives -= 1;
      setHudLives(Math.max(0, g.lives));
      sound.marioDie();
    };

    const collideTileBox = (x: number, y: number, w: number, h: number) => {
      const g = gameRef.current;
      const left = Math.floor(x / TILE);
      const right = Math.floor((x + w - 0.01) / TILE);
      const top = Math.floor(y / TILE);
      const bottom = Math.floor((y + h - 0.01) / TILE);
      const hits: { r: number; c: number; ch: string }[] = [];
      for (let r = top; r <= bottom; r++) {
        if (r < 0 || r >= ROWS) continue;
        for (let c = left; c <= right; c++) {
          if (c < 0 || c >= g.cols) continue;
          const ch = g.grid[r][c];
          if (isSolidTile(ch)) hits.push({ r, c, ch });
        }
      }
      return hits;
    };

    const step = (now: number) => {
      const dt = Math.min(0.033, (now - lastTime) / 1000);
      lastTime = now;

      const g = gameRef.current;
      const p = g.player;
      const currentPhase = phaseRef.current;
      const def = LEVELS[g.levelIdx % LEVELS.length];

      if (currentPhase === 'playing') {
        const mult = isSpeedrunRef.current ? 1.25 : 1;

        if (p.flagClear) {
          p.flagTimer -= dt;
          p.y = Math.min(10 * TILE - p.h, p.y + 180 * dt);
          if (p.flagTimer <= 0) {
            const nextIdx = g.levelIdx + 1;
            if (nextIdx >= LEVELS.length) {
              g.loopCount += 1;
              loadLevel(0);
            } else {
              loadLevel(nextIdx);
            }
          }
        } else if (p.dead) {
          p.deadTimer -= dt;
          p.vy += 980 * dt;
          p.y += p.vy * dt;
          if (p.deadTimer <= 0) {
            if (g.lives <= 0) {
              finishGame();
            } else {
              loadLevel(g.levelIdx);
            }
          }
        } else {
          // Timer
          g.timeLeft -= dt;
          setHudTime(Math.max(0, Math.ceil(g.timeLeft)));
          if (g.timeLeft <= 0) {
            killPlayer();
          }

          if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
          if (p.onGround) {
            p.coyoteTimer = 0.09;
            p.stompCombo = 0;
          } else {
            p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
          }

          if (jumpPressedThisFrameRef.current) {
            p.jumpBuffer = 0.1;
            jumpPressedThisFrameRef.current = false;
          } else {
            p.jumpBuffer = Math.max(0, p.jumpBuffer - dt);
          }

          // Horizontal movement
          const maxSpd = (keysRef.current.sprint ? 265 : 210) * mult;
          const accel = 1350 * mult;
          if (keysRef.current.left && !keysRef.current.right) {
            p.vx = Math.max(-maxSpd, p.vx - accel * dt);
            p.facing = -1;
          } else if (keysRef.current.right && !keysRef.current.left) {
            p.vx = Math.min(maxSpd, p.vx + accel * dt);
            p.facing = 1;
          } else {
            const friction = 1200 * dt;
            if (Math.abs(p.vx) <= friction) p.vx = 0;
            else p.vx -= Math.sign(p.vx) * friction;
          }

          if (Math.abs(p.vx) > 20 && p.onGround) {
            p.animFrame += dt * (Math.abs(p.vx) * 0.06);
          }

          // Jump
          if (p.jumpBuffer > 0 && p.coyoteTimer > 0) {
            p.vy = -495 * (isSpeedrunRef.current ? 1.05 : 1);
            p.onGround = false;
            p.coyoteTimer = 0;
            p.jumpBuffer = 0;
            sound.marioJump(p.big);
          }
          // Variable jump height
          if (!keysRef.current.jump && p.vy < -180) {
            p.vy += 1550 * dt;
          }

          // Gravity
          p.vy = Math.min(680, p.vy + 1320 * dt);

          // Move X
          p.x += p.vx * dt;
          if (p.x < 0) {
            p.x = 0;
            p.vx = 0;
          }
          const maxWorldX = g.cols * TILE - p.w;
          if (p.x > maxWorldX) {
            p.x = maxWorldX;
            p.vx = 0;
          }
          const xHits = collideTileBox(p.x, p.y, p.w, p.h);
          for (const h of xHits) {
            if (p.vx > 0) p.x = h.c * TILE - p.w;
            else if (p.vx < 0) p.x = (h.c + 1) * TILE;
            p.vx = 0;
          }

          // Move Y
          p.y += p.vy * dt;
          p.onGround = false;
          const yHits = collideTileBox(p.x, p.y, p.w, p.h);
          for (const h of yHits) {
            if (p.vy > 0) {
              p.y = h.r * TILE - p.h;
              p.vy = 0;
              p.onGround = true;
            } else if (p.vy < 0) {
              p.y = (h.r + 1) * TILE;
              p.vy = 0;
              // Head bump!
              if (h.ch === '?') {
                g.grid[h.r][h.c] = 'U';
                g.coins += 1;
                g.hits += 1;
                setHudCoins(g.coins);
                addScore(200, h.c * TILE + 16, h.r * TILE, '#facc15');
                sound.marioCoin();
              } else if (h.ch === 'M') {
                g.grid[h.r][h.c] = 'U';
                g.mushrooms.push({
                  x: h.c * TILE + 4,
                  y: (h.r - 1) * TILE,
                  vx: 85,
                  vy: 0,
                  alive: true,
                });
                sound.marioPowerUp();
              } else if (h.ch === 'B' && p.big) {
                g.grid[h.r][h.c] = '.';
                g.hits += 1;
                addScore(50, h.c * TILE + 16, h.r * TILE, '#fb923c');
                sound.marioBump();
                for (let k = 0; k < 8; k++) {
                  g.particles.push({
                    x: h.c * TILE + 16,
                    y: h.r * TILE + 16,
                    vx: (Math.random() - 0.5) * 180,
                    vy: -120 - Math.random() * 140,
                    color: def.brickColor,
                    life: 0.45,
                    size: 5,
                  });
                }
              } else {
                sound.marioBump();
              }
            }
          }

          // Collect floating coins & check flagpole
          const pcL = Math.floor(p.x / TILE);
          const pcR = Math.floor((p.x + p.w) / TILE);
          const prT = Math.floor(p.y / TILE);
          const prB = Math.floor((p.y + p.h) / TILE);
          for (let r = prT; r <= prB; r++) {
            if (r < 0 || r >= ROWS) continue;
            for (let c = pcL; c <= pcR; c++) {
              if (c < 0 || c >= g.cols) continue;
              const tile = g.grid[r][c];
              if (tile === 'C') {
                g.grid[r][c] = '.';
                g.coins += 1;
                g.hits += 1;
                setHudCoins(g.coins);
                addScore(200, c * TILE + 16, r * TILE, '#facc15');
                sound.marioCoin();
              } else if (tile === 'F' && !p.flagClear) {
                p.flagClear = true;
                p.flagTimer = 1.6;
                p.vx = 0;
                p.vy = 0;
                const timeBonus = Math.max(0, Math.round(g.timeLeft)) * 10;
                g.hits += 1;
                addScore(1000 + timeBonus, p.x + 12, p.y, '#4ade80');
                sound.marioFlag();
              }
            }
          }

          // Pit fall
          if (p.y > H + 32) {
            p.big = false;
            killPlayer();
          }

          // Mushrooms update
          for (const m of g.mushrooms) {
            if (!m.alive) continue;
            m.vy = Math.min(500, m.vy + 980 * dt);
            m.x += m.vx * dt;
            for (const h of collideTileBox(m.x, m.y, 24, 24)) {
              if (m.vx > 0) m.x = h.c * TILE - 24;
              else m.x = (h.c + 1) * TILE;
              m.vx *= -1;
            }
            m.y += m.vy * dt;
            for (const h of collideTileBox(m.x, m.y, 24, 24)) {
              if (m.vy > 0) {
                m.y = h.r * TILE - 24;
                m.vy = 0;
              }
            }
            if (m.y > H + 20) m.alive = false;

            if (
              m.alive &&
              p.x < m.x + 24 &&
              p.x + p.w > m.x &&
              p.y < m.y + 24 &&
              p.y + p.h > m.y
            ) {
              m.alive = false;
              g.hits += 1;
              if (!p.big) {
                p.big = true;
                p.y -= 14;
                p.h = 42;
              }
              addScore(1000, m.x + 12, m.y, '#4ade80');
              sound.marioPowerUp();
            }
          }

          // Enemies update
          for (const e of g.enemies) {
            if (!e.alive) continue;
            // Only activate enemies near camera
            if (e.x > g.camX + W + 160 || e.x < g.camX - 240) continue;

            if (e.state === 'squashed') {
              e.timer -= dt;
              if (e.timer <= 0) e.alive = false;
              continue;
            }

            e.vy = Math.min(520, e.vy + 980 * dt);
            e.x += e.vx * dt;
            for (const h of collideTileBox(e.x, e.y, e.w, e.h)) {
              if (e.vx > 0) e.x = h.c * TILE - e.w;
              else if (e.vx < 0) e.x = (h.c + 1) * TILE;
              e.vx *= -1;
            }
            e.y += e.vy * dt;
            for (const h of collideTileBox(e.x, e.y, e.w, e.h)) {
              if (e.vy > 0) {
                e.y = h.r * TILE - e.h;
                e.vy = 0;
              }
            }
            if (e.y > H + 30) {
              e.alive = false;
              continue;
            }

            // Sliding shell knocks out other enemies
            if (e.state === 'shell_slide') {
              for (const other of g.enemies) {
                if (other.id === e.id || !other.alive || other.state === 'squashed') continue;
                if (
                  e.x < other.x + other.w &&
                  e.x + e.w > other.x &&
                  e.y < other.y + other.h &&
                  e.y + e.h > other.y
                ) {
                  other.alive = false;
                  g.hits += 1;
                  addScore(200, other.x + 12, other.y, '#22d3ee');
                  sound.marioStomp();
                }
              }
            }

            // Player vs Enemy
            if (
              p.x < e.x + e.w - 2 &&
              p.x + p.w > e.x + 2 &&
              p.y < e.y + e.h &&
              p.y + p.h > e.y
            ) {
              const stomping = p.vy > 20 && p.y + p.h - p.vy * dt <= e.y + e.h * 0.55;
              if (e.state === 'shell_idle') {
                e.state = 'shell_slide';
                e.vx = p.x + p.w / 2 < e.x + e.w / 2 ? 290 : -290;
                sound.marioStomp();
              } else if (stomping) {
                p.vy = -340;
                p.stompCombo += 1;
                g.hits += 1;
                const pts = Math.min(800, 100 * Math.pow(2, p.stompCombo - 1));
                addScore(pts, e.x + 12, e.y, '#22d3ee');
                sound.marioStomp();
                if (e.kind === 'goomba') {
                  e.state = 'squashed';
                  e.timer = 0.35;
                  e.vx = 0;
                } else {
                  e.state = 'shell_idle';
                  e.vx = 0;
                  e.h = 22;
                  e.y += 8;
                }
              } else {
                killPlayer();
              }
            }
          }

          // Camera follow
          const targetCam = Math.max(0, Math.min(g.cols * TILE - W, p.x - W * 0.38));
          g.camX += (targetCam - g.camX) * Math.min(1, dt * 10);
        }
      }

      // Update popups & particles
      g.popups = g.popups.filter((pop) => {
        pop.y -= 34 * dt;
        pop.life -= dt;
        return pop.life > 0;
      });
      g.particles = g.particles.filter((pt) => {
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vy += 650 * dt;
        pt.life -= dt;
        return pt.life > 0;
      });

      // === RENDER ===
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = def.sky;
      ctx.fillRect(0, 0, W, H);

      // Background clouds & hills (parallax)
      ctx.fillStyle = def.isNight ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.85)';
      for (let i = 0; i < 8; i++) {
        const cx = ((i * 260 - g.camX * 0.35) % (W + 220)) - 60;
        const cy = 48 + (i % 3) * 32;
        ctx.fillRect(cx, cy, 48, 16);
        ctx.fillRect(cx + 10, cy - 10, 28, 12);
      }

      if (!def.isNight) {
        ctx.fillStyle = '#22c55e';
        for (let i = 0; i < 7; i++) {
          const hx = ((i * 320 - g.camX * 0.5) % (W + 260)) - 80;
          ctx.beginPath();
          ctx.arc(hx + 50, 10 * TILE, 54, Math.PI, 0);
          ctx.fill();
        }
      }

      ctx.save();
      ctx.translate(-Math.round(g.camX), 0);

      // Tiles
      const startCol = Math.max(0, Math.floor(g.camX / TILE));
      const endCol = Math.min(g.cols - 1, Math.ceil((g.camX + W) / TILE));
      const shimmer = Math.floor(now / 180) % 2 === 0;

      for (let r = 0; r < ROWS; r++) {
        const row = g.grid[r];
        if (!row) continue;
        for (let c = startCol; c <= endCol; c++) {
          const ch = row[c];
          if (!ch || ch === '.') continue;
          const tx = c * TILE;
          const ty = r * TILE;

          if (ch === '#') {
            ctx.fillStyle = def.groundColor;
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.fillStyle = def.groundTop;
            ctx.fillRect(tx, ty, TILE, 5);
            ctx.fillStyle = 'rgba(0,0,0,0.22)';
            ctx.fillRect(tx, ty + 16, TILE, 2);
            ctx.fillRect(tx + 15, ty + 5, 2, 11);
          } else if (ch === 'B') {
            ctx.fillStyle = def.brickColor;
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.fillStyle = 'rgba(255,255,255,0.18)';
            ctx.fillRect(tx, ty, TILE, 3);
            ctx.fillStyle = 'rgba(0,0,0,0.35)';
            ctx.fillRect(tx, ty + 15, TILE, 2);
            ctx.fillRect(tx + 15, ty, 2, 15);
            ctx.fillRect(tx + 7, ty + 17, 2, 15);
            ctx.fillRect(tx + 24, ty + 17, 2, 15);
          } else if (ch === '?' || ch === 'M') {
            ctx.fillStyle = shimmer ? '#facc15' : '#f59e0b';
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.strokeStyle = '#78350f';
            ctx.lineWidth = 2;
            ctx.strokeRect(tx + 1, ty + 1, TILE - 2, TILE - 2);
            ctx.fillStyle = '#78350f';
            ctx.font = 'bold 20px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('?', tx + 16, ty + 23);
          } else if (ch === 'U') {
            ctx.fillStyle = '#78350f';
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.strokeStyle = '#451a03';
            ctx.lineWidth = 2;
            ctx.strokeRect(tx + 1, ty + 1, TILE - 2, TILE - 2);
          } else if (ch === 'T' || ch === 't' || ch === 'P' || ch === 'p') {
            ctx.fillStyle = '#16a34a';
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.fillStyle = '#4ade80';
            ctx.fillRect(tx + 4, ty, 6, TILE);
            ctx.fillStyle = '#14532d';
            ctx.fillRect(tx + TILE - 4, ty, 4, TILE);
            if (ch === 'T' || ch === 't') {
              ctx.fillStyle = '#15803d';
              ctx.fillRect(tx - 2, ty, TILE + 4, 10);
            }
          } else if (ch === 'C') {
            const cw = shimmer ? 12 : 6;
            ctx.fillStyle = '#facc15';
            ctx.fillRect(tx + 16 - cw / 2, ty + 7, cw, 18);
            ctx.fillStyle = '#fef08a';
            ctx.fillRect(tx + 16 - cw / 4, ty + 10, Math.max(2, cw / 2), 12);
          } else if (ch === 'F') {
            ctx.fillStyle = '#e2e8f0';
            ctx.fillRect(tx + 14, ty, 4, TILE);
            if (r === 2) {
              ctx.fillStyle = '#4ade80';
              ctx.beginPath();
              ctx.arc(tx + 16, ty, 6, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#ef4444';
              ctx.fillRect(tx - 8, ty + 4, 22, 16);
            }
          }
        }
      }

      // Mushrooms
      for (const m of g.mushrooms) {
        if (!m.alive) continue;
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(Math.round(m.x), Math.round(m.y), 24, 13);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(m.x + 4), Math.round(m.y + 3), 5, 5);
        ctx.fillRect(Math.round(m.x + 15), Math.round(m.y + 3), 5, 5);
        ctx.fillStyle = '#fde68a';
        ctx.fillRect(Math.round(m.x + 4), Math.round(m.y + 13), 16, 11);
      }

      // Enemies
      for (const e of g.enemies) {
        if (!e.alive) continue;
        const ex = Math.round(e.x);
        const ey = Math.round(e.y);
        if (e.kind === 'goomba') {
          if (e.state === 'squashed') {
            ctx.fillStyle = '#92400e';
            ctx.fillRect(ex, ey + 14, e.w, 10);
          } else {
            ctx.fillStyle = '#92400e';
            ctx.fillRect(ex + 2, ey, e.w - 4, 14);
            ctx.fillStyle = '#fde68a';
            ctx.fillRect(ex + 5, ey + 14, e.w - 10, 6);
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(ex + 5, ey + 6, 4, 4);
            ctx.fillRect(ex + 15, ey + 6, 4, 4);
            ctx.fillRect(ex + 2, ey + 20, 7, 4);
            ctx.fillRect(ex + 15, ey + 20, 7, 4);
          }
        } else {
          // Koopa
          if (e.state === 'shell_idle' || e.state === 'shell_slide') {
            ctx.fillStyle = '#16a34a';
            ctx.fillRect(ex, ey + 2, e.w, 18);
            ctx.fillStyle = '#fde047';
            ctx.fillRect(ex + 4, ey + 16, e.w - 8, 4);
          } else {
            ctx.fillStyle = '#16a34a';
            ctx.fillRect(ex + 2, ey + 8, e.w - 4, 16);
            ctx.fillStyle = '#fde047';
            ctx.fillRect(ex + (e.vx < 0 ? 0 : 12), ey, 12, 12);
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(ex + (e.vx < 0 ? 3 : 17), ey + 3, 3, 3);
            ctx.fillStyle = '#f97316';
            ctx.fillRect(ex + 3, ey + 24, 7, 6);
            ctx.fillRect(ex + 14, ey + 24, 7, 6);
          }
        }
      }

      // Mario
      if (p.invulnTimer <= 0 || Math.floor(p.invulnTimer * 14) % 2 === 0) {
        const px = Math.round(p.x);
        const py = Math.round(p.y);
        // Hat & head
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(px + 2, py, p.w - 4, 6);
        ctx.fillStyle = '#fed7aa';
        ctx.fillRect(px + 3, py + 6, p.w - 6, p.big ? 12 : 8);
        // Eye
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(px + (p.facing > 0 ? p.w - 8 : 5), py + 8, 3, 3);
        // Overalls
        ctx.fillStyle = '#2563eb';
        ctx.fillRect(px + 2, py + (p.big ? 18 : 14), p.w - 4, p.big ? 16 : 9);
        // Shirt sleeves
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(px, py + (p.big ? 18 : 14), 4, 6);
        ctx.fillRect(px + p.w - 4, py + (p.big ? 18 : 14), 4, 6);
        // Boots
        ctx.fillStyle = '#78350f';
        const stepOff = !p.onGround ? 2 : Math.floor(p.animFrame) % 2 === 0 ? 0 : 3;
        ctx.fillRect(px + 2, py + p.h - 5 - stepOff, 7, 5);
        ctx.fillRect(px + p.w - 9, py + p.h - 5 - (3 - stepOff), 7, 5);
      }

      // Particles & Popups
      for (const pt of g.particles) {
        ctx.fillStyle = pt.color;
        ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
      }
      ctx.font = 'bold 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      for (const pop of g.popups) {
        ctx.globalAlpha = Math.min(1, pop.life * 1.4);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, Math.round(pop.x), Math.round(pop.y));
      }
      ctx.globalAlpha = 1;

      ctx.restore();

      // Top NES HUD
      ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
      ctx.fillRect(0, 0, W, 38);
      ctx.font = 'bold 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(`MARIO ${g.score.toString().padStart(6, '0')}`, 14, 24);
      ctx.fillStyle = '#facc15';
      ctx.fillText(`COINS ×${String(g.coins).padStart(2, '0')}`, 170, 24);
      ctx.fillStyle = '#22d3ee';
      ctx.fillText(`WORLD ${g.loopCount + 1}-${(g.levelIdx % LEVELS.length) + 1}`, 315, 24);
      ctx.fillStyle = '#fb7185';
      ctx.fillText(`♥ ×${Math.max(0, g.lives)}`, 445, 24);
      ctx.textAlign = 'right';
      ctx.fillStyle = g.timeLeft <= 30 ? '#ef4444' : '#f8fafc';
      ctx.fillText(`TIME ${String(Math.max(0, Math.ceil(g.timeLeft))).padStart(3, '0')}`, W - 14, 24);

      rafId = requestAnimationFrame(step);
    };

    if (gameRef.current.grid.length === 0) {
      loadLevel(0);
    }
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [finishGame, loadLevel]);

  return (
    <section className="arena-section">
      {/* Mode bar */}
      <div className="mode-bar">
        {marioModes.map((m) => (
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
          <strong className="hud-val mono text-gold">×{hudCoins}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Monde</span>
          <strong className="hud-val mono text-cyan">{hudWorld}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Temps</span>
          <strong className="hud-val mono">{hudTime}s</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Vies</span>
          <strong className="hud-val mono text-gold">{'♥'.repeat(Math.max(0, hudLives)) || '0'}</strong>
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

      {/* Stage */}
      <div className="mario-stage-wrap">
        <canvas ref={canvasRef} width={W} height={H} className="mario-canvas" />

        {phase === 'idle' && (
          <div className="arena-overlay">
            <div className="overlay-card">
              <div className="overlay-badge">
                <Sparkles size={14} /> PLATEFORME 8-BIT · 3 MONDES
              </div>
              <h2>Super Mario Retro</h2>
              <p>
                Saute sur les <strong>Goombas</strong> et <strong>Koopas</strong>, frappe les
                blocs <strong>?</strong> pour récupérer des pièces et le{' '}
                <strong>Super Champignon</strong>, et atteins le drapeau avant la fin du chrono !
              </p>
              <button type="button" className="btn-primary btn-lg" onClick={startGame}>
                <Play size={18} /> START WORLD 1-1
              </button>
              <p className="galaxia-keys-hint">
                Clavier : <code>←</code> <code>→</code> ou <code>A</code> <code>D</code> pour
                courir • <code>Espace</code> / <code>↑</code> pour sauter • <code>Shift</code> sprint
              </p>
            </div>
          </div>
        )}

        {phase === 'paused' && (
          <div className="arena-overlay">
            <div className="overlay-card">
              <h2>PAUSE</h2>
              <p>Appuie sur P ou clique ci-dessous pour reprendre l’aventure.</p>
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
                    <Crosshair size={14} /> GAME OVER
                  </>
                )}
              </div>

              <div className="final-score mono">
                {summary.score.toLocaleString('fr-FR')}
                <span>pts</span>
              </div>

              <div className="result-stats">
                <div>
                  <small>Monde</small>
                  <strong className="mono">{summary.world}</strong>
                </div>
                <div>
                  <small>Pièces</small>
                  <strong className="mono">×{summary.coins}</strong>
                </div>
                <div>
                  <small>Actions</small>
                  <strong className="mono">{summary.hits}</strong>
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

      {/* On-screen Arcade Pad for mobile / touch */}
      <div className="galaxia-pad mario-pad">
        <div className="galaxia-pad-move">
          <button
            type="button"
            className="arcade-btn"
            onPointerDown={() => {
              keysRef.current.left = true;
            }}
            onPointerUp={() => {
              keysRef.current.left = false;
            }}
            onPointerLeave={() => {
              keysRef.current.left = false;
            }}
            onPointerCancel={() => {
              keysRef.current.left = false;
            }}
          >
            ◀
          </button>
          <button
            type="button"
            className="arcade-btn"
            onPointerDown={() => {
              keysRef.current.right = true;
            }}
            onPointerUp={() => {
              keysRef.current.right = false;
            }}
            onPointerLeave={() => {
              keysRef.current.right = false;
            }}
            onPointerCancel={() => {
              keysRef.current.right = false;
            }}
          >
            ▶
          </button>
        </div>
        <button
          type="button"
          className="arcade-btn fire"
          onPointerDown={() => {
            if (!keysRef.current.jump) jumpPressedThisFrameRef.current = true;
            keysRef.current.jump = true;
          }}
          onPointerUp={() => {
            keysRef.current.jump = false;
          }}
          onPointerLeave={() => {
            keysRef.current.jump = false;
          }}
          onPointerCancel={() => {
            keysRef.current.jump = false;
          }}
        >
          JUMP
        </button>
      </div>
    </section>
  );
}
