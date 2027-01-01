import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'

/** Something Windows would not let JARVIS do, named by a short code. */
export class Problem extends Error {
  constructor(
    readonly code: string,
    readonly detail = ''
  ) {
    super(detail || code)
  }
}

export interface OpenWindow {
  handle: number
  app: string
  file: string
  title: string
  minimized: boolean
}

interface Waiting {
  resolve(value: unknown): void
  reject(error: Error): void
}

/** The line to the small Windows program that does the actual work. It starts when first needed. */
export class Helper {
  private child: ChildProcess | null = null
  private waiting = new Map<string, Waiting>()
  private count = 0

  constructor(private readonly command: readonly string[]) {}

  ask<T>(what: string, details: object = {}, signal?: AbortSignal, timeoutMs = 20_000): Promise<T> {
    if (signal?.aborted) return Promise.reject(new Problem('canceled'))
    const id = String(++this.count)
    return new Promise<T>((resolve, reject) => {
      const cancel = (): void => this.write({ do: 'cancel', target: id })
      // A stuck program would block everything after it, so end it. The next request starts a new one.
      const timer = setTimeout(() => this.close(new Problem('slow')), timeoutMs)
      const finish = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        this.waiting.delete(id)
      }
      this.waiting.set(id, {
        resolve: (value) => {
          finish()
          resolve(value as T)
        },
        reject: (error) => {
          finish()
          reject(error)
        }
      })
      signal?.addEventListener('abort', cancel)
      this.write({ id, do: what, ...details })
    })
  }

  close(reason: Error = new Problem('canceled')): void {
    const child = this.child
    this.child = null
    child?.kill()
    for (const request of [...this.waiting.values()]) request.reject(reason)
  }

  private write(message: object): void {
    this.child ??= this.start()
    this.child.stdin!.write(`${JSON.stringify(message)}\n`)
  }

  private start(): ChildProcess {
    const [program, ...args] = this.command
    const child = spawn(program!, [...args, String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    const lost = (error: Error): void => {
      if (this.child === child) this.close(error)
    }
    child.on('error', (error) => lost(new Problem('failed', error.message)))
    child.on('exit', () => lost(new Problem('failed', 'The Windows helper stopped.')))
    child.stdin!.on('error', () => {})
    createInterface({ input: child.stdout! }).on('line', (line) => {
      const { id, result, problem, detail } = JSON.parse(line) as { id: string; result?: unknown; problem?: string; detail?: string }
      const request = this.waiting.get(id)
      if (problem) request?.reject(new Problem(problem, detail))
      else request?.resolve(result)
    })
    return child
  }
}
