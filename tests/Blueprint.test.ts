import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ReadBlueprintAsync, UpdateBlueprintAsync } from '../src/repo/Blueprint.ts'
import { makeRepo, removeTemp } from './support.ts'

test('A blueprint plans zones and files, merged by name and path, and checked against the layers and systems', async () =>
{
    const root = await makeRepo({ 'src/a.ts': 'export const a = 1\n' }, 'codespace-blueprint-')
    try
    {
        assert.deepEqual(await ReadBlueprintAsync(root), { zones: {} })
        const planned = await UpdateBlueprintAsync(root, ['base', 'top'], ['core'], {
            zones: { Alerts: { summary: 'Sends alerts.', uses: ['core'], files: { 'src/alerts/Send.ts': { layer: 'top', summary: 'Sends one alert.' } } } },
        })
        assert.deepEqual(planned.zones.Alerts!.files['src/alerts/Send.ts'], { layer: 'top', summary: 'Sends one alert.' })

        // Files merge by path, and null removes one.
        const merged = await UpdateBlueprintAsync(root, ['base', 'top'], ['core'], {
            zones: { Alerts: { files: { 'src/alerts/Queue.ts': { layer: 'base', summary: 'Holds alerts.' }, 'src/alerts/Send.ts': null } } },
        })
        assert.deepEqual(Object.keys(merged.zones.Alerts!.files), ['src/alerts/Queue.ts'])
        assert.equal(merged.zones.Alerts!.summary, 'Sends alerts.')
        assert.match(await readFile(join(root, '.codespace', 'blueprint.json'), 'utf8'), /"Alerts"/)

        // All or nothing: an unknown layer, a path that climbs out, and an unknown zone are each refused, and nothing is written.
        await assert.rejects(UpdateBlueprintAsync(root, ['base'], ['core'], { zones: { Alerts: { files: { 'src/x.ts': { layer: 'nope', summary: 'X.' } } } } }), /needs a layer/)
        await assert.rejects(UpdateBlueprintAsync(root, ['base'], ['core'], { zones: { Alerts: { files: { '../x.ts': { layer: 'base', summary: 'X.' } } } } }), /plain repository-relative/)
        await assert.rejects(UpdateBlueprintAsync(root, ['base'], ['core'], { zones: { Alerts: { uses: ['ghost'] } } }), /neither a system nor a planned zone/)
        assert.deepEqual(Object.keys((await ReadBlueprintAsync(root)).zones.Alerts!.files), ['src/alerts/Queue.ts'])

        const cleared = await UpdateBlueprintAsync(root, ['base'], ['core'], { clear: true })
        assert.deepEqual(cleared, { zones: {} })
    }
    finally { await removeTemp(root) }
})
