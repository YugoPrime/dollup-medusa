/**
 * The money rows under an order (email, success page): the listed subtotal
 * (unit price × quantity, before any discount), what came off, delivery and
 * the total paid. Built so the rows always add up:
 *   subtotal − discount + shipping = total
 * The discount covers every promotion and Doll Rewards redemption at once.
 */
export function orderTotalsRows(
  items: { unit_price: number; quantity: number }[],
  shippingTotal: number,
  total: number,
): { subtotal: number; discount: number; shipping: number; total: number } {
  const subtotal = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0)
  const discount = Math.max(0, subtotal + shippingTotal - total)
  return { subtotal, discount, shipping: shippingTotal, total }
}
