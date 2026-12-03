export interface DiffLine { kind: 'same' | 'add' | 'remove'; text: string }

export function diffLines(before: string, after: string): DiffLine[] | null {
  const left = before ? before.replace(/\n$/, '').split('\n') : []
  const right = after ? after.replace(/\n$/, '').split('\n') : []
  if (left.length * right.length > 4_000_000) return null
  const table: Uint32Array[] = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1))
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  const result: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) { result.push({ kind: 'same', text: left[i] }); i++; j++ }
    else if (table[i + 1][j] >= table[i][j + 1]) result.push({ kind: 'remove', text: left[i++] })
    else result.push({ kind: 'add', text: right[j++] })
  }
  while (i < left.length) result.push({ kind: 'remove', text: left[i++] })
  while (j < right.length) result.push({ kind: 'add', text: right[j++] })
  return result
}
