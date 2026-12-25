export const metadata = {
  title: "Оплата проходит — Token Hub",
  robots: { index: false, follow: false },
};

const BOT = "https://t.me/T0kenHub_bot";

export default function PaySuccessPage() {
  return (
    <main className="shell landing legal">
      <section className="hero">
        <p className="eyebrow">Оплата</p>
        <h2>Платёж принят</h2>
        <p className="lead">
          Платёжная система подтверждает оплату. Вернитесь в чат с ботом Token Hub — ключ доступа
          придёт туда автоматически. Если сообщение не появилось в течение минуты, откройте заказ
          в боте и нажмите «Проверить оплату».
        </p>
        <div className="hero-actions">
          <a className="buttonlink primary" href={BOT} target="_blank" rel="noopener noreferrer">
            Открыть бота
          </a>
          <a className="buttonlink" href="/">
            На главную
          </a>
        </div>
      </section>
    </main>
  );
}
