import { shun_shobon } from "@shun-shobon/oxlint-config";

export default shun_shobon(
	{},
	{
		ignorePatterns: ["vendor/**"],
		overrides: [
			{
				files: ["src/usecases/**/*.js"],
				rules: {
					"no-restricted-imports": [
						"error",
						{
							patterns: [
								{
									group: ["**/ui/**", "**/vendor/**", "node:*", "three"],
									message: "対局操作の依存方向に反します。AGENTS.md を参照してください。",
								},
							],
						},
					],
				},
			},
			{
				files: ["src/domain/**/*.js"],
				rules: {
					"no-restricted-globals": [
						"error",
						"window",
						"document",
						"process",
						"setTimeout",
						"setInterval",
						"fetch",
						"Date",
					],
					"no-restricted-properties": [
						"error",
						{ object: "Math", property: "random", message: "乱数は引数で注入してください。" },
					],
					"no-restricted-imports": [
						"error",
						{
							patterns: [
								{
									group: [
										"**/usecases/**",
										"**/ui/**",
										"**/vendor/**",
										"**/scripts/**",
										"node:*",
										"three",
										"react",
										"vitest",
									],
									message: "純粋なゲーム規則の依存方向に反します。AGENTS.md を参照してください。",
								},
							],
						},
					],
				},
			},
		],
	},
);
