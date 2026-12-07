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
			// Progressive removal tracked by the TK-3 audit: warn, do not break existing code.
			"@typescript-eslint/no-explicit-any": "warn",
			// The unsafe-* family stems from the same `any` debt: warn until `any` is gone.
			"@typescript-eslint/no-unsafe-assignment": "warn",
			"@typescript-eslint/no-unsafe-argument": "warn",
			"@typescript-eslint/no-unsafe-call": "warn",
			"@typescript-eslint/no-unsafe-member-access": "warn",
			"@typescript-eslint/no-unsafe-return": "warn",
			"@typescript-eslint/consistent-type-definitions": ["error", "type"],
			"@typescript-eslint/no-unused-vars": [
				"error",
				{ argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
			],
			"@typescript-eslint/switch-exhaustiveness-check": "warn",
			// Static-only helper classes are the current module pattern: warn, refactor is app work.
			"@typescript-eslint/no-extraneous-class": "warn",
			// Apollo resolver signatures may legitimately be async without await.
			"@typescript-eslint/require-await": "warn",
			// One known fire-and-forget at bootstrap (src/index.ts); fix belongs to app work.
			"@typescript-eslint/no-floating-promises": "warn",
			// Interpolating numbers is safe and intentional in error messages.
			"@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
			// These rules need strictNullChecks (not yet enabled in tsconfig): re-enable when strict lands.
			"@typescript-eslint/no-unnecessary-condition": "off",
			"@typescript-eslint/no-unnecessary-boolean-literal-compare": "off",
			"@typescript-eslint/no-useless-default-assignment": "off",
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
		},
	},
	{
		// Plain JS config files are not part of the TypeScript program: no type-aware rules.
		files: ["**/*.js", "**/*.cjs", "**/*.mjs"],
		...tseslint.configs.disableTypeChecked,
	},
	prettierConfig,
);
