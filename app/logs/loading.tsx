export default function LogsLoading() {
  return (
    <div className="animate-pulse">
      <div className="mb-4 space-y-2">
        <div className="h-6 w-40 rounded bg-line" />
        <div className="h-3 w-80 max-w-full rounded bg-line" />
      </div>

      <div className="card mb-4 h-[74px]" />

      <div className="card space-y-3 p-5">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="flex gap-6">
            <span className="h-4 w-28 rounded bg-line" />
            <span className="h-4 w-16 rounded bg-line" />
            <span className="h-4 flex-1 rounded bg-line" />
            <span className="h-4 w-20 rounded bg-line" />
          </div>
        ))}
      </div>
    </div>
  );
}
