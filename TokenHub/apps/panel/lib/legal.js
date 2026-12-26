import { query } from "./db";
import { parsePlans } from "./plans";

// Документы для согласования платёжного сервиса. Кодовые слова нужны на время
// согласования; после регистрации кассы строки можно убрать.
export const LEGAL_CODEWORD = "плаtega";
export const LEGAL_TEST_CODEWORD = "Platega test";

export function legalOperator() {
  return {
    name: String(process.env.LEGAL_OPERATOR_NAME ?? "").trim(),
    inn: String(process.env.LEGAL_OPERATOR_INN ?? "").trim(),
    email: String(process.env.SUPPORT_EMAIL ?? "").trim(),
  };
}

/** Контакты и актуальные тарифы с живыми запасными значениями. */
export async function legalConfig() {
  let cfg = {};
  try {
    const rows = await query(
      `select key, value from config
        where key in ('support_bot_username', 'plans', 'price', 'days')`,
    );
    cfg = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  } catch {
    // Документы должны открываться даже при недоступной БД.
  }

  const support = String(cfg.support_bot_username ?? "T0kenHubsup_bot")
    .replace(/^@/, "")
    .trim();
  const plans = parsePlans(
    cfg.plans,
    Number.parseInt(cfg.price ?? "500", 10) || 500,
    Number.parseInt(cfg.days ?? "30", 10) || 30,
  );
  return { support, supportUrl: `https://t.me/${support}`, plans };
}

export function operatorLine() {
  const { name, inn } = legalOperator();
  const status = "самозанятый (плательщик налога на профессиональный доход)";
  if (name && inn) {
    return `${status} ${name}, ИНН ${inn}`;
  }
  if (name) {
    return `${status} ${name}`;
  }
  return `${status}, администратор сервиса Token Hub`;
}
