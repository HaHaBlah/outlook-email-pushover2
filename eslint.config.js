import js from "@eslint/js";

const localPlugin = {
  rules: {
    "no-comments": {
      meta: {
        type: "layout",
        docs: { description: "Disallow all comments to keep code concise for AI context." },
        schema: []
      },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              if (comment.type === "Shebang") continue;
              context.report({
                loc: comment.loc,
                message: "Comments are disallowed in this repository."
              });
            }
          }
        };
      }
    }
  }
};

export default [
  { ignores: ["worker-configuration.d.ts", ".wrangler/**"] },
  js.configs.recommended,
  {
    files: ["src/**/*.js", "test/**/*.js"],
    plugins: { local: localPlugin },
    languageOptions: {
      globals: {
        fetch: "readonly",
        Response: "readonly",
        Request: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        crypto: "readonly",
        console: "readonly",
        Headers: "readonly",
        FormData: "readonly",
        ReadableStream: "readonly",
        TextDecoder: "readonly",
        TextEncoder: "readonly",
        AbortSignal: "readonly",
        AbortController: "readonly",
        Promise: "readonly",
        JSON: "readonly",
        Map: "readonly",
        Set: "readonly",
        Array: "readonly",
        Object: "readonly",
        Error: "readonly",
        String: "readonly",
        Number: "readonly",
        Boolean: "readonly",
        Date: "readonly",
        RegExp: "readonly",
        Math: "readonly",
        isNaN: "readonly",
        parseInt: "readonly",
        parseFloat: "readonly",
        encodeURIComponent: "readonly",
        decodeURIComponent: "readonly",
        btoa: "readonly",
        atob: "readonly",
        structuredClone: "readonly",
        Buffer: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
      },
      ecmaVersion: "latest",
      sourceType: "module",
    },
    rules: {
      "local/no-comments": "error",
      "max-lines": ["warn", { max: 250, skipBlankLines: true }],
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["scripts/**/*.js"],
    plugins: { local: localPlugin },
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        URL: "readonly",
        Buffer: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
      },
      ecmaVersion: "latest",
      sourceType: "module",
    },
    rules: {
      "local/no-comments": "error",
      "max-lines": ["warn", { max: 250, skipBlankLines: true }],
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
];