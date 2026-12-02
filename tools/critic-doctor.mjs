import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomBytes, randomInt } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import { objectSchema, parseResponse } from './verdict.mjs'

// Encode six independent color swatches without text metadata or external tools.
function swatchImage(colors) {
  const cell = 64, width = colors.length * cell
  const rows = Buffer.alloc(cell * (1 + width * 3), 255)
  for (let y = 0; y < cell; y++) {
    const row = y * (1 + width * 3)
    rows[row] = 0
    for (let x = 0; x < width; x++) {
      if (x % cell > 4 && x % cell < cell - 5 && y > 4 && y < cell - 5)
        rows.writeUIntBE(colors[Math.floor(x / cell)], row + 1 + x * 3, 3)
    }
  }
  function chunk(name, data) {
    const bytes = Buffer.alloc(12 + data.length)
    bytes.writeUInt32BE(data.length)
    bytes.write(name, 4)
    data.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(cell, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

export async function doctor(executeCritic) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-doctor-'))
  const stages = {process_start: false, text_read: false, image_recognition: false, json_parse: false}
  try {
    const token = randomBytes(12).toString('hex')
    const palette = {red: 0xff0000, green: 0x00aa00, blue: 0x0000ff, yellow: 0xffff00}
    const names = Object.keys(palette)
    const colors = Array.from({length: 6}, () => names[randomInt(names.length)])
    await fs.writeFile(path.join(dir, 'marker.txt'), token)
    await fs.writeFile(path.join(dir, 'swatches.png'), swatchImage(colors.map(name => palette[name])))
    const prompt = 'Read marker.txt in the current directory. swatches.png is attached as a direct visual input; ' +
      'inspect it directly with your native vision first and do not invoke Python, PIL, ImageMagick, or unnecessary external shell scripts. ' +
      'Return exactly one JSON object with text_marker (the exact text from the file) and image_marker ' +
      '(the six color names from left to right in lowercase separated by single spaces; palette: red, green, blue, yellow).'
    const schema = objectSchema({text_marker: {type: 'string'}, image_marker: {type: 'string'}})
    const raw = await executeCritic(prompt, dir, ['swatches.png'], schema, () => { stages.process_start = true })
    const result = parseResponse(raw)
    stages.json_parse = result && Object.keys(result).length === 2 &&
      typeof result.text_marker === 'string' && typeof result.image_marker === 'string'
    stages.text_read = result?.text_marker === token
    stages.image_recognition = result?.image_marker === colors.join(' ')
    if (!Object.values(stages).every(Boolean)) throw Error('Probe response did not match the independent markers or schema')
  } finally {
    for (const [stage, passed] of Object.entries(stages)) console.log(stage, passed ? 'PASS' : 'FAIL')
    await fs.rm(dir, {recursive: true, force: true})
  }
}
