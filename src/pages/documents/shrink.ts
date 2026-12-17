import { SHRINK_EDGE } from './docLogic';

/**
 * Shrinks a phone photo before it goes up (decision 3): the long edge to 2000 px, saved as JPEG.
 * A 4 MB phone photo usually ends near 1 MB and stays sharp enough to read a card or a bill.
 * Returns null when the browser cannot do it or the result is not smaller; the file then goes as it is.
 */
export async function shrinkPhoto(file: File): Promise<{ blob: Blob; name: string } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, SHRINK_EDGE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // JPEG has no transparency: a white page behind see-through parts.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob || blob.size >= file.size) return null;
    const stem = file.name.includes('.') ? file.name.slice(0, file.name.lastIndexOf('.')) : file.name;
    return { blob, name: `${stem}.jpg` };
  } catch {
    return null;
  }
}
