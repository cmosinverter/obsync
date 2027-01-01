import qrcode from 'qrcode-generator';

/** Longer links make codes too dense to scan from a screen. */
const MAX_LENGTH = 1200;
/** Blank modules around the code; scanners need 4. */
const QUIET = 4;

/** The dark modules of the QR code for this text (true = dark), or null if the text is too long. */
export function qrModules(text: string): boolean[][] | null {
	if (text.length > MAX_LENGTH) return null;
	const qr = qrcode(0, 'L');
	qr.addData(text);
	qr.make();
	const n = qr.getModuleCount();
	return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => qr.isDark(y, x)));
}

const SVG = 'http://www.w3.org/2000/svg';

/** Draws the code into el, black on white whatever the theme. False if the text is too long. */
export function drawQr(el: HTMLElement, text: string): boolean {
	const modules = qrModules(text);
	if (!modules) return false;
	const size = modules.length + 2 * QUIET;
	const doc = el.ownerDocument;
	const svg = doc.createElementNS(SVG, 'svg');
	svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
	svg.setAttribute('shape-rendering', 'crispEdges');
	svg.setAttribute('role', 'img');
	svg.setAttribute('aria-label', 'Setup QR code');
	const background = doc.createElementNS(SVG, 'rect');
	background.setAttribute('width', String(size));
	background.setAttribute('height', String(size));
	background.setAttribute('fill', '#fff');
	const dark = doc.createElementNS(SVG, 'path');
	dark.setAttribute('fill', '#000');
	dark.setAttribute(
		'd',
		modules.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x + QUIET} ${y + QUIET}h1v1h-1z`] : []))).join(''),
	);
	svg.append(background, dark);
	el.append(svg);
	return true;
}
