import React, { useEffect, useRef } from 'react';

const S = [
  49.1, 65.1, 80.6, 96.6, 113.1, 129.1, 143.6, 150.6, 156.1, 162.6, 168.1, 174.6, 180.6,
  186.6, 193.1, 198.6, 205.1, 210.1, 216.6, 222.1, 229.1, 235.1, 240.6, 247.1, 252.6, 258.6,
  264.6, 270.6, 276.6, 283.1, 288.6, 295.1, 300.1, 306.6, 312.1, 319.1, 325.1, 330.6, 337.1,
  342.6, 348.6, 354.6, 362.6, 378.6, 394.6, 411.1, 427.1, 442.6, 458.6, 475.1, 490.6, 505.1,
  510.6, 517.1, 523.6, 529.6, 534.6, 540.6, 547.1, 553.1, 559.1, 565.6, 572.1, 577.6, 583.6,
  589.1, 595.1, 601.1, 607.1, 611.6, 618.1, 626.1, 630.6, 637.1, 643.1, 648.6, 653.6, 662.1,
  664.6, 669.1, 670.6, 676.1, 683.6, 689.6, 696.1, 701.6, 708.1, 714.1, 720.6, 736.6, 752.1,
  768.1, 784.1, 800.1, 816.6, 832.6, 848.1, 863.6, 869.6, 876.1, 881.6, 888.1, 894.1, 900.6,
  906.6, 912.6, 918.6, 924.1, 930.1, 936.6, 942.1, 948.1, 955.1, 960.6, 967.1, 972.6, 978.1,
  984.6, 990.6, 996.6, 1003.1, 1008.6, 1015.1, 1020.1, 1026.6, 1032.1, 1038.1, 1045.1, 1050.6,
  1057.1, 1062.6, 1068.1, 1074.6, 1082.6, 1098.6, 1113.6, 1131.1, 1146.1, 1162.1, 1178.6,
  1193.6, 1210.6, 1225.1, 1230.6, 1237.1, 1242.6, 1248.6, 1254.6, 1260.6, 1267.1, 1273.1,
  1279.1, 1285.1, 1291.1, 1297.6, 1303.6, 1309.1, 1315.1, 1320.6, 1327.1, 1333.6, 1338.6,
  1345.1, 1350.6, 1357.1, 1363.1, 1369.1, 1375.1, 1381.1, 1387.6, 1393.6, 1399.1, 1405.1,
  1411.1, 1417.1, 1423.6, 1429.6, 1436.1, 1444.6, 1459.1, 1475.6, 1489.1,
];

const E = [
  231.9, 250.9, 270.9, 289.9, 308.9, 327.4, 346.4, 354.9, 364.9, 373.4, 382.4, 391.4, 401.4,
  410.4, 419.4, 428.4, 436.9, 446.9, 455.4, 464.4, 473.4, 482.9, 491.4, 501.4, 510.4, 518.9,
  528.4, 536.9, 546.9, 555.9, 565.4, 574.4, 583.4, 591.9, 601.4, 610.4, 618.9, 628.9, 637.4,
  646.4, 655.9, 664.4, 674.4, 690.4, 704.9, 718.9, 732.9, 744.4, 754.4, 762.9, 768.9, 772.9,
  765.9, 760.4, 754.4, 748.9, 744.4, 739.9, 735.9, 733.9, 731.4, 730.9, 729.4, 729.4, 729.4,
  729.4, 730.9, 731.4, 733.4, 733.9, 735.9, 737.9, 739.9, 742.4, 745.4, 746.9, 750.4, 754.4,
  755.9, 757.4, 758.9, 761.4, 765.9, 770.4, 773.9, 777.4, 781.4, 785.9, 788.9, 802.9, 817.4,
  832.4, 845.9, 860.9, 875.9, 890.4, 904.9, 919.9, 924.4, 928.9, 934.4, 938.9, 943.4, 948.9,
  953.9, 958.4, 963.9, 968.9, 974.9, 978.9, 984.9, 990.9, 995.4, 1001.4, 1006.4, 1012.4,
  1016.9, 1022.9, 1028.9, 1034.4, 1040.4, 1045.9, 1051.4, 1056.4, 1062.9, 1068.9, 1074.9,
  1080.9, 1086.9, 1091.9, 1097.9, 1104.4, 1110.4, 1117.4, 1136.4, 1154.9, 1174.9, 1194.4,
  1213.4, 1231.9, 1250.9, 1270.9, 1288.9, 1297.4, 1307.4, 1315.9, 1324.4, 1334.4, 1342.9,
  1351.4, 1361.4, 1370.9, 1379.9, 1388.9, 1397.4, 1406.4, 1415.9, 1424.9, 1434.9, 1442.9,
  1451.9, 1461.4, 1470.4, 1479.9, 1488.9, 1497.4, 1506.4, 1516.4, 1524.9, 1533.4, 1543.4,
  1552.4, 1561.4, 1570.4, 1580.4, 1588.4, 1597.9, 1606.4, 1616.9, 1637.9, 1655.9, 1671.9,
];

