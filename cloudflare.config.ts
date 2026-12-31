import { bindings, defineConfig, exports, triggers } from "cf/config";

// D1 database id (from `cf d1 create --name quittah`). Also used by the db:migrate scripts in package.json.
const D1_DATABASE_ID = "c38ade0b-7bee-4240-9109-f49974bad627";

export default defineConfig((ctx) => ({
	worker: {
		name: "quittah",
		compatibilityDate: "2026-12-01",
		entrypoint: "worker/index.ts",
		observability: { enabled: true },
		workersDev: true,
		// Google sign-in only allows registered redirect URIs, so preview URLs could not sign in.
		previewUrls: false,
		domains: ["quittah.com", "www.quittah.com"],
		// Reminder emails: checks every 15 minutes who is due in their own timezone.
		triggers: [triggers.scheduled({ schedule: "*/15 * * * *" })],
		assets: {
			notFoundHandling: "single-page-application",
			// The Worker sees every request so it can redirect www and workers.dev to quittah.com.
			runWorkerFirst: true,
		},
		env: {
			// Schema lives in ./migrations.
			ASSETS: bindings.assets(),
			EMAIL: bindings.sendEmail({ allowedSenderAddresses: ["reminders@quittah.com"] }),
			// Every other hostname redirects here; Google sign-in is registered for this origin only.
			CANONICAL_HOST: bindings.text(ctx.mode === "development" ? "" : "quittah.com"),
			DB: bindings.d1({ name: "quittah", id: D1_DATABASE_ID }),
			// Workers AI writes the Monday weekly summary emails. It always runs remotely, so unit tests (which never
			// call it) leave it out rather than hold a remote session open.
			...(ctx.mode === "test" ? {} : { AI: bindings.ai({ dev: { remote: true } }) }),
			LEAGUE_ROOM: bindings.durableObject({ worker: "quittah", exportName: "LeagueRoom" }),
			// Rate limits (namespace ids are unique within the Cloudflare account).
			// Sign-in, per IP address.
			AUTH_LIMITER: bindings.rateLimit({ namespace: "7101", simple: { limit: 20, period: 60 } }),
			// Any API write, per player: well above fast tapping on the + buttons.
			WRITE_LIMITER: bindings.rateLimit({ namespace: "7102", simple: { limit: 120, period: 60 } }),
			// Creating leagues and custom activities and joining leagues, per player.
			CREATE_LIMITER: bindings.rateLimit({ namespace: "7103", simple: { limit: 10, period: 60 } }),
			GOOGLE_CLIENT_ID: bindings.secret(),
			GOOGLE_CLIENT_SECRET: bindings.secret(),
			// Enables the /auth/dev sign-in shortcut (also restricted to localhost). Never on in production.
			DEV_LOGIN: bindings.text(ctx.mode === "development" ? "true" : "false"),
		},
		exports: {
			LeagueRoom: exports.durableObject({ storage: "sqlite" }),
		},
	},
}));
