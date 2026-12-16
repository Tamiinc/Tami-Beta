import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { DOCK_FRAGMENT_SHADER, DOCK_VERTEX_SHADER } from '@/src/lib/liquidGlass/dockShader';
import {
  getLatestCapturedStrip,
  requestStripCapture,
  subscribeBackdropStrip,
  type CapturedStrip,
} from '@/src/lib/liquidGlass/backdropStripCapture';
import { useLiquidGlass } from '@/src/context/LiquidGlassContext';

export interface PointerUniformState {
  active: boolean;
  localX: number;
  localY: number;
}

export interface DockWebGLSurfaceHandle {
  syncRender: (pulseOverride?: number, velocityOverride?: number) => void;
  syncPointer: (nextPointer: PointerUniformState) => void;
}

interface DockWebGLSurfaceProps {
  isDark: boolean;
  variant?: 'shell' | 'pill';
  lensPulse?: number;
  pointer?: PointerUniformState;
  triggerKey?: string;
  onWebGLReadyChange?: (ready: boolean) => void;
  className?: string;
}

interface GlResources {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  uniforms: {
    iResolution: WebGLUniformLocation | null;
    iTime: WebGLUniformLocation | null;
    iMouse: WebGLUniformLocation | null;
    iChannel0: WebGLUniformLocation | null;
    uTexRect: WebGLUniformLocation | null;
    uSurfaceParams: WebGLUniformLocation | null;
    uGlassControls: WebGLUniformLocation | null;
    uPrismaticControls: WebGLUniformLocation | null;
  };
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error('[TAMI Dock WebGL] Shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export const DockWebGLSurface = forwardRef<DockWebGLSurfaceHandle, DockWebGLSurfaceProps>(
  function DockWebGLSurface(
    {
      isDark,
      variant = 'shell',
      lensPulse = 0,
      pointer,
      triggerKey,
      onWebGLReadyChange,
      className = '',
    },
    ref
  ) {
    const {
      settings: { dock: dockSettings },
    } = useLiquidGlass();

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const glResRef = useRef<GlResources | null>(null);
    const uploadedVersionRef = useRef<number>(-1);
    const startTimeRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);
    const renderScheduledRef = useRef(false);
    const dynamicPulseRef = useRef<number>(lensPulse);
    const dynamicVelocityRef = useRef<number>(0);
    const dynamicPointerRef = useRef<PointerUniformState | undefined>(pointer);

    const propsRef = useRef({ isDark, variant, lensPulse, dockSettings });
    propsRef.current = { isDark, variant, lensPulse, dockSettings };
    dynamicPulseRef.current = lensPulse;
    if (pointer) {
      dynamicPointerRef.current = pointer;
    }

    const onReadyRef = useRef(onWebGLReadyChange);
    onReadyRef.current = onWebGLReadyChange;

    const drawFrame = useCallback((pulseOverride?: number, velocityOverride?: number) => {
      try {
        const canvas = canvasRef.current;
        const res = glResRef.current;
        if (!canvas || !res || document.visibilityState === 'hidden') return;

        const { gl, program, texture, uniforms } = res;
        if (gl.isContextLost()) return;

        const rect = canvas.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) return;

        const baseW = Math.max(2, canvas.offsetWidth || Math.round(rect.width));
        const baseH = Math.max(2, canvas.offsetHeight || Math.round(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const targetW = Math.max(2, Math.round(baseW * dpr));
        const targetH = Math.max(2, Math.round(baseH * dpr));

        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
          gl.viewport(0, 0, targetW, targetH);
        }

        const captured: CapturedStrip | null = getLatestCapturedStrip();
        if (!captured) {
          requestStripCapture();
          return;
        }

        gl.useProgram(program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);

      if (uploadedVersionRef.current !== captured.version) {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          captured.canvas
        );
        uploadedVersionRef.current = captured.version;
      }

      const strip = captured.rect;
      const texX = (rect.left - strip.left) / strip.width;
      const texW = rect.width / strip.width;
      const texH = rect.height / strip.height;
      const texY = 1.0 - (rect.bottom - strip.top) / strip.height;

      const {
        isDark: darkMode,
        variant: surfaceVariant,
        dockSettings: dockCtrl,
      } = propsRef.current;
      const ptr = dynamicPointerRef.current;
      const pulse = pulseOverride !== undefined ? pulseOverride : dynamicPulseRef.current;
      const vel = velocityOverride !== undefined ? velocityOverride : dynamicVelocityRef.current;
      const elapsed = (performance.now() - startTimeRef.current) * 0.001;

      gl.uniform1i(uniforms.iChannel0, 0);
      gl.uniform3f(uniforms.iResolution, targetW, targetH, 1.0);
      gl.uniform1f(uniforms.iTime, elapsed);
      gl.uniform4f(
        uniforms.iMouse,
        (ptr?.localX ?? baseW * 0.5) * dpr,
        (baseH - (ptr?.localY ?? baseH * 0.5)) * dpr,
        ptr?.active ? 1.0 : 0.0,
        0.0
      );
      gl.uniform4f(uniforms.uTexRect, texX, texY, texW, texH);
      gl.uniform4f(
        uniforms.uSurfaceParams,
        surfaceVariant === 'pill' ? 1.0 : 0.0,
        pulse,
        darkMode ? 1.0 : 0.0,
        vel
      );
      gl.uniform4f(
        uniforms.uGlassControls,
        dockCtrl.opacity / 100,
        dockCtrl.blur / 40,
        dockCtrl.glassIntensity / 100,
        dockCtrl.lightingIntensity / 100
      );
      gl.uniform4f(
        uniforms.uPrismaticControls,
        dockCtrl.dispersion / 100,
        Math.max(0.05, dockCtrl.edgeWidth / 12),
        0.0,
        0.0
      );

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } catch {
        glResRef.current = null;
        onReadyRef.current?.(false);
      }
    }, []);

