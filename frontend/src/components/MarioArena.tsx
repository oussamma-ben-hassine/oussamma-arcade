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

// === NES PIXEL-ART PALETTE & SPRITE MATRICES ===
const PAL: Record<string, string> = {
  R: '#e52521', // Mario red
  H: '#6b3e11', // Brown hair / boots / goomba
  S: '#fcbd80', // Skin peach
  B: '#049cd8', // Overalls blue
  Y: '#fbd000', // Gold / coin / button
  W: '#ffffff', // White
  K: '#000000', // Black
  G: '#43b047', // Green koopa / pipe
  L: '#80d010', // Light green
  O: '#ff8800', // Fire orange
  T: '#e8c170', // Tan stem
};

// Small Mario (12x16)
const MARIO_IDLE = [
  '...RRRRR....',
  '..RRRRRRRRR.',
  '..HHHSSHSH..',
  '.HSHSSSHSSS.',
  '.HSHHSSSHSS.',
  '.HHSSSSHHHH.',
  '...SSSSSSS..',
  '..RRBRRR....',
  '.RRRBRRBRRR.',
  'RRRRBBBBBRRR',
  'SSRYBBBBYRSS',
  'SSSBBBBBBSSS',
  'SSBBBBBBBBSS',
  '..BBB..BBB..',
  '.HHH....HHH.',
  'HHHH....HHHH',
];

const MARIO_WALK = [
  '...RRRRR....',
  '..RRRRRRRRR.',
  '..HHHSSHSH..',
  '.HSHSSSHSSS.',
  '.HSHHSSSHSS.',
  '.HHSSSSHHHH.',
  '...SSSSSSS..',
  '..RRRBRR....',
  '.RRRRBBRRRR.',
  '.SSRRBBBRSS.',
  '..SSBBBBBB..',
  '...BBBBBB...',
  '..BBB..BBB..',
  '.HHH....HHH.',
  'HHHH........',
  '............',
];

const MARIO_JUMP = [
  '...RRRRR..SS',
  '..RRRRRRRRSS',
  '..HHHSSHSHSS',
  '.HSHSSSHSSRR',
  '.HSHHSSSHSRR',
  '.HHSSSSHHHH.',
  '...SSSSSSS..',
  '..RRRRBRRR..',
  '.RRRRRBBBR..',
  'SSRRRRBBBB..',
  'SS..BBBBBB..',
  '....BBBBBBB.',
  '...BBB...BBB',
  '..HHH....HHH',
  '.HHHH.......',
  '............',
];

// Goomba (14x14)
const GOOMBA_A = [
  '.....HHHH.....',
  '....HHHHHH....',
  '...HHHHHHHH...',
  '..HHHHHHHHHH..',
  '.HHKKHHHHKKHH.',
  '.HHWKHHHHKWHH.',
  '.HHWKKKKKKWHH.',
  'HHHHHHHHHHHHHH',
  '..HHHHHHHHHH..',
  '....TTTTTT....',
  '...TTTTTTTT...',
  '..KKKTTTTKKK..',
  '.KKKKK..KKKKK.',
  '.KKKKK..KKKKK.',
];

const GOOMBA_B = [
  '.....HHHH.....',
  '....HHHHHH....',
  '...HHHHHHHH...',
  '..HHHHHHHHHH..',
  '.HHKKHHHHKKHH.',
  '.HHWKHHHHKWHH.',
  '.HHWKKKKKKWHH.',
  'HHHHHHHHHHHHHH',
  '..HHHHHHHHHH..',
  '....TTTTTT....',
  '...TTTTTTTT...',
  '..KKKTTTT...',
  '.KKKKK..KKKKK.',
  '........KKKKK.',
];

// Koopa Troopa (14x18)
const KOOPA_SPRITE = [
  '.........GGG..',
  '........GGGGG.',
  '.......GGWKKG.',
  '.......GGWKKG.',
  '.......GGGGGG.',
  '..GGGG..TTTT..',
  '.GGGGGGTTTT...',
  'GGLGLGGTTT....',
  'GGGGGGLGTT....',
  'GGGGGGGGTT....',
  '.GGGGGGGT.....',
  '..TTTTTT......',
  '..TT..TT......',
  '.OOO..OOO.....',
];

const KOOPA_SHELL = [
  '...GGGGGG...',
  '.GGGGGGGGGG.',
  'GGLGGLGGGLGG',
  'GGGGGGGGGGGG',
  'GTTTTTTTGGGG',
  '.TTTTTTTTTT.',
];

