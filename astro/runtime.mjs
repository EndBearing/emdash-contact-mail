/**
 * サイト側で使う、Contact Mail との受け渡し。
 * Server-side helpers that talk to the Contact Mail plugin.
 */
import { getPublicPluginApiRouteHandler } from "emdash/plugin-utils";

/**
 * @typedef {{ key: string, label: string, type: string, required: boolean, placeholder: string, help: string,
 *   options: string[], min: number, max: number, pattern: string | null, patternMessage: string }} PublicField
 * @typedef {{ found: true, id: string, lang: string, open: boolean, siteKey: string | null,
 *   texts: Record<string, string>, fields: PublicField[], messages: Record<string, string> }} ContactFormConfig
 */

const SLUG = "contact-mail";
const ID_TTL_MS = 60_000;
const PATHS_TTL_MS = 30_000;

// astro.config の contactMail({ pluginId }) で指定した ID（integration が define で渡す）
const CONFIGURED_ID = typeof __CONTACT_MAIL_PLUGIN_ID__ === "string" ? __CONTACT_MAIL_PLUGIN_ID__ : "";

let idCache = { id: /** @type {string | null} */ (null), at: 0 };
let pathsCache = { paths: /** @type {Set<string>} */ (new Set()), at: 0, id: "" };

/**
 * プラグインの ID を見つける。
 * 1. contactMail({ pluginId }) の指定 2. 設定ファイルで入れたとき（"contact-mail"）
 * 3. 登録所から入れたとき（_plugin_state の registry_slug が "contact-mail" のもの）
 * @param {App.Locals} locals
 * @returns {Promise<string | null>}
 */
export async function resolvePluginId(locals) {
	if (CONFIGURED_ID) return CONFIGURED_ID;
	if (Date.now() - idCache.at < ID_TTL_MS) return idCache.id;
	const hasRoute = (/** @type {string} */ id) => Boolean(locals?.emdash?.getPublicPluginRouteMeta?.(id, "paths"));
	/** @type {string | null} */
	let id = hasRoute(SLUG) ? SLUG : null;
	if (!id) {
		try {
			const { getDb } = await import("emdash/runtime");
			const db = await getDb();
			const rows = await db
				.selectFrom("_plugin_state")
				.select("plugin_id")
				.where("registry_slug", "=", SLUG)
				.where("status", "=", "active")
				.execute();
			id = rows.map((r) => r.plugin_id).find(hasRoute) ?? null;
		} catch {
			id = null;
		}
	}
	idCache = { id, at: Date.now() };
	return id;
}

/** @param {string} pluginId */
export const contactMailApi = (pluginId) => `/_emdash/api/plugins/${pluginId}`;

/**
 * @param {App.Locals} locals
 * @param {string} pluginId
 * @param {string} route
 * @param {URL} url
 */
async function callPublicRoute(locals, pluginId, route, url) {
	const handler = getPublicPluginApiRouteHandler(locals);
	if (!handler) return null;
	const result = /** @type {{ success: boolean, data?: any }} */ (await handler(pluginId, "GET", route, new Request(url)));
	return result?.success ? result.data : null;
}

/** "/Contact/" → "/contact" */
export function normalizePath(/** @type {string} */ pathname) {
	const p = pathname.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/$/, "");
	return p || "/";
}

/**
 * 受け付け中のフォームの URL の一覧（30 秒だけ覚えておく）
 * @param {App.Locals} locals
 * @param {URL} siteUrl
 * @returns {Promise<Set<string>>}
 */
export async function formPaths(locals, siteUrl) {
	const pluginId = await resolvePluginId(locals);
	if (!pluginId) return new Set();
	if (pathsCache.id === pluginId && Date.now() - pathsCache.at < PATHS_TTL_MS) return pathsCache.paths;
	let paths = new Set();
	try {
		const data = await callPublicRoute(locals, pluginId, "paths", new URL(`${contactMailApi(pluginId)}/paths`, siteUrl));
		paths = new Set(Array.isArray(data?.paths) ? data.paths : []);
	} catch {
		// 取れなければ、どの URL もフォームにしない
	}
	pathsCache = { paths, at: Date.now(), id: pluginId };
	return paths;
}

/**
 * path のフォームの定義を読む。なければ null
 * @param {App.Locals} locals
 * @param {URL} siteUrl
 * @param {string} path
 * @returns {Promise<{ config: ContactFormConfig, api: string } | null>}
 */
export async function loadContactForm(locals, siteUrl, path) {
	const pluginId = await resolvePluginId(locals);
	if (!pluginId) return null;
	const url = new URL(`${contactMailApi(pluginId)}/config`, siteUrl);
	url.searchParams.set("path", normalizePath(path));
	try {
		const data = await callPublicRoute(locals, pluginId, "config", url);
		return data?.found ? { config: data, api: contactMailApi(pluginId) } : null;
	} catch (error) {
		console.error("emdash-contact-mail: could not load the form", error);
		return null;
	}
}
