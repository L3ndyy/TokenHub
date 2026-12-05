// Форматирование и экранирование для всех текстов бота и веб-приложения. Один модуль,
// чтобы даты и суммы были одинаковыми в каждом сообщении.
export const esc = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

export const money = (p) => {
  const amount = Number(p?.amount ?? 0);
  const kopecks = Number(p?.kopecks ?? 0);
  return `${amount}${kopecks ? `,${String(kopecks).padStart(2, "0")}` : ""} ₽`;
};

export const dateText = (value) =>
  value ? new Date(value).toLocaleDateString("ru-RU") : "";

export const dayCount = (until) => {
  if (!until) {
    return null;
  }
  return Math.ceil((new Date(until).getTime() - Date.now()) / 86400000);
};
