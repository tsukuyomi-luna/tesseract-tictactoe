import { shun_shobon } from "@shun-shobon/oxlint-config";
import type { DummyRuleMap, OxlintOverride } from "oxlint";

const LAYER_MESSAGE =
	"レイヤーの依存方向に反します。AGENTS.md の「ディレクトリと依存方向」を参照してください。";

function layer(files: string, forbidden: string[], rules: DummyRuleMap = {}): OxlintOverride {
	return {
		files: [files],
		rules: {
			"no-restricted-imports": [
				"error",
				{ patterns: [{ group: forbidden, message: LAYER_MESSAGE }] },
			],
			...rules,
		},
	};
}

export default shun_shobon(
	{},
	{
		ignorePatterns: ["vendor/**"],
		overrides: [
			layer("src/ui/**/*.js", ["**/worker/**", "node:*", "valibot"]),
			layer("src/worker/**/*.ts", ["**/ui/**", "**/vendor/**", "node:*", "three"]),
			layer("src/luna/**/*.ts", ["**/ui/**", "**/vendor/**", "three", "valibot"]),
			layer("src/usecases/**/*.js", [
				"**/ui/**",
				"**/worker/**",
				"**/vendor/**",
				"node:*",
				"three",
			]),
			layer(
				"src/domain/**/*.js",
				[
					"**/usecases/**",
					"**/ui/**",
					"**/worker/**",
					"**/vendor/**",
					"**/scripts/**",
					"node:*",
					"three",
					"valibot",
					"vitest",
				],
				{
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
				},
			),
		],
	},
);
