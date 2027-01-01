import type { AssistantState } from '@shared/assistant'
import { BANDS, readBands } from './audio'

type Rgb = [number, number, number]

/** What sets one state's look apart. Moving between states blends these numbers. */
interface Look {
  color: Rgb
  accent: Rgb
  /** Overall brightness. */
  glow: number
  /** Turns per minute, roughly. */
  spin: number
  /** Size against the resting sphere. */
  scale: number
  /** 1 is a full sphere, near 0 is a flat disc. */
  height: number
  /** How far points wander off the surface. */
  scatter: number
  /** How strongly sound pushes the surface and the outer bars. */
  react: number
  /** Speed of the orbiting satellites. */
  orbit: number
  /** Ripples: negative moves inward, positive outward. */
  ripple: number
  /** How closed the outer ring is. */
  ring: number
}

const LOOKS: Record<AssistantState, Look> = {
  standby: { color: [64, 170, 235], accent: [120, 220, 255], glow: 0.62, spin: 1, scale: 1, height: 1, scatter: 0.012, react: 0, orbit: 0.35, ripple: 0, ring: 0.72 },
  listening: { color: [70, 232, 255], accent: [205, 250, 255], glow: 1, spin: 1.6, scale: 1.06, height: 1, scatter: 0.02, react: 1, orbit: 0.5, ripple: -1, ring: 1 },
  thinking: { color: [58, 118, 255], accent: [120, 225, 255], glow: 0.92, spin: 9, scale: 0.84, height: 1, scatter: 0.13, react: 0, orbit: 4.2, ripple: 0, ring: 0.38 },
  speaking: { color: [96, 214, 255], accent: [255, 255, 255], glow: 1.12, spin: 2.2, scale: 1.02, height: 1, scatter: 0.02, react: 1.35, orbit: 0.8, ripple: 1, ring: 1 },
  muted: { color: [92, 116, 142], accent: [226, 168, 92], glow: 0.55, spin: 0.35, scale: 1.02, height: 0.07, scatter: 0, react: 0, orbit: 0, ripple: 0, ring: 0.2 },
  error: { color: [255, 92, 72], accent: [255, 188, 140], glow: 0.85, spin: 0.5, scale: 0.94, height: 1, scatter: 0.07, react: 0, orbit: 0.12, ripple: 0, ring: 0.52 }
}

const TAU = Math.PI * 2
const DEPTHS = 6
const rgba = ([r, g, b]: Rgb, alpha: number): string =>
  `rgba(${r | 0},${g | 0},${b | 0},${Math.min(1, Math.max(0, alpha)).toFixed(3)})`

/** An evenly spread sphere of triangles, made by splitting an icosahedron. */
function buildSphere(splits: number): { points: Float32Array; edges: Uint16Array } {
  const t = (1 + Math.sqrt(5)) / 2
  const vertices: number[][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
    [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]
  ].map(unit)
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
  ]
  const middles = new Map<string, number>()
  const middle = (a: number, b: number): number => {
    const key = a < b ? `${a}/${b}` : `${b}/${a}`
    const known = middles.get(key)
    if (known !== undefined) return known
    vertices.push(unit(vertices[a]!.map((value, i) => value + vertices[b]![i]!)))
    middles.set(key, vertices.length - 1)
    return vertices.length - 1
  }
  for (let split = 0; split < splits; split++) {
    faces = faces.flatMap(([a, b, c]) => {
      const ab = middle(a!, b!)
      const bc = middle(b!, c!)
      const ca = middle(c!, a!)
      return [[a!, ab, ca], [b!, bc, ab], [c!, ca, bc], [ab, bc, ca]]
    })
  }
  const edges = new Set<string>()
  for (const [a, b, c] of faces) {
    for (const [p, q] of [[a!, b!], [b!, c!], [c!, a!]]) edges.add(p! < q! ? `${p}/${q}` : `${q}/${p}`)
  }
  return {
    points: new Float32Array(vertices.flat()),
    edges: new Uint16Array([...edges].flatMap((edge) => edge.split('/').map(Number)))
  }
}

function unit(v: number[]): number[] {
  const length = Math.hypot(...v)
  return v.map((value) => value / length)
}

