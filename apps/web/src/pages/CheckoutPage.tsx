/**
 * TODO:
 *  - cart items + email + optional coupon code
 *  - "Review" -> POST /api/orders/quote -> show lines, discount, VAT, total (in customer's currency)
 *  - "Place order" -> POST /api/orders with an Idempotency-Key (crypto.randomUUID(), kept until success)
 *  - navigate to /orders/:id to pay
 */
export function CheckoutPage() {
  return (
    <section>
      <h1>Checkout</h1>
      <p className="muted">TODO: cart, email, coupon, order review.</p>
    </section>
  );
}
