import { type ComponentProps, useId, useLayoutEffect, useRef, useState } from "react";

// 只有 Chromium 内核的浏览器能让玻璃边缘折射后面的内容，其他浏览器用普通的毛玻璃
const CAN_BEND = /Chrome\//.test(navigator.userAgent) && !matchMedia("(prefers-reduced-transparency: reduce)").matches;

/** 斜边：越靠近边缘，推得越多 */
const bevel = (t: number) => t * t;
/** 放大镜：中间均匀放大，到边缘收回原位，和外面的画面接得上 */
const magnifier = (t: number) => (t * (1 - t * t)) / 0.385;

/** 画一张“往哪边偏”的图：红色管左右，绿色管上下。t 从里到外是 0 到 1 */
function drawBend(width: number, height: number, radius: number, bezel: number, profile: (t: number) => number): string {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [dx, dy] = [x + 0.5 - width / 2, y + 0.5 - height / 2];
      const [qx, qy] = [Math.abs(dx) - width / 2 + radius, Math.abs(dy) - height / 2 + radius];
      const corner = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const depth = radius - corner - Math.min(Math.max(qx, qy), 0);
      const t = Math.min(Math.max(1 - depth / bezel, 0), 1);
      const push = profile(t);
      const inCorner = qx > 0 && qy > 0;
      const nx = inCorner ? qx / corner : qx > qy ? 1 : 0;
      const ny = inCorner ? qy / corner : qx > qy ? 0 : 1;
      image.data.set([128 - 127 * push * nx * Math.sign(dx), 128 - 127 * push * ny * Math.sign(dy), 128, 255], (y * width + x) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

type Props = ComponentProps<"div"> & {
  /** 斜边有多宽 */
  bezel?: number;
  /** 最多把后面的内容推开多远（的两倍）。超过斜边宽度时，边缘会出现倒影 */
  strength?: number;
  magnify?: boolean;
  /** 磨砂程度，0 是透明玻璃 */
  frost?: number;
};

/** 一块玻璃 */
export function Glass({ bezel = 26, strength = 90, magnify = false, frost = 10, className = "", style, children, ...rest }: Props) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [bend, setBend] = useState<{ width: number; height: number; map: string } | null>(null);

  useLayoutEffect(() => {
    const element = ref.current!;
    if (!CAN_BEND) return;
    const observer = new ResizeObserver(() => {
      const [width, height] = [element.offsetWidth, element.offsetHeight];
      if (width === 0 || height === 0) return;
      const radius = Math.min(Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, width / 2, height / 2);
      setBend({ width, height, map: drawBend(width, height, radius, bezel, magnify ? magnifier : bevel) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [bezel, magnify]);

  const area = bend && { x: 0, y: 0, width: bend.width, height: bend.height };
  return (
    <div
      ref={ref}
      className={`glass ${className}`}
      style={{ ...style, ...(bend && { backdropFilter: `url(#${CSS.escape(id)}) saturate(1.35)` }) }}
      {...rest}
    >
      {area && (
        <svg className="bend" aria-hidden="true">
          <filter id={id} {...area} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feImage href={bend.map} {...area} preserveAspectRatio="none" result="bend" />
            <feDisplacementMap in="SourceGraphic" in2="bend" scale={strength} xChannelSelector="R" yChannelSelector="G" />
            <feGaussianBlur stdDeviation={frost} />
          </filter>
        </svg>
      )}
      {children}
    </div>
  );
}

/** 玻璃弹珠。没有编号的是透明的 */
export const Marble = ({ marble }: { marble: number | null }) => (
  <span className="marble" data-marble={marble ?? undefined} aria-hidden="true" />
);
