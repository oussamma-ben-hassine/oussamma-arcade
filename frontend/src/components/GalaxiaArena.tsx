import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Gamepad2,
  Hand,
  LogIn,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
  Zap,
} from 'lucide-react';
import {
  GAME_MODES,
  type FinishedRun,
  type GameMode,
  type SubmitScoreResponse,
} from '../types';
import { sound } from '../lib/audio';

interface GalaxiaArenaProps {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  highScore: number;
  isAuthenticated: boolean;
  onLoginClick: () => void;
  onRunFinished: (run: FinishedRun) => Promise<SubmitScoreResponse | null>;
}

type Phase = 'idle' | 'playing' | 'paused' | 'ended';
type ControlScheme = 'buttons' | 'touch';

// Logical arcade canvas resolution (classic 4:5 portrait)
const W = 480;
const H = 600;
const PLAYER_Y = H - 54;
const PLAYER_W = 26;
const PLAYER_H = 24;

// Pixel-art sprite matrices (0 = transparent)
const PALETTE: Record<string, string> = {
  W: '#f8fafc', // white
  C: '#22d3ee', // cyan
  B: '#3b82f6', // blue
  D: '#1d4ed8', // dark blue
  R: '#ef4444', // red
  O: '#fb923c', // orange
  Y: '#facc15', // yellow
  G: '#4ade80', // green
  M: '#d946ef', // magenta / purple
  P: '#a855f7', // violet
};

const PLAYER_SPRITE = [
  '......W......',
  '......W......',
  '.....WCW.....',
  '.....WCW.....',
  '....WCCWW....',
  '.R..WCCCW..R.',
  '.R.WWCCCWW.R.',
  '.RWWWWWWWWWR.',
  'WWWWWRWRWWWWW',
  'WW.WW.W.WW.WW',
  'W..W..O..W..W',
  '......Y......',
];

const FLAGSHIP_SPRITE_A = [
  '.....YYY.....',
  '....YYYYY....',
  '...YYRRRYY...',
  '..YYRRRRRYY..',
  '.YYCCYYYCCYY.',
  'YYCCCYYYCCCYY',
  'YY.YYYYYYY.YY',
  'Y..YY.G.YY..Y',
  '...Y..G..Y...',
  '..YY.....YY..',
];

const FLAGSHIP_SPRITE_B = [
  '.....YYY.....',
  '....YYYYY....',
  '...YYRRRYY...',
  '..YYRRRRRYY..',
  '.YYCCYYYCCYY.',
  'YYCCCYYYCCCYY',
  'YY.YYYYYYY.YY',
  'Y..YY.C.YY..Y',
  '..YY..G..YY..',
  '.Y.........Y.',
];

const RED_SPRITE_A = [
  '...R.....R...',
  '....R...R....',
  '...RRRRRRR...',
  '..RRYRRRYRR..',
  '.RRRRRRRRRRR.',
  'RR.RRRRRRR.RR',
  'R..R.....R..R',
  '...RR...RR...',
];

const RED_SPRITE_B = [
  '...R.....R...',
  '..R.R...R.R..',
  '...RRRRRRR...',
  '..RRYRRRYRR..',
  '.RRRRRRRRRRR.',
  '.R.RRRRRRR.R.',
  '...R.....R...',
  '..R.......R..',
];

const PURPLE_SPRITE_A = [
  '....MMMMM....',
  '..MMMMMMMMM..',
  '.MMCCMMMCCMM.',
  'MMMMMMMMMMMMM',
  'MM.MMMMMMM.MM',
  'M..MM.M.MM..M',
  '...M..M..M...',
  '..MM.....MM..',
];

const PURPLE_SPRITE_B = [
  '....MMMMM....',
  '..MMMMMMMMM..',
  '.MMYYMMMYYMM.',
  'MMMMMMMMMMMMM',
  'MM.MMMMMMM.MM',
  '..MMM.M.MMM..',
  '.MM.......MM.',
  'M...........M',
];

const BLUE_SPRITE_A = [
  '...BBBBBBB...',
  '..BBBBBBBBB..',
  '.BBRBBBBBBRB.',
  'BBBBBBBBBBBBB',
  'BB.BBBBBBB.BB',
  'B..BB...BB..B',
  '..BB.....BB..',
];

const BLUE_SPRITE_B = [
  '...BBBBBBB...',
  '..BBBBBBBBB..',
  '.BBCBBBBBBCB.',
  'BBBBBBBBBBBBB',
  'BB.BBBBBBB.BB',
  '..BBB...BBB..',
  '.BB.......BB.',
];

