export const MSK = "Europe/Moscow";

export const when = (value) =>
  value
    ? new Date(value).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: MSK,
      })
    : "—";

export const maskHint = (hint) => (hint ? `••••${hint}` : "••••");

export const quotaText = (row) => {
  const parts = [];
  if (row.models) parts.push(`модели: ${row.models}`);
  if (row.daily_limit > 0) parts.push(`${row.daily_limit}/день`);
  if (row.expires_at) {
    parts.push(
      `до ${new Date(row.expires_at).toLocaleDateString("ru-RU", { timeZone: MSK })}`,
    );
  }
  return parts.length ? parts.join(" · ") : "без ограничений";
};

export const expiresBadge = (value) => {
  if (!value) {
    return null;
  }
  const days = Math.ceil((new Date(value).getTime() - Date.now()) / 86400000);
  if (days < 0) {
    return { text: "истёк", cls: "pill danger" };
  }
  if (days <= 3) {
    return { text: `истекает: ${days} дн.`, cls: "pill warn" };
  }
  return null;
};

export const dayValue = (value) => (value ? new Date(value).toISOString().slice(0, 10) : "");

export const keyText = (row, decryptSecret) => {
  try {
    return row.key_cipher ? decryptSecret(row.key_cipher) : `…${row.hint}`;
  } catch {
    return `…${row.hint}`;
  }
};
