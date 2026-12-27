// Shared commitlint configuration.
//
// `footer-leading-blank` is disabled because conventional-changelog's parser treats any
// `token: value` line in a commit body as a footer block; trailers are written by
// `.githooks/commit-msg` via `git interpret-trailers --in-place`.
//
// `no-control-chars` rejects ASCII control bytes other than LF (`0x0a`) and CR (`0x0d`), catching
// PowerShell double-quoted backtick escapes (such as `` `t ``, `` `f ``, `` `v ``, `` `e ``) locally
// in `.githooks/commit-msg` and in CI under one definition.

/**
 * Returns the character code of the first disallowed ASCII control character, or `null`.
 *
 * Uses `charCodeAt` rather than a control-character regex so ESLint's `no-control-regex` stays
 * enabled without suppressions.
 *
 * @param {string} text Raw commit message.
 * @returns {number | null} Disallowed character code, or `null` when clean.
 */
export function findControlCharCode(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code < 0x20 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      return code;
    }
  }
  return null;
}

/**
 * Rejects commit messages containing ASCII control bytes other than LF and CR.
 *
 * @param {{ raw?: string | null }} parsed Parsed commitlint input.
 * @returns {[boolean, string?]} Rule verdict and optional error message.
 */
export function noControlCharsRule(parsed) {
  const code = findControlCharCode(parsed.raw ?? "");
  if (code === null) {
    return [true];
  }
  const hex = `0x${code.toString(16).padStart(2, "0")}`;
  return [
    false,
    `commit message contains control character ${hex} (likely a PowerShell double-quoted backtick escape); pass messages via \`git commit -F <file>\` or single-quoted strings`,
  ];
}

export default {
  extends: ["@commitlint/config-conventional"],
  plugins: [
    {
      rules: {
        "no-control-chars": noControlCharsRule,
      },
    },
  ],
  rules: {
    "footer-leading-blank": [0],
    "no-control-chars": [2, "always"],
  },
};