function drawPixelSprite(
  ctx: CanvasRenderingContext2D,
  matrix: string[],
  cx: number,
  cy: number,
  scale: number,
  angle = 0,
) {
  const rows = matrix.length;
  const cols = matrix[0].length;
  const w = cols * scale;
  const h = rows * scale;
  ctx.save();
  ctx.translate(Math.round(cx), Math.round(cy));
  if (angle !== 0) ctx.rotate(angle);
  const ox = -w / 2;
  const oy = -h / 2;
  for (let r = 0; r < rows; r++) {
    const row = matrix[r];
    for (let c = 0; c < cols; c++) {
      const ch = row[c];
      if (ch === '.') continue;
      const color = PALETTE[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(ox + c * scale, oy + r * scale, scale, scale);
    }
  }
  ctx.restore();
}

type AlienKind = 'flagship' | 'red' | 'purple' | 'blue';
type AlienState = 'formation' | 'loop_out' | 'diving' | 'returning';

interface Alien {
  id: number;
  kind: AlienKind;
  row: number;
  col: number;
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  state: AlienState;
  stateTimer: number;
  diveDir: number;
  escortGroupId: number | null;
  escortsAtLaunch: number;
  bulletsLeft: number;
  alive: boolean;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fromPlayer: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

interface ScorePopup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

interface Star {
  x: number;
  y: number;
  speed: number;
  color: string;
  size: number;
  twinklePhase: number;
}

function createStars(): Star[] {
  const colors = ['#ffffff', '#22d3ee', '#facc15', '#ef4444', '#60a5fa'];
  const stars: Star[] = [];
  for (let i = 0; i < 90; i++) {
    stars.push({
      x: Math.random() * W,
      y: Math.random() * H,
      speed: 18 + Math.random() * 55,
      color: colors[i % colors.length],
      size: i % 5 === 0 ? 2 : 1.5,
      twinklePhase: Math.random() * Math.PI * 2,
    });
  }
  return stars;
}

function buildWaveAliens(): Alien[] {
  const aliens: Alien[] = [];
  let id = 1;
  const colSpacing = 34;
  const rowSpacing = 28;
  const startX = W / 2 - (9 * colSpacing) / 2;
  const startY = 82;

  const pushAlien = (kind: AlienKind, row: number, col: number) => {
    const bx = startX + col * colSpacing;
    const by = startY + row * rowSpacing;
    aliens.push({
      id: id++,
      kind,
      row,
      col,
      baseX: bx,
      baseY: by,
      x: bx,
      y: by,
      vx: 0,
      vy: 0,
      angle: 0,
      state: 'formation',
      stateTimer: 0,
      diveDir: 1,
      escortGroupId: null,
      escortsAtLaunch: 0,
      bulletsLeft: 0,
      alive: true,
    });
  };

  // Row 0: 2 Flagships
  pushAlien('flagship', 0, 3);
  pushAlien('flagship', 0, 6);
  // Row 1: 6 Red Escorts
  for (let c = 2; c <= 7; c++) pushAlien('red', 1, c);
  // Row 2: 8 Purple Emissaries
  for (let c = 1; c <= 8; c++) pushAlien('purple', 2, c);
  // Rows 3-5: 10 Blue Drones each
  for (let r = 3; r <= 5; r++) {
    for (let c = 0; c <= 9; c++) pushAlien('blue', r, c);
  }
  return aliens;
}

export default function GalaxiaArena({
  mode,
  onModeChange,
  highScore,
  isAuthenticated,
  onLoginClick,
  onRunFinished,
}: GalaxiaArenaProps) {
  const galaxiaModes = GAME_MODES.filter((m) => m.game === 'galaxia');
  const activeMode = mode.startsWith('galaxia_') ? mode : 'galaxia_slow';
  const isFast = activeMode === 'galaxia_fast';

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [controls, setControls] = useState<ControlScheme>('buttons');
  const [autoshot, setAutoshot] = useState<boolean>(false);
  const [hudScore, setHudScore] = useState(0);
  const [hudWave, setHudWave] = useState(1);
  const [hudLives, setHudLives] = useState(3);
  const [summary, setSummary] = useState<{
    score: number;
    wave: number;
    hits: number;
    misses: number;
    accuracy: number;
    maxCombo: number;
    submitResult: SubmitScoreResponse | null;
    submitting: boolean;
  } | null>(null);

  // Input refs
  const keysRef = useRef<{ left: boolean; right: boolean; fire: boolean }>({
    left: false,
    right: false,
    fire: false,
  });
  const touchTargetXRef = useRef<number | null>(null);
  const autoshotRef = useRef<boolean>(autoshot);
  autoshotRef.current = autoshot;
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const highScoreRef = useRef<number>(highScore);
  highScoreRef.current = highScore;
  const isFastRef = useRef<boolean>(isFast);
  isFastRef.current = isFast;

  // Mutable game engine state
  const gameRef = useRef({
    stars: createStars(),
    aliens: buildWaveAliens(),
    bullets: [] as Bullet[],
    particles: [] as Particle[],
    popups: [] as ScorePopup[],
    playerX: W / 2,
    playerAlive: true,
    respawnTimer: 0,
    invulnTimer: 0,
    fireCooldown: 0,
    formationOffsetX: 0,
    formationDir: 1,
    animClock: 0,
    diveCooldown: 1.5,
    escortGroupSeq: 1,
    score: 0,
    nextExtraLifeScore: 7000,
    lives: 3,
    wave: 1,
    waveBannerTimer: 0,
    hits: 0,
    shotsFired: 0,
    combo: 0,
    maxCombo: 0,
    startTimeMs: 0,
    activeMode: activeMode as GameMode,
  });

  const spawnExplosion = (x: number, y: number, colors: string[], count = 16) => {
    const g = gameRef.current;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 45 + Math.random() * 145;
      g.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.25 + Math.random() * 0.3,
        maxLife: 0.55,
        color: colors[i % colors.length],
        size: Math.random() > 0.4 ? 3 : 2,
      });
    }
  };

  const finishGame = useCallback(async () => {
    const g = gameRef.current;
    setPhase('ended');
    phaseRef.current = 'ended';
    sound.playerExplosion();

    const misses = Math.max(0, g.shotsFired - g.hits);
    const total = g.hits + misses;
    const accuracy = total > 0 ? Math.round((g.hits / total) * 1000) / 10 : 0;
    const durationMs = Math.max(1000, Math.round(performance.now() - g.startTimeMs));

    setSummary({
      score: g.score,
      wave: g.wave,
      hits: g.hits,
      misses,
      accuracy,
      maxCombo: g.maxCombo,
      submitResult: null,
      submitting: isAuthenticated,
    });

    if (isAuthenticated && g.score > 0) {
      try {
        const res = await onRunFinished({
          mode: g.activeMode,
          score: g.score,
          hits: g.hits,
          misses,
          max_combo: g.maxCombo,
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
    g.aliens = buildWaveAliens();
    g.bullets = [];
    g.particles = [];
    g.popups = [];
    g.playerX = W / 2;
    g.playerAlive = true;
    g.respawnTimer = 0;
    g.invulnTimer = 1.2;
    g.fireCooldown = 0;
    g.formationOffsetX = 0;
    g.formationDir = 1;
    g.diveCooldown = isFastRef.current ? 0.9 : 1.4;
    g.escortGroupSeq = 1;
    g.score = 0;
    g.nextExtraLifeScore = 7000;
    g.lives = 3;
    g.wave = 1;
    g.waveBannerTimer = 1.5;
    g.hits = 0;
    g.shotsFired = 0;
    g.combo = 0;
    g.maxCombo = 0;
    g.startTimeMs = performance.now();
    g.activeMode = activeMode;

    setHudScore(0);
    setHudWave(1);
    setHudLives(3);
    setSummary(null);
    setPhase('playing');
    phaseRef.current = 'playing';
    sound.fanfare();
  }, [activeMode]);

  // Keyboard bindings
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'playing' && phaseRef.current !== 'paused') return;
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        keysRef.current.left = true;
        e.preventDefault();
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        keysRef.current.right = true;
        e.preventDefault();
      } else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
        keysRef.current.fire = true;
        e.preventDefault();
      } else if (e.code === 'KeyP') {
        setPhase((p) => (p === 'playing' ? 'paused' : p === 'paused' ? 'playing' : p));
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') keysRef.current.left = false;
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') keysRef.current.right = false;
      else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') keysRef.current.fire = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Main 60fps Canvas loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTime = performance.now();

    const triggerDive = () => {
      const g = gameRef.current;
      const speedMult = (isFastRef.current ? 1.32 : 1) * (1 + Math.min(g.wave - 1, 8) * 0.07);
      const inFormation = g.aliens.filter((a) => a.alive && a.state === 'formation');
      if (inFormation.length === 0) return;

      // Pick a random alien, preferring front/edge or flagship with escorts
      const flagships = inFormation.filter((a) => a.kind === 'flagship');
      let leader: Alien;
      if (flagships.length > 0 && Math.random() < 0.28) {
        leader = flagships[Math.floor(Math.random() * flagships.length)];
      } else {
        leader = inFormation[Math.floor(Math.random() * inFormation.length)];
      }

      const diveDir = leader.x < W / 2 ? 1 : -1;
      leader.state = 'loop_out';
      leader.stateTimer = 0;
      leader.diveDir = diveDir;
      leader.bulletsLeft = Math.min(3, 1 + Math.floor(g.wave / 2));

      if (leader.kind === 'flagship') {
        const groupId = g.escortGroupSeq++;
        const escorts = inFormation
          .filter((a) => a.kind === 'red' && Math.abs(a.col - leader.col) <= 2)
          .slice(0, 2);
        leader.escortGroupId = groupId;
        leader.escortsAtLaunch = escorts.length;
        for (const esc of escorts) {
          esc.state = 'loop_out';
          esc.stateTimer = 0;
          esc.diveDir = diveDir;
          esc.escortGroupId = groupId;
          esc.bulletsLeft = 1;
        }
      }

      sound.diveSwoop();
      const livingCount = g.aliens.filter((a) => a.alive).length;
      const baseInterval = livingCount <= 6 ? 0.75 : livingCount <= 15 ? 1.15 : 1.75;
      g.diveCooldown = Math.max(0.45, baseInterval / speedMult);
    };

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const g = gameRef.current;
      const currentPhase = phaseRef.current;

      // Always animate stars
      for (const s of g.stars) {
        s.y += s.speed * dt * (currentPhase === 'playing' ? 1 : 0.4);
        s.twinklePhase += dt * 4.5;
        if (s.y > H) {
          s.y = -2;
          s.x = Math.random() * W;
        }
      }

      if (currentPhase === 'playing') {
        const speedMult = (isFastRef.current ? 1.32 : 1) * (1 + Math.min(g.wave - 1, 8) * 0.06);
        g.animClock += dt * (isFastRef.current ? 3.2 : 2.3);
        if (g.waveBannerTimer > 0) g.waveBannerTimer = Math.max(0, g.waveBannerTimer - dt);
        if (g.invulnTimer > 0) g.invulnTimer = Math.max(0, g.invulnTimer - dt);

        // Respawn player if dead
        if (!g.playerAlive) {
          g.respawnTimer -= dt;
          if (g.respawnTimer <= 0) {
            if (g.lives <= 0) {
              finishGame();
            } else {
              g.playerAlive = true;
              g.playerX = W / 2;
              g.invulnTimer = 2.0;
              g.bullets = g.bullets.filter((b) => b.fromPlayer);
            }
          }
        }

        // Player movement
        if (g.playerAlive) {
          const moveSpeed = isFastRef.current ? 320 : 265;
          if (keysRef.current.left) g.playerX -= moveSpeed * dt;
          if (keysRef.current.right) g.playerX += moveSpeed * dt;
          if (touchTargetXRef.current !== null) {
            const diff = touchTargetXRef.current - g.playerX;
            const maxStep = moveSpeed * 1.45 * dt;
            if (Math.abs(diff) <= maxStep) g.playerX = touchTargetXRef.current;
            else g.playerX += Math.sign(diff) * maxStep;
          }
          g.playerX = Math.max(22, Math.min(W - 22, g.playerX));

          // Player firing (classic Galaxian: 1 active laser at a time, rapid re-fire on hit)
          if (g.fireCooldown > 0) g.fireCooldown -= dt;
          const activePlayerShots = g.bullets.filter((b) => b.fromPlayer).length;
          const wantsFire = keysRef.current.fire || autoshotRef.current;
          if (wantsFire && activePlayerShots === 0 && g.fireCooldown <= 0) {
            g.bullets.push({
              x: g.playerX,
              y: PLAYER_Y - 14,
              vx: 0,
              vy: isFastRef.current ? -680 : -590,
              fromPlayer: true,
            });
            g.shotsFired += 1;
            g.fireCooldown = 0.12;
            sound.laser();
          }
        }

        // Formation sway
        const formationSpeed = 38 * speedMult;
        g.formationOffsetX += g.formationDir * formationSpeed * dt;
        let minFx = W;
        let maxFx = 0;
        for (const a of g.aliens) {
          if (a.alive && a.state === 'formation') {
            const fx = a.baseX + g.formationOffsetX;
            if (fx < minFx) minFx = fx;
            if (fx > maxFx) maxFx = fx;
          }
        }
        if (maxFx > W - 26 && g.formationDir > 0) g.formationDir = -1;
        if (minFx < 26 && g.formationDir < 0) g.formationDir = 1;

        // Dive scheduling
        if (g.waveBannerTimer <= 0 && g.playerAlive) {
          g.diveCooldown -= dt;
          if (g.diveCooldown <= 0) {
            triggerDive();
          }
        }

        // Update aliens
        for (const a of g.aliens) {
          if (!a.alive) continue;
          const targetX = a.baseX + g.formationOffsetX;
          const targetY = a.baseY;

          if (a.state === 'formation') {
            a.x = targetX;
            a.y = targetY;
            a.angle = 0;
          } else if (a.state === 'loop_out') {
            a.stateTimer += dt;
            const t = a.stateTimer / 0.45;
            a.x += a.diveDir * 75 * speedMult * dt;
            a.y -= Math.cos(t * Math.PI) * 55 * speedMult * dt;
            a.angle = a.diveDir * t * Math.PI * 0.7;
            if (t >= 1) {
              a.state = 'diving';
              a.stateTimer = 0;
              a.vy = 185 * speedMult;
              a.vx = ((g.playerX - a.x) * 0.55) + a.diveDir * 40;
            }
          } else if (a.state === 'diving') {
            a.stateTimer += dt;
            const weave = Math.sin(a.stateTimer * 5.2) * 95 * a.diveDir;
            const homing = Math.max(-110, Math.min(110, (g.playerX - a.x) * 0.85));
            a.vx = homing + weave * 0.55;
            a.x += a.vx * dt;
            a.y += a.vy * dt;
            a.angle = Math.atan2(a.vx, a.vy) * -0.45;

            // Fire enemy laser while diving in upper-mid arena
            if (a.bulletsLeft > 0 && a.y > 130 && a.y < H - 170 && Math.random() < dt * 2.2 * speedMult) {
              a.bulletsLeft -= 1;
              const dx = g.playerX - a.x;
              const dy = PLAYER_Y - a.y;
              const dist = Math.hypot(dx, dy) || 1;
              const bSpd = isFastRef.current ? 285 : 225;
              g.bullets.push({
                x: a.x,
                y: a.y + 10,
                vx: (dx / dist) * bSpd * 0.65,
                vy: Math.max(155, (dy / dist) * bSpd),
                fromPlayer: false,
              });
            }

            // Wrap back to top if passed bottom
            if (a.y > H + 24) {
              a.y = -24;
              a.x = targetX;
              a.state = 'returning';
              a.angle = 0;
            }
          } else if (a.state === 'returning') {
            const dx = targetX - a.x;
            const dy = targetY - a.y;
            const dist = Math.hypot(dx, dy);
            const retSpeed = 190 * speedMult;
            if (dist <= retSpeed * dt + 2) {
              a.x = targetX;
              a.y = targetY;
              a.state = 'formation';
              a.angle = 0;
              a.escortGroupId = null;
            } else {
              a.x += (dx / dist) * retSpeed * dt;
              a.y += (dy / dist) * retSpeed * dt;
            }
          }

          // Direct collision with player
          if (
            g.playerAlive &&
            g.invulnTimer <= 0 &&
            Math.abs(a.x - g.playerX) < 18 &&
            Math.abs(a.y - PLAYER_Y) < 18
          ) {
            a.alive = false;
            spawnExplosion(a.x, a.y, ['#facc15', '#ef4444', '#ffffff'], 16);
            g.playerAlive = false;
            g.lives -= 1;
            g.respawnTimer = 1.6;
            g.combo = 0;
            setHudLives(Math.max(0, g.lives));
            spawnExplosion(g.playerX, PLAYER_Y, ['#22d3ee', '#ffffff', '#ef4444', '#facc15'], 28);
            sound.playerExplosion();
          }
        }

        // Update bullets & collisions
        const survivingBullets: Bullet[] = [];
        for (const b of g.bullets) {
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          if (b.y < -15 || b.y > H + 15 || b.x < -15 || b.x > W + 15) {
            if (b.fromPlayer) g.combo = 0;
            continue;
          }

          if (b.fromPlayer) {
            let hitAlien: Alien | null = null;
            for (const a of g.aliens) {
              if (!a.alive) continue;
              if (Math.abs(b.x - a.x) < 15 && Math.abs(b.y - a.y) < 13) {
                hitAlien = a;
                break;
              }
            }
            if (hitAlien) {
              hitAlien.alive = false;
              g.hits += 1;
              g.combo += 1;
              if (g.combo > g.maxCombo) g.maxCombo = g.combo;

              // Classic Galaxian scoring
              let pts = 30;
              const isDiving = hitAlien.state !== 'formation';
              if (hitAlien.kind === 'blue') pts = isDiving ? 60 : 30;
              else if (hitAlien.kind === 'purple') pts = isDiving ? 80 : 40;
              else if (hitAlien.kind === 'red') pts = isDiving ? 100 : 50;
              else if (hitAlien.kind === 'flagship') {
                if (!isDiving) {
                  pts = 60;
                } else if (hitAlien.escortGroupId !== null && hitAlien.escortsAtLaunch === 2) {
                  const escortsAlive = g.aliens.filter(
                    (e) => e.alive && e.escortGroupId === hitAlien!.escortGroupId && e.kind === 'red',
                  ).length;
                  pts = escortsAlive === 0 ? 800 : 300;
                } else if (hitAlien.escortGroupId !== null && hitAlien.escortsAtLaunch === 1) {
                  const escortsAlive = g.aliens.filter(
                    (e) => e.alive && e.escortGroupId === hitAlien!.escortGroupId && e.kind === 'red',
                  ).length;
                  pts = escortsAlive === 0 ? 300 : 200;
                } else {
                  pts = 150;
                }
              }

              g.score += pts;
              setHudScore(g.score);

              if (g.score >= g.nextExtraLifeScore) {
                g.lives += 1;
                g.nextExtraLifeScore += 10000;
                setHudLives(g.lives);
                g.popups.push({
                  x: g.playerX,
                  y: PLAYER_Y - 26,
                  text: '1UP!',
                  color: '#4ade80',
                  life: 1.2,
                });
                sound.extraLife();
              }

              if (pts >= 150 || hitAlien.kind === 'flagship') {
                g.popups.push({
                  x: hitAlien.x,
                  y: hitAlien.y,
                  text: `${pts}`,
                  color: pts >= 800 ? '#facc15' : '#22d3ee',
                  life: 0.95,
                });
              }

              const expColors =
                hitAlien.kind === 'flagship'
                  ? ['#facc15', '#ef4444', '#ffffff']
                  : hitAlien.kind === 'red'
                    ? ['#ef4444', '#fb923c', '#ffffff']
                    : hitAlien.kind === 'purple'
                      ? ['#d946ef', '#22d3ee', '#ffffff']
                      : ['#3b82f6', '#22d3ee', '#ffffff'];
              spawnExplosion(hitAlien.x, hitAlien.y, expColors, hitAlien.kind === 'flagship' ? 22 : 14);
              sound.alienExplosion(hitAlien.kind === 'flagship');
              continue;
            }
          } else if (
            g.playerAlive &&
            g.invulnTimer <= 0 &&
            Math.abs(b.x - g.playerX) < 12 &&
            Math.abs(b.y - PLAYER_Y) < 12
          ) {
            g.playerAlive = false;
            g.lives -= 1;
            g.respawnTimer = 1.6;
            g.combo = 0;
            setHudLives(Math.max(0, g.lives));
            spawnExplosion(g.playerX, PLAYER_Y, ['#22d3ee', '#ffffff', '#ef4444', '#facc15'], 28);
            sound.playerExplosion();
            continue;
          }

          survivingBullets.push(b);
        }
        g.bullets = survivingBullets;

        // Check wave cleared
        if (g.aliens.every((a) => !a.alive)) {
          g.wave += 1;
          setHudWave(g.wave);
          g.aliens = buildWaveAliens();
          g.bullets = [];
          g.formationOffsetX = 0;
          g.formationDir = 1;
          g.waveBannerTimer = 1.6;
          g.diveCooldown = 1.2;
          sound.fanfare();
        }
      }

      // Particles & popups
      g.particles = g.particles.filter((p) => {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        return p.life > 0;
      });
      g.popups = g.popups.filter((pop) => {
        pop.y -= 28 * dt;
        pop.life -= dt;
        return pop.life > 0;
      });

      // === RENDER ===
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#03050c';
      ctx.fillRect(0, 0, W, H);

      // Stars
      for (const s of g.stars) {
        const alpha = 0.35 + 0.65 * Math.abs(Math.sin(s.twinklePhase));
        ctx.globalAlpha = alpha;
        ctx.fillStyle = s.color;
        ctx.fillRect(Math.round(s.x), Math.round(s.y), s.size, s.size);
      }
      ctx.globalAlpha = 1;

      // Top Arcade HUD inside canvas
      ctx.font = 'bold 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ef4444';
      ctx.fillText('1UP', 16, 22);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(g.score.toString().padStart(6, '0'), 16, 40);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#22d3ee';
      ctx.fillText('HIGH SCORE', W / 2, 22);
      ctx.fillStyle = '#facc15';
      ctx.fillText(Math.max(highScoreRef.current, g.score).toString().padStart(6, '0'), W / 2, 40);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('WAVE', W - 16, 22);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(String(g.wave).padStart(2, '0'), W - 16, 40);

      // Aliens
      const frameB = Math.floor(g.animClock) % 2 === 1;
      for (const a of g.aliens) {
        if (!a.alive) continue;
        let sprite = BLUE_SPRITE_A;
        if (a.kind === 'flagship') sprite = frameB ? FLAGSHIP_SPRITE_B : FLAGSHIP_SPRITE_A;
        else if (a.kind === 'red') sprite = frameB ? RED_SPRITE_B : RED_SPRITE_A;
        else if (a.kind === 'purple') sprite = frameB ? PURPLE_SPRITE_B : PURPLE_SPRITE_A;
        else sprite = frameB ? BLUE_SPRITE_B : BLUE_SPRITE_A;

        drawPixelSprite(ctx, sprite, a.x, a.y, 2, a.angle);
      }

      // Bullets
      for (const b of g.bullets) {
        if (b.fromPlayer) {
          ctx.fillStyle = '#facc15';
          ctx.fillRect(Math.round(b.x - 1.5), Math.round(b.y - 7), 3, 12);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(b.x - 0.5), Math.round(b.y - 7), 1, 6);
        } else {
          ctx.fillStyle = '#fb7185';
          ctx.fillRect(Math.round(b.x - 2), Math.round(b.y - 5), 4, 10);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(b.x - 1), Math.round(b.y - 3), 2, 4);
        }
      }

      // Player Ship
      if (g.playerAlive && (g.invulnTimer <= 0 || Math.floor(g.invulnTimer * 14) % 2 === 0)) {
        drawPixelSprite(ctx, PLAYER_SPRITE, g.playerX, PLAYER_Y, 2);
      }

      // Particles
      for (const p of g.particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
      }
      ctx.globalAlpha = 1;

      // Score popups
      ctx.font = 'bold 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      for (const pop of g.popups) {
        ctx.globalAlpha = Math.min(1, pop.life * 1.4);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, Math.round(pop.x), Math.round(pop.y));
      }
      ctx.globalAlpha = 1;

      // Bottom bar: Lives & Stage Flags
      for (let i = 0; i < Math.min(g.lives, 6); i++) {
        drawPixelSprite(ctx, PLAYER_SPRITE, 24 + i * 24, H - 16, 1.3);
      }
      // Classic stage flags on bottom-right
      let remFlags = g.wave;
      let flagX = W - 20;
      while (remFlags >= 10) {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(flagX - 2, H - 24, 2, 16);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(flagX - 10, H - 24, 8, 8);
        flagX -= 14;
        remFlags -= 10;
      }
      while (remFlags >= 5) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(flagX - 2, H - 22, 2, 14);
        ctx.fillStyle = '#22d3ee';
        ctx.fillRect(flagX - 8, H - 22, 6, 7);
        flagX -= 12;
        remFlags -= 5;
      }
      while (remFlags >= 1) {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(flagX - 2, H - 20, 2, 12);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(flagX - 7, H - 20, 5, 6);
        flagX -= 10;
        remFlags -= 1;
      }

      // Wave banner
      if (currentPhase === 'playing' && g.waveBannerTimer > 0) {
        ctx.fillStyle = 'rgba(3, 5, 12, 0.72)';
        ctx.fillRect(W / 2 - 110, H / 2 - 24, 220, 48);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2;
        ctx.strokeRect(W / 2 - 110, H / 2 - 24, 220, 48);
        ctx.font = 'bold 20px "JetBrains Mono", monospace';
        ctx.fillStyle = '#facc15';
        ctx.textAlign = 'center';
        ctx.fillText(`WAVE ${g.wave}`, W / 2, H / 2 + 7);
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [finishGame]);

  // Pointer / Touch handlers for "touch" control mode on canvas
  const handleCanvasPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase !== 'playing' || controls !== 'touch') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const relY = ((e.clientY - rect.top) / rect.height) * H;
    touchTargetXRef.current = relX;
    if (relY < H * 0.65 && e.type === 'pointerdown') {
      keysRef.current.fire = true;
      setTimeout(() => {
        keysRef.current.fire = false;
      }, 90);
    }
  };

  const handleCanvasPointerUp = () => {
    touchTargetXRef.current = null;
  };

  return (
    <section className="arena-section">
      {/* Mode & Controls Bar */}
      <div className="mode-bar">
        {galaxiaModes.map((m) => (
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

        <div className="galaxia-toggles">
          <button
            type="button"
            className={`mode-pill ${controls === 'buttons' ? 'active' : ''}`}
            onClick={() => setControls((c) => (c === 'buttons' ? 'touch' : 'buttons'))}
            title="Changer le mode de contrôle"
          >
            {controls === 'buttons' ? <Gamepad2 size={14} /> : <Hand size={14} />}
            <span className="mode-pill-title">
              {controls === 'buttons' ? 'Boutons' : 'Tactile'}
            </span>
          </button>

          <button
            type="button"
            className={`mode-pill ${autoshot ? 'active' : ''}`}
            onClick={() => setAutoshot((a) => !a)}
            title="Activer / désactiver le tir automatique"
          >
            <Zap size={14} />
            <span className="mode-pill-title">Autoshot {autoshot ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </div>

      {/* Live HUD Strip */}
      <div className="hud-bar">
        <div className="hud-item">
          <span className="hud-label">Score</span>
          <strong className="hud-val mono">{hudScore.toLocaleString('fr-FR')}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Vague</span>
          <strong className="hud-val mono text-cyan">#{hudWave}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Vies</span>
          <strong className="hud-val mono text-gold">{'★'.repeat(Math.max(0, hudLives)) || '0'}</strong>
        </div>
        <div className="hud-item">
          <span className="hud-label">Rythme</span>
          <strong className="hud-val mono">{isFast ? 'FAST' : 'SLOW'}</strong>
        </div>
        {phase === 'playing' || phase === 'paused' ? (
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setPhase((p) => (p === 'playing' ? 'paused' : 'playing'))}
          >
            {phase === 'paused' ? <Play size={14} /> : <Pause size={14} />}
            {phase === 'paused' ? 'Reprendre' : 'Pause'}
          </button>
        ) : null}
      </div>

      {/* Arcade Cabinet Viewport */}
      <div className="galaxia-stage-wrap">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          className="galaxia-canvas"
          onPointerDown={handleCanvasPointer}
          onPointerMove={(e) => {
            if (e.buttons > 0 || e.pointerType === 'touch') handleCanvasPointer(e);
          }}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
        />

        {phase === 'idle' && (
          <div className="arena-overlay">
            <div className="overlay-card galaxia-card">
              <div className="overlay-badge">
                <Sparkles size={14} /> 1 CREDIT · RETRO 80s
              </div>
              <h2>Galaxia Classic</h2>
              <p>
                Défends la galaxie contre les vagues d’envahisseurs ! Détruis les{' '}
                <strong>Flagships jaunes</strong> et leurs <strong>escortes rouges</strong> en plein
                piqué pour décrocher jusqu’à <strong>800 pts</strong> de bonus.
              </p>

              <div className="legend-row">
                <span className="legend-chip">
                  <span className="dot" style={{ background: '#facc15' }} /> Flagship 60–800 pts
                </span>
                <span className="legend-chip">
                  <span className="dot" style={{ background: '#ef4444' }} /> Escorte 50–100 pts
                </span>
                <span className="legend-chip">
                  <span className="dot" style={{ background: '#d946ef' }} /> Émissaire 40–80 pts
                </span>
                <span className="legend-chip">
                  <span className="dot" style={{ background: '#3b82f6' }} /> Drone 30–60 pts
                </span>
              </div>

              <p className="galaxia-keys-hint">
                Clavier : <code>←</code> <code>→</code> ou <code>A</code> <code>D</code> pour
                bouger • <code>Espace</code> pour tirer • <code>P</code> pause
              </p>

              <button type="button" className="btn-primary btn-lg" onClick={startGame}>
                <Play size={18} /> INSERT COIN / JOUER
              </button>
            </div>
          </div>
        )}

        {phase === 'paused' && (
          <div className="arena-overlay">
            <div className="overlay-card">
              <h2>PAUSE</h2>
              <p>Appuie sur P ou clique ci-dessous pour reprendre la partie.</p>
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
                  <small>Vague</small>
                  <strong className="mono">#{summary.wave}</strong>
                </div>
                <div>
                  <small>Éliminés</small>
                  <strong className="mono">{summary.hits}</strong>
                </div>
                <div>
                  <small>Précision</small>
                  <strong className="mono">{summary.accuracy.toFixed(1)}%</strong>
                </div>
                <div>
                  <small>Combo max</small>
                  <strong className="mono">x{summary.maxCombo}</strong>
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

      {/* Arcade On-Screen Controls (like Gazzapper Galaxia Classic) */}
      {controls === 'buttons' && (
        <div className="galaxia-pad">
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
              keysRef.current.fire = true;
            }}
            onPointerUp={() => {
              keysRef.current.fire = false;
            }}
            onPointerLeave={() => {
              keysRef.current.fire = false;
            }}
            onPointerCancel={() => {
              keysRef.current.fire = false;
            }}
          >
            FIRE
          </button>
        </div>
      )}
    </section>
  );
}