export class CoreEngine {
  private readonly ctx: CanvasRenderingContext2D
  private readonly sphere = buildSphere(3)
  private readonly screen = new Float32Array((this.sphere.points.length / 3) * 3)
  private readonly bands = new Float32Array(BANDS)
  private readonly look: Look = structuredClone(LOOKS.standby)
  private state: AssistantState = 'standby'
  private simulateSound = false
  private calm = false
  private thrifty = false
  private frame = 0
  private lastTime = 0
  private time = 0
  private angle = 0
  private orbitAngle = 0
  private ripplePhase = 0
  private pulse = 0
  /** 0 to 1 while the core powers up after JARVIS opens. */
  private arrival = 0
  private level = 0
  private width = 0
  private height = 0

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!
  }

  /** `simulateSound` is only for trying out a look in Settings, when there is no real sound. */
  setState(state: AssistantState, simulateSound: boolean): void {
    this.state = state
    this.simulateSound = simulateSound
  }

  setCalm(calm: boolean): void {
    this.calm = calm
  }

  /** While another program is in use, a resting core draws half as often, to save power. */
  setThrifty(thrifty: boolean): void {
    this.thrifty = thrifty
  }

  activate(): void {
    this.pulse = 1
  }

  resize(width: number, height: number, pixelRatio: number): void {
    const ratio = Math.min(2, pixelRatio)
    this.width = width
    this.height = height
    this.canvas.width = Math.round(width * ratio)
    this.canvas.height = Math.round(height * ratio)
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.draw()
  }

  start(): void {
    this.lastTime = performance.now()
    const loop = (now: number): void => {
      this.frame = requestAnimationFrame(loop)
      const elapsed = now - this.lastTime
      // Quiet states do not need the full frame rate, which saves battery.
      const resting = (this.state === 'standby' || this.state === 'muted' || this.calm) && this.pulse < 0.01 && this.arrival === 1
      if (resting && elapsed < (this.thrifty ? 62 : 30)) return
      this.lastTime = now
      this.step(Math.min(0.1, elapsed / 1000))
      this.draw()
    }
    this.frame = requestAnimationFrame(loop)
  }

  stop(): void {
    cancelAnimationFrame(this.frame)
  }

  private step(dt: number): void {
    const target = LOOKS[this.state]
    const blend = 1 - Math.exp(-dt * 3.6)
    for (const key of Object.keys(target) as (keyof Look)[]) {
      if (key === 'color' || key === 'accent') {
        for (let i = 0; i < 3; i++) this.look[key][i]! += (target[key][i]! - this.look[key][i]!) * blend
      } else {
        this.look[key] += (target[key] - this.look[key]) * blend
      }
    }

    const motion = this.calm ? 0.15 : 1
    this.time += dt * motion
    this.angle += dt * this.look.spin * 0.105 * motion
    this.orbitAngle += dt * this.look.orbit * motion
    this.ripplePhase = (this.ripplePhase + dt * 0.42 * motion) % 1
    this.pulse *= Math.exp(-dt * 2.2)
    this.arrival = this.calm ? 1 : Math.min(1, this.arrival + dt / 1.5)

    if (this.simulateSound || !readBands(this.bands, this.state)) {
      for (let i = 0; i < BANDS; i++) {
        const wave = Math.sin(this.time * 5.1 + i * 0.7) * Math.sin(this.time * 2.3 + i * 0.23)
        const phrase = 0.55 + 0.45 * Math.sin(this.time * 1.7)
        this.bands[i] = this.simulateSound ? Math.abs(wave) * phrase * (1 - (i / BANDS) * 0.6) : 0
      }
    }
    let sum = 0
    for (const band of this.bands) sum += band
    this.level += (Math.min(1, (sum / BANDS) * 1.8) - this.level) * (1 - Math.exp(-dt * 14))
  }

  private draw(): void {
    const { ctx, width, height, look } = this
    ctx.clearRect(0, 0, width, height)
    if (width < 40 || height < 40) return
    const unitRadius = Math.min(width * 0.27, height * 0.29)
    const breath = this.calm ? 0 : Math.sin(this.time * 0.9) * 0.012
    const grown = 1 - (1 - this.arrival) ** 3
    const radius = unitRadius * (0.55 + 0.45 * grown) * (look.scale + breath + this.level * look.react * 0.07 + this.pulse * 0.1)
    ctx.save()
    ctx.translate(width / 2, height / 2)
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = grown
    this.drawHalo(unitRadius)
    this.drawRipples(unitRadius)
    this.drawDial(unitRadius)
    this.drawSphere(radius)
    this.drawOrbits(unitRadius)
    ctx.restore()
  }

  private drawHalo(r: number): void {
    const { ctx, look } = this
    const strength = look.glow * (1 + this.pulse * 0.9 + this.level * look.react * 0.6)
    const outer = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.9)
    outer.addColorStop(0, rgba(look.color, 0.34 * strength))
    outer.addColorStop(0.35, rgba(look.color, 0.13 * strength))
    outer.addColorStop(0.7, rgba(look.color, 0.035 * strength))
    outer.addColorStop(1, rgba(look.color, 0))
    ctx.fillStyle = outer
    ctx.fillRect(-r * 1.9, -r * 1.9, r * 3.8, r * 3.8)

    const heart = r * (0.34 + this.level * look.react * 0.14)
    ctx.save()
    ctx.scale(1, Math.max(0.12, look.height))
    const inner = ctx.createRadialGradient(0, 0, 0, 0, 0, heart)
    inner.addColorStop(0, rgba(look.accent, 0.75 * strength))
    inner.addColorStop(0.3, rgba(look.color, 0.36 * strength))
    inner.addColorStop(1, rgba(look.color, 0))
    ctx.fillStyle = inner
    ctx.fillRect(-heart, -heart, heart * 2, heart * 2)
    ctx.restore()
  }

  private drawRipples(r: number): void {
    const { ctx, look } = this
    const strength = Math.abs(look.ripple)
    if (strength < 0.03) return
    for (let i = 0; i < 3; i++) {
      const phase = (this.ripplePhase + i / 3) % 1
      const travel = look.ripple < 0 ? 1 - phase : phase
      ctx.beginPath()
      ctx.arc(0, 0, r * (1.36 + travel * 0.42), 0, TAU)
      ctx.strokeStyle = rgba(look.color, strength * Math.sin(phase * Math.PI) * (0.12 + this.level * 0.4))
      ctx.lineWidth = 1.25
      ctx.stroke()
    }
  }

  /** The flat instrument rings around the sphere. */
  private drawDial(r: number): void {
    const { ctx, look } = this
    const glow = look.glow

    // Sound bars. The two halves mirror each other, so low notes meet at the bottom.
    const bars = BANDS * 2
    ctx.lineWidth = Math.max(1, r * 0.009)
    for (let i = 0; i < bars; i++) {
      const band = this.bands[i < BANDS ? i : bars - 1 - i]!
      const reach = band * look.react
      const at = Math.PI / 2 + ((i + 0.5) / bars) * TAU
      const from = r * 1.29
      const to = from + r * (0.022 + reach * 0.2)
      ctx.beginPath()
      ctx.moveTo(Math.cos(at) * from, Math.sin(at) * from)
      ctx.lineTo(Math.cos(at) * to, Math.sin(at) * to)
      ctx.strokeStyle = rgba(reach > 0.3 ? look.accent : look.color, glow * (0.24 + reach * 0.75))
      ctx.stroke()
    }

    // Three broken rings that close up when JARVIS is paying attention.
    const turn = this.orbitAngle
    const arcs: [number, number, number, number, number][] = [
      // radius, pieces, width, turn, opacity
      [1.2, 3, 2.4, turn * 0.35 + 0.4, 0.62],
      [1.235, 2, 1, -turn * 0.22, 0.4],
      [1.62, 4, 1.4, -turn * 0.12 + 0.2, 0.26]
    ]
    for (const [size, pieces, line, offset, opacity] of arcs) {
      const sweep = (TAU / pieces) * Math.min(0.94, look.ring) * (1 - (1 - this.arrival) ** 3)
      ctx.lineWidth = line
      ctx.strokeStyle = rgba(look.color, glow * opacity)
      for (let i = 0; i < pieces; i++) {
        const from = offset + (i / pieces) * TAU
        ctx.beginPath()
        ctx.arc(0, 0, r * size, from, from + sweep)
        ctx.stroke()
      }
    }

    ctx.beginPath()
    for (let i = 0; i < 180; i++) {
      const at = (i / 180) * TAU
      const from = r * 1.67
      const to = r * (i % 15 === 0 ? 1.71 : 1.685)
      ctx.moveTo(Math.cos(at) * from, Math.sin(at) * from)
      ctx.lineTo(Math.cos(at) * to, Math.sin(at) * to)
    }
    ctx.lineWidth = 1
    ctx.strokeStyle = rgba(look.color, glow * 0.3)
    ctx.stroke()
  }

  private drawSphere(r: number): void {
    const { ctx, look, screen } = this
    const { points, edges } = this.sphere
    const [sinY, cosY] = [Math.sin(this.angle), Math.cos(this.angle)]
    const [sinX, cosX] = [Math.sin(0.36), Math.cos(0.36)]
    const t = this.time
    for (let i = 0; i < points.length; i += 3) {
      const [px, py, pz] = [points[i]!, points[i + 1]!, points[i + 2]!]
      const wander = Math.sin(px * 7 + t * 2.1) * Math.cos(py * 6 - t * 1.7) + Math.sin(pz * 9 + t * 1.3) * 0.5
      const band = this.bands[Math.floor(Math.abs(py) * (BANDS - 1))]!
      const size = r * (1 + wander * look.scatter + band * look.react * 0.13)
      const x = px * cosY + pz * sinY
      const z = pz * cosY - px * sinY
      const y = py * look.height
      const depth = y * sinX + z * cosX
      const lens = 1 + depth * 0.13
      screen[i] = x * size * lens
      screen[i + 1] = (y * cosX - z * sinX) * size * lens
      screen[i + 2] = depth
    }

    // Lines and points are drawn in groups by depth, so the near side reads brighter.
    const layer = (depth: number): number => Math.min(DEPTHS - 1, Math.max(0, Math.floor(((depth + 1) / 2) * DEPTHS)))
    const lines = Array.from({ length: DEPTHS }, () => new Path2D())
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i]! * 3
      const b = edges[i + 1]! * 3
      const path = lines[layer((screen[a + 2]! + screen[b + 2]!) / 2)]!
      path.moveTo(screen[a]!, screen[a + 1]!)
      path.lineTo(screen[b]!, screen[b + 1]!)
    }
    ctx.lineWidth = 0.7
    lines.forEach((path, i) => {
      ctx.strokeStyle = rgba(look.color, look.glow * (0.07 + (i / (DEPTHS - 1)) ** 1.6 * 0.34))
      ctx.stroke(path)
    })
    for (let level = 0; level < DEPTHS; level++) {
      const near = level / (DEPTHS - 1)
      const dot = 0.7 + near * 1.5
      ctx.fillStyle = rgba(level > 3 ? look.accent : look.color, look.glow * (0.16 + near * 0.74))
      for (let i = 0; i < screen.length; i += 3) {
        if (layer(screen[i + 2]!) !== level) continue
        ctx.fillRect(screen[i]! - dot / 2, screen[i + 1]! - dot / 2, dot, dot)
      }
    }
  }

  private drawOrbits(r: number): void {
    const { ctx, look } = this
    const orbits = [
      { width: 1.52, height: 0.4, tilt: -0.42, speed: 1, start: 0.6 },
      { width: 1.46, height: 0.34, tilt: 0.5, speed: -0.74, start: 2.9 },
      { width: 1.4, height: 0.5, tilt: 1.35, speed: 0.6, start: 4.4 }
    ]
    const visible = Math.min(1, look.orbit * 3)
    if (visible < 0.02) return
    for (const orbit of orbits) {
      ctx.save()
      ctx.rotate(orbit.tilt)
      ctx.beginPath()
      ctx.ellipse(0, 0, r * orbit.width, r * orbit.height, 0, 0, TAU)
      ctx.lineWidth = 0.8
      ctx.strokeStyle = rgba(look.color, 0.17 * look.glow * visible)
      ctx.stroke()
      const at = orbit.start + this.orbitAngle * orbit.speed
      const x = Math.cos(at) * r * orbit.width
      const y = Math.sin(at) * r * orbit.height
      const size = r * 0.075
      const spark = ctx.createRadialGradient(x, y, 0, x, y, size)
      spark.addColorStop(0, rgba(look.accent, 0.95 * visible))
      spark.addColorStop(0.25, rgba(look.color, 0.5 * visible))
      spark.addColorStop(1, rgba(look.color, 0))
      ctx.fillStyle = spark
      ctx.fillRect(x - size, y - size, size * 2, size * 2)
      ctx.restore()
    }
  }
}
