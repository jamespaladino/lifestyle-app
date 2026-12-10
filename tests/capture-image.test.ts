import { describe, expect, it } from 'vitest'
import { clampCrop, cropAround, cropPlan, fullCrop, isFullCrop, rotate, rotatedSize, rotationTransform } from '../src/capture/image'

const apply = ([a, b, c, d, e, f]: number[], x: number, y: number) => [a * x + c * y + e, b * x + d * y + f]

describe('capture image geometry', () => {
  it('rotates in quarter turns both ways', () => {
    expect(rotate(0, 90)).toBe(90)
    expect(rotate(0, -90)).toBe(270)
    expect(rotate(270, 90)).toBe(0)
    expect(rotatedSize(4000, 3000, 90)).toEqual({ width: 3000, height: 4000 })
    expect(rotatedSize(4000, 3000, 180)).toEqual({ width: 4000, height: 3000 })
  })

  it('maps every corner of the image into the rotated frame', () => {
    const [w, h] = [40, 30]
    for (const rotation of [0, 90, 180, 270] as const) {
      const size = rotatedSize(w, h, rotation)
      const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => apply(rotationTransform(w, h, rotation), x, y))
      expect(corners.map(([x]) => x).sort((a, b) => a - b)).toEqual([0, 0, size.width, size.width])
      expect(corners.map(([, y]) => y).sort((a, b) => a - b)).toEqual([0, 0, size.height, size.height])
    }
    // A clockwise quarter turn moves the top-left corner to the top-right.
    expect(apply(rotationTransform(w, h, 90), 0, 0)).toEqual([h, 0])
  })

  it('keeps crops inside the image and above a minimum size', () => {
    expect(clampCrop({ x: -0.2, y: 0.9, width: 0.5, height: 0.5 })).toEqual({ x: 0, y: 0.5, width: 0.5, height: 0.5 })
    expect(clampCrop({ x: 0.5, y: 0.5, width: 0, height: 2 })).toEqual({ x: 0.5, y: 0, width: 0.05, height: 1 })
    expect(isFullCrop(fullCrop)).toBe(true)
    expect(isFullCrop({ x: 0.1, y: 0, width: 0.9, height: 1 })).toBe(false)
  })

  it('plans a crop in rotated pixels and scales its long edge down only', () => {
    const plan = cropPlan(4000, 3000, 90, { x: 0, y: 0.5, width: 1, height: 0.5 }, 2000)
    expect(plan).toMatchObject({ sx: 0, sy: 2000, sw: 3000, sh: 2000 })
    expect(plan.width).toBe(2000)
    expect(plan.height).toBe(1333)
    expect(cropPlan(800, 600, 0, fullCrop, 2000)).toMatchObject({ scale: 1, width: 800, height: 600 })
  })

  it('crops around the chosen paragraphs with a margin, within the area that was read', () => {
    const boxes = [{ x0: 0.1, y0: 0.2, x1: 0.9, y1: 0.3 }, { x0: 0.2, y0: 0.5, x1: 0.8, y1: 0.6 }]
    const page = cropAround(boxes, { x: 0, y: 0, width: 1, height: 1 }, 0.03)
    expect(page.x).toBeCloseTo(0.07); expect(page.y).toBeCloseTo(0.17)
    expect(page.width).toBeCloseTo(0.86); expect(page.height).toBeCloseTo(0.46)
    // A reading of the right half maps back into the right half of the photo, and the margin stops at its edge.
    const half = cropAround([{ x0: 0, y0: 0, x1: 1, y1: 1 }], { x: 0.5, y: 0, width: 0.5, height: 1 })
    expect(half).toEqual({ x: 0.5, y: 0, width: 0.5, height: 1 })
    expect(cropAround([], { x: 0.1, y: 0.1, width: 0.5, height: 0.5 })).toEqual({ x: 0.1, y: 0.1, width: 0.5, height: 0.5 })
  })
})
