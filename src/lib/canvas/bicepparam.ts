import type { JsonValue } from './model'

export interface ParsedParameterFile {
  using?: string
  params: Record<string, JsonValue>
  // Where each editable value sits in the text, so one value can be replaced without touching the rest of the file.
  ranges: Record<string, { start: number; end: number }>
  // Parameters whose value is an expression, function call or other construct the canvas cannot edit.
  unsupported: Array<{ name: string; reason: string }>
}

class Unsupported extends Error {}

const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", $: '$' }

// Reads the literal subset of .bicepparam that CloudBlueprint writes: strings, whole numbers, booleans,
// null, arrays and objects. Anything else is reported rather than guessed at.
export function parseBicepParam(text: string): ParsedParameterFile {
  const result: ParsedParameterFile = { params: {}, ranges: {}, unsupported: [] }
  const length = text.length
  let pos = 0

  function skipSpace(newlines: boolean) {
    for (;;) {
      const char = text[pos]
      if (char === ' ' || char === '\t' || char === '\r' || (newlines && char === '\n')) pos++
      else if (text.startsWith('//', pos)) { while (pos < length && text[pos] !== '\n') pos++ }
      else if (text.startsWith('/*', pos)) { const end = text.indexOf('*/', pos + 2); pos = end < 0 ? length : end + 2 }
      else return
    }
  }

  // A value must be followed by a line break, a comma or the end of its container.
  function endOfValue(closer?: string) {
    skipSpace(false)
    const char = text[pos]
    if (pos >= length || char === '\n' || char === ',' || (closer !== undefined && char === closer)) return
    throw new Unsupported('uses an expression or function')
  }

  function readString(): string {
    if (text.startsWith("'''", pos)) throw new Unsupported('uses a multi-line string')
    pos++
    let out = ''
    for (;;) {
      const char = text[pos]
      if (pos >= length || char === '\n') throw new Unsupported('has an unterminated string')
      if (char === "'") { pos++; return out }
      if (char === '$' && text[pos + 1] === '{') throw new Unsupported('uses string interpolation')
      if (char === '\\') {
        const next = text[pos + 1]
        if (next in escapes) { out += escapes[next]; pos += 2; continue }
        if (next === 'u' && text[pos + 2] === '{') {
          const end = text.indexOf('}', pos + 3)
          const code = end < 0 ? NaN : parseInt(text.slice(pos + 3, end), 16)
          if (!Number.isInteger(code) || code > 0x10ffff) throw new Unsupported('has an invalid escape')
          out += String.fromCodePoint(code)
          pos = end + 1
          continue
        }
        throw new Unsupported('has an invalid escape')
      }
      out += char
      pos++
    }
  }

  function readNumber(): number {
    const match = /^-?\d+/.exec(text.slice(pos, pos + 20))
    if (!match) throw new Unsupported('uses an expression or function')
    const next = text[pos + match[0].length]
    const value = Number(match[0])
    if (next === '.' || next === 'e' || next === 'E' || !Number.isSafeInteger(value)) throw new Unsupported('uses a number the canvas cannot edit')
    pos += match[0].length
    return value
  }

  function readArray(): JsonValue[] {
    pos++
    const items: JsonValue[] = []
    for (;;) {
      skipSpace(true)
      while (text[pos] === ',') { pos++; skipSpace(true) }
      if (pos >= length) throw new Unsupported('has an unterminated list')
      if (text[pos] === ']') { pos++; return items }
      items.push(readValue())
      endOfValue(']')
    }
  }

  function readObject(): { [key: string]: JsonValue } {
    pos++
    const entries: { [key: string]: JsonValue } = {}
    for (;;) {
      skipSpace(true)
      while (text[pos] === ',') { pos++; skipSpace(true) }
      if (pos >= length) throw new Unsupported('has an unterminated object')
      if (text[pos] === '}') { pos++; return entries }
      let key: string
      if (text[pos] === "'") key = readString()
      else {
        const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(pos, pos + 120))?.[0]
        if (!word) throw new Unsupported('uses an expression or function')
        key = word
        pos += word.length
      }
      skipSpace(false)
      if (text[pos] !== ':') throw new Unsupported('uses an expression or function')
      pos++
      entries[key] = readValue()
      endOfValue('}')
    }
  }

  function readValue(): JsonValue {
    skipSpace(true)
    const char = text[pos]
    if (char === "'") return readString()
    if (char === '[') return readArray()
    if (char === '{') return readObject()
    if (char === '-' || (char >= '0' && char <= '9')) return readNumber()
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(pos, pos + 12))?.[0]
    if (word === 'true' || word === 'false' || word === 'null') {
      pos += word.length
      return word === 'null' ? null : word === 'true'
    }
    throw new Unsupported('uses an expression or function')
  }

  // Moves past the statement that starts at `from`: until a line break outside any string or bracket that is
  // followed by another statement.
  function skipStatement(from: number) {
    let depth = 0
    let index = from
    while (index < length) {
      const char = text[index]
      if (text.startsWith("'''", index)) {
        const end = text.indexOf("'''", index + 3)
        index = end < 0 ? length : end + 3
        continue
      }
      if (char === "'") {
        index++
        while (index < length && text[index] !== "'" && text[index] !== '\n') index += text[index] === '\\' ? 2 : 1
        index++
        continue
      }
      if (text.startsWith('//', index)) { while (index < length && text[index] !== '\n') index++; continue }
      if (text.startsWith('/*', index)) { const end = text.indexOf('*/', index + 2); index = end < 0 ? length : end + 2; continue }
      if (char === '[' || char === '{' || char === '(') depth++
      else if (char === ']' || char === '}' || char === ')') depth = Math.max(0, depth - 1)
      else if (char === '\n' && depth === 0 && index > from) {
        const rest = text.slice(index + 1).replace(/^[ \t\r\n]+/, '')
        if (rest === '' || /^(param|using)\b/.test(rest)) { pos = index; return }
      }
      index++
    }
    pos = length
  }

  while (pos < length) {
    skipSpace(true)
    if (pos >= length) break
    const start = pos
    const using = /^using\s+(?:'([^'\n]*)'|none)/.exec(text.slice(pos, pos + 400))
    if (using) {
      if (using[1] !== undefined) result.using = using[1]
      skipStatement(start)
      continue
    }
    const declaration = /^param\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(text.slice(pos, pos + 200))
    if (!declaration) { skipStatement(start); continue }
    const name = declaration[1]
    pos += declaration[0].length
    try {
      skipSpace(true)
      const valueStart = pos
      const value = readValue()
      const valueEnd = pos
      endOfValue()
      result.params[name] = value
      result.ranges[name] = { start: valueStart, end: valueEnd }
    } catch (error) {
      if (!(error instanceof Unsupported)) throw error
      result.unsupported.push({ name, reason: error.message })
      skipStatement(start)
    }
  }
  return result
}
