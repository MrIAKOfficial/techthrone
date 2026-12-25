/** A plain GET form: works before JavaScript loads. */
export function MonthFilter({
  month,
  extra,
}: {
  month: string;
  extra?: React.ReactNode;
}) {
  return (
    <form className="mb-4 flex flex-wrap items-end gap-2" method="get">
      <div>
        <label className="label" htmlFor="month">
          Month
        </label>
        <input
          id="month"
          name="month"
          type="month"
          defaultValue={month}
          className="input w-44"
        />
      </div>
      {extra}
      <button className="btn-secondary">Show</button>
    </form>
  );
}

export function resolveMonth(
  raw: string | undefined,
  fallback: string,
): string {
  return raw && /^\d{4}-\d{2}$/.test(raw) ? raw : fallback;
}
