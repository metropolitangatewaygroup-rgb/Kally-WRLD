// Read width/height from the first bytes of a PNG or JPEG (no dependencies).
export function imageSize(buf: Buffer): { type: 'png' | 'jpeg'; width: number; height: number } | null {
  const b = Buffer.from(buf)
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { type: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const m = b[i + 1]
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { type: 'jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue }
      i += 2 + b.readUInt16BE(i + 2)
    }
  }
  return null
}
export const isWav = (b: Buffer) => b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE'
export const isFlac = (b: Buffer) => b.length >= 4 && b.toString('ascii', 0, 4) === 'fLaC'
