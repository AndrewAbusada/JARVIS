import { statfs } from 'node:fs/promises'
import { cpus, freemem, homedir, totalmem, type CpuInfo } from 'node:os'
import type { Telemetry } from '@shared/api'

interface CpuSample {
  idle: number
  total: number
}

export function sampleCpu(cores: Pick<CpuInfo, 'times'>[] = cpus()): CpuSample {
  let idle = 0
  let total = 0
  for (const { times } of cores) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  return { idle, total }
}

export function cpuPercent(before: CpuSample, after: CpuSample): number | null {
  const total = after.total - before.total
  if (total <= 0) return null
  return Math.min(100, Math.max(0, 100 * (1 - (after.idle - before.idle) / total)))
}

/** Reads this computer's load, and only while someone is looking at the window. */
export class TelemetryMonitor {
  private timer: NodeJS.Timeout | null = null
  private lastCpu: CpuSample | null = null

  constructor(
    private readonly publish: (telemetry: Telemetry) => void,
    private readonly intervalMs = 2000
  ) {}

  start(): void {
    if (this.timer) return
    this.lastCpu = null
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.intervalMs)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async tick(): Promise<void> {
    const cpu = sampleCpu()
    const percent = this.lastCpu ? cpuPercent(this.lastCpu, cpu) : null
    this.lastCpu = cpu
    const disk = await statfs(homedir()).catch(() => null)
    if (!this.timer) return
    const memoryTotal = totalmem()
    this.publish({
      cpuPercent: percent,
      memoryUsed: memoryTotal - freemem(),
      memoryTotal,
      diskUsed: disk ? (disk.blocks - disk.bfree) * disk.bsize : null,
      diskTotal: disk ? disk.blocks * disk.bsize : null
    })
  }
}
