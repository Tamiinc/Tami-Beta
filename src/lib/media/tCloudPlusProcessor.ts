export interface TCloudPlusResult {
  enhancedFile: File;
  originalFile: File;
  originalSize: number;
  enhancedSize: number;
  originalWidth: number;
  originalHeight: number;
  enhancedWidth: number;
  enhancedHeight: number;
  upscaled: boolean;
  appliedAdjustments: string[];
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * Open-source Leica-inspired client-side pixel pipeline for T Cloud+.
 * Strictly preserves facial identity and scene content (no generative hallucination).
 * Performs: smart resolution upscale (when low-res), edge-aware noise reduction,
 * low-light shadow lift, gray-world color balance, natural vibrance for faded shots,
 * filmic S-curve contrast, and halo-free unsharp-mask detail sharpening.
 */
export async function processImageWithTCloudPlus(file: File): Promise<TCloudPlusResult> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('Trình duyệt không hỗ trợ bộ xử lý ảnh T Cloud+.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể giải mã tệp ảnh để xử lý T Cloud+.'));
      el.src = objectUrl;
    });

    const origW = Math.max(1, img.naturalWidth || 1);
    const origH = Math.max(1, img.naturalHeight || 1);
    const maxOrigSide = Math.max(origW, origH);

    // Smart upscaling for low-resolution shots (< 1440px max side), capped at 2160px
    // and bounded for fast browser DSP responsiveness
    let targetW = origW;
    let targetH = origH;
    let upscaled = false;

    if (maxOrigSide < 1440) {
      const scale = Math.min(2, 1920 / maxOrigSide);
      if (scale > 1.12) {
        targetW = Math.round(origW * scale);
        targetH = Math.round(origH * scale);
        upscaled = true;
      }
    } else if (maxOrigSide > 2800) {
      // Bound huge 48MP photos to <= 2600px so pixel pipeline never runs out of memory
      const scale = 2600 / maxOrigSide;
      targetW = Math.round(origW * scale);
      targetH = Math.round(origH * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Không thể khởi tạo bộ đệm Canvas T Cloud+.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    const data = imgData.data;
    const pixelCount = targetW * targetH;

    // Step 1: Analyze scene luminance histogram, saturation, and white-balance statistics
    const luma = new Float32Array(pixelCount);
    const hist = new Uint32Array(256);
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let wbSamples = 0;
    let satSum = 0;
    let hasTransparency = false;

    for (let i = 0, p = 0; p < pixelCount; p++, i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 252) hasTransparency = true;

      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      luma[p] = y;
      hist[Math.min(255, Math.max(0, Math.round(y)))]++;

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      satSum += maxC > 0 ? (maxC - minC) / maxC : 0;

      if (y > 28 && y < 232) {
        rSum += r;
        gSum += g;
        bSum += b;
        wbSamples++;
      }
    }

    const avgSat = satSum / Math.max(1, pixelCount);
    let meanLuma = 0;
    for (let k = 0; k < 256; k++) meanLuma += k * hist[k];
    meanLuma /= Math.max(1, pixelCount);

    // Find 2% black point and 98% white point
    let cum = 0;
    let p2 = 0;
    let p98 = 255;
    const targetLow = pixelCount * 0.018;
    const targetHigh = pixelCount * 0.985;
    for (let k = 0; k < 256; k++) {
      cum += hist[k];
      if (cum <= targetLow) p2 = k;
      if (cum >= targetHigh) {
        p98 = k;
        break;
      }
    }
    const span = Math.max(48, p98 - p2);

    // Subtle Gray-World White Balance correction (30% strength preserves natural lighting warmth)
    let rGain = 1;
    let gGain = 1;
    let bGain = 1;
    if (wbSamples > 50) {
      const rAvg = rSum / wbSamples;
      const gAvg = gSum / wbSamples;
      const bAvg = bSum / wbSamples;
      const gray = (rAvg + gAvg + bAvg) / 3;
      const rawRGain = Math.min(1.18, Math.max(0.86, gray / Math.max(12, rAvg)));
      const rawGGain = Math.min(1.14, Math.max(0.90, gray / Math.max(12, gAvg)));
      const rawBGain = Math.min(1.20, Math.max(0.85, gray / Math.max(12, bAvg)));
      rGain = 1 + (rawRGain - 1) * 0.30;
      gGain = 1 + (rawGGain - 1) * 0.30;
      bGain = 1 + (rawBGain - 1) * 0.30;
    }

    // Adaptive shadow lift for low-light photos (stronger when meanLuma < 105, very mild on bright shots)
    const lowLightFactor = meanLuma < 118 ? Math.min(0.28, ((118 - meanLuma) / 118) * 0.28) : 0.04;
    // Adaptive vibrance for faded/washed-out shots
    const vibranceBoost = avgSat < 0.24 ? 0.26 : avgSat < 0.36 ? 0.16 : 0.09;

    // Step 2: Edge-aware 3x3 noise reduction (especially effective in dark noisy areas) + Tone & Color DSP
    const denoised = new Float32Array(pixelCount * 3);
    const radiusNoiseSigma = meanLuma < 105 ? 24 : 16;

    for (let y = 0; y < targetH; y++) {
      const yPrev = y > 0 ? y - 1 : 0;
      const yNext = y < targetH - 1 ? y + 1 : targetH - 1;
      for (let x = 0; x < targetW; x++) {
        const idx = y * targetW + x;
        const i4 = idx * 4;
        const cr = data[i4];
        const cg = data[i4 + 1];
        const cb = data[i4 + 2];
        const cy = luma[idx];

        // Adapt denoising strength inversely to local luminance (stronger in shadows, light in bright areas)
        const shadowWeight = cy < 110 ? 1.0 : 0.45;
        const thresh = radiusNoiseSigma * shadowWeight;

        let wSum = 1.6;
        let ar = cr * 1.6;
        let ag = cg * 1.6;
        let ab = cb * 1.6;

        const xPrev = x > 0 ? x - 1 : 0;
        const xNext = x < targetW - 1 ? x + 1 : targetW - 1;

        const neighbors = [
          yPrev * targetW + x,
          yNext * targetW + x,
          y * targetW + xPrev,
          y * targetW + xNext,
        ];

        for (let n = 0; n < 4; n++) {
          const nIdx = neighbors[n];
          const n4 = nIdx * 4;
          const diffY = Math.abs(luma[nIdx] - cy);
          if (diffY <= thresh) {
            const w = 1 - diffY / (thresh + 4);
            wSum += w;
            ar += data[n4] * w;
            ag += data[n4 + 1] * w;
            ab += data[n4 + 2] * w;
          }
        }

        let r = (ar / wSum) * rGain;
        let g = (ag / wSum) * gGain;
        let b = (ab / wSum) * bGain;

        // Normalize contrast gently against p2..p98 (35% strength so mood is preserved)
        const yWb = 0.299 * r + 0.587 * g + 0.114 * b;
        if (yWb > 0.5) {
          const stretched = ((yWb - p2 * 0.7) / Math.max(64, span + p2 * 0.35)) * 255;
          const clampedNorm = Math.min(255, Math.max(0, yWb * 0.62 + stretched * 0.38)) / 255;

          // Shadow recovery + Leica filmic S-curve tonal mapping
          const shadowLifted = Math.pow(clampedNorm, 1 - lowLightFactor);
          // Smooth filmic contrast curve around 0.48 pivot
          const sCurve =
            shadowLifted < 0.5
              ? 0.5 * Math.pow(shadowLifted * 2, 1.07)
              : 1 - 0.5 * Math.pow((1 - shadowLifted) * 2, 1.07);
          const targetY = Math.min(255, Math.max(0, (shadowLifted * 0.45 + sCurve * 0.55) * 255));
          const ratio = targetY / yWb;
          r *= ratio;
          g *= ratio;
          b *= ratio;
        }

        // Natural Vibrance (lifts muted colors cleanly without oversaturating skin/warm tones)
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
        const vibScale = 1 + vibranceBoost * (1 - sat);
        const lumAfter = 0.299 * r + 0.587 * g + 0.114 * b;
        r = lumAfter + (r - lumAfter) * vibScale;
        g = lumAfter + (g - lumAfter) * vibScale;
        b = lumAfter + (b - lumAfter) * vibScale;

        const d3 = idx * 3;
        denoised[d3] = r;
        denoised[d3 + 1] = g;
        denoised[d3 + 2] = b;
      }
    }

    // Step 3: Halo-free Unsharp Mask luminance sharpening (detail & clarity)
    const processedLuma = new Float32Array(pixelCount);
    for (let p = 0; p < pixelCount; p++) {
      const d3 = p * 3;
      processedLuma[p] =
        0.299 * denoised[d3] + 0.587 * denoised[d3 + 1] + 0.114 * denoised[d3 + 2];
    }

    const sharpenAmount = upscaled ? 0.46 : 0.36;
    for (let y = 0; y < targetH; y++) {
      const yPrev = y > 0 ? y - 1 : 0;
      const yNext = y < targetH - 1 ? y + 1 : targetH - 1;
      for (let x = 0; x < targetW; x++) {
        const idx = y * targetW + x;
        const xPrev = x > 0 ? x - 1 : 0;
        const xNext = x < targetW - 1 ? x + 1 : targetW - 1;

        const blurY =
          (processedLuma[yPrev * targetW + x] +
            processedLuma[yNext * targetW + x] +
            processedLuma[y * targetW + xPrev] +
            processedLuma[y * targetW + xNext] +
            processedLuma[idx] * 2) /
          6;

        const detail = processedLuma[idx] - blurY;
        // Threshold suppresses sharpening flat noise grain
        const boost = Math.abs(detail) > 2.8 ? detail * sharpenAmount : 0;

        const d3 = idx * 3;
        const i4 = idx * 4;
        data[i4] = clampByte(denoised[d3] + boost);
        data[i4 + 1] = clampByte(denoised[d3 + 1] + boost);
        data[i4 + 2] = clampByte(denoised[d3 + 2] + boost);
      }
    }

    ctx.putImageData(imgData, 0, 0);

    const outputMime = hasTransparency ? 'image/png' : 'image/jpeg';
    const outputExt = hasTransparency ? 'png' : 'jpg';
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'tami-photo';

    const enhancedBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), outputMime, hasTransparency ? undefined : 0.93)
    );

    if (!enhancedBlob || enhancedBlob.size <= 0) {
      throw new Error('Không thể xuất tệp ảnh sau khi xử lý T Cloud+.');
    }

    const enhancedFile = new File([enhancedBlob], `${baseName}_tcloud_plus.${outputExt}`, {
      type: outputMime,
      lastModified: Date.now(),
    });

    const appliedAdjustments: string[] = [
      'Tăng độ sắc nét & chi tiết Leica Clarity',
      'Cân bằng màu sắc tự nhiên',
      'Tối ưu tương phản điện ảnh',
      'Giảm nhiễu hạt giữ nguyên kết cấu thật',
    ];
    if (lowLightFactor >= 0.1) appliedAdjustments.push('Cải thiện sáng vùng tối thiếu sáng');
    if (avgSat < 0.28) appliedAdjustments.push('Khôi phục độ tươi ảnh bị nhạt màu');
    if (upscaled) appliedAdjustments.push(`Nâng độ phân giải (${origW}×${origH} → ${targetW}×${targetH})`);

    return {
      enhancedFile,
      originalFile: file,
      originalSize: file.size,
      enhancedSize: enhancedFile.size,
      originalWidth: origW,
      originalHeight: origH,
      enhancedWidth: targetW,
      enhancedHeight: targetH,
      upscaled,
      appliedAdjustments,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
