export default function NoticeDetailLoading() {
  return (
    <div className="animate-pulse">
      <div className="mb-4 space-y-2">
        <div className="h-6 w-72 rounded bg-line" />
        <div className="h-3 w-96 max-w-full rounded bg-line" />
      </div>

      <div className="card grid grid-cols-4 gap-x-6 gap-y-4 px-5 py-4">
        {Array.from({ length: 8 }).map((_, index) => (
          <div key={index} className="space-y-2">
            <div className="h-3 w-16 rounded bg-line" />
            <div className="h-4 w-28 rounded bg-line" />
          </div>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-4">
        <div className="card h-[764px]" />
        <div className="card h-[560px]" />
      </div>
    </div>
  );
}
