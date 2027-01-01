/** Splits a reply into pieces to speak while the rest is still arriving. */
export class SentenceSplitter {
  private pending = ''
  private first = true

  push(text: string): string[] {
    this.pending += text
    const ready: string[] = []
    for (;;) {
      const cut = this.findCut()
      if (cut === 0) return ready
      ready.push(this.pending.slice(0, cut))
      this.pending = this.pending.slice(cut)
      this.first = false
    }
  }

  flush(): string[] {
    const rest = this.pending
    this.pending = ''
    return rest.trim() ? [rest] : []
  }

  private findCut(): number {
    // Needs a space afterwards, so "3.5" and "example.com" stay whole.
    for (const match of this.pending.matchAll(/[.!?…]+["'”’)]*\s+|\n+/g)) {
      const end = match.index + match[0].length
      const piece = this.pending.slice(0, end)
      if (!piece.trim()) continue
      if (/(?:^|\s)(?:Mr|Mrs|Ms|Dr|St|vs|e\.g|i\.e|[A-Z])\.\s+$/.test(piece)) continue
      return end
    }
    // Start talking sooner by letting the first piece end at a comma.
    if (this.first) {
      const comma = /^[\s\S]{12,}?[,;:]\s+/.exec(this.pending)
      if (comma) return comma[0].length
    }
    return 0
  }
}

/** Remove what should be seen but not said. */
export function speakable(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'the link')
    .replace(/^\s*(?:[-*•]|#{1,6}|\d+\.)\s+/gm, '')
    .replace(/[*_`#~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Take the wake phrase off the front, including the ways it is commonly misheard. */
export function withoutWakePhrase(text: string): string {
  return text.replace(/^\W*(?:(?:hey|hay|hi|okay|ok|a)\W+)?(?:jarvis|jarvi|jervis|javis|travis)\b\W*/i, '').trim()
}

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []

export const hasWords = (text: string): boolean => words(text).length > 0

/** True when the microphone probably picked up JARVIS's own voice from the speakers. */
export function isEcho(heard: string, spoken: string): boolean {
  const said = new Set(words(spoken))
  const got = words(heard)
  return got.length > 0 && got.filter((word) => said.has(word)).length / got.length >= 0.7
}

/** Short phrases that end the conversation without asking the AI. */
export function isGoodbye(text: string): boolean {
  const plain = words(withoutWakePhrase(text)).join(' ').replace(/ (?:please|now|jarvis)$/, '')
  return /^(?:stop(?: talking| it)?|cancel|never ?mind|(?:be )?quiet|shut up|enough|that's (?:all|it|enough)|that will be all|goodbye|good ?bye|bye|go to sleep|(?:thanks|thank you)(?: (?:that's|that will be) all)?)$/.test(plain)
}

/** Seconds of silence that end a sentence. Shorter when it sounds complete, longer when it stops part way. */
export function patienceFor(text: string): number {
  if (!hasWords(text)) return 0.8
  const last = words(text).at(-1)!
  const partWay = /^(?:um+|uh+|er+|and|or|but|so|because|if|the|a|an|to|of|for|with|in|on|at|my|your|is|are|like|than|that's)$/
  if (partWay.test(last) || /[,\-–…]\W*$/.test(text)) return 1.4
  return /[.?!]\W*$/.test(text) ? 0.6 : 0.9
}

const plainly = (text: string): string => words(withoutWakePhrase(text)).join(' ')
const POLITE = '(?: (?:please|thanks|thank you|jarvis))*'

/** A clear yes and nothing else. Anything longer could mean something different. */
export const isYes = (text: string): boolean =>
  new RegExp(
    `^(?:(?:yes|yeah|yep|yup|sure|ok|okay|absolutely|of course|definitely)(?: (?:do|sure|do it|do that|go ahead|save it|save that|remember it|remember that|you should|you can|that's right))?|do it|go ahead|please do|save it|remember it|remember that|that's right|correct)${POLITE}$`
  ).test(plainly(text))

export const isNo = (text: string): boolean =>
  new RegExp(
    `^(?:(?:no|nope|nah)(?: (?:don't|don't do that|don't save it|don't save that|don't remember that|leave it|you shouldn't))?|don't|don't do that|don't save it|don't save that|don't remember that)${POLITE}$`
  ).test(plainly(text))
