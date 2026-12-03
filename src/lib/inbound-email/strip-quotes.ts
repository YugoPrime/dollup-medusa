// Strips quoted history from a plain-text email reply so only the customer's
// new text remains. Pure, no I/O.

const EN_WROTE = /^On .+ wrote:$/
const FR_ECRIT = /^Le .+ a écrit\s?:$/
const ORIGINAL_MESSAGE = /^-{2,}\s*Original Message\s*-{2,}$/i
const FROM_LINE = /^(From|De)\s?:\s.+/
const SENT_LINE = /^(Sent|Envoyé)\s?:/
const SIGNATURE_LINE = /^(Sent from my |Sent from Mail |Envoyé de mon |Envoyé à partir de |Get Outlook for )/i

function isAttribution(line: string): boolean {
  return EN_WROTE.test(line) || FR_ECRIT.test(line)
}

function findCutIndex(lines: string[]): number {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue

    if (ORIGINAL_MESSAGE.test(line)) return i
    if (isAttribution(line)) return i

    // Gmail wraps a long "On ... wrote:" header over two lines.
    if (!line.endsWith(":") && i + 1 < lines.length) {
      const joined = `${line} ${lines[i + 1].trim()}`
      if (isAttribution(joined)) return i
    }

    if (FROM_LINE.test(line)) {
      const next = lines.slice(i + 1, i + 4)
      if (next.some((l) => SENT_LINE.test(l.trim()))) return i
    }
  }
  return -1
}

export function stripQuotedReply(text: string): string {
  const original = text
  const lines = text.normalize("NFC").replace(/\r\n?/g, "\n").split("\n")

  const cut = findCutIndex(lines)
  const kept = cut === -1 ? lines.slice() : lines.slice(0, cut)

  while (kept.length > 0) {
    const last = kept[kept.length - 1].trim()
    if (last === "" || last.startsWith(">") || SIGNATURE_LINE.test(last)) {
      kept.pop()
    } else {
      break
    }
  }

  const result = kept.join("\n").trim()
  return result === "" ? original : result
}
