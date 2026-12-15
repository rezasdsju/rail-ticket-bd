export default function HomePage() {
  return (
    <main className="container">
      <p className="eyebrow">Foundation initialized</p>
      <h1>Railway Ticket Booking</h1>
      <p className="lede">
        The web application shell is running. Passenger, operator, and admin workflows will be
        delivered in the order defined in the development roadmap.
      </p>

      <section className="card" aria-label="Platform status">
        <h2>Platform foundation</h2>
        <ul>
          <li>
            <strong>Web:</strong> Next.js App Router + TypeScript
          </li>
          <li>
            <strong>API:</strong> Express + TypeScript behind the same-origin <code>/api</code>{' '}
            proxy
          </li>
          <li>
            <strong>Data:</strong> MongoDB (replica-set configuration ready)
          </li>
        </ul>
      </section>
    </main>
  );
}
