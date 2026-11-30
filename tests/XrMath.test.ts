import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aboutPoint, dragOne, dragTwo, facing, palmNormal, rayPanel, rotateY, touchPanel, xrPoint, xrRay, type P3, type Placement } from '../public/xrmath.ts'

const near = (a: P3, b: P3, message?: string): void =>
{
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-6, `${message ?? ''} ${JSON.stringify(a)} != ${JSON.stringify(b)}`)
}

// The model's transform as the root node applies it: scale, then turn about up, then move.
const apply = (p: Placement, local: P3): P3 =>
{
    const r = rotateY({ x: local.x * p.scale, y: local.y * p.scale, z: local.z * p.scale }, p.yaw)
    return { x: r.x + p.position.x, y: r.y + p.position.y, z: r.z + p.position.z }
}

test('a WebXR pose is carried into the left-handed world by flipping z', () =>
{
    const identityAt = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 1.6, -2, 1]
    near(xrPoint(identityAt), { x: 0.5, y: 1.6, z: 2 })
    const ray = xrRay(identityAt)
    // WebXR points down its own -z, which is +z (ahead) in Babylon's world.
    near(ray.direction, { x: 0, y: 0, z: 1 })
})

test('rotateY turns +z toward +x for a positive angle, as Babylon does', () =>
{
    near(rotateY({ x: 0, y: 0, z: 1 }, Math.PI / 2), { x: 1, y: 0, z: 0 })
})

test('a palm held up faces up, for either hand', () =>
{
    // Hands held out ahead (+z), palms up: the left thumb side is to the left (-x), the right's to the right.
    const wrist = { x: 0, y: 1, z: 0.3 }
    const up = palmNormal(wrist, { x: -0.03, y: 1, z: 0.39 }, { x: 0.03, y: 1, z: 0.38 }, 'left')
    assert.ok(up.y > 0.99, JSON.stringify(up))
    const right = palmNormal(wrist, { x: 0.03, y: 1, z: 0.39 }, { x: -0.03, y: 1, z: 0.38 }, 'right')
    assert.ok(right.y > 0.99, JSON.stringify(right))
    const down = palmNormal(wrist, { x: 0.03, y: 1, z: 0.39 }, { x: -0.03, y: 1, z: 0.38 }, 'left')
    assert.ok(down.y < -0.99, JSON.stringify(down))
})

test('one hand carries the model with it', () =>
{
    const start: Placement = { position: { x: 1, y: 0, z: 2 }, yaw: 0.3, scale: 0.02 }
    const moved = dragOne(start, { x: 0, y: 1, z: 0 }, { x: 0.2, y: 1.1, z: -0.1 })
    near(moved.position, { x: 1.2, y: 0.1, z: 1.9 })
    assert.equal(moved.yaw, 0.3)
    assert.equal(moved.scale, 0.02)
})

test('two hands keep the points under them under them while sizing and turning', () =>
{
    const start: Placement = { position: { x: 0.3, y: 0.8, z: 1 }, yaw: 0.2, scale: 0.05 }
    const a0 = { x: -0.2, y: 1, z: 0.8 }, b0 = { x: 0.2, y: 1, z: 0.8 }
    // The model points under each hand, in the model's own units, before the move.
    const inverse = (p: Placement, world: P3): P3 =>
    {
        const r = rotateY({ x: world.x - p.position.x, y: world.y - p.position.y, z: world.z - p.position.z }, -p.yaw)
        return { x: r.x / p.scale, y: r.y / p.scale, z: r.z / p.scale }
    }
    const la = inverse(start, a0), lb = inverse(start, b0)
    // Spread the hands to twice the span and turn the pair a quarter turn.
    const a1 = { x: 0.1, y: 1.1, z: 0.4 }, b1 = { x: 0.1, y: 1.1, z: 1.2 }
    const next = dragTwo(start, a0, b0, a1, b1, 0.001, 10)
    assert.ok(Math.abs(next.scale - 0.1) < 1e-9)
    near(apply(next, la), a1, 'left hand')
    near(apply(next, lb), b1, 'right hand')
})

test('sizing is held between its limits, and about its pivot', () =>
{
    const start: Placement = { position: { x: 1, y: 0, z: 0 }, yaw: 0, scale: 1 }
    const big = aboutPoint(start, { x: 0, y: 0, z: 0 }, 100, 0, 0.1, 4)
    assert.equal(big.scale, 4)
    near(big.position, { x: 4, y: 0, z: 0 })
})

test('a ray meets a panel facing the viewer at the place it points', () =>
{
    const eye = { x: 0, y: 1.6, z: 0 }
    const panel = facing({ x: 0, y: 1.6, z: 1 }, eye, { x: 0, y: 1, z: 0 }, 0.4, 0.2)
    const centre = rayPanel(eye, { x: 0, y: 0, z: 1 }, panel)!
    assert.ok(Math.abs(centre.u - 0.5) < 1e-9 && Math.abs(centre.v - 0.5) < 1e-9 && Math.abs(centre.t - 1) < 1e-9)
    // Up and to the right of centre is the top right of the face, as the viewer sees it.
    const corner = rayPanel(eye, { x: 0.1, y: 0.05, z: 1 }, panel)!
    assert.ok(corner.u > 0.7 && corner.v < 0.3, JSON.stringify(corner))
    assert.equal(rayPanel(eye, { x: 0, y: 0, z: -1 }, panel), null)
    // A fingertip just in front of the face is in front (positive depth).
    const touch = touchPanel({ x: 0, y: 1.6, z: 0.99 }, panel)!
    assert.ok(touch.depth > 0.009 && touch.depth < 0.011)
})
