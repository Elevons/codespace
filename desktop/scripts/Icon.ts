import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const Size = 1024

const Background = [11, 15, 20]

const Accent = [86, 182, 247]

const Table = new Uint32Array(256).map((_, index) =>
{
    let value = index
    for (let bit = 0; bit < 8; bit += 1)
    {
        value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    return value >>> 0
})

function Crc(bytes: Buffer): number
{
    let value = 0xffffffff
    for (const byte of bytes)
    {
        value = Table[(value ^ byte) & 0xff]! ^ (value >>> 8)
    }
    return (value ^ 0xffffffff) >>> 0
}

function Chunk(type: string, data: Buffer): Buffer
{
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const length = Buffer.alloc(4)
    const crc = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    crc.writeUInt32BE(Crc(body))
    return Buffer.concat([length, body, crc])
}

// A dark square with a lighter inner square, so the icon is not blank.
function Pixels(): Buffer
{
    const rows: Buffer[] = []
    const inset = Size / 4
    for (let row = 0; row < Size; row += 1)
    {
        const line = Buffer.alloc(1 + Size * 4)
        for (let column = 0; column < Size; column += 1)
        {
            const inside = row >= inset && row < Size - inset && column >= inset && column < Size - inset
            const color = inside ? Accent : Background
            line.set([color[0]!, color[1]!, color[2]!, 255], 1 + column * 4)
        }
        rows.push(line)
    }
    return Buffer.concat(rows)
}

async function MainAsync(): Promise<void>
{
    const header = Buffer.alloc(13)
    header.writeUInt32BE(Size, 0)
    header.writeUInt32BE(Size, 4)
    header.set([8, 6, 0, 0, 0], 8)

    const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Chunk('IHDR', header),
        Chunk('IDAT', deflateSync(Pixels())),
        Chunk('IEND', Buffer.alloc(0)),
    ])

    const folder = join(import.meta.dirname, '..', 'src-tauri', 'icons')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'source.png'), png)
}

MainAsync().catch((error: unknown) =>
{
    console.error((error as Error).message)
    process.exit(1)
})
