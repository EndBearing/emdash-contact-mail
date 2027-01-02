/**
 * 同意事項などに使う、許可リスト方式の小さな HTML サニタイザー。
 * 許可したタグ・属性だけを再構築して出力し、それ以外は文字（エスケープ）にする。
 */

const ALLOWED_TAGS = new Set(["a", "strong", "b", "em", "i", "u", "br", "span", "small", "code"]);
const VOID_TAGS = new Set(["br"]);
const TAG_RE = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const SAFE_URL_RE = /^(?:https?:|mailto:|\/(?![\/\\])|#)/i;

const escAttr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function decodeBasic(v: string): string {
	return v
		.replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
		.replace(/&#(\d+);?/g, (_, d: string) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)))
		.replace(/&(colon|tab|newline);/gi, (_, n: string) => ({ colon: ":", tab: "\t", newline: "\n" })[n.toLowerCase() as "colon"])
		// 最後に戻す（出力で & を &amp; にするので、戻さないと保存のたびに &amp;amp; と増えていく）
		.replace(/&amp;/gi, "&");
}

function safeHref(raw: string): string | undefined {
	// 文字参照・制御文字・空白を取り除いてからスキームを調べる
	// biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字を取り除くため
	const v = decodeBasic(raw).replace(/[\u0000-\u0020\u007f-\u009f]/g, "");
	if (!v || !SAFE_URL_RE.test(v)) return undefined;
	return decodeBasic(raw).trim();
}

function buildOpenTag(name: string, attrSrc: string): string {
	if (name === "br") return "<br>";
	let href: string | undefined;
	let blank = false;
	if (name === "a") {
		ATTR_RE.lastIndex = 0;
		for (let m = ATTR_RE.exec(attrSrc); m; m = ATTR_RE.exec(attrSrc)) {
			const key = m[1].toLowerCase();
			const val = m[2] ?? m[3] ?? m[4] ?? "";
			if (key === "href" && href === undefined) href = safeHref(val);
			else if (key === "target") blank = val.trim().toLowerCase() === "_blank";
		}
	}
	if (name !== "a") return `<${name}>`;
	let out = "<a";
	if (href) out += ` href="${escAttr(href)}"`;
	if (blank) out += ` target="_blank"`;
	return `${out} rel="noopener noreferrer">`;
}

export function sanitizeHtml(input: string): string {
	let out = "";
	const stack: string[] = [];
	let i = 0;
	while (i < input.length) {
		const c = input[i];
		if (c === "<") {
			const m = TAG_RE.exec(input.slice(i));
			if (m && ALLOWED_TAGS.has(m[2].toLowerCase())) {
				const name = m[2].toLowerCase();
				if (m[1]) {
					if (!VOID_TAGS.has(name)) {
						const idx = stack.lastIndexOf(name);
						if (idx >= 0) {
							while (stack.length > idx) out += `</${stack.pop()}>`;
						}
					}
				} else {
					out += buildOpenTag(name, m[3]);
					if (!VOID_TAGS.has(name)) stack.push(name);
				}
				i += m[0].length;
				continue;
			}
			out += "&lt;";
			i++;
		} else if (c === ">") {
			out += "&gt;";
			i++;
		} else if (c === "&") {
			const e = /^&(?:amp|lt|gt|quot|#\d+);/.exec(input.slice(i));
			out += e ? e[0] : "&amp;";
			i += e ? e[0].length : 1;
		} else {
			out += c;
			i++;
		}
	}
	while (stack.length) out += `</${stack.pop()}>`;
	return out;
}