const MUSHROOM_SPRITE = [
  '....RRRRRR....',
  '..RRRRRRRRRR..',
  '.RRWWRRRRWWWR.',
  'RRWWWRRRRWWWRR',
  'RRRRRRRRRRRRRR',
  'RRWWRRRRRRWWRR',
  '.RRRRRRRRRRRR.',
  '...TTTTTTTT...',
  '..TTTKKTTKKTT.',
  '..TTTTTTTTTTT.',
  '...TTTTTTTT...',
];

const FLOWER_SPRITE = [
  '...OOOOOO...',
  '.OORWWWWROO.',
  'OORWYYYYWROO',
  'OORWYYYYWROO',
  '.OORWWWWROO.',
  '...OOOOOO...',
  '.....GG.....',
  '.GG..GG..GG.',
  'GGGGGGGGGGGG',
  '..GGGGGGGG..',
];

function drawSprite(
  ctx: CanvasRenderingContext2D,
  matrix: string[],
  x: number,
  y: number,
  w: number,
  h: number,
  flipX: boolean,
  fireMario = false,
) {
  const rows = matrix.length;
  const cols = matrix[0].length;
  const sx = w / cols;
  const sy = h / rows;

  ctx.save();
  ctx.translate(Math.round(x + (flipX ? w : 0)), Math.round(y));
  if (flipX) ctx.scale(-1, 1);

  for (let r = 0; r < rows; r++) {
    const row = matrix[r];
    for (let c = 0; c < cols; c++) {
      const ch = row[c];
      if (ch === '.') continue;
      let color = PAL[ch];
      if (fireMario) {
        if (ch === 'R') color = '#ffffff';
        else if (ch === 'B') color = '#e52521';
      }
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(Math.floor(c * sx), Math.floor(r * sy), Math.ceil(sx), Math.ceil(sy));
    }
  }
  ctx.restore();
}

interface LevelDef {
  name: string;
  sky: string;
  groundColor: string;
  groundTop: string;
  brickColor: string;
  isNight: boolean;
  map: string[];
}

