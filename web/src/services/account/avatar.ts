// A square picture small enough to live in the profile.
const side = 256, limit = 80_000

export async function avatarFrom(file: File): Promise<string> {
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const size = Math.min(image.width, image.height), context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, side, side)
  image.close()
  for (const quality of [.9, .75, .5, .3]) {
    const data = canvas.toDataURL('image/webp', quality)
    if (data.length <= limit) return data
  }
  throw new Error('avatar')
}
