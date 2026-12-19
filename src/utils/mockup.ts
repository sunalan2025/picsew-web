import type { MockupConfig } from '../types';

export function mockupOutputSize(
  width: number,
  height: number,
  config: MockupConfig,
  scale = 1
) {
  if (config.device === 'none') return { width, height };
  if (config.rotation === 90 || config.rotation === 270)
    [width, height] = [height, width];
  const aspect =
    config.device === 'ipad'
      ? 1.43
      : config.device === 'iphone16pro'
        ? 2622 / 1206
        : config.device === 'android'
          ? 20 / 9
          : 2.16;
  const bezel =
    (config.borderWidth ?? (config.device === 'ipad' ? 32 : 18)) * scale;
  const padding = config.padding * scale;
  return {
    width: Math.floor(width + 2 * bezel + 2 * padding),
    height: Math.floor(
      (config.extendBottom ? height : width * aspect) +
        2 * bezel +
        2 * padding
    ),
  };
}

/**
 * Draws a gorgeous device mockup wrapper around a source canvas.
 * Handles both "Standard Mockup" (cropped to aspect ratio) and "Extended Long Mockup" (device bezels wrap the entire long image).
 */
export function drawMockup(
  targetCanvas: HTMLCanvasElement,
  contentCanvas: HTMLCanvasElement,
  config: MockupConfig,
  scale = 1
) {
  const dimensions = mockupOutputSize(
    contentCanvas.width,
    contentCanvas.height,
    config,
    scale
  );
  if (
    dimensions.width > 30000 ||
    dimensions.height > 30000 ||
    dimensions.width * dimensions.height > 32_000_000
  )
    throw new Error('套壳成品过大，请减小导出宽度或启用长图延伸模式');
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;

  const {
    device,
    bgColorType,
    bgGradientStart,
    bgGradientEnd,
    bgSolid,
    shadow,
    extendBottom,
  } = config;
  const padding = config.padding * scale;

  if (device === 'none') {
    // Just copy content
    let resized = false;
    // PERFORMANCE OPTIMIZATION:
    // Only set canvas dimensions if they've changed to avoid layout thrashing and implicit buffer clearing
    if (targetCanvas.width !== contentCanvas.width) {
      targetCanvas.width = contentCanvas.width;
      resized = true;
    }
    if (targetCanvas.height !== contentCanvas.height) {
      targetCanvas.height = contentCanvas.height;
      resized = true;
    }

    // Explicitly clear the rect when dimensions haven't changed to ensure clean buffer for redrawing
    if (!resized) {
      ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    }

    ctx.drawImage(contentCanvas, 0, 0);
    return;
  }

  if (config.rotation) {
    const rotated = document.createElement('canvas');
    const sideways = config.rotation === 90 || config.rotation === 270;
    rotated.width = sideways ? contentCanvas.height : contentCanvas.width;
    rotated.height = sideways ? contentCanvas.width : contentCanvas.height;
    const rotationCtx = rotated.getContext('2d')!;
    rotationCtx.translate(rotated.width / 2, rotated.height / 2);
    rotationCtx.rotate((config.rotation * Math.PI) / 180);
    rotationCtx.drawImage(
      contentCanvas,
      -contentCanvas.width / 2,
      -contentCanvas.height / 2
    );
    contentCanvas = rotated;
  }
  // Device Specifications
  const isTablet = device === 'ipad';
  const bezel =
    (config.borderWidth ?? (isTablet ? 32 : 18)) * scale; // phone bezel: 18px, tablet: 32px
  const cornerRadius = (isTablet ? 36 : 48) * scale; // screen corner radius
  const deviceCornerRadius = cornerRadius + bezel; // outer device corner radius

  // Target Screen dimensions
  const screenW = contentCanvas.width;
  let screenH = contentCanvas.height;

  // Aspect ratio for standard crop mode (typical modern iPhone is 19.5:9 -> height is 2.16 times width)
  const phoneAspectRatio =
    device === 'iphone16pro'
      ? 2622 / 1206
      : device === 'android'
        ? 20 / 9
        : 2.16;
  const tabletAspectRatio = 1.43; // 4.3:3
  const aspectRatio = isTablet ? tabletAspectRatio : phoneAspectRatio;

  if (!extendBottom) {
    // Standard mode: screen height is determined by aspect ratio of the phone
    screenH = screenW * aspectRatio;
  }

  // Calculate final device dimensions
  const deviceW = screenW + bezel * 2;
  const deviceH = screenH + bezel * 2;

  // Calculate overall canvas dimensions
  const canvasW = Math.floor(deviceW + padding * 2);
  const canvasH = Math.floor(deviceH + padding * 2);

  let resized = false;
  // PERFORMANCE OPTIMIZATION:
  // Conditionally assign canvas dimension properties only on change to significantly reduce rendering latency
  if (targetCanvas.width !== canvasW) {
    targetCanvas.width = canvasW;
    resized = true;
  }
  if (targetCanvas.height !== canvasH) {
    targetCanvas.height = canvasH;
    resized = true;
  }

  if (!resized) {
    ctx.clearRect(0, 0, canvasW, canvasH);
  }

  // --- Step 1: Draw Background ---
  ctx.save();
  if (bgColorType === 'solid') {
    ctx.fillStyle = bgSolid || '#0e0f14';
    ctx.fillRect(0, 0, canvasW, canvasH);
  } else if (bgColorType === 'gradient') {
    const grad = ctx.createLinearGradient(0, 0, canvasW, canvasH);
    grad.addColorStop(0, bgGradientStart || '#7c3aed');
    grad.addColorStop(1, bgGradientEnd || '#a855f7');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasW, canvasH);
  } else if (bgColorType === 'blur') {
    // Fill dark base first
    ctx.fillStyle = '#0f1016';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // Draw blurred screenshot background
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.filter = `blur(${40 * scale}px)`;
    // Scale image to cover canvas
    const coverScale = Math.max(
      canvasW / contentCanvas.width,
      canvasH / contentCanvas.height
    );
    const w = contentCanvas.width * coverScale;
    const h = contentCanvas.height * coverScale;
    const x = (canvasW - w) / 2;
    const y = (canvasH - h) / 2;
    ctx.drawImage(contentCanvas, x, y, w, h);
    ctx.restore();
  }
  ctx.restore();

  // --- Step 2: Draw Device Shadow ---
  const deviceX = padding;
  const deviceY = padding;

  if (shadow) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = 30 * scale;
    ctx.shadowOffsetY = 15 * scale;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(deviceX, deviceY, deviceW, deviceH, deviceCornerRadius);
    } else {
      ctx.rect(deviceX, deviceY, deviceW, deviceH);
    }
    ctx.fill();
    ctx.restore();
  }

  // --- Step 3: Draw Device Outer Frame (Black shell) ---
  ctx.save();
  ctx.fillStyle = config.frameColor || '#1c1d22'; // Sleek dark Titanium / matte black frame
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(deviceX, deviceY, deviceW, deviceH, deviceCornerRadius);
  } else {
    ctx.rect(deviceX, deviceY, deviceW, deviceH);
  }
  ctx.fill();

  // Outer bezel highlight (subtle metallic border)
  ctx.strokeStyle = '#32343c';
  ctx.lineWidth = 2 * scale;
  ctx.stroke();
  ctx.restore();

  // --- Step 4: Draw Screen Content (with rounded clipping) ---
  ctx.save();
  const screenX = deviceX + bezel;
  const screenY = deviceY + bezel;

  // Clip to rounded screen corners
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(screenX, screenY, screenW, screenH, cornerRadius);
  } else {
    ctx.rect(screenX, screenY, screenW, screenH);
  }
  ctx.clip();

  // Clear screen background
  ctx.fillStyle = '#000000';
  ctx.fillRect(screenX, screenY, screenW, screenH);

  if (extendBottom) {
    // Draw full content
    ctx.drawImage(contentCanvas, screenX, screenY);
  } else {
    // Draw content, scale if needed or just align to top (typical scrolling screenshots are top-aligned)
    // Here we draw top-aligned
    ctx.drawImage(
      contentCanvas,
      0,
      0,
      contentCanvas.width,
      Math.min(contentCanvas.height, screenH),
      screenX,
      screenY,
      screenW,
      Math.min(contentCanvas.height, screenH)
    );
  }
  ctx.restore();

  // --- Step 5: Draw Device Screen Glare & Inner Shadow ---
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.15)';
  ctx.lineWidth = scale;
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(screenX, screenY, screenW, screenH, cornerRadius);
  } else {
    ctx.rect(screenX, screenY, screenW, screenH);
  }
  ctx.stroke();
  ctx.restore();

  // --- Step 6: Draw Dynamic Island / Notch ---
  ctx.save();
  ctx.fillStyle = '#000000';

  if (device === 'iphone15' || device === 'iphone16pro') {
    // Dynamic Island
    const islandW = screenW * 0.28;
    const islandH = Math.round(islandW * 0.26);
    const islandX = screenX + (screenW - islandW) / 2;
    const islandY = screenY + bezel * 0.7;
    const islandR = islandH / 2;

    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(islandX, islandY, islandW, islandH, islandR);
    } else {
      ctx.rect(islandX, islandY, islandW, islandH);
    }
    ctx.fill();

    // Camera reflection (tiny dark blue-green dot)
    ctx.fillStyle = '#0a101f';
    ctx.beginPath();
    ctx.arc(
      islandX + islandW * 0.78,
      islandY + islandH * 0.5,
      islandH * 0.15,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.fillStyle = '#142036';
    ctx.beginPath();
    ctx.arc(
      islandX + islandW * 0.78,
      islandY + islandH * 0.5,
      islandH * 0.05,
      0,
      Math.PI * 2
    );
    ctx.fill();
  } else if (device === 'android') {
    ctx.beginPath();
    ctx.arc(
      screenX + screenW / 2,
      screenY + bezel + 8 * scale,
      Math.max(3 * scale, screenW * 0.012),
      0,
      Math.PI * 2
    );
    ctx.fill();
  } else if (device === 'iphone14') {
    // Classic Notch
    const notchW = screenW * 0.38;
    const notchH = bezel * 1.25;
    const notchX = screenX + (screenW - notchW) / 2;
    const notchY = screenY;
    const notchR = 12 * scale;

    ctx.beginPath();
    ctx.moveTo(notchX, notchY);
    // Draw notch with rounded bottom corners
    ctx.lineTo(notchX + 5 * scale, notchY + notchH - 5 * scale);
    ctx.arcTo(
      notchX + 5 * scale,
      notchY + notchH,
      notchX + notchR + 5 * scale,
      notchY + notchH,
      notchR
    );
    ctx.lineTo(notchX + notchW - notchR - 5 * scale, notchY + notchH);
    ctx.arcTo(
      notchX + notchW - 5 * scale,
      notchY + notchH,
      notchX + notchW - 5 * scale,
      notchY + notchH - 5 * scale,
      notchR
    );
    ctx.lineTo(notchX + notchW, notchY);
    ctx.closePath();
    ctx.fill();

    // Camera dot
    ctx.fillStyle = '#0a101f';
    ctx.beginPath();
    ctx.arc(notchX + notchW * 0.65, notchY + notchH * 0.5, 4 * scale, 0, Math.PI * 2);
    ctx.fill();
  } else if (device === 'ipad') {
    // Tablet Camera dot in bezel
    const camSize = 5 * scale;
    ctx.beginPath();
    ctx.arc(
      screenX + screenW / 2,
      deviceY + bezel / 2,
      camSize,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  // --- Step 7: Draw iOS Home Indicator Bar (at bottom) ---
  if (!isTablet && (device === 'iphone15' || device === 'iphone14')) {
    const barW = screenW * 0.36;
    const barH = 5 * scale;
    const barX = screenX + (screenW - barW) / 2;
    const barY = screenY + screenH - 12 * scale;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)'; // White pill bar
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(barX, barY, barW, barH, 2.5 * scale);
    } else {
      ctx.rect(barX, barY, barW, barH);
    }
    ctx.fill();
  } else if (isTablet) {
    // iPad home bar is wider
    const barW = screenW * 0.28;
    const barH = 6 * scale;
    const barX = screenX + (screenW - barW) / 2;
    const barY = screenY + screenH - 14 * scale;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(barX, barY, barW, barH, 3 * scale);
    } else {
      ctx.rect(barX, barY, barW, barH);
    }
    ctx.fill();
  }

  ctx.restore();
}