    const scheduleDraw = useCallback(() => {
      if (renderScheduledRef.current || document.visibilityState === 'hidden') return;
      renderScheduledRef.current = true;
      window.requestAnimationFrame(() => {
        renderScheduledRef.current = false;
        drawFrame();
      });
    }, [drawFrame]);

    useImperativeHandle(
      ref,
      () => ({
        syncRender(pulseOverride?: number, velocityOverride?: number) {
          if (pulseOverride !== undefined) {
            dynamicPulseRef.current = pulseOverride;
          }
          if (velocityOverride !== undefined) {
            dynamicVelocityRef.current = velocityOverride;
          }
          drawFrame(pulseOverride, velocityOverride);
        },
        syncPointer(nextPointer: PointerUniformState) {
          dynamicPointerRef.current = nextPointer;
          scheduleDraw();
        },
      }),
      [drawFrame, scheduleDraw]
    );

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const initWebGL = () => {
        try {
          const gl = canvas.getContext('webgl', {
            alpha: true,
            antialias: true,
            premultipliedAlpha: false,
            powerPreference: 'low-power',
          });

          if (!gl) {
            onReadyRef.current?.(false);
            return false;
          }

        const vShader = compileShader(gl, gl.VERTEX_SHADER, DOCK_VERTEX_SHADER);
        const fShader = compileShader(gl, gl.FRAGMENT_SHADER, DOCK_FRAGMENT_SHADER);
        if (!vShader || !fShader) {
          onReadyRef.current?.(false);
          return false;
        }

        const program = gl.createProgram();
        if (!program) {
          onReadyRef.current?.(false);
          return false;
        }
        gl.attachShader(program, vShader);
        gl.attachShader(program, fShader);
        gl.linkProgram(program);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          console.error('[TAMI Dock WebGL] Program link error:', gl.getProgramInfoLog(program));
          gl.deleteProgram(program);
          onReadyRef.current?.(false);
          return false;
        }

        const quadBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
          gl.STATIC_DRAW
        );

        const posLoc = gl.getAttribLocation(program, 'aPosition');
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

        const texture = gl.createTexture();
        if (!texture) {
          onReadyRef.current?.(false);
          return false;
        }
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

        glResRef.current = {
          gl,
          program,
          texture,
          uniforms: {
            iResolution: gl.getUniformLocation(program, 'iResolution'),
            iTime: gl.getUniformLocation(program, 'iTime'),
            iMouse: gl.getUniformLocation(program, 'iMouse'),
            iChannel0: gl.getUniformLocation(program, 'iChannel0'),
            uTexRect: gl.getUniformLocation(program, 'uTexRect'),
            uSurfaceParams: gl.getUniformLocation(program, 'uSurfaceParams'),
            uGlassControls: gl.getUniformLocation(program, 'uGlassControls'),
            uPrismaticControls: gl.getUniformLocation(program, 'uPrismaticControls'),
          },
        };

        uploadedVersionRef.current = -1;
        onReadyRef.current?.(true);
        return true;
        } catch {
          glResRef.current = null;
          onReadyRef.current?.(false);
          return false;
        }
      };

      const ok = initWebGL();
      if (!ok) return;

      const unsubscribe = subscribeBackdropStrip(() => {
        scheduleDraw();
      });

      const resizeObserver = new ResizeObserver(() => {
        if (propsRef.current.variant === 'shell') {
          requestStripCapture();
        }
        scheduleDraw();
      });
      resizeObserver.observe(canvas);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        glResRef.current = null;
        onReadyRef.current?.(false);
      };

      const handleContextRestored = () => {
        if (initWebGL()) {
          requestStripCapture();
          scheduleDraw();
        }
      };

      canvas.addEventListener('webglcontextlost', handleContextLost);
      canvas.addEventListener('webglcontextrestored', handleContextRestored);

      scheduleDraw();

      return () => {
        unsubscribe();
        resizeObserver.disconnect();
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
        if (glResRef.current) {
          const { gl, program, texture } = glResRef.current;
          gl.deleteTexture(texture);
          gl.deleteProgram(program);
          glResRef.current = null;
        }
      };
    }, [scheduleDraw]);

    useEffect(() => {
      drawFrame();
    }, [
      isDark,
      variant,
      lensPulse,
      pointer?.active,
      pointer?.localX,
      pointer?.localY,
      dockSettings.opacity,
      dockSettings.blur,
      dockSettings.glassIntensity,
      dockSettings.dispersion,
      dockSettings.edgeWidth,
      dockSettings.lightingIntensity,
      drawFrame,
    ]);

    useEffect(() => {
      if (variant === 'shell') {
        requestStripCapture();
      }
      scheduleDraw();
    }, [isDark, triggerKey, variant, scheduleDraw]);

    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`dock-webgl-canvas ${className}`}
      />
    );
  }
);
