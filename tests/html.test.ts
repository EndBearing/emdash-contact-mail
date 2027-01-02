import { describe, expect, it } from "vitest";

import { sanitizeHtml } from "../src/html";
import { newField, newForm, normalizeField, publicField, renderTemplate } from "../src/form";

const consent = (help: string) => normalizeField({ type: "consent", label: "同意事項", help }, "agree");
const link = '同意します（<a href="https://example.com/privacy">プライバシーポリシー</a>）';

describe("consent help HTML", () => {
	it("keeps a and href when a consent field is normalized", () => {
		const h = consent(link).help;
		expect(h).toContain('<a href="https://example.com/privacy"');
		expect(h).toContain("プライバシーポリシー</a>）");
		expect(sanitizeHtml(h)).toBe(h);
	});
	it("adds rel=noopener noreferrer to links", () => {
		expect(sanitizeHtml(link)).toContain('rel="noopener noreferrer"');
	});
	it("keeps strong, em and br", () => {
		expect(sanitizeHtml("<strong>a</strong><em>b</em><br>c")).toBe("<strong>a</strong><em>b</em><br>c");
	});
	it("turns script into visible text", () => {
		const o = sanitizeHtml("<script>alert(1)</script>同意");
		expect(o).not.toContain("<script");
		expect(o).toContain("&lt;script&gt;");
	});
	it("drops javascript: hrefs", () => {
		expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).not.toMatch(/javascript:/i);
	});
	it("drops data: and mixed-case/space-prefixed javascript: hrefs", () => {
		expect(sanitizeHtml('<a href="data:text/html,x">x</a>')).not.toContain("href");
		expect(sanitizeHtml('<a href=" JaVaScRiPt:alert(1)">x</a>')).not.toContain("href");
		expect(sanitizeHtml('<a href="java&#115;cript:alert(1)">x</a>')).not.toContain("href");
		expect(sanitizeHtml('<a href="//evil.example">x</a>')).not.toContain("href");
	});
	it("removes onclick", () => {
		const o = sanitizeHtml('<span onclick="alert(1)">x</span>');
		expect(o).not.toContain("onclick");
		expect(o).toBe("<span>x</span>");
	});
	it("does not output img", () => {
		expect(sanitizeHtml("<img src=x onerror=alert(1)>")).not.toContain("<img");
	});
	it("allows target=_blank with rel", () => {
		const o = sanitizeHtml('<a href="/privacy" target="_blank">x</a>');
		expect(o).toContain('target="_blank"');
		expect(o).toContain('rel="noopener noreferrer"');
	});
	it("drops other targets", () => {
		expect(sanitizeHtml('<a href="/privacy" target="_top">x</a>')).not.toContain("target");
	});
	it("closes unclosed tags", () => {
		expect(sanitizeHtml("<b>閉じ忘れ")).toBe("<b>閉じ忘れ</b>");
	});
	it("keeps & in links however many times it is saved", () => {
		const once = sanitizeHtml('<a href="https://example.com/?a=1&b=2">x</a>');
		expect(once).toContain('href="https://example.com/?a=1&amp;b=2"');
		expect(sanitizeHtml(sanitizeHtml(once))).toBe(once);
		expect(sanitizeHtml('<a href="&amp;#106;avascript:alert(1)">x</a>')).not.toContain("href");
	});

	it("escapes a bare ampersand", () => {
		expect(sanitizeHtml("A & B")).toBe("A &amp; B");
	});
	it("sanitizes stored data in publicField", () => {
		const f = { ...newField({ key: "agree", label: "同意", type: "consent" }), help: "<script>x</script>同意" };
		expect(publicField(f, "ja").help).not.toContain("<script");
	});
	it("does not sanitize help of non-consent fields", () => {
		const f = normalizeField({ type: "text", label: "x", help: '<a href="/x">y</a>' }, "t");
		expect(f.help).toBe('<a href="/x">y</a>');
	});
	it("keeps up to 1000 characters for consent help", () => {
		expect(consent("a".repeat(1500)).help).toHaveLength(1000);
	});
	it("keeps exactly 1000 characters and cuts the 1001st", () => {
		expect(consent("a".repeat(1000)).help).toHaveLength(1000);
		expect(consent("a".repeat(1001)).help).toHaveLength(1000);
	});
	it("limits the input length, so tags may make the result longer", () => {
		const help = `<a href="/p">${"a".repeat(983)}</a>`;
		expect([...help]).toHaveLength(1000);
		expect(consent(help).help).toContain('rel="noopener noreferrer"');
	});
	it("turns a tag cut in the middle into text", () => {
		const out = consent(`${"a".repeat(990)}<a href="/privacy">x</a>`).help;
		expect(out).not.toContain("<a ");
		expect(out).toContain("&lt;a href");
	});
	it("drops backslash-leading and protocol-relative hrefs", () => {
		expect(sanitizeHtml('<a href="/\\evil.example">x</a>')).not.toContain("href");
		expect(sanitizeHtml('<a href="//evil.example">x</a>')).not.toContain("href");
		expect(sanitizeHtml('<a href="/privacy">x</a>')).toContain('href="/privacy"');
	});
	it("does not put consent help HTML in the mail body", () => {
		const form = newForm("ja", "f", "/contact");
		form.fields = [consent('<a href="https://example.com/privacy">PP</a>')];
		const body = renderTemplate("{{all_fields}}", form, new Map([["agree", "yes"]]));
		expect(body).not.toContain("<a");
		expect(body).not.toContain("href");
		expect(body).not.toContain("PP");
		expect(body).toContain("同意");
	});
});