// Iconic World 1-1 opening + 1-2 Cavern + 1-3 Fortress
const LEVELS: LevelDef[] = [
  {
    name: '1-1',
    sky: '#5c94fc',
    groundColor: '#c84c0c',
    groundTop: '#f0a068',
    brickColor: '#b84818',
    isNight: false,
    map: [
      '....................................................................................................',
      '....................................................................................................',
      '....................................................................................................',
      '...................M...................................................................F............',
      '..........................................BBBBBBBB..BBB?.......C.C.....................F............',
      '............?....B?B?B........................................BBBBB....................F............',
      '...............................Tt...........Tt...................................Tt....F............',
      '.....................Tt........Pp...........Pp.......G.....K.......G......#......Pp....F............',
      '.............Tt......Pp........Pp...........Pp...........BBBB............##......Pp....F............',
      '..G..........Pp..G...Pp...G....Pp....G......Pp....G.....................###..G...Pp....F............',
      '#############Pp######Pp########Pp###########Pp#########..########..########..######..###############',
      '#############Pp######Pp########Pp###########Pp#########..########..########..######..###############',
    ],
  },
  {
    name: '1-2',
    sky: '#080c18',
    groundColor: '#0060a8',
    groundTop: '#48b0f8',
    brickColor: '#1d4ed8',
    isNight: true,
    map: [
      '....................................................................................................',
      '....................................................................................................',
      '.......................................................................................F............',
      '.......BBBBBBBB..................C.C.C...........................M?B...................F............',
      '................................BBBBBBB..............BB?B..............................F............',
      '............M?B....................................................C.C.................F............',
      '....?..................Tt.............K...........................BBBBB.......Tt.......F............',
      '.......................Pp....G.............G.....G.......K....................Pp.......F............',
      '.............Tt........Pp...........BBBB..................................#...Pp.......F............',
      '..G.....K....Pp...G....Pp....G.............K....G.............G....K.....##...Pp.......F............',
      '#############Pp########Pp########..#################..#################..##..###..##################',
      '#############Pp########Pp########..#################..#################..##..###..##################',
    ],
  },
  {
    name: '1-3',
    sky: '#2c1654',
    groundColor: '#7c2d12',
    groundTop: '#fb923c',
    brickColor: '#9a3412',
    isNight: true,
    map: [
      '....................................................................................................',
      '.......................................................................................F............',
      '..............................C.C.C....................................................F............',
      '............?M?..............BBBBBBB.............?M?...................................F............',
      '....C.C.............BB?B......................................C.C......................F............',
      '...BBBB....................................BBBB..............BBBBB.....................F............',
      '............G.............Tt.........K..............G...................Tt.............F............',
      '.G..............K.........Pp...G...........G.............K..............Pp.............F............',
      '.......BBB................Pp.........BBB........BBBB................#...Pp.............F............',
      '..............G.....K.....Pp....................G.......K..........##...Pp.............F............',
      '#####..##########..#######Pp..############..#############..######..##..###..########################',
      '#####..##########..#######Pp..############..#############..######..##..###..########################',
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

interface PowerUp {
  kind: 'mushroom' | 'flower';
  x: number;
  y: number;
  vx: number;
  vy: number;
  emergeY: number;
  alive: boolean;
}

interface Fireball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

interface BlockBump {
  r: number;
  c: number;
  timer: number;
}

interface PopCoin {
  x: number;
  y: number;
  vy: number;
  life: number;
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
  return (
    ch === '#' ||
    ch === 'B' ||
    ch === '?' ||
    ch === 'M' ||
    ch === 'U' ||
    ch === 'T' ||
    ch === 't' ||
    ch === 'P' ||
    ch === 'p'
  );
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
  const [isFireState, setIsFireState] = useState(false);
  const [summary, setSummary] = useState<{
    score: number;
    coins: number;
    world: string;
    hits: number;
    submitResult: SubmitScoreResponse | null;
    submitting: boolean;
  } | null>(null);

  const keysRef = useRef<{ left: boolean; right: boolean; jump: boolean; fire: boolean }>({
    left: false,
    right: false,
    jump: false,
    fire: false,
  });
  const jumpPressedRef = useRef(false);
  const firePressedRef = useRef(false);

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
    cols: 100,
    flagCol: 87,
    enemies: [] as Enemy[],
    powerups: [] as PowerUp[],
    fireballs: [] as Fireball[],
    bumps: [] as BlockBump[],
    popCoins: [] as PopCoin[],
    popups: [] as Popup[],
    particles: [] as Particle[],
    player: {
      x: 64,
      y: 8 * TILE,
      vx: 0,
      vy: 0,
      w: 24,
      h: 30,
      big: false,
      fire: false,
      facing: 1,
      onGround: false,
      coyoteTimer: 0,
      jumpBuffer: 0,
      invulnTimer: 0,
      fireCooldown: 0,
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
    g.powerups = [];
    g.fireballs = [];
    g.bumps = [];
    g.popCoins = [];
    g.popups = [];
    g.particles = [];
    g.flagCol = g.cols - 13;
    let eid = 1;
    const speedBoost = 1 + Math.min(g.loopCount, 3) * 0.15;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < g.cols; c++) {
        const ch = g.grid[r][c];
        if (ch === 'F') g.flagCol = c;
        if (ch === 'G') {
          g.grid[r][c] = '.';
          g.enemies.push({
            id: eid++,
            kind: 'goomba',
            x: c * TILE + 2,
            y: r * TILE + 4,
            vx: -58 * speedBoost,
            vy: 0,
            w: 28,
            h: 28,
            state: 'walk',
            timer: 0,
            alive: true,
          });
        } else if (ch === 'K') {
          g.grid[r][c] = '.';
          g.enemies.push({
            id: eid++,
            kind: 'koopa',
            x: c * TILE + 2,
            y: r * TILE - 4,
            vx: -64 * speedBoost,
            vy: 0,
            w: 28,
            h: 36,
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
    g.player.h = g.player.big ? 44 : 30;
    g.camX = 0;
    g.timeLeft = isSpeedrunRef.current ? 150 : 240;

    setHudWorld(`${g.loopCount + 1}-${(idx % LEVELS.length) + 1}`);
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
    g.player.fire = false;
    g.player.invulnTimer = 0;
    g.startTimeMs = performance.now();
    g.activeMode = activeMode;
    loadLevel(0);

    setHudScore(0);
    setHudCoins(0);
    setHudLives(3);
    setIsFireState(false);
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
        if (!keysRef.current.jump) jumpPressedRef.current = true;
        keysRef.current.jump = true;
        e.preventDefault();
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyX') {
        if (!keysRef.current.fire) firePressedRef.current = true;
        keysRef.current.fire = true;
      } else if (e.code === 'KeyP') {
        setPhase((p) => (p === 'playing' ? 'paused' : p === 'paused' ? 'playing' : p));
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') keysRef.current.left = false;
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') keysRef.current.right = false;
      else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'KeyZ') {
        keysRef.current.jump = false;
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyX') {
        keysRef.current.fire = false;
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

    const addScore = (pts: number, x?: number, y?: number, color = '#fbd000') => {
      const g = gameRef.current;
      g.score += pts;
      setHudScore(g.score);
      if (x !== undefined && y !== undefined) {
        g.popups.push({ x, y, text: `${pts}`, color, life: 0.85 });
      }
    };

    const addCoin = (x?: number, y?: number) => {
      const g = gameRef.current;
      g.coins += 1;
      g.hits += 1;
      if (g.coins % 100 === 0) {
        g.lives += 1;
        setHudLives(g.lives);
        sound.extraLife();
        if (x !== undefined && y !== undefined) {
          g.popups.push({ x, y: y - 16, text: '1UP!', color: '#4ade80', life: 1.1 });
        }
      }
      setHudCoins(g.coins);
      addScore(200, x, y, '#fbd000');
      sound.marioCoin();
    };

    const killPlayer = () => {
      const g = gameRef.current;
      const p = g.player;
      if (p.dead || p.invulnTimer > 0 || p.flagClear) return;
      if (p.big || p.fire) {
        p.big = false;
        p.fire = false;
        setIsFireState(false);
        p.h = 30;
        p.y += 14;
        p.invulnTimer = 2.0;
        sound.marioBump();
        return;
      }
      p.dead = true;
      p.deadTimer = 1.35;
      p.vx = 0;
      p.vy = -360;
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
        const row = g.grid[r];
        if (!row) continue;
        for (let c = left; c <= right; c++) {
          if (c < 0 || c >= g.cols) continue;
          const ch = row[c];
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
          p.y = Math.min(10 * TILE - p.h, p.y + 185 * dt);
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
          g.timeLeft -= dt;
          setHudTime(Math.max(0, Math.ceil(g.timeLeft)));
          if (g.timeLeft <= 0) killPlayer();

          if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
          if (p.fireCooldown > 0) p.fireCooldown = Math.max(0, p.fireCooldown - dt);
          if (p.onGround) {
            p.coyoteTimer = 0.09;
            p.stompCombo = 0;
          } else {
            p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
          }

          if (jumpPressedRef.current) {
            p.jumpBuffer = 0.1;
            jumpPressedRef.current = false;
          } else {
            p.jumpBuffer = Math.max(0, p.jumpBuffer - dt);
          }

          // Fireball throw!
          if (firePressedRef.current) {
            firePressedRef.current = false;
            if (p.fire && p.fireCooldown <= 0 && g.fireballs.length < 2) {
              g.fireballs.push({
                x: p.x + (p.facing > 0 ? p.w : -8),
                y: p.y + 14,
                vx: p.facing * 380,
                vy: 40,
                life: 2.2,
              });
              p.fireCooldown = 0.22;
              sound.marioFireball();
            }
          }

          // Horizontal movement
          const maxSpd = (keysRef.current.fire ? 265 : 215) * mult;
          const accel = 1380 * mult;
          if (keysRef.current.left && !keysRef.current.right) {
            p.vx = Math.max(-maxSpd, p.vx - accel * dt);
            p.facing = -1;
          } else if (keysRef.current.right && !keysRef.current.left) {
            p.vx = Math.min(maxSpd, p.vx + accel * dt);
            p.facing = 1;
          } else {
            const friction = 1220 * dt;
            if (Math.abs(p.vx) <= friction) p.vx = 0;
            else p.vx -= Math.sign(p.vx) * friction;
          }

          if (Math.abs(p.vx) > 20 && p.onGround) {
            p.animFrame += dt * (Math.abs(p.vx) * 0.065);
          }

          // Jump (NES-faithful ~4.7 tiles max height so 3-4 tile pipes & high blocks are reachable)
          if (p.jumpBuffer > 0 && p.coyoteTimer > 0) {
            p.vy = -600 * (isSpeedrunRef.current ? 1.04 : 1);
            p.onGround = false;
            p.coyoteTimer = 0;
            p.jumpBuffer = 0;
            sound.marioJump(p.big);
          }
          if (!keysRef.current.jump && p.vy < -280) {
            p.vy += 900 * dt;
          }

          p.vy = Math.min(720, p.vy + 1200 * dt);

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
          for (const h of collideTileBox(p.x, p.y, p.w, p.h)) {
            if (p.vx > 0) p.x = h.c * TILE - p.w;
            else if (p.vx < 0) p.x = (h.c + 1) * TILE;
            p.vx = 0;
          }

          // Move Y
          p.y += p.vy * dt;
          p.onGround = false;
          for (const h of collideTileBox(p.x, p.y, p.w, p.h)) {
            if (p.vy > 0) {
              p.y = h.r * TILE - p.h;
              p.vy = 0;
              p.onGround = true;
            } else if (p.vy < 0) {
              p.y = (h.r + 1) * TILE;
              p.vy = 0;
              g.bumps.push({ r: h.r, c: h.c, timer: 0.14 });
              if (h.ch === '?') {
                g.grid[h.r][h.c] = 'U';
                g.popCoins.push({
                  x: h.c * TILE + 8,
                  y: (h.r - 1) * TILE,
                  vy: -260,
                  life: 0.45,
                });
                addCoin(h.c * TILE + 16, h.r * TILE - 12);
              } else if (h.ch === 'M') {
                g.grid[h.r][h.c] = 'U';
                const kind = p.big ? 'flower' : 'mushroom';
                g.powerups.push({
                  kind,
                  x: h.c * TILE + 2,
                  y: h.r * TILE,
                  vx: kind === 'mushroom' ? 88 : 0,
                  vy: 0,
                  emergeY: (h.r - 1) * TILE + 4,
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
                    vx: (Math.random() - 0.5) * 200,
                    vy: -140 - Math.random() * 140,
                    color: def.brickColor,
                    life: 0.45,
                    size: 6,
                  });
                }
              } else {
                sound.marioBump();
              }
            }
          }

          // Coins & Flagpole
          const pcL = Math.floor(p.x / TILE);
          const pcR = Math.floor((p.x + p.w) / TILE);
          const prT = Math.floor(p.y / TILE);
          const prB = Math.floor((p.y + p.h) / TILE);
          for (let r = prT; r <= prB; r++) {
            if (r < 0 || r >= ROWS) continue;
            const row = g.grid[r];
            if (!row) continue;
            for (let c = pcL; c <= pcR; c++) {
              if (c < 0 || c >= g.cols) continue;
              const tile = row[c];
              if (tile === 'C') {
                row[c] = '.';
                addCoin(c * TILE + 16, r * TILE);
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

          if (p.y > H + 32) {
            p.big = false;
            p.fire = false;
            setIsFireState(false);
            killPlayer();
          }

          // Power-ups update
          for (const m of g.powerups) {
            if (!m.alive) continue;
            if (m.y > m.emergeY) {
              m.y = Math.max(m.emergeY, m.y - 60 * dt);
            } else if (m.kind === 'mushroom') {
              m.vy = Math.min(500, m.vy + 980 * dt);
              m.x += m.vx * dt;
              for (const h of collideTileBox(m.x, m.y, 26, 26)) {
                if (m.vx > 0) m.x = h.c * TILE - 26;
                else m.x = (h.c + 1) * TILE;
                m.vx *= -1;
              }
              m.y += m.vy * dt;
              for (const h of collideTileBox(m.x, m.y, 26, 26)) {
                if (m.vy > 0) {
                  m.y = h.r * TILE - 26;
                  m.vy = 0;
                }
              }
              if (m.y > H + 20) m.alive = false;
            }

            if (
              m.alive &&
              p.x < m.x + 26 &&
              p.x + p.w > m.x &&
              p.y < m.y + 26 &&
              p.y + p.h > m.y
            ) {
              m.alive = false;
              g.hits += 1;
              if (m.kind === 'mushroom') {
                if (!p.big) {
                  p.big = true;
                  p.y -= 14;
                  p.h = 44;
                }
              } else {
                p.big = true;
                p.fire = true;
                p.h = 44;
                setIsFireState(true);
              }
              addScore(1000, m.x + 13, m.y, '#4ade80');
              sound.marioPowerUp();
            }
          }

          // Fireballs update
          const nextFireballs: Fireball[] = [];
          for (const fb of g.fireballs) {
            fb.life -= dt;
            if (fb.life <= 0) continue;
            fb.vy = Math.min(480, fb.vy + 1150 * dt);
            fb.x += fb.vx * dt;
            const xh = collideTileBox(fb.x, fb.y, 10, 10);
            if (xh.length > 0) continue; // fizzle on wall
            fb.y += fb.vy * dt;
            for (const yh of collideTileBox(fb.x, fb.y, 10, 10)) {
              if (fb.vy > 0) {
                fb.y = yh.r * TILE - 10;
                fb.vy = -290;
              } else {
                fb.y = (yh.r + 1) * TILE;
                fb.vy = 60;
              }
            }
            if (fb.y > H + 10) continue;

            let hitEnemy = false;
            for (const e of g.enemies) {
              if (!e.alive || e.state === 'squashed') continue;
              if (fb.x < e.x + e.w && fb.x + 10 > e.x && fb.y < e.y + e.h && fb.y + 10 > e.y) {
                e.alive = false;
                hitEnemy = true;
                g.hits += 1;
                addScore(200, e.x + 14, e.y, '#ff8800');
                sound.marioStomp();
                break;
              }
            }
            if (!hitEnemy) nextFireballs.push(fb);
          }
          g.fireballs = nextFireballs;

          // Enemies update
          for (const e of g.enemies) {
            if (!e.alive) continue;
            if (e.x > g.camX + W + 180 || e.x < g.camX - 240) continue;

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
                  addScore(200, other.x + 14, other.y, '#22d3ee');
                  sound.marioStomp();
                }
              }
            }

            if (
              p.x < e.x + e.w - 3 &&
              p.x + p.w > e.x + 3 &&
              p.y < e.y + e.h &&
              p.y + p.h > e.y
            ) {
              const stomping = p.vy > 20 && p.y + p.h - p.vy * dt <= e.y + e.h * 0.55;
              if (e.state === 'shell_idle') {
                e.state = 'shell_slide';
                e.vx = p.x + p.w / 2 < e.x + e.w / 2 ? 310 : -310;
                sound.marioStomp();
              } else if (stomping) {
                p.vy = -345;
                p.stompCombo += 1;
                g.hits += 1;
                const pts = Math.min(800, 100 * Math.pow(2, p.stompCombo - 1));
                addScore(pts, e.x + 14, e.y, '#22d3ee');
                sound.marioStomp();
                if (e.kind === 'goomba') {
                  e.state = 'squashed';
                  e.timer = 0.35;
                  e.vx = 0;
                } else {
                  e.state = 'shell_idle';
                  e.vx = 0;
                  e.h = 22;
                  e.y += 14;
                }
              } else {
                killPlayer();
              }
            }
          }

          const targetCam = Math.max(0, Math.min(g.cols * TILE - W, p.x - W * 0.38));
          g.camX += (targetCam - g.camX) * Math.min(1, dt * 10);
        }
      }

      // Animations
      g.bumps = g.bumps.filter((b) => {
        b.timer -= dt;
        return b.timer > 0;
      });
      g.popCoins = g.popCoins.filter((pc) => {
        pc.y += pc.vy * dt;
        pc.vy += 900 * dt;
        pc.life -= dt;
        return pc.life > 0;
      });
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

      // Clouds & Hills
      ctx.fillStyle = def.isNight ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.9)';
      for (let i = 0; i < 8; i++) {
        const cx = ((i * 270 - g.camX * 0.35) % (W + 240)) - 70;
        const cy = 52 + (i % 3) * 30;
        ctx.fillRect(cx, cy, 52, 16);
        ctx.fillRect(cx + 12, cy - 10, 28, 12);
      }

      if (!def.isNight) {
        ctx.fillStyle = '#22c55e';
        for (let i = 0; i < 7; i++) {
          const hx = ((i * 330 - g.camX * 0.5) % (W + 260)) - 80;
          ctx.beginPath();
          ctx.arc(hx + 52, 10 * TILE, 54, Math.PI, 0);
          ctx.fill();
        }
      }

      ctx.save();
      ctx.translate(-Math.round(g.camX), 0);

      // Castle behind flagpole!
      const castleX = (g.flagCol + 4) * TILE;
      const castleY = 6 * TILE;
      ctx.fillStyle = def.brickColor;
      ctx.fillRect(castleX, castleY + 32, 96, 96);
      ctx.fillRect(castleX + 16, castleY, 64, 32);
      // Battlements
      ctx.fillStyle = '#000000';
      ctx.fillRect(castleX + 36, castleY + 80, 24, 48);
      for (let bx = 0; bx < 96; bx += 24) {
        ctx.fillStyle = def.brickColor;
        ctx.fillRect(castleX + bx, castleY + 22, 14, 10);
      }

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
          const bump = g.bumps.find((b) => b.r === r && b.c === c);
          const bumpOff = bump ? -Math.sin((bump.timer / 0.14) * Math.PI) * 8 : 0;
          const tx = c * TILE;
          const ty = r * TILE + bumpOff;

          if (ch === '#') {
            ctx.fillStyle = def.groundColor;
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.fillStyle = def.groundTop;
            ctx.fillRect(tx, ty, TILE, 4);
            ctx.fillStyle = '#000000';
            ctx.fillRect(tx, ty + 15, TILE, 2);
            ctx.fillRect(tx + 15, ty + 4, 2, 11);
            ctx.fillRect(tx + 7, ty + 17, 2, 15);
            ctx.fillRect(tx + 24, ty + 17, 2, 15);
          } else if (ch === 'B') {
            ctx.fillStyle = def.brickColor;
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.fillStyle = def.groundTop;
            ctx.fillRect(tx, ty, TILE, 3);
            ctx.fillStyle = '#000000';
            ctx.fillRect(tx, ty + 15, TILE, 2);
            ctx.fillRect(tx + 15, ty, 2, 15);
            ctx.fillRect(tx + 7, ty + 17, 2, 15);
            ctx.fillRect(tx + 24, ty + 17, 2, 15);
          } else if (ch === '?' || ch === 'M') {
            ctx.fillStyle = shimmer ? '#fbd000' : '#f59e0b';
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.fillStyle = '#78350f';
            ctx.fillRect(tx, ty, TILE, 2);
            ctx.fillRect(tx, ty + TILE - 2, TILE, 2);
            ctx.fillRect(tx, ty, 2, TILE);
            ctx.fillRect(tx + TILE - 2, ty, 2, TILE);
            ctx.fillRect(tx + 4, ty + 4, 2, 2);
            ctx.fillRect(tx + TILE - 6, ty + 4, 2, 2);
            ctx.fillRect(tx + 4, ty + TILE - 6, 2, 2);
            ctx.fillRect(tx + TILE - 6, ty + TILE - 6, 2, 2);
            ctx.font = 'bold 20px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('?', tx + 16, ty + 23);
          } else if (ch === 'U') {
            ctx.fillStyle = '#92400e';
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 2;
            ctx.strokeRect(tx + 1, ty + 1, TILE - 2, TILE - 2);
          } else if (ch === 'T' || ch === 't' || ch === 'P' || ch === 'p') {
            ctx.fillStyle = '#43b047';
            ctx.fillRect(tx, ty, TILE, TILE);
            ctx.fillStyle = '#80d010';
            ctx.fillRect(tx + 4, ty, 7, TILE);
            ctx.fillStyle = '#14532d';
            ctx.fillRect(tx + TILE - 6, ty, 6, TILE);
            if (ch === 'T' || ch === 't') {
              ctx.fillStyle = '#43b047';
              ctx.fillRect(tx - 2, ty, TILE + 4, 12);
              ctx.fillStyle = '#80d010';
              ctx.fillRect(tx + 2, ty + 2, 8, 8);
              ctx.strokeStyle = '#000000';
              ctx.lineWidth = 2;
              ctx.strokeRect(tx - 2, ty, TILE + 4, 12);
            }
          } else if (ch === 'C') {
            const cw = shimmer ? 14 : 6;
            ctx.fillStyle = '#fbd000';
            ctx.fillRect(tx + 16 - cw / 2, ty + 6, cw, 20);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(tx + 16 - cw / 4, ty + 9, Math.max(2, cw / 3), 12);
          } else if (ch === 'F') {
            ctx.fillStyle = '#e2e8f0';
            ctx.fillRect(tx + 14, ty, 4, TILE);
            if (r === 2 || r === 1 || r === 3) {
              if (!row[c - 1] || g.grid[r - 1]?.[c] !== 'F') {
                ctx.fillStyle = '#43b047';
                ctx.beginPath();
                ctx.arc(tx + 16, ty, 7, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#e52521';
                ctx.fillRect(tx - 10, ty + 4, 24, 16);
              }
            }
          }
        }
      }

      // Popping coins
      for (const pc of g.popCoins) {
        ctx.fillStyle = '#fbd000';
        ctx.fillRect(Math.round(pc.x + 2), Math.round(pc.y), 12, 18);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(pc.x + 5), Math.round(pc.y + 3), 4, 10);
      }

      // Power-ups (Mushroom & Fire Flower)
      for (const m of g.powerups) {
        if (!m.alive) continue;
        drawSprite(
          ctx,
          m.kind === 'mushroom' ? MUSHROOM_SPRITE : FLOWER_SPRITE,
          m.x,
          m.y,
          26,
          26,
          false,
        );
      }

      // Enemies
      const animB = Math.floor(now / 180) % 2 === 1;
      for (const e of g.enemies) {
        if (!e.alive) continue;
        if (e.kind === 'goomba') {
          if (e.state === 'squashed') {
            ctx.fillStyle = '#6b3e11';
            ctx.fillRect(Math.round(e.x), Math.round(e.y + 18), e.w, 10);
          } else {
            drawSprite(ctx, animB ? GOOMBA_B : GOOMBA_A, e.x, e.y, e.w, e.h, false);
          }
        } else if (e.state === 'shell_idle' || e.state === 'shell_slide') {
          drawSprite(ctx, KOOPA_SHELL, e.x, e.y, e.w, e.h, false);
        } else {
          drawSprite(ctx, KOOPA_SPRITE, e.x, e.y, e.w, e.h, e.vx > 0);
        }
      }

      // Fireballs
      for (const fb of g.fireballs) {
        ctx.fillStyle = '#ff8800';
        ctx.beginPath();
        ctx.arc(Math.round(fb.x + 5), Math.round(fb.y + 5), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fbd000';
        ctx.fillRect(Math.round(fb.x + 3), Math.round(fb.y + 3), 4, 4);
      }

      // Mario
      if (p.invulnTimer <= 0 || Math.floor(p.invulnTimer * 14) % 2 === 0) {
        const sprite = !p.onGround
          ? MARIO_JUMP
          : Math.abs(p.vx) > 15 && Math.floor(p.animFrame) % 2 === 1
            ? MARIO_WALK
            : MARIO_IDLE;
        drawSprite(ctx, sprite, p.x, p.y, p.w, p.h, p.facing < 0, p.fire);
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
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`MARIO ${g.score.toString().padStart(6, '0')}`, 14, 24);
      ctx.fillStyle = '#fbd000';
      ctx.fillText(`COINS ×${String(g.coins).padStart(2, '0')}`, 170, 24);
      ctx.fillStyle = '#22d3ee';
      ctx.fillText(`WORLD ${g.loopCount + 1}-${(g.levelIdx % LEVELS.length) + 1}`, 315, 24);
      ctx.fillStyle = '#fb7185';
      ctx.fillText(`♥ ×${Math.max(0, g.lives)}`, 445, 24);
      ctx.textAlign = 'right';
      ctx.fillStyle = g.timeLeft <= 30 ? '#e52521' : '#ffffff';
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
                <Sparkles size={14} /> NES 8-BIT · 3 MONDES
              </div>
              <h2>Super Mario Bros</h2>
              <p>
                Saute sur les <strong>Goombas</strong> et <strong>Koopas</strong>, attrape le{' '}
                <strong>Super Champignon</strong> et la <strong>Fleur de Feu</strong>, et atteins le
                drapeau du château !
              </p>
              <button type="button" className="btn-primary btn-lg" onClick={startGame}>
                <Play size={18} /> START WORLD 1-1
              </button>
              <p className="galaxia-keys-hint">
                Clavier : <code>←</code> <code>→</code> ou <code>A</code> <code>D</code> •{' '}
                <code>Espace</code> saut • <code>Shift</code> / <code>X</code> sprint & feu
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
        <div className="galaxia-pad-move">
          {isFireState && (
            <button
              type="button"
              className="arcade-btn"
              onPointerDown={() => {
                if (!keysRef.current.fire) firePressedRef.current = true;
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
              🔥
            </button>
          )}
          <button
            type="button"
            className="arcade-btn fire"
            onPointerDown={() => {
              if (!keysRef.current.jump) jumpPressedRef.current = true;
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
      </div>
    </section>
  );
}
