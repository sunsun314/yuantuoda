export default function OpportunityLoading() {
  return (
    <div className="animate-pulse">
      <div className="mb-4 space-y-2">
        <div className="h-6 w-80 rounded bg-line" />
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

      <div className="card mt-4 px-5 py-4">
        <div className="h-3 w-20 rounded bg-line" />
        <div className="mt-5 flex items-center gap-3">
          {Array.from({ length: 9 }).map((_, index) => (
            <div key={index} className="flex flex-1 items-center gap-3">
              <div className="h-[18px] w-[18px] shrink-0 rounded-full bg-line" />
              <div className="h-px flex-1 bg-line" />
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4 flex gap-4 border-b border-line pb-3">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="h-4 w-20 rounded bg-line" />
        ))}
      </div>

      <div className="card mt-4 h-[360px]" />
    </div>
  );
}
