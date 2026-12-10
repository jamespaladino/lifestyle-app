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

export type RenderOptions = { rotation: Rotation; crop: Crop; maxEdge: number; type?: string; quality?: number }

function draw(image: ImageBitmap, rotation: Rotation, crop: Crop, maxEdge: number, minEdge = 0) {
  const plan = cropPlan(image.width, image.height, rotation, crop, maxEdge)
  // Small crops are enlarged so the text reaches a size the recognizer handles well.
  const long = Math.max(plan.sw, plan.sh)
  if (minEdge && long * plan.scale < minEdge) {
    plan.scale = minEdge / long
    plan.width = Math.max(1, Math.round(plan.sw * plan.scale))
    plan.height = Math.max(1, Math.round(plan.sh * plan.scale))
  }
  const target = surface(plan.width, plan.height)
  const { context } = target
  context.imageSmoothingQuality = 'high'
  context.scale(plan.scale, plan.scale)
  context.translate(-plan.sx, -plan.sy)
  context.transform(...rotationTransform(image.width, image.height, rotation))
  context.drawImage(image, 0, 0)
  return { ...target, plan }
}

export async function render(image: ImageBitmap, { rotation, crop, maxEdge, type = 'image/jpeg', quality = 0.85 }: RenderOptions): Promise<Rendered> {
  const { toBlob, plan } = draw(image, rotation, crop, maxEdge)
  return { blob: await toBlob(type, quality), width: plan.width, height: plan.height }
}

// Long-edge range for recognition: about 300 dpi for a paperback page, without huge images on phones.
export const ocrEdge = { min: 1600, max: 3000 } as const

// Converts RGBA pixels to grey in place, stretching contrast only when the photo is flat
// (a dim or washed-out page). Well-exposed photos keep their tones; no thresholding is applied,
// since the recognizer binarizes better itself. Returns whether contrast was stretched.
export function greyAndLevel(pixels: Uint8ClampedArray) {
  const count = pixels.length / 4
  const histogram = new Uint32Array(256)
  for (let i = 0; i < pixels.length; i += 4) {
    const grey = Math.round(0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2])
    pixels[i] = pixels[i + 1] = pixels[i + 2] = grey
    histogram[grey]++
  }
  const percentile = (fraction: number) => {
    let seen = 0
    for (let value = 0; value < 256; value++) {
      seen += histogram[value]
      if (seen >= count * fraction) return value
    }
    return 255
  }
  const low = percentile(0.01)
  const high = percentile(0.99)
  if (high - low >= 200 || high - low < 16) return false
  const scale = 255 / (high - low)
  for (let i = 0; i < pixels.length; i += 4) {
    const value = Math.max(0, Math.min(255, Math.round((pixels[i] - low) * scale)))
    pixels[i] = pixels[i + 1] = pixels[i + 2] = value
  }
  return true
}

// The cropped, rotated photo prepared for recognition as a lossless PNG.
export async function renderForOcr(image: ImageBitmap, rotation: Rotation, crop: Crop) {
  const { context, toBlob, plan } = draw(image, rotation, crop, ocrEdge.max, ocrEdge.min)
  const pixels = context.getImageData(0, 0, plan.width, plan.height)
  const levelled = greyAndLevel(pixels.data)
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.putImageData(pixels, 0, 0)
  return { blob: await toBlob('image/png', 1), width: plan.width, height: plan.height, levelled }
}

// The crop that frames the chosen paragraphs, with a margin. `boxes` are fractions of the image that
// was read, which itself covered `readCrop` of the rotated photo; the result is in the rotated photo's space.
export function cropAround(boxes: { x0: number; y0: number; x1: number; y1: number }[], readCrop: Crop, margin = 0.03): Crop {
  if (!boxes.length) return readCrop
  const left = Math.min(...boxes.map(box => box.x0))
  const top = Math.min(...boxes.map(box => box.y0))
  const right = Math.max(...boxes.map(box => box.x1))
  const bottom = Math.max(...boxes.map(box => box.y1))
  const x0 = Math.max(readCrop.x, readCrop.x + left * readCrop.width - margin)
  const y0 = Math.max(readCrop.y, readCrop.y + top * readCrop.height - margin)
  const x1 = Math.min(readCrop.x + readCrop.width, readCrop.x + right * readCrop.width + margin)
  const y1 = Math.min(readCrop.y + readCrop.height, readCrop.y + bottom * readCrop.height + margin)
  return clampCrop({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
}

// The first image in a list of files or clipboard items, if any.
export function firstImage(files: Iterable<File> | ArrayLike<File> | null | undefined) {
  return Array.from(files ?? []).find(file => file.type.startsWith('image/'))
}
