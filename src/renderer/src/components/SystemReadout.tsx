import { useStore } from '../lib/store'

const GB = 1024 ** 3

function Reading({ label, percent, detail }: { label: string; percent: number | null; detail: string }): React.JSX.Element {
  return (
    <div className="reading">
      <dt>{label}</dt>
      <dd>
        <span className="reading-value">{percent === null ? 'Measuring' : `${Math.round(percent)}%`}</span>
        <span className="reading-bar" aria-hidden="true">
          <span style={{ transform: `scaleX(${(percent ?? 0) / 100})` }} />
        </span>
        <span className="reading-detail">{detail}</span>
      </dd>
    </div>
  )
}

/** Live load on this computer. */
export function SystemReadout(): React.JSX.Element | null {
  const telemetry = useStore((s) => s.telemetry)
  if (!telemetry) return null
  const { cpuPercent, memoryUsed, memoryTotal, diskUsed, diskTotal } = telemetry
  return (
    <dl className="readout" aria-label="This computer">
      <Reading label="Processor" percent={cpuPercent} detail="All cores" />
      <Reading
        label="Memory"
        percent={(memoryUsed / memoryTotal) * 100}
        detail={`${(memoryUsed / GB).toFixed(1)} of ${(memoryTotal / GB).toFixed(1)} GB`}
      />
      {diskUsed !== null && diskTotal !== null && (
        <Reading
          label="Storage"
          percent={(diskUsed / diskTotal) * 100}
          detail={`${Math.round(diskUsed / GB)} of ${Math.round(diskTotal / GB)} GB`}
        />
      )}
    </dl>
  )
}
