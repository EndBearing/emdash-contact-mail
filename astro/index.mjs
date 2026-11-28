/**
 * Contact Mail の Astro インテグレーション。astro.config に 1 行足すと、
 * 管理画面で決めた URL（例：/contact）にお問い合わせフォームが出る。
 *
 * Astro integration for Contact Mail. Add one line to astro.config and every form
 * appears at the URL set in the admin (for example /contact).
 *
 *   import contactMail from "emdash-contact-mail/astro";
 *   integrations: [emdash({ ... }), contactMail({ layout: "./src/layouts/Base.astro" })]
 */
import { fileURLToPath } from "node:url";
import path from "node:path";

const LAYOUT_ID = "virtual:emdash-contact-mail/layout";

/**
 * @param {{
 *   layout?: string,
 *   pluginId?: string,
 * }} [options]
 *   layout   フォームを包むレイアウト（title・description・lang を受け取り、<slot /> を描く .astro）。
 *            Your layout component (receives title, description, lang and renders <slot />).
 *   pluginId プラグイン ID。ふつうは自動で見つけるので不要。 Usually detected automatically.
 * @returns {import("astro").AstroIntegration}
 */
export default function contactMail(options = {}) {
	const { pluginId = "", layout } = options;
	if (pluginId && !/^[A-Za-z0-9_-]{1,100}$/.test(pluginId)) throw new Error("emdash-contact-mail: invalid pluginId");
	const here = (/** @type {string} */ file) => fileURLToPath(new URL(file, import.meta.url));

	return {
		name: "emdash-contact-mail",
		hooks: {
			"astro:config:setup": ({ config, injectRoute, addMiddleware, updateConfig }) => {
				const root = fileURLToPath(config.root);
				const layoutFile = layout ? path.resolve(root, layout) : here("./DefaultLayout.astro");

				injectRoute({ pattern: "/_contact-mail/[...path]", entrypoint: here("./Page.astro"), prerender: false });
				addMiddleware({ entrypoint: here("./middleware.mjs"), order: "post" });
				updateConfig({
					vite: {
						define: { __CONTACT_MAIL_PLUGIN_ID__: JSON.stringify(pluginId) },
						// .astro と .mjs をそのままサイトと一緒にビルドする
						ssr: { noExternal: ["emdash-contact-mail"] },
						plugins: [
							{
								name: "emdash-contact-mail:layout",
								resolveId: (id) => (id === LAYOUT_ID ? layoutFile : undefined),
							},
						],
					},
				});
			},
		},
	};
}
