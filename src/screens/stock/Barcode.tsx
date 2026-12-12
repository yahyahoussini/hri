// The bars of a code, drawn as vectors: sharp on a label at any size, readable by any scanner.
import { barcodeShape } from '../../lib/barcode'

export function Barcode({ code, height = 50, className }: { code: string; height?: number; className?: string }) {
  const shape = barcodeShape(code, height)
  if (!shape) return <span className="num text-[11px]" dir="ltr">{code}</span>
  return (
    <svg viewBox={`0 0 ${shape.width} ${shape.height}`} className={className} role="img" aria-label={code} preserveAspectRatio="xMidYMid meet" style={{ direction: 'ltr' }}>
      <rect width={shape.width} height={shape.height} fill="#fff" />
      <path d={shape.path} fill="#000" />
      {shape.texts.map((x) => (
        <text key={`${x.x}-${x.text}`} x={x.x} y={x.y} textAnchor={x.anchor} fontSize={shape.fontSize} fontFamily="ui-monospace, Menlo, Consolas, monospace" fill="#000">{x.text}</text>
      ))}
    </svg>
  )
}
