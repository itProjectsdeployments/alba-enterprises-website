/**
 * All interview times are India time (IST), whatever time zone the computer is set to.
 * Without this, two computers with different clock settings show different interview times.
 */
export const IST = "Asia/Kolkata";

const parts = (d: Date) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return p as Record<"year" | "month" | "day" | "hour" | "minute", string>;
};

/** ISO timestamp -> "YYYY-MM-DDTHH:mm" in IST, for <input type="datetime-local">. */
export const istInput = (iso: string | Date) => {
  const p = parts(typeof iso === "string" ? new Date(iso) : iso);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

/** "YYYY-MM-DDTHH:mm" (or date + time) typed as IST -> ISO timestamp. */
export const fromIst = (local: string) => new Date(`${local.slice(0, 16)}:00+05:30`).toISOString();
export const fromIstParts = (date: string, time: string) => fromIst(`${date}T${time}`);

/** Calendar day (YYYY-MM-DD) of a timestamp in IST. */
export const istDay = (iso: string | Date) => { const p = parts(typeof iso === "string" ? new Date(iso) : iso); return `${p.year}-${p.month}-${p.day}`; };
export const istToday = () => istDay(new Date());

/** Next whole hour, `h` hours from now, as an IST input value. */
export const istNowPlus = (h: number) => {
  const d = new Date(Date.now() + h * 3600000);
  return istInput(d).slice(0, 14) + "00";
};

export const fmtTime = (iso: string | Date) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit" });
export const fmtDay = (iso: string | Date, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" }) =>
  new Date(iso).toLocaleDateString("en-IN", { timeZone: IST, ...opts });
export const fmtWhen = (iso: string | Date) => new Date(iso).toLocaleString("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "short" });
