/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
export function byId(id, type) {
	const element = document.querySelector(`#${id}`);
	if (!(element instanceof type)) throw new TypeError(`Missing #${id} of the expected type.`);
	return element;
}
