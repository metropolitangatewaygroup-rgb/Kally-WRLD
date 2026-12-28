export type ParsedRoyaltyCsv = { headers: string[]; rows: string[][] }

const MAX_ROWS = 20_000
const MAX_COLUMNS = 100

export function parseRoyaltyCsv(input: string): ParsedRoyaltyCsv {
  const text = input.replace(/^\uFEFF/, '')
  const records: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let closedQuote = false

  const finishField = () => {
    row.push(field)
    field = ''
    closedQuote = false
    if (row.length > MAX_COLUMNS) throw new Error(`CSV has more than ${MAX_COLUMNS} columns.`)
  }

  const finishRow = () => {
    finishField()
    if (row.some((value) => value.trim() !== '')) {
      records.push(row)
      if (records.length > MAX_ROWS + 1) throw new Error(`CSV exceeds ${MAX_ROWS.toLocaleString()} data rows.`)
    }
    row = []
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
          closedQuote = true
        }
      } else {
        field += char
      }
      continue
    }

    if (closedQuote && char !== ',' && char !== '\r' && char !== '\n' && char !== ' ' && char !== '\t') {
      throw new Error(`Unexpected character after a quoted value near character ${i + 1}.`)
    }
    if (char === '"') {
      if (field.length !== 0) throw new Error(`Unexpected quote in an unquoted value near character ${i + 1}.`)
      quoted = true
    } else if (char === ',') {
      finishField()
    } else if (char === '\r' || char === '\n') {
      finishRow()
      if (char === '\r' && text[i + 1] === '\n') i++
    } else if (!closedQuote) {
      field += char
    }
  }

  if (quoted) throw new Error('CSV contains an unclosed quoted value.')
  if (field.length || row.length) finishRow()
  if (!records.length) return { headers: [], rows: [] }

  const headers = records[0].map((value) => value.trim())
  if (headers.some((value) => !value)) throw new Error('CSV headers cannot be empty.')
  if (new Set(headers.map((value) => value.toLowerCase())).size !== headers.length) {
    throw new Error('CSV contains duplicate column headers. Rename them and try again.')
  }

  const rows = records.slice(1).map((values, index) => {
    if (values.length !== headers.length) {
      throw new Error(`CSV row ${index + 2} has ${values.length} columns; expected ${headers.length}.`)
    }
    return values
  })
  return { headers, rows }
}
