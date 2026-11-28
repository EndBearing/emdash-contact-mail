/**
 * フォームの URL へのリクエストだけ、フォームのページ（/_contact-mail/…）に切り替える。
 * Rewrites requests for form URLs to the injected form page. Other requests pass through untouched.
 * サイトの [slug].astro などより先に判断するので、フォームの URL が優先される。
 */
import { defineMiddleware } from "astro:middleware";
import { formPaths, normalizePath } from "./runtime.mjs";

export const PAGE_PREFIX = "/_contact-mail";

export const onRequest = defineMiddleware(async (context, next) => {
	const { method } = context.request;
	const { pathname } = context.url;
	// ページの表示だけが対象。管理画面・API・アセット・ファイルらしい URL は見ない
	if ((method !== "GET" && method !== "HEAD") || pathname.startsWith("/_") || /\.[a-z0-9]{1,8}$/i.test(pathname)) {
		return next();
	}
	const path = normalizePath(pathname);
	if (path === "/") return next();
	const paths = await formPaths(context.locals, context.url);
	if (!paths.has(path)) return next();
	return next(`${PAGE_PREFIX}${path}`);
});
