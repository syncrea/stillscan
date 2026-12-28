/** An element that the page's own markup has. */
export const find = <TElement extends Element>(
  root: ParentNode,
  selector: string,
): TElement => {
  const element = root.querySelector<TElement>(selector);
  if (!element) {
    throw new Error(`${selector} is missing in the page`);
  }
  return element;
};
