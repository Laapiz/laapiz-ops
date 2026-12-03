export const gbp = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === ""
    ? "–"
    : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Number(n));

export const dateTime = (s: string | null | undefined) =>
  s ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(new Date(s)) : "–";

export const CHANNEL_COLOURS: Record<string, string> = {
  temu: "bg-orange-100 text-orange-800",
  amazon: "bg-amber-100 text-amber-900",
  ebay: "bg-blue-100 text-blue-800",
  tiktok: "bg-pink-100 text-pink-800",
  shopify: "bg-green-100 text-green-800",
};

export const daysAgoIso = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
