// @ts-check
// A small DOM helper shared by the My games screen and the challenge modal.

/**
 * Creates an element with attributes and children.
 * @param {string} tag
 * @param {Record<string, string | boolean>} [attrs] `false` leaves the attribute out.
 * @param {(Node | string)[]} [children]
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value !== false) {
      node.setAttribute(key, value === true ? '' : value);
    }
  }
  node.append(...children);
  return node;
}
