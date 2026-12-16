import { ImageUploadQuality } from '@/src/types/tami';

export interface ProcessedImageResult {
  file: File;
  width: number;
  height: number;
  originalSize: number;
  processedSize: number;
  quality: ImageUploadQuality;
}

/**
  * Reads an image file and processes it according to Standard, HD, or Original quality.
  * - Original: Raw original file untouched. Zero downscaling, zero quality reduction.
  * - HD: Default. High resolution & detail (max 2048px longest edge), balanced compression (JPEG 0.88).
  * - Standard: Stronger compression & resize (max 1280px longest edge, JPEG 0.72) for weak networks.
  */
export async function processImageByQuality(
  file: File,
  quality: ImageUploadQuality = 'hd'
): Promise<ProcessedImageResult> {
  const originalSize = file.size;

  // If not an image or if quality is 'original', return raw file untouched
  if (!file.type.startsWith('image/') || quality === 'original') {
    // Determine natural dimensions if possible
    const dims = await getImageDimensions(file).catch(() => ({ width: 0, height: 0 }));
    return {
      file,
      width: dims.width,
      height: dims.height,
      originalSize,
      processedSize: originalSize,
      quality: 'original',
    };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const naturalWidth = bitmap.width;
    const naturalHeight = bitmap.height;

    let maxEdge = 2048;
    let targetQuality = 0.88;

    if (quality === 'standard') {
      maxEdge = 1280;
      targetQuality = 0.72;
    } else {
      // HD
      maxEdge = 2048;
      targetQuality = 0.88;
    }

    let targetWidth = naturalWidth;
    let targetHeight = naturalHeight;

    if (naturalWidth > maxEdge || naturalHeight > maxEdge) {
      if (naturalWidth >= naturalHeight) {
        targetWidth = maxEdge;
        targetHeight = Math.round((naturalHeight * maxEdge) / naturalWidth);
      } else {
        targetHeight = maxEdge;
        targetWidth = Math.round((naturalWidth * maxEdge) / naturalHeight);
      }
    }

    // If dimensions are smaller than maxEdge and quality is HD, we can also keep original dimensions with minor re-encode or direct pass if smaller,
    // but let's draw to canvas to ensure clean format conversion and proper quality setting.
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return { file, width: naturalWidth, height: naturalHeight, originalSize, processedSize: originalSize, quality };
    }

    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    bitmap.close();

    const outputMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(
        (b) => resolve(b),
        outputMime,
        outputMime === 'image/jpeg' ? targetQuality : undefined
      );
    });

    if (!blob) {
      return { file, width: naturalWidth, height: naturalHeight, originalSize, processedSize: originalSize, quality };
    }

    // If somehow compressed blob is larger than original, fallback to original file to be safe
    if (blob.size >= originalSize && quality === 'hd') {
      return {
        file,
        width: naturalWidth,
        height: naturalHeight,
        originalSize,
        processedSize: originalSize,
        quality,
      };
    }

    const ext = outputMime === 'image/png' ? 'png' : 'jpg';
    const baseName = file.name.replace(/\.[^/.]+$/, '');
    const processedFile = new File([blob], `${baseName}_${quality}.${ext}`, {
      type: outputMime,
      lastModified: Date.now(),
    });

    return {
      file: processedFile,
      width: targetWidth,
      height: targetHeight,
      originalSize,
      processedSize: processedFile.size,
      quality,
    };
  } catch (err) {
    console.warn('Image quality processing fallback to original:', err);
    const dims = await getImageDimensions(file).catch(() => ({ width: 0, height: 0 }));
    return {
      file,
      width: dims.width,
      height: dims.height,
      originalSize,
      processedSize: originalSize,
      quality,
    };
  }
}

function getImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth || img.width, height: img.naturalHeight || img.height });
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}
