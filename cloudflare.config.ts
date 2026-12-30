import { bindings, defineConfig, exports } from "cf/config";

// Replace with the id printed by `npx cf d1 create --name quittah` (and update the db:migrate scripts in package.json).
const D1_DATABASE_ID = "00000000-0000-4000-8000-000000000000";

export default defineConfig((ctx) => ({
	worker: {
		name: "quittah",
		compatibilityDate: "2026-12-01",
		entrypoint: "worker/index.ts",
		observability: { enabled: true },
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*", "/auth/*"],
		},
		env: {
			// Schema lives in ./migrations.
			DB: bindings.d1({ name: "quittah", id: D1_DATABASE_ID }),
			LEAGUE_ROOM: bindings.durableObject({ worker: "quittah", exportName: "LeagueRoom" }),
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
