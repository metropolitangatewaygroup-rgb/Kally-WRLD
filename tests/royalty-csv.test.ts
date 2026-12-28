import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseRoyaltyCsv } from '../lib/royalty-csv'

describe('royalty CSV parsing', () => {
  it('handles UTF-8 BOM, quoted commas, escaped quotes, and CRLF', () => {
    const parsed = parseRoyaltyCsv('\uFEFFISRC,Store,Note\r\nNGABC2600001,"Apple Music, US","said ""yes"""\r\n')
    assert.deepEqual(parsed.headers, ['ISRC', 'Store', 'Note'])
    assert.deepEqual(parsed.rows, [['NGABC2600001', 'Apple Music, US', 'said "yes"']])
  })

  it('preserves newlines within quoted fields and ignores blank records', () => {
    const parsed = parseRoyaltyCsv('ISRC,Store,Note\nNGABC2600001,Spotify,"first line\nsecond line"\n\n')
    assert.deepEqual(parsed.rows, [['NGABC2600001', 'Spotify', 'first line\nsecond line']])
  })

  it('rejects malformed quotes, duplicate headers, and ragged records', () => {
    assert.throws(() => parseRoyaltyCsv('ISRC,Amount\nNGABC2600001,"12.50'), /unclosed quoted value/)
    assert.throws(() => parseRoyaltyCsv('ISRC,isrc\nNGABC2600001,NGABC2600001'), /duplicate column headers/)
    assert.throws(() => parseRoyaltyCsv('ISRC,Amount\nNGABC2600001'), /expected 2/)
  })
})
