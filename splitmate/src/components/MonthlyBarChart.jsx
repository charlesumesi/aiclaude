import { useEffect, useRef, useState } from 'react'
import { formatMoney } from '../utils/money.js'

const HEIGHT = 150
const PAD = { top: 12, right: 8, bottom: 26, left: 52 }

// Round step (1, 2, 2.5 or 5 × 10^n pence) giving about three gridlines above zero.
function niceStep(max) {
  const raw = max / 3
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((f) => f * power).find((s) => s >= raw)
  return Math.max(100, step) // never finer than £1
}

function describe(b) {
  if (!b.count) return `${b.longLabel} · no expenses`
  return `${b.longLabel} · ${formatMoney(b.yourShare)} · ${b.count} ${b.count === 1 ? 'expense' : 'expenses'}`
}

// Bar chart of the user's share per bucket (month or quarter). Plain SVG sized
// to its container. Bars with spending can be focused and clicked; clicking the
// selected bar again clears the selection.
export default function MonthlyBarChart({ buckets, summary, selectedKey, onSelect }) {
  const wrapRef = useRef(null)
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState(null) // bucket key under the pointer or focus

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const max = Math.max(0, ...buckets.map((b) => b.yourShare))
  const step = max > 0 ? niceStep(max) : 1000
  const top = Math.max(step, Math.ceil(max / step) * step)
  const ticks = []
  for (let v = 0; v <= top; v += step) ticks.push(v)

  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const slot = buckets.length ? plotW / buckets.length : 0
  const barW = Math.min(40, slot * 0.6)
  const y = (v) => PAD.top + plotH - (v / top) * plotH
  // Thin out labels when slots are narrow, so they never overlap.
  const labelEvery = Math.max(1, Math.ceil(36 / Math.max(slot, 1)))

  const activeBucket = buckets.find((b) => b.key === active)
  const activeIndex = buckets.indexOf(activeBucket)

  return (
    <div ref={wrapRef} className="relative" role="group" aria-label={summary}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} className="block overflow-visible">
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={y(t)}
                y2={y(t)}
                className="stroke-line"
                strokeWidth="1"
              />
              <text
                x={PAD.left - 8}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                className="fill-ink-3 text-xs"
              >
                {formatMoney(t)}
              </text>
            </g>
          ))}

          {buckets.map((b, i) => {
            const cx = PAD.left + slot * i + slot / 2
            const h = Math.max(0, y(0) - y(b.yourShare))
            const clickable = b.count > 0
            const selected = b.key === selectedKey
            const highlighted = selected || b.key === active
            return (
              <g key={b.key}>
                {clickable && (
                  <rect
                    // Full-height invisible hit area so short bars are easy to hit.
                    x={cx - slot / 2}
                    y={PAD.top}
                    width={slot}
                    height={plotH}
                    fill="transparent"
                    role="button"
                    tabIndex={0}
                    aria-label={describe(b)}
                    aria-pressed={selected}
                    className="cursor-pointer outline-none focus-visible:stroke-primary focus-visible:stroke-2"
                    onPointerEnter={() => setActive(b.key)}
                    onPointerLeave={() => setActive(null)}
                    onFocus={() => setActive(b.key)}
                    onBlur={() => setActive(null)}
                    onClick={() => onSelect(selected ? null : b)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelect(selected ? null : b)
                      }
                    }}
                  />
                )}
                {h > 0 && (
                  <rect
                    x={cx - barW / 2}
                    y={y(b.yourShare)}
                    width={barW}
                    height={h}
                    rx="3"
                    pointerEvents="none"
                    className={highlighted ? 'fill-ink' : 'fill-primary'}
                  />
                )}
                {i % labelEvery === 0 && (
                  <text
                    x={cx}
                    y={HEIGHT - 6}
                    textAnchor="middle"
                    className={`text-xs ${selected ? 'fill-ink font-semibold' : 'fill-ink-3'}`}
                  >
                    {b.label}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      )}

      {activeBucket && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs whitespace-nowrap text-ink"
          style={{
            left: Math.min(
              Math.max(PAD.left + slot * activeIndex + slot / 2, 90),
              Math.max(width - 90, 90),
            ),
            top: Math.max(y(activeBucket.yourShare) - 6, 40),
          }}
        >
          {describe(activeBucket)}
        </div>
      )}
    </div>
  )
}
