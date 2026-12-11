/**
 * Loads a production lab page's markup into the fixture document (#560).
 *
 * The proof host mounts the real lab factory against the same DOM the shipped
 * page uses, without duplicating the markup or loading its page bootstrap:
 * inert `script` elements are dropped, so only the factory from the fixture
 * module runs.
 */
export async function loadLabMarkup(page: string): Promise<void> {
  const url = new URL(`../../${page}`, location.href);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${page} answered ${response.status}`);
  const parsed = new DOMParser().parseFromString(await response.text(), 'text/html');
  const nodes = [...parsed.body.children]
    .filter(node => node.tagName !== 'SCRIPT')
    .map(node => document.importNode(node, true));
  document.body.replaceChildren(...nodes);
}
