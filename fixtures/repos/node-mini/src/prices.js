/**
 * Formats a price in cents as text, for example 1250 gives "12.50".
 * @param {number} cents the price in cents
 * @returns {string} the price with a decimal point
 */
export function formatPrice(cents) {
  return `${Math.floor(cents / 100)}.${cents % 100}`;
}
