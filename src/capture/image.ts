// Image handling for passage capture: decode, rotate, crop and compress in one canvas pass.
// Crop rectangles are normalized (0–1) in the rotated image's space, so they survive display scaling.

export type Rotation = 0 | 90 | 180 | 270
export type Crop = { x: number; y: number; width: number; height: number }
export type Rendered = { blob: Blob; width: number; height: number }

export const fullCrop: Crop = { x: 0, y: 0, width: 1, height: 1 }
export const minCrop = 0.05
// Long edge for stored photos: sharp enough to reread small print, small enough to sync (~300–600 KB as JPEG).
export const storedEdge = 2000
export const previewEdge = 1400

export const rotate = (rotation: Rotation, by: 90 | -90) => (((rotation + by) % 360 + 360) % 360) as Rotation

export function rotatedSize(width: number, height: number, rotation: Rotation) {
  return rotation % 180 ? { width: height, height: width } : { width, height }
}

export function clampCrop({ x, y, width, height }: Crop): Crop {
  const w = Math.min(1, Math.max(minCrop, width))
  const h = Math.min(1, Math.max(minCrop, height))
  return { x: Math.min(1 - w, Math.max(0, x)), y: Math.min(1 - h, Math.max(0, y)), width: w, height: h }
}

export function isFullCrop(crop: Crop) {
  return crop.x <= 0.001 && crop.y <= 0.001 && crop.width >= 0.999 && crop.height >= 0.999
}

// Pixel rectangle in rotated space plus the scale that fits its long edge within `maxEdge`.
export function cropPlan(width: number, height: number, rotation: Rotation, crop: Crop, maxEdge: number) {
  const rotated = rotatedSize(width, height, rotation)
  const c = clampCrop(crop)
  const sx = Math.round(c.x * rotated.width)
  const sy = Math.round(c.y * rotated.height)
  const sw = Math.max(1, Math.round(c.width * rotated.width))
  const sh = Math.max(1, Math.round(c.height * rotated.height))
  const scale = Math.min(1, maxEdge / Math.max(sw, sh))
  return { sx, sy, sw, sh, scale, width: Math.max(1, Math.round(sw * scale)), height: Math.max(1, Math.round(sh * scale)) }
}

// The canvas transform that draws the unrotated image into rotated space.
export function rotationTransform(width: number, height: number, rotation: Rotation): [number, number, number, number, number, number] {
  switch (rotation) {
    case 90: return [0, 1, -1, 0, height, 0]
    case 180: return [-1, 0, 0, -1, width, height]
    case 270: return [0, -1, 1, 0, 0, width]
    default: return [1, 0, 0, 1, 0, 0]
  }
}

export async function decode(blob: Blob) {
  try {
    // Browsers apply the photo's EXIF orientation by default.
    return await createImageBitmap(blob)
  } catch {
    throw new Error("This image couldn't be opened. Try a JPEG or PNG photo.")
  }
}

type Surface = { context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; toBlob: (type: string, quality: number) => Promise<Blob> }

function surface(width: number, height: number): Surface {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (context) return { context, toBlob: (type, quality) => canvas.convertToBlob({ type, quality }) }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser cannot edit images.')
  return {
    context,
    toBlob: (type, quality) => new Promise((resolve, reject) =>
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not prepare the photo.')), type, quality)),
  }
}

export type RenderOptions = { rotation: Rotation; crop: Crop; maxEdge: number; type?: string; quality?: number; grayscale?: boolean }

export async function render(image: ImageBitmap, { rotation, crop, maxEdge, type = 'image/jpeg', quality = 0.85, grayscale = false }: RenderOptions): Promise<Rendered> {
  const plan = cropPlan(image.width, image.height, rotation, crop, maxEdge)
  const { context, toBlob } = surface(plan.width, plan.height)
  context.imageSmoothingQuality = 'high'
  if (grayscale) context.filter = 'grayscale(1)'
  context.scale(plan.scale, plan.scale)
  context.translate(-plan.sx, -plan.sy)
  context.transform(...rotationTransform(image.width, image.height, rotation))
  context.drawImage(image, 0, 0)
  return { blob: await toBlob(type, quality), width: plan.width, height: plan.height }
}

// The first image in a list of files or clipboard items, if any.
export function firstImage(files: Iterable<File> | ArrayLike<File> | null | undefined) {
  return Array.from(files ?? []).find(file => file.type.startsWith('image/'))
}
