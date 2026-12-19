export const DOCK_VERTEX_SHADER = `
  attribute vec2 aPosition;
  void main() {
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

/**
 * Tami Chat™ Optical Liquid Glass Shader
 *
 * Authentic iOS-grade Liquid Glass optics:
 * - Subtle convex dome refraction & curved meniscus bending of the real captured backdrop.
 * - Nearly transparent hairline glass rim at rest (zero neon rainbow glow).
 * - During press-hold & horizontal drag (lensPulse -> 1.0): crystal-clear center magnification
 *   with delicate, true-to-optics RGB chromatic dispersion strictly along the thin glass edge.
 */
export const DOCK_FRAGMENT_SHADER = `
  precision mediump float;

  uniform vec3 iResolution;
  uniform float iTime;
  uniform vec4 iMouse;
  uniform sampler2D iChannel0;

  // x, y = bottom-left UV in iChannel0; z, w = UV span (width, height) in iChannel0
  uniform vec4 uTexRect;
  // x = surface mode (0.0 = dock shell, 1.0 = sliding pill), y = lensPulse (0..1), z = darkMode (0 or 1), w = velocityNorm (-1..1)
  uniform vec4 uSurfaceParams;
  // x = dockOpacity, y = dockBlurNorm, z = glassIntensity, w = lightingIntensity
  uniform vec4 uGlassControls;
  // x = dispersion, y = edgeWidthNorm, z = unused, w = unused
  uniform vec4 uPrismaticControls;

  /**
   * Soft natural spectral dispersion tint (restrained pastel optical prism, never neon).
   */
  vec3 getSubtlePrism(float t) {
    float p = fract(t) * 6.0;
    vec3 c0 = vec3(0.95, 0.42, 0.34); // Soft warm red
    vec3 c1 = vec3(0.98, 0.65, 0.30); // Warm amber
    vec3 c2 = vec3(0.96, 0.90, 0.46); // Soft gold
    vec3 c3 = vec3(0.45, 0.84, 0.68); // Seafoam mint
    vec3 c4 = vec3(0.42, 0.72, 0.96); // Optical sky blue
    vec3 c5 = vec3(0.72, 0.56, 0.94); // Soft iris violet

    if (p < 1.0) return mix(c0, c1, fract(p));
    if (p < 2.0) return mix(c1, c2, fract(p));
    if (p < 3.0) return mix(c2, c3, fract(p));
    if (p < 4.0) return mix(c3, c4, fract(p));
    if (p < 5.0) return mix(c4, c5, fract(p));
    return mix(c5, c0, fract(p));
  }

  vec3 boostSaturation(vec3 rgb, float sat) {
    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    return clamp(mix(vec3(luma), rgb, sat), 0.0, 1.0);
  }

  /**
   * 16-tap Isotropic Vogel Spiral Blur Distribution.
   */
  vec4 sampleIsotropicBackdrop(vec2 centerUV, float blurRadius, vec2 resolution) {
    if (blurRadius <= 0.02) {
      return texture2D(iChannel0, clamp(centerUV, vec2(0.002), vec2(0.998)));
    }

    vec2 radiusUV = vec2(blurRadius / resolution.x, blurRadius / resolution.y) * uTexRect.zw;

    vec4 accum = vec4(0.0);
    float totalWeight = 0.0;

    for (int i = 0; i < 16; i++) {
      float fi = float(i);
      float r = sqrt((fi + 0.5) / 16.0);
      float theta = fi * 2.39996323;
      vec2 tapOffset = vec2(cos(theta), sin(theta)) * (r * radiusUV);
      vec2 tapUV = clamp(centerUV + tapOffset, vec2(0.002), vec2(0.998));

      float w = exp(-2.2 * r * r);
      accum += texture2D(iChannel0, tapUV) * w;
      totalWeight += w;
    }

    return accum / max(totalWeight, 0.0001);
  }

  void mainImage(out vec4 fragColor, in vec2 fragCoord)
  {
    vec2 res = max(iResolution.xy, vec2(1.0));
    vec2 uv = fragCoord / res;

    float aspect = res.x / res.y;
    vec2 m2 = uv - 0.5;
    vec2 p = vec2(m2.x * aspect, m2.y) * 2.0;
    float capHalf = max(aspect - 1.0, 0.0);

    vec2 pa = vec2(p.x - clamp(p.x, -capHalf, capHalf), p.y);
    float dist = length(pa);

    float px = 2.0 / res.y;
    float alphaMask = 1.0 - smoothstep(1.0 - px * 1.4, 1.0 + px * 0.4, dist);
    if (alphaMask <= 0.0001) {
      fragColor = vec4(0.0);
      return;
    }

    float isPill = uSurfaceParams.x;
    float lensPulse = clamp(uSurfaceParams.y, 0.0, 1.0);
    float isDark = uSurfaceParams.z;
    float velNorm = clamp(uSurfaceParams.w, -1.0, 1.0);
    float speed = abs(velNorm);

    float ctrlOpacity = clamp(uGlassControls.x, 0.0, 1.0);
    float ctrlBlur = clamp(uGlassControls.y, 0.0, 1.0);
    float ctrlGlass = clamp(uGlassControls.z, 0.0, 1.0);
    float ctrlLight = clamp(uGlassControls.w, 0.0, 1.0);

    float ctrlDispersion = clamp(uPrismaticControls.x, 0.0, 1.0);
    float ctrlEdgeWidth = clamp(uPrismaticControls.y, 0.05, 1.0);

    vec2 n = dist > 0.001 ? pa / dist : vec2(0.0);
    float dome = sqrt(max(0.0, 1.0 - clamp(dist * dist, 0.0, 1.0)));

    // Subtle frosted crystal micro-grain (adds physical frosted texture without GPU cost)
    float grain = (fract(sin(dot(fragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.016;

    // Multi-layer optical geometry:
    // 1) Broad convex lens dome magnifying the interior backdrop
    // 2) Pronounced curved meniscus bending along the rounded perimeter rim
    float magScale = (isPill > 0.5 ? (0.056 + 0.088 * lensPulse) : (0.046 + 0.042 * lensPulse)) * (0.72 + 0.85 * ctrlGlass);
    float edgeBendScale = (isPill > 0.5 ? (0.145 + 0.115 * lensPulse) : (0.132 + 0.072 * lensPulse)) * (0.72 + 0.85 * ctrlGlass);

    vec2 radialCenterDisplacement = -m2 * magScale * (0.48 + 0.52 * dome);
    float edgeCurve = pow(smoothstep(0.28, 0.99, dist), 1.38);
    float outerLip = pow(smoothstep(0.68, 0.995, dist), 1.85);
    vec2 edgeDisplacement = -n * (edgeCurve * edgeBendScale + outerLip * (0.036 + 0.028 * lensPulse));

    // Fluid shear along horizontal drag velocity
    vec2 motionSkew = vec2(-velNorm * 0.026 * lensPulse * edgeCurve, 0.0);

    vec2 totalDisplacement = (radialCenterDisplacement + edgeDisplacement + motionSkew) * uTexRect.zw;
    vec2 baseTexUV = uTexRect.xy + uv * uTexRect.zw;
    vec2 refrUV = clamp(baseTexUV + totalDisplacement, vec2(0.002), vec2(0.998));

    // Dual-layer frosted core + crisp liquid meniscus rim:
    // Center blends softly like etched frosted glass; curved rim snaps sharper to showcase optical bending.
    float coreFrost = max(1.6, ctrlBlur * 2.45);
    float rimSharp = max(0.35, ctrlBlur * 0.65);
    float shellBlur = mix(coreFrost, rimSharp, edgeCurve * 0.72);
    float pillBlur = mix(max(0.8, ctrlBlur * 1.15), 0.12, clamp(lensPulse + edgeCurve * 0.5, 0.0, 1.0));
    float blurRadius = mix(shellBlur, pillBlur, isPill);

    vec4 bgSample = sampleIsotropicBackdrop(refrUV, blurRadius, res);

    // Secondary soft inner frosted layer blend (adds genuine thick multi-layer glass depth)
    vec2 innerLayerUV = clamp(baseTexUV + (radialCenterDisplacement * 0.45) * uTexRect.zw, vec2(0.002), vec2(0.998));
    vec3 innerFrostRgb = texture2D(iChannel0, innerLayerUV).rgb;
    vec3 refractedRgb = mix(bgSample.rgb, innerFrostRgb, isPill > 0.5 ? 0.10 : 0.18 * (1.0 - edgeCurve));

    // Optical RGB chromatic dispersion strictly along the curved meniscus bevel
    float caShift = (edgeCurve * 0.58 + outerLip * 0.85) * (isPill > 0.5 ? (0.0046 + 0.0072 * lensPulse + 0.0042 * speed) : 0.0048) * (0.55 + 0.75 * ctrlDispersion);
    if (caShift > 0.00018) {
      vec2 caVec = n * caShift * uTexRect.zw;
      float rChan = texture2D(iChannel0, clamp(refrUV + caVec, vec2(0.002), vec2(0.998))).r;
      float bChan = texture2D(iChannel0, clamp(refrUV - caVec, vec2(0.002), vec2(0.998))).b;
      float caBlend = isPill > 0.5 ? mix(0.48, 0.82, lensPulse) : 0.52;
      refractedRgb = mix(refractedRgb, vec3(rChan, refractedRgb.g, bChan), caBlend);
    }
    refractedRgb = boostSaturation(refractedRgb, 1.08 + ctrlGlass * (isPill > 0.5 ? (0.28 + 0.16 * lensPulse) : 0.24));

    // Translucent frosted + optical crystal tint
    vec3 shellTint = isDark > 0.5
      ? mix(vec3(0.84, 0.90, 0.98), vec3(0.48, 0.56, 0.70), smoothstep(-0.45, 0.45, -m2.y))
      : mix(vec3(1.0, 1.0, 1.0), vec3(0.92, 0.96, 1.0), smoothstep(-0.45, 0.45, -m2.y));

    vec3 pillTint = isDark > 0.5
      ? mix(vec3(0.96, 0.98, 1.0), vec3(0.76, 0.84, 0.95), smoothstep(-0.45, 0.45, -m2.y))
      : mix(vec3(1.0, 1.0, 1.0), vec3(0.95, 0.98, 1.0), smoothstep(-0.45, 0.45, -m2.y));

    vec3 tintColor = mix(shellTint, pillTint, isPill);

    float shellAlpha = ctrlOpacity * (isDark > 0.5 ? 0.11 : 0.24);
    float pillAlphaRest = isDark > 0.5 ? 0.15 : 0.34;
    float pillAlphaHold = mix(0.04, 0.012, dome);
    float tintAlpha = mix(shellAlpha, mix(pillAlphaRest, pillAlphaHold, lensPulse), isPill);

    vec3 baseSurface = mix(refractedRgb, tintColor, tintAlpha);

    // Crisp multi-layer specular bevel rim + internal caustic bounce arc
    float edgeThickness = mix(0.068, 0.135, ctrlEdgeWidth) + (isPill > 0.5 ? 0.026 * lensPulse : 0.0);
    float rimStart = 1.0 - edgeThickness;
    float prismaticRim = smoothstep(rimStart, 0.982, dist) * (1.0 - smoothstep(0.994, 1.0 + px * 0.4, dist));
    float depth = clamp(1.0 - dist, 0.0, 1.0);
    float bevelBand = smoothstep(0.018, 0.13, depth) * (1.0 - smoothstep(0.19, 0.46, depth));
    float innerCaustic = smoothstep(0.07, 0.22, depth) * (1.0 - smoothstep(0.24, 0.54, depth)) * smoothstep(-0.6, 0.5, -m2.y);

    float angle = atan(n.y, n.x);
    float motionPhase = (pa.x / max(aspect, 1.0)) * 0.30 + velNorm * 0.26 + lensPulse * 0.16 + iTime * 0.05;
    float spectralPhase = fract(angle * 0.1591549 + motionPhase);
    vec3 subtlePrism = getSubtlePrism(spectralPhase);

    float dispersionIntensity = (isPill > 0.5 ? mix(0.12, 0.32 + 0.12 * speed, lensPulse) : 0.14) *
      prismaticRim * (0.45 + 0.65 * ctrlDispersion) * (0.5 + 0.55 * ctrlLight);
    vec3 prismFringe = subtlePrism * dispersionIntensity;

    float lightScale = 0.65 + ctrlLight * 0.78;
    float crownHighlight = smoothstep(0.78, 0.985, dist) * smoothstep(0.10, 0.85, n.y) * (isPill > 0.5 ? (0.22 + 0.18 * lensPulse) : 0.19) * lightScale;
    float bottomRim = smoothstep(0.76, 0.985, dist) * smoothstep(-0.10, -0.82, n.y) *
      (isPill > 0.5 ? (0.14 + 0.12 * lensPulse) : 0.12) * lightScale;
    float sideSpec = smoothstep(0.80, 0.985, dist) * abs(n.x) * (isPill > 0.5 ? 0.12 * lensPulse : 0.07) * lightScale;

    float pointerGlow = 0.0;
    if (iMouse.z > 0.5) {
      vec2 mouseUV = iMouse.xy / res;
      vec2 dM = vec2((uv.x - mouseUV.x) * aspect, uv.y - mouseUV.y);
      pointerGlow = exp(-length(dM) * 3.8) * (0.09 * ctrlLight);
    }

    float fresnel = pow(clamp(dist, 0.0, 1.0), 3.6) * (isDark > 0.5 ? 0.28 : 0.34) * lightScale;

    vec3 finalRgb = clamp(
      baseSurface
        + bevelBand * (isPill > 0.5 ? 0.10 * lensPulse : 0.05) * vec3(0.95, 0.98, 1.0)
        + innerCaustic * (isDark > 0.5 ? 0.09 : 0.14) * vec3(0.90, 0.96, 1.0)
        + vec3(crownHighlight + bottomRim + sideSpec + pointerGlow)
        + fresnel * vec3(0.97, 0.99, 1.0)
        + prismFringe
        + vec3(grain),
      0.0,
      1.0
    );

    // Rich surface opacity lets the genuinely bent multi-layer frosted + liquid backdrop read sharply
    float rimEnergy = clamp(fresnel * 1.3 + bottomRim + crownHighlight + sideSpec + dispersionIntensity * 0.75, 0.0, 0.50);
    float shellOpacity = clamp(0.74 + ctrlGlass * 0.14 + rimEnergy * 0.22, 0.68, 0.93);
    float pillRestOpacity = clamp(0.62 + rimEnergy * 0.34, 0.56, 0.88);
    float pillHoldOpacity = clamp(0.72 + rimEnergy * 0.34, 0.68, 0.94);
    float pillOpacity = mix(pillRestOpacity, pillHoldOpacity, lensPulse);
    float surfaceOpacity = mix(shellOpacity, pillOpacity, isPill);

    fragColor = vec4(finalRgb, alphaMask * surfaceOpacity);
  }

  void main() {
    mainImage(gl_FragColor, gl_FragCoord.xy);
  }
`;