const FPS = 30;
const N = S.length - 1;
const DUR = (N / FPS) * 1000;
const STOPS: readonly [number, number, number][] = [
  [22, 163, 74],
  [34, 197, 94],
  [220, 38, 38],
];

function colorAt(t: number): string {
  const p = t * 2;
  const i = Math.min(1, Math.floor(p));
  const f = p - i;
  const a = STOPS[i];
  const b = STOPS[i + 1];
  const r = Math.round(a[0] + (b[0] - a[0]) * f);
  const g = Math.round(a[1] + (b[1] - a[1]) * f);
  const bl = Math.round(a[2] + (b[2] - a[2]) * f);
  return `rgb(${r},${g},${bl})`;
}

function sampleAngle(arr: number[], t: number): number {
  const x = (t / DUR) * N;
  const i = Math.floor(x) % N;
  const f = x - Math.floor(x);
  return arr[i] + (arr[i + 1] - arr[i]) * f;
}

interface TamiGradientSpinnerProps {
  size?: number;
  className?: string;
}

export function TamiGradientSpinner({ size = 20, className = '' }: TamiGradientSpinnerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    // Preserve exact 128px reference geometry at large sizes while keeping stroke crisp at small icon sizes
    const strokeMultiplier = size <= 28 ? 2.4 : size <= 56 ? 1.5 : 1;
    const W = 6 * 3 * strokeMultiplier;
    const R = size <= 28 ? 114 : 28.35 * 3;
    const C = 192;
    const rad = Math.PI / 180;
    let rafId = 0;

    const draw = (now: number) => {
      const t = now % DUR;
      const s = sampleAngle(S, t);
      const e = sampleAngle(E, t);
      const len = e - s;

      ctx.clearRect(0, 0, 384, 384);
      ctx.lineCap = 'butt';
      ctx.lineWidth = W;

      const steps = Math.max(2, Math.ceil(len / 1.5));
      for (let k = 0; k < steps; k++) {
        const a0 = s + (len * k) / steps;
        const a1 = s + (len * (k + 1)) / steps + 0.6;
        ctx.strokeStyle = colorAt((k + 0.5) / steps);
        ctx.beginPath();
        ctx.arc(C, C, R, a0 * rad, a1 * rad);
        ctx.stroke();
      }

      const endPoints: [number, number][] = [
        [s, 0],
        [e, 1],
      ];
      for (const [a, u] of endPoints) {
        ctx.fillStyle = colorAt(u);
        ctx.beginPath();
        ctx.arc(C + R * Math.cos(a * rad), C + R * Math.sin(a * rad), W / 2, 0, Math.PI * 2);
        ctx.fill();
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      width={384}
      height={384}
      aria-hidden="true"
      className={`shrink-0 pointer-events-none select-none ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
