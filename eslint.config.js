// ESLint flat config (ESM). Reasonable strictness: type-aware rules on,
// stylistic rules delegated to Prettier via eslint-config-prettier.
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import prettierConfig from "eslint-config-prettier";

export default tseslint.config(
	{
		ignores: ["dist/**", "coverage/**", "node_modules/**", ".github/**", "features/**", "docs/**"],
	},
	eslint.configs.recommended,
	tseslint.configs.strictTypeChecked,
	{
		languageOptions: {
			ecmaVersion: "latest",
			parserOptions: {
				project: ["./tsconfig.json"],
				tsconfigRootDir: import.meta.dirname,
			},
		},
		rules: {
			// Strict mode is on (TK-20): the unsafe-* family is enforced again.
			"@typescript-eslint/no-explicit-any": "error",
			"@typescript-eslint/no-unsafe-assignment": "error",
			"@typescript-eslint/no-unsafe-argument": "error",
			"@typescript-eslint/no-unsafe-call": "error",
			"@typescript-eslint/no-unsafe-member-access": "error",
			"@typescript-eslint/no-unsafe-return": "error",
			"@typescript-eslint/consistent-type-definitions": ["error", "type"],
			"@typescript-eslint/no-unused-vars": [
				"error",
				{ argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
			],
			"@typescript-eslint/switch-exhaustiveness-check": "error",
			// Static-only helper classes are the deliberate module pattern (spyable statics);
			// refactor to plain functions would be app work, tracked separately.
			"@typescript-eslint/no-extraneous-class": ["error", { allowStaticOnly: true }],
			// Interpolating numbers is safe and intentional in error messages.
			"@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
			"@typescript-eslint/no-unnecessary-condition": "error",
			"@typescript-eslint/no-unnecessary-boolean-literal-compare": "error",
			"@typescript-eslint/no-useless-default-assignment": "error",
			eqeqeq: ["error", "smart"],
			"prefer-const": "error",
		},
	},
	{
		// Test files manipulate loosely typed GraphQL responses and fixtures.
		files: ["src/**/__test__/**/*.{ts,tsx}", "src/**/*.test.ts", "src/**/*.spec.ts"],
		rules: {
			"@typescript-eslint/no-base-to-string": "warn",
			"@typescript-eslint/no-unnecessary-type-assertion": "warn",
			"@typescript-eslint/restrict-template-expressions": "warn",
			// The M4 dependency refresh resolves vitest to 4.1, which marks the
			// toBeCalled* aliases deprecated (12 call sites in src tests). Renaming
			// them is a src change outside this hygiene PR's scope: warn now, fix in
			// app work; the rule stays an error for production code.
			"@typescript-eslint/no-deprecated": "warn",
		},
	},
	{
		// Plain JS config files are not part of the TypeScript program: no type-aware rules.
		files: ["**/*.js", "**/*.cjs", "**/*.mjs"],
		...tseslint.configs.disableTypeChecked,
	},
	prettierConfig,
);
