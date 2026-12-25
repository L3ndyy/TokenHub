export const metadata = {
  title: "Оплата не завершена — Token Hub",
  robots: { index: false, follow: false },
};

const BOT = "https://t.me/T0kenHub_bot";

export default function PayFailPage() {
  return (
    <main className="shell landing legal">
      <section className="hero">
        <p className="eyebrow">Оплата</p>
        <h2>Оплата не завершена</h2>
        <p className="lead">
          Платёж не был подтверждён, деньги не списаны. Вернитесь в бота Token Hub, откройте заказ
          и попробуйте ещё раз или выберите другой способ оплаты.
        </p>
        <div className="hero-actions">
          <a className="buttonlink primary" href={BOT} target="_blank" rel="noopener noreferrer">
            Вернуться в бота
          </a>
          <a className="buttonlink" href="/">
            На главную
          </a>
        </div>
      </section>
    </main>
  );
}
